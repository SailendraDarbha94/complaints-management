import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import { followUp, party } from '@ksdc/db';
import type { CouncilConfig } from '@ksdc/config';
import { followupRuleFor } from '@ksdc/config';
import type { FollowupStage, WaitingOn } from '@ksdc/contracts';
import {
  addDaysByBasis,
  daysOverdue,
  isBefore,
  todayIn,
  type Calendar,
  type IsoDate,
} from '../../common/working-days.js';
import { ConflictError, DomainError } from '../../common/domain-error.js';

/**
 * The follow-up engine.
 *
 * One invariant runs through all of it: **every open case owns at least one open
 * follow-up, or it is flagged as having no next step.** Forgetting to chase almost always
 * means nothing was ever scheduled, and a case with no timer is invisible to a
 * timer-based system — which is exactly how a case goes quiet for thirty-four days.
 *
 * Its mirror image holds too: **a closed case owns no live follow-up.** Closing a case
 * stops every one still live on it, whatever its stage (stopForClosedCase), and the nightly
 * job stops any that a closure made before that rule existed left behind
 * (stopOnClosedCases), as does reopening such a case before the job reaches it. The Today
 * queue and the tick also pass closed cases by, so a reminder that slipped through is
 * neither shown nor escalated.
 *
 * Three rules the engine will not break, each with a reason written next to it:
 *   - Escalation creates a NEW row. Nothing is mutated in place, so notice 1 -> 2 -> 3 is
 *     provable as three obligations with three dates.
 *   - Snoozing never touches `due_on`. Snoozing can never launder an overdue case into a
 *     clean one.
 *   - The engine never decides anything adverse. After the last escalation it opens a
 *     proposal for the officer. It does not close cases, does not declare anyone ex parte,
 *     and does not touch the respondent notice counter.
 */

export interface EngineContext {
  councilId: string;
  userId?: string | null;
  config: CouncilConfig;
}

export interface OpenFollowupInput {
  stage: FollowupStage;
  caseFileId?: string | null;
  caseRespondentId?: string | null;
  waitingOnKind: WaitingOn;
  waitingOnPartyId?: string | null;
  assigneeUserId?: string | null;
  title?: string;
  detail?: string | null;
  /** Overrides the rule's due days. Used when a referring authority imposes a date. */
  dueOn?: IsoDate;
  /** Distinguishes several live ad-hoc tasks on one case. */
  dedupeSuffix?: string;
}

export interface FollowupRow {
  id: string;
  stage: FollowupStage;
  status: string;
  dueOn: IsoDate;
  escalationLevel: number;
  snoozedUntil: IsoDate | null;
  caseFileId: string | null;
  caseRespondentId: string | null;
  title: string;
}

/** Live means it still demands something: open, or open-but-snoozed. */
const LIVE = ['open', 'snoozed'] as const;

/**
 * The note on every follow-up stopped because its case was closed, written for whoever
 * reads the row. Exact, because the Case history recognises a reminder stopped by a closure
 * by this text alone (modules/cases/case-history.ts), as it recognises a cancellation's by
 * CANCELLATION_NOTE_PREFIX: both writes use this one constant, so the two cannot drift.
 */
export const CLOSURE_NOTE = 'Stopped because the case was closed.';

/**
 * The officer's own buttons - done, snooze, drop - act on a live reminder only, and refuse
 * one that has ended with this. A Follow-ups page left open while the case was closed,
 * cancelled or moved on in another tab still shows the reminder, and its buttons still
 * post; without the refusal a Snooze there made a reminder the closure had stopped live
 * again on a closed case, and Done or Drop wrote over the closure's date, officer and note.
 */
const ENDED_REFUSAL =
  'This reminder has already ended: the case moved on, or was closed or cancelled. ' +
  'Refresh the page to see where the case stands.';

export class FollowupService {
  calendarOf(config: CouncilConfig): Calendar {
    return {
      workingWeekdays: config.calendar.workingWeekdays,
      holidays: config.calendar.holidays,
    };
  }

  today(config: CouncilConfig, now?: Date): IsoDate {
    return todayIn(config.calendar.timezone, now);
  }

  /**
   * Only one live follow-up per (stage, case, respondent). The escalated row is marked
   * `escalated` before its replacement is inserted, so the replacement may reuse the key.
   */
  dedupeKey(input: {
    stage: FollowupStage;
    caseFileId?: string | null;
    caseRespondentId?: string | null;
    dedupeSuffix?: string;
  }): string {
    return [
      input.stage,
      input.caseFileId ?? '-',
      input.caseRespondentId ?? '-',
      input.dedupeSuffix ?? '',
    ].join(':');
  }

  /**
   * Open a follow-up. Idempotent: if a live one already exists for the same key it is
   * returned unchanged, so a retried scheduler delivery or a repeated transition cannot
   * create a second identical obligation.
   */
  async open(tx: Tx, ctx: EngineContext, input: OpenFollowupInput, now?: Date): Promise<FollowupRow> {
    const existing = await this.liveFor(tx, ctx, input);
    if (existing) return this.toRow(existing);
    return this.insertNew(tx, ctx, input, this.today(ctx.config, now), this.firstDueOn(ctx, input, now));
  }

  /**
   * Open the chase for a notice that has gone to a dentist, or restart the one already
   * running. open() alone returned the live reminder unchanged, so a second notice left the
   * first one's date standing: the register said a dentist was weeks late on a letter that
   * had only just been sent to them.
   *
   * A restart is the next rung of the ladder, done as the tick does it: the old row is
   * marked `escalated` and a new one linked to it, so notice 1 -> 2 -> 3 stays provable as
   * separate obligations with their own dates. The new row falls due a full period after
   * this notice, because the reply to THIS letter is what is now awaited - unlike the
   * tick's row, which is due at once because it says a notice is owed.
   *
   * The rung is the number of notices that have really gone (`noticeNo`), not the old row's
   * rung plus one. The tick climbs on time alone, so the two can differ, and the proposal at
   * the top of the ladder should follow the notices, as ex parte eligibility does.
   *
   * Only ever forwards. A notice typed in late, whose own period would have ended no later
   * than the date already standing, changes nothing - and neither does the same step
   * arriving twice.
   */
  async openForNotice(
    tx: Tx,
    ctx: EngineContext,
    input: OpenFollowupInput,
    noticeNo: number,
    now?: Date,
  ): Promise<FollowupRow> {
    const today = this.today(ctx.config, now);
    const dueOn = this.firstDueOn(ctx, input, now);
    const escalationLevel = Math.max(0, noticeNo - 1);

    const existing = await this.liveFor(tx, ctx, input);
    if (!existing) return this.insertNew(tx, ctx, input, today, dueOn, { escalationLevel });
    if (!isBefore(existing.dueOn, dueOn)) return this.toRow(existing);

    await tx
      .update(followUp)
      .set({ status: 'escalated' })
      .where(and(eq(followUp.councilId, ctx.councilId), eq(followUp.id, existing.id)));
    return this.insertNew(
      tx,
      ctx,
      { ...input, assigneeUserId: input.assigneeUserId ?? existing.assigneeUserId },
      today,
      dueOn,
      { escalationLevel, escalatedFromId: existing.id },
    );
  }

  /** The live follow-up with this one's key, if there is one. There is never more than one. */
  private async liveFor(tx: Tx, ctx: EngineContext, input: OpenFollowupInput) {
    const [row] = await tx
      .select()
      .from(followUp)
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.dedupeKey, this.dedupeKey(input)),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .limit(1);
    return row;
  }

  /** The date given, or the stage's own period counted from the day it opens. */
  private firstDueOn(ctx: EngineContext, input: OpenFollowupInput, now?: Date): IsoDate {
    if (input.dueOn) return input.dueOn;
    const rule = followupRuleFor(ctx.config, input.stage);
    return addDaysByBasis(this.today(ctx.config, now), rule.dueInDays, rule.basis, this.calendarOf(ctx.config));
  }

  private async insertNew(
    tx: Tx,
    ctx: EngineContext,
    input: OpenFollowupInput,
    today: IsoDate,
    dueOn: IsoDate,
    rung: { escalationLevel?: number; escalatedFromId?: string } = {},
  ): Promise<FollowupRow> {
    const rule = followupRuleFor(ctx.config, input.stage);
    const [row] = await tx
      .insert(followUp)
      .values({
        councilId: ctx.councilId,
        caseFileId: input.caseFileId ?? null,
        caseRespondentId: input.caseRespondentId ?? null,
        stage: input.stage,
        waitingOnKind: input.waitingOnKind,
        waitingOnPartyId: input.waitingOnPartyId ?? null,
        assigneeUserId: input.assigneeUserId ?? ctx.userId ?? null,
        title: input.title ?? rule.label,
        detail: input.detail ?? null,
        openedOn: today,
        dueOn,
        isStatutory: rule.isStatutory,
        status: 'open',
        escalationLevel: rung.escalationLevel ?? 0,
        escalatedFromId: rung.escalatedFromId ?? null,
        dedupeKey: this.dedupeKey(input),
        createdBy: ctx.userId ?? null,
      })
      .returning();

    return this.toRow(row!);
  }

  /**
   * Mark live follow-ups on a case as superseded — the case moved on, so the obligation
   * no longer applies. Distinct from `satisfy`: nobody did the thing, it stopped mattering.
   */
  async supersede(
    tx: Tx,
    ctx: EngineContext,
    args: {
      caseFileId: string;
      stages: readonly FollowupStage[];
      /** Only this dentist's rows - for a step about one dentist. Absent: the whole case. */
      caseRespondentId?: string;
    },
  ): Promise<number> {
    if (args.stages.length === 0) return 0;
    const rows = await tx
      .update(followUp)
      .set({ status: 'superseded' })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.caseFileId, args.caseFileId),
          inArray(followUp.stage, [...args.stages]),
          inArray(followUp.status, [...LIVE]),
          ...(args.caseRespondentId ? [eq(followUp.caseRespondentId, args.caseRespondentId)] : []),
        ),
      )
      .returning({ id: followUp.id });
    return rows.length;
  }

  /**
   * Retire the live follow-ups belonging to ONE respondent on a case.
   *
   * Without this, a dentist who replies is still chased every week while the case waits
   * on their co-respondent — which teaches the officer that the list lies, and a list
   * that lies stops being read.
   */
  async closeForRespondent(
    tx: Tx,
    ctx: EngineContext,
    args: {
      caseRespondentId: string;
      stages: readonly FollowupStage[];
      outcome: 'satisfied' | 'superseded';
      note?: string;
      /**
       * When the thing that closes them happened - the reply's own date, which may have been
       * typed in days later. Defaults to now. The Case history dates a closed reminder by
       * this, so it must agree with the step that closed it.
       */
      at?: Date;
    },
  ): Promise<number> {
    if (args.stages.length === 0) return 0;
    const rows = await tx
      .update(followUp)
      .set({
        status: args.outcome,
        satisfiedAt: args.outcome === 'satisfied' ? (args.at ?? new Date()) : null,
        satisfiedBy: args.outcome === 'satisfied' ? (ctx.userId ?? null) : null,
        resolutionNote: args.note ?? null,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.caseRespondentId, args.caseRespondentId),
          inArray(followUp.stage, [...args.stages]),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    return rows.length;
  }

  /**
   * The waiting party did the thing. Normally driven by an inbound contact event, which
   * is why the contact event id is recorded — "how do we know?" has an answer.
   *
   * Only while it is live (see ENDED_REFUSAL).
   */
  async satisfy(
    tx: Tx,
    ctx: EngineContext,
    args: { followUpId: string; contactEventId?: string | null; note?: string | null },
  ): Promise<void> {
    await this.refuseStatutory(tx, ctx, args.followUpId);
    if (!(await this.satisfyIfLive(tx, ctx, args))) throw new ConflictError(ENDED_REFUSAL);
  }

  /**
   * A statutory reminder - the RTI reply's legal deadline - is not the officer's to mark
   * done or drop. Done ended it with one click and no reason, taking an unanswered
   * application off Follow-ups, the Dashboard and the morning email, while the RTI page then
   * said "Nothing outstanding". It ends when the step that discharges it is recorded on the
   * RTI page: the reply's dispatch, a transfer, or the file's closure.
   */
  private async refuseStatutory(tx: Tx, ctx: EngineContext, followUpId: string): Promise<void> {
    const [row] = await tx
      .select({ isStatutory: followUp.isStatutory })
      .from(followUp)
      .where(and(eq(followUp.councilId, ctx.councilId), eq(followUp.id, followUpId)))
      .limit(1);
    if (row?.isStatutory) {
      throw new DomainError(
        'This is a legal deadline, so it cannot be marked done or dropped here. It ends when the ' +
          "reply's dispatch, a transfer or the file's closure is recorded on the RTI page.",
      );
    }
  }

  /**
   * satisfy() for the software's own callers - filing a reply from the tray, entering a
   * despatch number - which mark done the reminders they have just read as live. One that
   * ended a moment earlier (Done pressed in another tab, the case closed) is not done a
   * second time and is not an error: refusing would roll back the whole filing or despatch
   * entry it is part of, over a reminder that no longer needs anything. True when it was
   * live and is now done.
   */
  async satisfyIfLive(
    tx: Tx,
    ctx: EngineContext,
    args: { followUpId: string; contactEventId?: string | null; note?: string | null },
  ): Promise<boolean> {
    const rows = await tx
      .update(followUp)
      .set({
        status: 'satisfied',
        satisfiedAt: new Date(),
        satisfiedBy: ctx.userId ?? null,
        satisfiedByContactEventId: args.contactEventId ?? null,
        resolutionNote: args.note ?? null,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.id, args.followUpId),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    return rows.length > 0;
  }

  /**
   * Snooze sets `snoozed_until` and NEVER touches `due_on`, so a snoozed case that was
   * already late still counts as late. The Today screen shows "snoozed (2 - 1 overdue)"
   * permanently rather than letting the number quietly disappear.
   *
   * A statutory follow-up cannot be snoozed past its due date: missing the RTI thirty
   * days is a personal penalty on a named officer, not a scheduling preference.
   *
   * Only while it is live (see ENDED_REFUSAL): snoozing is the one button that would make
   * an ended reminder live again.
   */
  async snooze(
    tx: Tx,
    ctx: EngineContext,
    args: { followUpId: string; until: IsoDate },
  ): Promise<void> {
    const [row] = await tx
      .select()
      .from(followUp)
      .where(and(eq(followUp.councilId, ctx.councilId), eq(followUp.id, args.followUpId)))
      .limit(1);

    if (!row) throw new DomainError(`Follow-up ${args.followUpId} not found`);
    if (!(LIVE as readonly string[]).includes(row.status)) throw new ConflictError(ENDED_REFUSAL);
    if (row.isStatutory && isBefore(row.dueOn, args.until)) {
      throw new DomainError(
        `This is a statutory deadline (due ${row.dueOn}). It cannot be snoozed past its due date.`,
      );
    }

    // Live in the UPDATE too: a closure committed since the read above has stopped it.
    const rows = await tx
      .update(followUp)
      .set({
        status: 'snoozed',
        snoozedUntil: args.until,
        snoozeCount: sql`${followUp.snoozeCount} + 1`,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.id, args.followUpId),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    if (rows.length === 0) throw new ConflictError(ENDED_REFUSAL);
  }

  /**
   * Manual dismissal. The reason is mandatory — a follow-up cannot vanish silently. Only
   * while it is live (see ENDED_REFUSAL).
   */
  async dismiss(
    tx: Tx,
    ctx: EngineContext,
    args: { followUpId: string; reason: string },
  ): Promise<void> {
    if (!args.reason?.trim()) {
      throw new DomainError('Dismissing a follow-up requires a reason.');
    }
    await this.refuseStatutory(tx, ctx, args.followUpId);
    const rows = await tx
      .update(followUp)
      .set({
        status: 'cancelled',
        satisfiedAt: new Date(),
        satisfiedBy: ctx.userId ?? null,
        resolutionNote: args.reason,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.id, args.followUpId),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    if (rows.length === 0) throw new ConflictError(ENDED_REFUSAL);
  }

  /**
   * Stop chasing everything on a case, because the case should never have been opened.
   *
   * `cancelled`, the status a manual dismissal uses, with the same attribution: when, by
   * whom, and a note saying why - so the chase ladder on a cancelled case reads as "stopped
   * because the case was cancelled", not as obligations that silently evaporated.
   *
   * Every live row, whatever its stage. This is what keeps a cancelled case off the Today
   * screen and out of the daily tick: both only ever look at live rows, so once none are
   * left there is nothing for either to find.
   *
   * `at` is stamped on each row as satisfied_at and must be the SAME instant written to
   * case_file.deleted_at; `note` must be exactly what reopenAfterCancellation is later given.
   * The two together are how a restore finds these rows and no others.
   */
  async cancelForCase(
    tx: Tx,
    ctx: EngineContext,
    args: { caseFileId: string; note: string; at: Date },
  ): Promise<number> {
    const rows = await tx
      .update(followUp)
      .set({
        status: 'cancelled',
        satisfiedAt: args.at,
        satisfiedBy: ctx.userId ?? null,
        resolutionNote: args.note,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.caseFileId, args.caseFileId),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    return rows.length;
  }

  /**
   * Stop chasing everything on a case, because the case has been closed.
   *
   * A closed case is not followed up. Before this existed, closing a case retired only the
   * few stages its closing step named, so a dentist's reply chase, an "ex parte?" proposal
   * or a task the officer had set stayed live: it sat on Follow-ups, on the Dashboard and
   * in the morning email, and the nightly tick went on escalating it - to the point of
   * proposing ex parte against a named dentist on a finished case.
   *
   * Every live row, whatever its stage, as cancelForCase stops them. `superseded`, not
   * `cancelled`: nobody dismissed these, the case moved past them. Attributed as a
   * dismissal is - when, by whom, and a note saying why - so the Case history can say
   * "stopped because the case was closed" rather than leave the chase to evaporate.
   *
   * `at` is the closure's own time (the step's occurredAt), not the clock: a closure can be
   * backdated ("When did this happen?"), and the history dates a stopped reminder by this,
   * so it must agree with the step - the same reasoning as closeForRespondent's `at`.
   * So a closure typed in late can date a stop before the reminder it stops: the nightly
   * tick, not knowing the case was closed, chased again on 27 Apr, and the closure entered
   * since is dated 20 Apr. The history then reads "reminded three times, 2 Apr - 27 Apr;
   * stopped on 20 Apr", which is what happened - chased after the case had closed, because
   * nobody had recorded the closure yet - and is how a backdated reply already reads
   * through closeForRespondent. Not GREATEST(at, created_at): created_at is when a row was
   * typed in, so on a case entered from the paper register every stop would be dated the
   * day of typing, months after the closure the history prints.
   *
   * Nothing brings these back. REOPEN is for a disputed order or a rehearing, not an undo,
   * and it opens `no_next_step` so the officer schedules what comes next;
   * reopenAfterCancellation looks only for rows a cancellation stopped; and done, snooze
   * and drop refuse a reminder that has ended (ENDED_REFUSAL).
   */
  async stopForClosedCase(
    tx: Tx,
    ctx: EngineContext,
    args: { caseFileId: string; at: Date },
  ): Promise<number> {
    const rows = await tx
      .update(followUp)
      .set({
        status: 'superseded',
        satisfiedAt: args.at,
        satisfiedBy: ctx.userId ?? null,
        resolutionNote: CLOSURE_NOTE,
      })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.caseFileId, args.caseFileId),
          inArray(followUp.status, [...LIVE]),
        ),
      )
      .returning({ id: followUp.id });
    return rows.length;
  }

  /**
   * The nightly repair: stop every follow-up still live on a closed case of this council.
   *
   * Closing a case stops its follow-ups in the same transaction (stopForClosedCase), but
   * cases closed before that rule existed kept theirs, and they are in the register now.
   * This finds them, and anything else that ever lands on a closed case, the way the
   * no-next-step sweep notices silence: an invariant enforced every night rather than a
   * one-off migration that would fix today's rows and none of tomorrow's.
   *
   * Same status and note as a closure, so the history reads them the same way. Dated
   * `now`, because that is when they really stopped - the closure itself, possibly months
   * ago, did not stop them - and attributed to nobody, because the system did it.
   *
   * "Closed" is the state or a closing date, as respondent.service reads it. Idempotent:
   * it only touches live rows, and leaves none. RTI rows have no case (case_file_id is
   * null), so the join never reaches them: a statutory clock does not stop because a case
   * it mentions was closed. Rows already ended are not live, so not touched.
   */
  async stopOnClosedCases(tx: Tx, ctx: EngineContext, now?: Date): Promise<number> {
    const stopped = await tx.execute<{ id: string }>(sql`
      UPDATE follow_up f
      SET status = 'superseded',
          satisfied_at = ${now ?? new Date()}::timestamptz,
          satisfied_by = NULL,
          resolution_note = ${CLOSURE_NOTE}
      WHERE f.council_id = ${ctx.councilId}::uuid
        AND f.status IN ('open','snoozed')
        AND EXISTS (
          SELECT 1 FROM case_file c
          WHERE c.council_id = ${ctx.councilId}::uuid
            AND c.id = f.case_file_id
            AND (c.state = 'closed' OR c.closed_at IS NOT NULL)
        )
      RETURNING f.id
    `);
    return stopped.rows.length;
  }

  /**
   * Put back the chase a cancellation stopped, when the cancellation is undone.
   *
   * Restoring a case is a safety net - the officer asked that taking a case off the lists
   * never be one careless click - and a net that brings the case back with nothing
   * scheduled on it is only half a net. So each row cancelled BY THAT cancellation comes
   * back as a NEW row, as escalation does: the cancelled row stays cancelled, so the record
   * still shows the chase was stopped and when.
   *
   * "By that cancellation" is the exact satisfied_at cancelForCase stamped (the case's
   * deleted_at) AND the exact note it wrote. The timestamp alone is not enough, and a test
   * found out why: a reminder dismissed by hand just before the case was cancelled can carry
   * the very same millisecond (Date has only millisecond resolution, and on Windows its
   * clock can move more coarsely still) - and it came back to life on restore. A
   * dismissal's note is the officer's own words, never this one, so the pair picks out the
   * cancellation's rows and nothing else.
   *
   * The due date is the ORIGINAL one. A case that sat cancelled for a fortnight by mistake
   * was genuinely not chased for a fortnight, and a restored reminder that is now overdue
   * says so - the same principle that stops a snooze from moving due_on. A row that was
   * snoozed comes back snoozed until the same day, for the same reason.
   *
   * `no_next_step` flags are not brought back: they are the sweep's judgement, and the
   * sweep runs straight after this, flagging the case again if nothing else is live and
   * leaving it alone if something is. Anything whose dedupe key is already live again is
   * skipped rather than duplicated (ON CONFLICT against follow_up_dedupe_uq).
   *
   * Nothing comes back onto a closed case. A closed case is not followed up, and a closed
   * case can be cancelled and then restored: whatever the cancellation found live on it -
   * a reminder left behind by a closure made before closing stopped everything - stays
   * stopped, rather than returning to Follow-ups on a finished case.
   */
  async reopenAfterCancellation(
    tx: Tx,
    ctx: EngineContext,
    args: { caseFileId: string; cancelledAt: Date; note: string },
    now?: Date,
  ): Promise<number> {
    const today = this.today(ctx.config, now);
    const reopened = await tx.execute<{ id: string }>(sql`
      INSERT INTO follow_up (
        council_id, case_file_id, case_respondent_id, rti_request_id, stage,
        waiting_on_kind, waiting_on_party_id, assignee_user_id, title, detail,
        opened_on, due_on, is_statutory, status, escalation_level,
        snoozed_until, snooze_count, dedupe_key, created_by
      )
      SELECT f.council_id, f.case_file_id, f.case_respondent_id, f.rti_request_id, f.stage,
             f.waiting_on_kind, f.waiting_on_party_id, f.assignee_user_id, f.title, f.detail,
             ${today}::date, f.due_on, f.is_statutory,
             CASE WHEN f.snoozed_until > ${today}::date
                  THEN 'snoozed'::followup_status ELSE 'open'::followup_status END,
             f.escalation_level,
             CASE WHEN f.snoozed_until > ${today}::date THEN f.snoozed_until END,
             f.snooze_count, f.dedupe_key, ${ctx.userId ?? null}::uuid
      FROM follow_up f
      WHERE f.council_id = ${ctx.councilId}::uuid
        AND f.case_file_id = ${args.caseFileId}::uuid
        AND f.status = 'cancelled'
        AND f.satisfied_at = ${args.cancelledAt}::timestamptz
        AND f.resolution_note = ${args.note}
        AND f.stage <> 'no_next_step'
        AND NOT EXISTS (
          SELECT 1 FROM case_file c
          WHERE c.council_id = ${ctx.councilId}::uuid
            AND c.id = f.case_file_id
            AND (c.state = 'closed' OR c.closed_at IS NOT NULL)
        )
      ON CONFLICT DO NOTHING
      RETURNING id
    `);
    return reopened.rows.length;
  }

  /**
   * The daily tick.
   *
   * Wakes snoozed rows whose snooze has expired, then escalates anything overdue. It
   * creates rows and nothing else: no state transition, no notice counter, no closure.
   *
   * It never escalates or proposes anything on a case that is closed or cancelled. Nothing
   * should be live on one - closing and cancelling both stop the chase, and the nightly job
   * stops what older closures left (stopOnClosedCases, run before this) - but the end of
   * this ladder is an ex parte proposal against a named dentist, so it does not rest on
   * "should".
   */
  async tick(
    tx: Tx,
    ctx: EngineContext,
    now?: Date,
  ): Promise<{ woken: number; escalated: number; proposals: number }> {
    const today = this.today(ctx.config, now);
    const cal = this.calendarOf(ctx.config);

    // 1. Snoozes that have run out come back into the queue.
    const woken = await tx
      .update(followUp)
      .set({ status: 'open', snoozedUntil: null })
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.status, 'snoozed'),
          sql`${followUp.snoozedUntil} <= ${today}::date`,
        ),
      )
      .returning({ id: followUp.id });

    // 2. Overdue and open. Snoozed rows are left alone until they wake.
    const overdue = await tx
      .select()
      .from(followUp)
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.status, 'open'),
          sql`${followUp.dueOn} < ${today}::date`,
          // Never on a case cancelled as opened in error, nor on a closed one (the state or
          // a closing date, as "closed" is read everywhere). There should be nothing live on
          // either - cancel() and a closing step stop it all, the case row lock keeps a
          // write racing them from opening more after (see case-guard), and the nightly job
          // stops what closures made before that rule left behind - but this is the step
          // that ends in an ex parte proposal against a named dentist, on a case no list
          // shows, so it does not rest on "should".
          //
          // Nor on a case on hold. Holding a case takes it off Follow-ups, the Dashboard and
          // the morning email, and the case page says its deadlines are suspended - yet this
          // went on escalating it every night, rung after rung, to an ex parte proposal
          // raised while the matter was before a court, which nobody saw until it was
          // resumed. Resuming moves each due date on by the days held (shiftForHold).
          sql`NOT EXISTS (
            SELECT 1 FROM case_file c
            WHERE c.id = ${followUp.caseFileId}
              AND (c.deleted_at IS NOT NULL OR c.state = 'closed' OR c.closed_at IS NOT NULL
                   OR c.on_hold)
          )`,
        ),
      );

    let escalated = 0;
    let proposals = 0;

    for (const row of overdue) {
      const rule = followupRuleFor(ctx.config, row.stage);

      // A proposal is already the end of the line; it waits for the officer, not a timer.
      if (rule.maxEscalations === 0) continue;

      // One grace gap after the row fell due, so a party who is a day late is not
      // chased the next morning, and a reply sitting unlogged in the mailbox has time
      // to be filed.
      //
      // The rule is uniform across levels because an escalated row is created due
      // TODAY (see below). Setting the escalated row's due date a gap into the future
      // and then waiting another gap here would silently run the ladder at half speed:
      // three notices would take twelve weeks instead of six.
      const nextEscalationDue = addDaysByBasis(row.dueOn, rule.escalationGapDays, rule.basis, cal);
      if (isBefore(today, nextEscalationDue)) continue;

      if (row.escalationLevel >= rule.maxEscalations) {
        // The ladder is exhausted. The engine stops and hands the case to a person.
        if (rule.terminalAction === 'none') continue;

        const stage: FollowupStage =
          rule.terminalAction === 'propose_ex_parte' ? 'propose_ex_parte' : 'propose_closure';

        // Named, with the dentist's party carried: two dentists' proposals on one case were
        // two identical cards, with neither the name nor the phone number to tell them apart.
        const who = row.waitingOnPartyId
          ? (
              await tx
                .select({ name: party.fullName })
                .from(party)
                .where(and(eq(party.councilId, ctx.councilId), eq(party.id, row.waitingOnPartyId)))
                .limit(1)
            )[0]?.name
          : undefined;
        const proposal = await this.open(
          tx,
          ctx,
          {
            stage,
            caseFileId: row.caseFileId,
            caseRespondentId: row.caseRespondentId,
            // A proposal is a decision for the officer, so the case now waits on us.
            waitingOnKind: 'council_officer',
            waitingOnPartyId: row.waitingOnPartyId,
            ...(who && stage === 'propose_ex_parte'
              ? { title: `Decide whether to proceed ex parte against ${who}` }
              : {}),
            detail:
              `Opened automatically after ${row.escalationLevel + 1} reminders on ` +
              `"${withoutNoReply(row.title)}" with no reply logged. The software has not decided anything.`,
          },
          now,
        );

        // Retire the exhausted rung and link it to the proposal that replaced it, so the
        // ladder reads notice 1 -> 2 -> 3 -> proposal. Without this the row stays open and
        // overdue forever, and every subsequent tick reconsiders it: harmless in the
        // database because open() is idempotent, but it reports a fresh proposal every
        // single day and buries the real ones.
        await tx
          .update(followUp)
          .set({ status: 'escalated' })
          .where(eq(followUp.id, row.id));

        // Count the proposal only the first time, when it is genuinely new.
        if (proposal.id !== row.id) proposals++;
        continue;
      }

      // 3. Escalate: mark the old row escalated, insert a new one linked to it.
      await tx
        .update(followUp)
        .set({ status: 'escalated' })
        .where(eq(followUp.id, row.id));

      await tx.insert(followUp).values({
        councilId: ctx.councilId,
        caseFileId: row.caseFileId,
        caseRespondentId: row.caseRespondentId,
        // Carried, or an escalated RTI reminder would lose the application it belongs to
        // and appear on the Today screen attached to nothing at all.
        rtiRequestId: row.rtiRequestId,
        stage: row.stage,
        waitingOnKind: row.waitingOnKind,
        waitingOnPartyId: row.waitingOnPartyId,
        assigneeUserId: row.assigneeUserId,
        // Never "did not respond" — in Phase 1 the officer logs inbound mail by hand, so
        // the software genuinely cannot tell silence from an unlogged reply.
        title: escalatedTitle(row.title, row.waitingOnKind),
        detail: row.detail,
        openedOn: today,
        // Due today: this reminder is owed now. The gap to the next one is applied by
        // the escalation check above, once, rather than here and there.
        dueOn: today,
        isStatutory: row.isStatutory,
        status: 'open',
        escalationLevel: row.escalationLevel + 1,
        escalatedFromId: row.id,
        dedupeKey: row.dedupeKey,
        createdBy: null,
      });
      escalated++;
    }

    return { woken: woken.length, escalated, proposals };
  }

  /**
   * On resuming a held case: every live reminder on it falls due later by the days it spent
   * held, so the time it had left when the hold began is the time it has now.
   *
   * Counted from the later of the day the hold began and the day the reminder opened - one
   * opened during the hold has only lost the days since it opened - to the day of resuming,
   * in the council's calendar. A statutory reminder is left alone: a hold on the case does
   * not stop the law's clock.
   */
  async shiftForHold(
    tx: Tx,
    ctx: EngineContext,
    args: { caseFileId: string; heldSince: Date; resumedAt: Date },
  ): Promise<number> {
    const heldOn = this.today(ctx.config, args.heldSince);
    const resumedOn = this.today(ctx.config, args.resumedAt);
    const rows = await tx.execute<{ id: string }>(sql`
      UPDATE follow_up
      SET due_on = due_on + (${resumedOn}::date - GREATEST(${heldOn}::date, opened_on))
      WHERE council_id = ${ctx.councilId}::uuid
        AND case_file_id = ${args.caseFileId}::uuid
        AND status IN ('open', 'snoozed')
        AND is_statutory = false
        AND ${resumedOn}::date > GREATEST(${heldOn}::date, opened_on)
      RETURNING id
    `);
    return rows.rows.length;
  }

  /**
   * The invariant sweep: any open case with no live follow-up gets a `no_next_step` flag,
   * and any case that has since acquired one has the flag cleared.
   *
   * This is the difference between a reminder system and a system that notices silence.
   */
  async sweepNoNextStep(tx: Tx, ctx: EngineContext, now?: Date): Promise<{ flagged: number; cleared: number }> {
    const today = this.today(ctx.config, now);

    const flagged = await tx.execute<{ id: string }>(sql`
      INSERT INTO follow_up (
        council_id, case_file_id, stage, waiting_on_kind, title, detail,
        opened_on, due_on, status, escalation_level, dedupe_key
      )
      SELECT c.council_id, c.id, 'no_next_step', 'council_officer',
             'This case has no next step scheduled',
             'Quiet since ' || to_char(c.waiting_since, 'DD Mon YYYY') ||
             '. Schedule something, transition the case, or close it.',
             ${today}::date, ${today}::date, 'open', 0,
             'no_next_step:' || c.id::text || ':-:'
      FROM case_file c
      WHERE c.council_id = ${ctx.councilId}::uuid
        -- Closed as stopOnClosedCases reads it, the state or a closing date: a flag raised
        -- here on a case that one stops would be stopped and raised again every night.
        AND c.state <> 'closed'
        AND c.closed_at IS NULL
        AND c.on_hold = false
        -- Cancelled as opened in error: nothing is SUPPOSED to be scheduled on it, and
        -- flagging it every night would put a case that does not exist at the top of Today.
        AND c.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM follow_up f
          WHERE f.case_file_id = c.id
            AND f.status IN ('open','snoozed')
        )
      ON CONFLICT DO NOTHING
      RETURNING id
    `);

    // A case that has since acquired a real next step no longer needs the flag.
    const cleared = await tx.execute<{ id: string }>(sql`
      UPDATE follow_up f
      SET status = 'superseded'
      WHERE f.council_id = ${ctx.councilId}::uuid
        AND f.stage = 'no_next_step'
        AND f.status IN ('open','snoozed')
        AND EXISTS (
          SELECT 1 FROM follow_up other
          WHERE other.case_file_id = f.case_file_id
            AND other.stage <> 'no_next_step'
            AND other.status IN ('open','snoozed')
        )
      RETURNING f.id
    `);

    return { flagged: flagged.rows.length, cleared: cleared.rows.length };
  }

  async liveForCase(tx: Tx, ctx: EngineContext, caseFileId: string): Promise<FollowupRow[]> {
    const rows = await tx
      .select()
      .from(followUp)
      .where(
        and(
          eq(followUp.councilId, ctx.councilId),
          eq(followUp.caseFileId, caseFileId),
          inArray(followUp.status, [...LIVE]),
        ),
      );
    return rows.map((r) => this.toRow(r));
  }

  /**
   * Every follow-up a case has ever had, live or not, for its history: what was chased,
   * how often, and how each chase ended. liveForCase is what is owed now; this is what was
   * owed, and the two answer different questions.
   */
  async allForCase(tx: Tx, ctx: EngineContext, caseFileId: string) {
    const rows = await tx
      .select()
      .from(followUp)
      .where(and(eq(followUp.councilId, ctx.councilId), eq(followUp.caseFileId, caseFileId)))
      .orderBy(followUp.openedOn, followUp.createdAt, followUp.id);
    return rows.map((r) => ({
      id: r.id,
      stage: r.stage,
      status: r.status,
      title: r.title,
      openedOn: r.openedOn,
      dueOn: r.dueOn,
      escalationLevel: r.escalationLevel,
      escalatedFromId: r.escalatedFromId,
      snoozedUntil: r.snoozedUntil,
      satisfiedAt: r.satisfiedAt ? r.satisfiedAt.toISOString() : null,
      resolutionNote: r.resolutionNote,
      caseRespondentId: r.caseRespondentId,
    }));
  }

  private toRow(r: typeof followUp.$inferSelect): FollowupRow {
    return {
      id: r.id,
      stage: r.stage,
      status: r.status,
      dueOn: r.dueOn,
      escalationLevel: r.escalationLevel,
      snoozedUntil: r.snoozedUntil,
      caseFileId: r.caseFileId,
      caseRespondentId: r.caseRespondentId,
      title: r.title,
    };
  }
}

export { daysOverdue, isNull };

/** What an escalated reminder adds to its title, when somebody outside is being chased. */
const NO_REPLY = ' - no reply logged, check the mailbox';

/**
 * The title of the next rung. Said once, not once per rung - it was appended to the title it
 * already carried, so a third rung read "... check the mailbox - no reply logged, check the
 * mailbox - no reply logged, check the mailbox" - and only where a reply is awaited: the
 * officer's own tasks ("Dispatch the decision letters", "prepare the RTI reply") wait for
 * nobody's mail.
 */
export function escalatedTitle(title: string, waitingOnKind: string): string {
  if (waitingOnKind === 'council_officer') return title;
  return title.endsWith(NO_REPLY) ? title : `${title}${NO_REPLY}`;
}

function withoutNoReply(title: string): string {
  return title.endsWith(NO_REPLY) ? title.slice(0, -NO_REPLY.length) : title;
}
