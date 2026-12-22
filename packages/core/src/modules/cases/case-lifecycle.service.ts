import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import { caseFile, caseMilestone, caseRespondent, caseStateHistory, respondentNotice } from '@ksdc/db';
import type {
  CaseEvent,
  CaseState,
  ClosureReason,
  DateSource,
  FollowupStage,
  Milestone,
  ServiceMode,
  WaitingOn,
} from '@ksdc/contracts';
import {
  availableEvents,
  formatDay,
  resolveTarget,
  respondentRefusal,
  transitionFor,
  waitingOnFor,
} from '@ksdc/contracts';
import type { EngineContext, FollowupService } from '../followups/followup.service.js';
import { ConflictError, DomainError, NotFoundError } from '../../common/domain-error.js';
import { CaseCancelledError } from './case-guard.js';
import { refileMailFromTray, returnMailToTray } from '../mail/cancelled-case.js';
import { todayIn } from '../../common/working-days.js';

/**
 * Applies case transitions.
 *
 * Every transition happens in ONE transaction and does five things together: writes the
 * state history, writes the milestones, supersedes the follow-ups the old state owned,
 * opens the ones the new state owns, and moves the case. The audit trigger appends to the
 * chain underneath. Either all of it lands or none of it does — a case cannot end up in a
 * state nobody is chasing.
 *
 * Closing is the one move that stops the whole chase, not just the stages its rule names:
 * whichever step closes the case, every follow-up still live on it is stopped in the same
 * transaction (FollowupService.stopForClosedCase), because a closed case is not followed
 * up. That is done here, once, on the move into `closed`, so a closing step added later
 * cannot forget it - and again on the move out, so a reopened case never carries back a
 * chase that an older closure left live.
 */

export class TransitionNotAllowedError extends ConflictError {
  constructor(
    readonly from: CaseState,
    readonly event: CaseEvent,
  ) {
    super(
      `A case in "${from}" cannot take the event ${event}. ` +
        `Available: ${availableEvents(from).map((t) => t.event).join(', ') || 'none'}.`,
    );
    this.name = 'TransitionNotAllowedError';
  }
}

export interface ApplyEventInput {
  caseFileId: string;
  event: CaseEvent;
  reason?: string | null;
  /** Required for respondent-scoped events. */
  caseRespondentId?: string | null;
  closureReason?: ClosureReason;
  /** Backfilled cases record where the date came from. Defaults to `recorded`. */
  dateSource?: DateSource;
  occurredAt?: Date;
  /** For ISSUE_RESPONDENT_NOTICE — the officer has confirmed this letter went out. */
  notice?: {
    serviceMode: ServiceMode;
    sentAt: Date;
    correspondenceId?: string | null;
    serviceProofDocumentId?: string | null;
  };
}

/**
 * Short enough to type in a hurry, long enough that "x" or "." is not a reason. A bare
 * "Test" is refused on purpose: "Test entry" is a few keystrokes more and reads as an
 * explanation in a register that a stranger may one day be reading line by line.
 */
export const CANCEL_REASON_MIN_LENGTH = 5;

/**
 * What a cancellation and a restoration write into case_state_history.
 *
 * Neither is a CaseEvent, because neither is a transition: the state does not move, which
 * is what lets a restore put the case back exactly where it stood. They are written to the
 * history anyway - from_state equal to to_state, as a hold toggle already is - because the
 * history is where the case page reads "what happened to this case", and a case that was
 * cancelled and then restored must not look as if neither had happened. The audit chain
 * has it regardless; the officer does not read the audit chain.
 */
export const CANCEL_EVENT = 'CANCEL_OPENED_IN_ERROR';
export const RESTORE_EVENT = 'RESTORE_CANCELLED_CASE';

/**
 * The note on every follow-up a cancellation stops. One function, because restore() finds
 * those follow-ups again by this exact text (see FollowupService.reopenAfterCancellation),
 * and two copies of a string that must match are two copies that will one day differ.
 */
function cancellationNote(reason: string): string {
  return `${CANCELLATION_NOTE_PREFIX}${reason}`;
}

/**
 * How that note begins. The case history reads it to tell a reminder stopped by a
 * cancellation from one the officer dismissed: both are `cancelled` with a satisfied_at,
 * and only the note says which (modules/cases/case-history.ts).
 */
export const CANCELLATION_NOTE_PREFIX = 'Case cancelled as opened in error: ';

export interface CancelResult {
  caseFileId: string;
  caseNumber: string;
  cancelledAt: Date;
  /** Live follow-ups on the case that were stopped with it. */
  followupsCancelled: number;
  /** Messages that were filed on the case and are back in the tray. See mail/cancelled-case. */
  mailReturnedToTray: number;
}

export interface RestoreResult {
  caseFileId: string;
  caseNumber: string;
  /** Follow-ups the cancellation had stopped, brought back as new rows. */
  followupsReopened: number;
  /** Messages the cancellation sent back to the tray that were still there, filed again. */
  mailRefiled: number;
}

export interface ApplyEventResult {
  from: CaseState;
  to: CaseState;
  waitingOn: WaitingOn;
  milestones: Milestone[];
  followupsOpened: FollowupStage[];
  /**
   * Live follow-ups this step retired: the stages its rule supersedes, and, when it closed
   * or reopened the case, every other one still live on it (all are `superseded`).
   */
  followupsSuperseded: number;
  /** True when the engine also raised ALL_RESPONDENTS_RESOLVED in the same transaction. */
  cascaded: boolean;
}

export class CaseLifecycleService {
  constructor(private readonly followups: FollowupService) {}

  async apply(tx: Tx, ctx: EngineContext, input: ApplyEventInput): Promise<ApplyEventResult> {
    const rule = transitionFor(input.event);
    if (rule.from === 'CREATE') {
      throw new Error(`${input.event} creates a case; use CaseIntakeService instead.`);
    }

    // Locked, for the reason assertCaseLive locks (see case-guard): the liveness check below
    // must still be true when the UPDATEs further down land. Without the lock, a cancel that
    // commits in between is not seen, and this transition opens its follow-ups on a case
    // cancel() has just finished stopping. With it, that cancel waits for this transaction
    // and then stops what it opened too.
    const [current] = await tx
      .select()
      .from(caseFile)
      .where(and(eq(caseFile.councilId, ctx.councilId), eq(caseFile.id, input.caseFileId)))
      .limit(1)
      .for('update');
    if (!current) throw new DomainError(`Case ${input.caseFileId} not found`);
    // Before the state check, so the officer is told the case was cancelled rather than
    // that its state does not allow the event - the state is where it was frozen, and
    // "cannot take this event" would send them looking for the wrong fix. See case-guard.
    if (current.deletedAt) throw new CaseCancelledError(current.caseNumber, current.deletionReason);

    if (!rule.from.includes(current.state)) {
      throw new TransitionNotAllowedError(current.state, input.event);
    }
    if (rule.phase > ctx.config.buildPhase) {
      throw new DomainError(
        `${input.event} arrives in Phase ${rule.phase}; this council is on Phase ${ctx.config.buildPhase}.`,
      );
    }
    if (rule.requiresReason && !input.reason?.trim()) {
      throw new DomainError(`${input.event} requires a reason. It becomes part of the record.`);
    }
    // Hold is a flag beside the state, so the table cannot refuse these by state. A second
    // "Put on hold" overwrote the first one's reason and date; a "Resume" on a case never
    // held wrote "hold lifted" into its history.
    if (input.event === 'PUT_ON_HOLD' && current.onHold) {
      throw new DomainError('This case is already on hold. Resume it first if the reason has changed.');
    }
    if (input.event === 'RESUME' && !current.onHold) {
      throw new DomainError('This case is not on hold, so there is nothing to resume.');
    }
    // ISSUE_RESPONDENT_NOTICE is scoped to the CASE, because issuing a notice moves the
    // whole case to awaiting_respondent_reply. But a notice is still served on a person,
    // and applyRespondentEffects silently returns when there is nobody to serve it on - so
    // without this line the transition landed, a `respondent_notice_despatched` milestone
    // was written against no respondent, and no respondent_notice row and no notice_count
    // increment happened at all. The register then said a notice had gone out to a dentist
    // it could not name, and notice_count - the number an ex parte finding against a named
    // dentist rests on - stayed at zero. Refusing is the only safe answer.
    const needsRespondent = rule.scope === 'respondent' || input.event === 'ISSUE_RESPONDENT_NOTICE';
    if (needsRespondent && !input.caseRespondentId) {
      throw new DomainError(
        `${input.event} is served on one respondent, so it needs to say which. ` +
          'Pick the dentist this notice went to.',
      );
    }

    const occurredAt = input.occurredAt ?? new Date();
    const dateSource: DateSource = input.dateSource ?? 'recorded';
    // Only a date that was given: "now" is never before the case arrived.
    if (input.occurredAt) await this.assertNotBeforeReceipt(tx, ctx, current.id, input.occurredAt, current.createdAt);
    const target = resolveTarget(rule, current.state);

    // ── Respondent-scoped side effects ──────────────────────────────────────
    if (input.event === 'ISSUE_RESPONDENT_NOTICE' || rule.scope === 'respondent') {
      await this.applyRespondentEffects(tx, ctx, input, occurredAt);
    }

    // ── Hold toggle ─────────────────────────────────────────────────────────
    // The reminders were paused for the hold (the nightly job does not escalate a held
    // case), so each one falls due later by the days it spent held - what "deadlines are
    // suspended" promised and nothing used to do. Otherwise a case resumed after two months
    // came back with every reminder two months late at once.
    if (input.event === 'RESUME') {
      await this.followups.shiftForHold(tx, ctx, {
        caseFileId: input.caseFileId,
        heldSince: current.heldSince ?? occurredAt,
        resumedAt: occurredAt,
      });
    }
    if (rule.scope === 'hold') {
      await tx
        .update(caseFile)
        .set(
          input.event === 'PUT_ON_HOLD'
            ? { onHold: true, holdReason: input.reason!, heldSince: occurredAt, updatedAt: new Date() }
            : { onHold: false, holdReason: null, heldSince: null, updatedAt: new Date() },
        )
        .where(eq(caseFile.id, input.caseFileId));
    }

    // ── Milestones ──────────────────────────────────────────────────────────
    const milestones: Milestone[] = [...(rule.milestones ?? [])];
    for (const milestone of milestones) {
      await tx.insert(caseMilestone).values({
        councilId: ctx.councilId,
        caseFileId: input.caseFileId,
        milestone,
        occurredAt,
        dateSource,
        caseRespondentId: input.caseRespondentId ?? null,
        recordedBy: ctx.userId ?? null,
        note: input.reason ?? null,
      });
    }

    // ── Follow-ups ──────────────────────────────────────────────────────────
    let superseded = await this.followups.supersede(tx, ctx, {
      caseFileId: input.caseFileId,
      stages: rule.supersedes ?? [],
      // A step about one dentist retires only that dentist's reminders. Case-wide, declaring
      // Dr A ex parte also stopped Dr B's "decide: ex parte?" - and Dr B's chase had already
      // ended when that proposal was raised, so nothing was left waiting on Dr B at all.
      ...(rule.scope === 'respondent' && input.caseRespondentId
        ? { caseRespondentId: input.caseRespondentId }
        : {}),
    });

    // Closing stops everything still live, whatever its stage - a dentist's reply chase, an
    // "ex parte?" proposal, a task the officer set - after the rule's own list above. Keyed
    // on the move into `closed`, not on the four closing events, so a closing step added
    // later gets it without anyone remembering to. Dated by the step: a closure typed in
    // for last month stops its reminders last month, as the Case history will print it.
    if (target === 'closed' && current.state !== 'closed') {
      superseded += await this.followups.stopForClosedCase(tx, ctx, {
        caseFileId: input.caseFileId,
        at: occurredAt,
      });
    }
    // And on the move out of `closed`, before the new state opens anything: a case closed
    // before closing stopped everything can still carry its old chase, until the nightly
    // job (stopOnClosedCases) reaches it. Reopened first, that chase would come back onto
    // Follow-ups and be escalated again, and the sweep below would clear REOPEN's own
    // "no next step" because something was live. Stopped now, so reopening always starts
    // from the next step the officer schedules - dated now, as the nightly job dates them,
    // because that is when they really stopped.
    if (current.state === 'closed' && target !== 'closed') {
      superseded += await this.followups.stopForClosedCase(tx, ctx, {
        caseFileId: input.caseFileId,
        at: new Date(),
      });
    }

    // "Which doctor has not replied?" is one of the four questions the dashboard exists
    // to answer, so a respondent-scoped follow-up carries the dentist's party id and
    // their name. Two identical rows on a chain-clinic case are useless.
    let respondentPartyId: string | null = null;
    let respondentName: string | null = null;
    // Counted after applyRespondentEffects, so a notice recorded by this step is in it.
    let noticesSent = 0;
    if (input.caseRespondentId) {
      const named = await tx.execute<{ party_id: string; full_name: string; notice_count: number }>(sql`
        SELECT p.id AS party_id, p.full_name, cr.notice_count
        FROM case_respondent cr
        JOIN case_party cp ON cp.id = cr.case_party_id
        JOIN party p ON p.id = cp.party_id
        WHERE cr.id = ${input.caseRespondentId}::uuid
      `);
      respondentPartyId = named.rows[0]?.party_id ?? null;
      respondentName = named.rows[0]?.full_name ?? null;
      noticesSent = Number(named.rows[0]?.notice_count ?? 0);
    }

    const opened: FollowupStage[] = [];
    for (const stage of rule.opens ?? []) {
      // A follow-up opened by a transition waits on whoever the new state waits on, and
      // its clock runs from when the transition HAPPENED, not from when it was typed in.
      // Backfilling a case that has been sitting since August must produce a follow-up
      // that is honestly overdue today — not a fresh deadline that hides the delay.
      const chase = {
        stage,
        caseFileId: input.caseFileId,
        caseRespondentId: input.caseRespondentId ?? null,
        waitingOnKind: waitingOnFor(target),
        waitingOnPartyId: respondentPartyId,
        ...(respondentName ? { title: `${respondentName} to send an explanation` } : {}),
      };
      // A second or third notice to the same dentist restarts their chase from its own date.
      if (input.event === 'ISSUE_RESPONDENT_NOTICE') {
        await this.followups.openForNotice(tx, ctx, chase, noticesSent, occurredAt);
      } else {
        await this.followups.open(tx, ctx, chase, occurredAt);
      }
      opened.push(stage);
    }

    // ── History and the move itself ─────────────────────────────────────────
    await tx.insert(caseStateHistory).values({
      councilId: ctx.councilId,
      caseFileId: input.caseFileId,
      fromState: current.state,
      toState: target,
      event: input.event,
      reason: input.reason ?? null,
      actorUserId: ctx.userId ?? null,
      isSystem: rule.system ?? false,
      occurredAt,
      // The officer's answer to "How do you know?". A step that writes milestones keeps it
      // there too; for a hold, a resume or a drop this row is the only place it is kept
      // (migration 0024), and the Case history prints its mark from here.
      dateSource,
    });

    if (target !== current.state) {
      const patch: Record<string, unknown> = {
        state: target,
        // The clock for "days waiting" restarts whenever the case changes hands.
        waitingSince: occurredAt,
        updatedAt: new Date(),
      };
      if (target === 'closed') {
        patch.closedAt = occurredAt;
        patch.closureReason = this.closureReasonFor(input);
        patch.closureNote = input.reason ?? null;
        // A closed case is not on hold: closing ends that too. Left set, a case closed while
        // held came back on reopening still flagged as held - off Follow-ups, the Dashboard
        // and the morning email, its "no next step" seen by nobody - and Resume cannot be
        // pressed on a closed case to clear it first. The hold stays in the history.
        patch.onHold = false;
        patch.holdReason = null;
        patch.heldSince = null;
      }
      if (current.state === 'closed' && target !== 'closed') {
        patch.closedAt = null;
        patch.closureReason = null;
      }
      if (input.event === 'DOCUMENTS_RECEIVED' || input.event === 'MARK_COMPLETE_ON_ARRIVAL') {
        // Every downstream deadline runs from here, not from receipt.
        patch.documentsCompleteAt = occurredAt;
      }
      await tx.update(caseFile).set(patch).where(eq(caseFile.id, input.caseFileId));
    }

    // ── Cascade: has the last respondent been settled? ──────────────────────
    let cascaded = false;
    if (rule.scope === 'respondent' && target === 'awaiting_respondent_reply') {
      cascaded = await this.maybeResolveAllRespondents(tx, ctx, input.caseFileId, occurredAt, dateSource);
    }

    // Whatever happened, the case must not be left with nothing scheduled. Swept as of
    // TODAY, not as of the step's own date: the sweep runs over the whole council, and a
    // step typed in from the paper register for last March would otherwise flag other
    // cases as having had no next step since last March - a "no next step" opened on a day
    // nobody looked, on cases this step never touched.
    await this.followups.sweepNoNextStep(tx, ctx);

    const finalState = cascaded ? 'ready_for_committee' : target;
    return {
      from: current.state,
      to: finalState,
      waitingOn: waitingOnFor(finalState),
      milestones,
      followupsOpened: opened,
      followupsSuperseded: superseded,
      cascaded,
    };
  }

  /**
   * The notice counter moves here and nowhere else, and only because the officer
   * confirmed a letter actually went out. No timer touches it: a timer-driven count would
   * become the legal basis for an ex parte finding against a named dentist, on a system
   * whose whole premise is that things get forgotten.
   */
  private async applyRespondentEffects(
    tx: Tx,
    ctx: EngineContext,
    input: ApplyEventInput,
    occurredAt: Date,
  ): Promise<void> {
    const respondentId = input.caseRespondentId;
    if (!respondentId) return;

    const [respondent] = await tx
      .select()
      .from(caseRespondent)
      .where(and(eq(caseRespondent.councilId, ctx.councilId), eq(caseRespondent.id, respondentId)))
      .limit(1);
    if (!respondent) throw new DomainError(`Respondent ${respondentId} not found`);
    // On this case, and in a position to take this step. The page lists only such dentists
    // (respondentCanTake); this is the same rule, for a stale page or a direct request.
    if (respondent.caseFileId !== input.caseFileId) {
      throw new DomainError('That dentist is not a respondent on this case.');
    }
    const named = await tx.execute<{ full_name: string }>(sql`
      SELECT p.full_name FROM case_party cp JOIN party p ON p.id = cp.party_id
      WHERE cp.id = ${respondent.casePartyId}::uuid
    `);
    const refusal = respondentRefusal(input.event, respondent.noticeState, named.rows[0]?.full_name ?? 'This dentist');
    if (refusal) throw new DomainError(refusal);

    switch (input.event) {
      case 'ISSUE_RESPONDENT_NOTICE': {
        if (!input.notice) {
          throw new DomainError(
            'Issuing a notice requires confirmation that it was dispatched: the service ' +
              'mode and the date it went out. The counter never moves on a draft.',
          );
        }
        const seqNo = respondent.noticeCount + 1;

        await tx.insert(respondentNotice).values({
          councilId: ctx.councilId,
          caseRespondentId: respondentId,
          seqNo,
          correspondenceId: input.notice.correspondenceId ?? null,
          sentAt: input.notice.sentAt,
          serviceMode: input.notice.serviceMode,
          serviceProofDocumentId: input.notice.serviceProofDocumentId ?? null,
        });

        await tx
          .update(caseRespondent)
          .set({
            noticeCount: seqNo,
            noticeState: 'awaiting_reply',
            // Eligibility is computed from real despatched notices, never from a
            // reminder counter. It is a warning to the officer, not a guard.
            exParteEligible: seqNo >= ctx.config.respondents.noticesBeforeExParte,
          })
          .where(eq(caseRespondent.id, respondentId));
        // Writing to them again is the answer to "decide whether to proceed ex parte": the
        // officer chose to keep waiting. Left live, the old proposal sat at the top of
        // Follow-ups beside the new chase, and was reused, worded from the first ladder,
        // when the new one ran out.
        await this.followups.closeForRespondent(tx, ctx, {
          caseRespondentId: respondentId,
          stages: ['propose_ex_parte'],
          outcome: 'superseded',
          note: 'A further notice was sent',
        });
        break;
      }

      case 'RECORD_RESPONDENT_REPLY':
        await tx
          .update(caseRespondent)
          .set({
            noticeState: 'replied',
            firstReplyAt: respondent.firstReplyAt ?? occurredAt,
          })
          .where(eq(caseRespondent.id, respondentId));
        // Stop chasing this one. The case may still wait on a co-respondent.
        await this.followups.closeForRespondent(tx, ctx, {
          caseRespondentId: respondentId,
          stages: ['await_respondent_explanation', 'propose_ex_parte'],
          outcome: 'satisfied',
          note: 'Explanation received',
          // Closed on the day the reply came, not the day it was typed in: a reply entered
          // a week late must not print its reminder as closed a week after the reply.
          at: occurredAt,
        });
        await tx
          .update(respondentNotice)
          .set({ replyReceivedAt: occurredAt })
          .where(
            and(
              eq(respondentNotice.caseRespondentId, respondentId),
              eq(respondentNotice.seqNo, Math.max(1, respondent.noticeCount)),
            ),
          );
        break;

      case 'DECLARE_RESPONDENT_EX_PARTE':
        await tx
          .update(caseRespondent)
          .set({
            noticeState: 'ex_parte',
            exParteAt: occurredAt,
            exParteReason: input.reason!,
          })
          .where(eq(caseRespondent.id, respondentId));
        await this.followups.closeForRespondent(tx, ctx, {
          caseRespondentId: respondentId,
          stages: ['await_respondent_explanation', 'propose_ex_parte'],
          outcome: 'superseded',
          note: 'Declared ex parte',
        });
        break;

      case 'DROP_RESPONDENT':
        await tx
          .update(caseRespondent)
          .set({ noticeState: 'dropped', droppedAt: occurredAt, droppedReason: input.reason! })
          .where(eq(caseRespondent.id, respondentId));
        await this.followups.closeForRespondent(tx, ctx, {
          caseRespondentId: respondentId,
          stages: ['await_respondent_explanation', 'propose_ex_parte'],
          outcome: 'superseded',
          note: 'Respondent dropped from the case',
        });
        break;

      default:
        break;
    }
  }

  /**
   * Raised by the engine, never offered as a button: when every respondent has replied,
   * gone ex parte or been dropped, the case is ready for the committee.
   */
  private async maybeResolveAllRespondents(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    occurredAt: Date,
    /** The date source of the step that settled the last respondent: it happened then. */
    dateSource: DateSource,
  ): Promise<boolean> {
    const outstanding = await tx
      .select({ id: caseRespondent.id })
      .from(caseRespondent)
      .where(
        and(
          eq(caseRespondent.councilId, ctx.councilId),
          eq(caseRespondent.caseFileId, caseFileId),
          inArray(caseRespondent.noticeState, ['not_issued', 'awaiting_reply']),
        ),
      );
    if (outstanding.length > 0) return false;

    const rule = transitionFor('ALL_RESPONDENTS_RESOLVED');
    await this.followups.supersede(tx, ctx, { caseFileId, stages: rule.supersedes ?? [] });

    await tx.insert(caseStateHistory).values({
      councilId: ctx.councilId,
      caseFileId,
      fromState: 'awaiting_respondent_reply',
      toState: 'ready_for_committee',
      event: 'ALL_RESPONDENTS_RESOLVED',
      reason: 'Every respondent has replied, gone ex parte, or been dropped.',
      actorUserId: null,
      isSystem: true,
      occurredAt,
      // Dated by the step that set it off, so it carries that step's mark: a reply typed in
      // from the paper register made the case ready on a day the register gives, too.
      dateSource,
    });

    await tx
      .update(caseFile)
      .set({ state: 'ready_for_committee', waitingSince: occurredAt, updatedAt: new Date() })
      .where(eq(caseFile.id, caseFileId));

    return true;
  }

  /**
   * Refuse a step dated before the case was received. Nothing on a case can have happened
   * before it arrived, so such a date is a slip - a wrong year, a day and month swapped -
   * and recorded, it would put the step at the top of the history above the complaint it
   * answers, and start a reminder's clock before there was anything to chase.
   *
   * "Received" is the case's received milestone, which intake writes with the day the
   * complaint arrived (the register's day for a case entered from the book); a case
   * without one is taken as received on the day it was opened. Compared as days in the
   * Council's calendar: a step on the day of receipt is fine whatever its hour. A later
   * date out of order is allowed - the history orders by date.
   *
   * Public because "I have sent this" checks it for every letter on a case before writing
   * its sent date (CorrespondenceService.markSent): most letters move no step, so would
   * never reach apply().
   */
  async assertNotBeforeReceipt(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    occurredAt: Date,
    /** The case's created_at, when the caller has already read it. */
    createdAt?: Date,
  ): Promise<void> {
    let opened = createdAt;
    if (!opened) {
      const [row] = await tx
        .select({ createdAt: caseFile.createdAt })
        .from(caseFile)
        .where(and(eq(caseFile.councilId, ctx.councilId), eq(caseFile.id, caseFileId)))
        .limit(1);
      if (!row) throw new NotFoundError('Case not found.');
      opened = row.createdAt;
    }
    const [received] = await tx
      .select({ at: caseMilestone.occurredAt })
      .from(caseMilestone)
      .where(
        and(
          eq(caseMilestone.councilId, ctx.councilId),
          eq(caseMilestone.caseFileId, caseFileId),
          eq(caseMilestone.milestone, 'received'),
        ),
      )
      .orderBy(asc(caseMilestone.occurredAt))
      .limit(1);
    const tz = ctx.config.calendar.timezone;
    const receivedDay = todayIn(tz, received?.at ?? opened);
    const stepDay = todayIn(tz, occurredAt);
    if (stepDay < receivedDay) {
      throw new DomainError(
        `${formatDay(stepDay)} is before this case was received, on ${formatDay(receivedDay)}. ` +
          'Nothing on a case can have happened before it arrived. Check the date and try again.',
      );
    }
  }

  private closureReasonFor(input: ApplyEventInput): ClosureReason {
    if (input.closureReason) return input.closureReason;
    switch (input.event) {
      case 'DESPATCH_ORDER':
        return 'decided_by_committee';
      case 'REPORT_SETTLEMENT':
        return 'amicable_settlement';
      case 'MARK_COMPLAINANT_UNRESPONSIVE':
        return 'complainant_unresponsive';
      default:
        throw new DomainError(
          `Closing a case with ${input.event} requires an explicit closureReason. ` +
            'The register never records a bare closure.',
        );
    }
  }

  // ── Cancelled: opened in error ───────────────────────────────────────────

  /**
   * Cancel a case that should never have been opened: a duplicate, a message that was not
   * a complaint, a test.
   *
   * This is what the officer's "delete" became. Nothing is deleted - app_rw cannot - and
   * the case keeps its number, because the number is a serial in a legal register and a
   * number that vanished is a gap somebody will one day have to explain. Instead the case
   * is marked - deleted_at, deleted_by and deletion_reason, set together here and cleared
   * together by restore(), with a CHECK from 0016 making sure no cancellation lacks its
   * reason - and every query that feeds a working list leaves it out, while the register
   * goes on listing it as cancelled, with the reason.
   *
   * The state is left exactly as it was, so restore() can put the case back where it
   * stood. The live chase stops with it, in the same transaction: a cancelled case with
   * an open reminder would be chased by nobody on no list, and that reminder would still
   * be escalated every night by a tick that does not know the case is gone. And the mail
   * filed on it goes back to the tray, so that it can reach the right case.
   */
  async cancel(
    tx: Tx,
    ctx: EngineContext,
    input: { caseFileId: string; reason: string },
  ): Promise<CancelResult> {
    const reason = (input.reason ?? '').trim();
    if (reason.length < CANCEL_REASON_MIN_LENGTH) {
      throw new DomainError(
        'Say in a few words why this case was opened in error - for example "Duplicate of ' +
          '0008" or "Not a complaint". The reason is printed in the register beside the ' +
          'case number, where it is the only explanation of why that number leads nowhere.',
      );
    }

    const current = await this.findForCancellation(tx, ctx, input.caseFileId);
    if (current.deletedAt) {
      throw new ConflictError(
        `${current.caseNumber} is already cancelled` +
          (current.deletionReason ? ` (${current.deletionReason})` : '') +
          '. Nothing has changed.',
      );
    }

    // One instant for the case and for every follow-up stopped with it: restore() finds
    // exactly the follow-ups this cancellation stopped by that equality.
    const at = new Date();

    // Guarded on deleted_at IS NULL as well as checked above. Two tabs cancelling at once
    // both pass the check; the second UPDATE then waits on the first's row lock, finds the
    // row no longer matches, and changes nothing - rather than overwriting the first
    // reason, time and name with its own.
    const updated = await tx
      .update(caseFile)
      .set({ deletedAt: at, deletionReason: reason, deletedBy: ctx.userId ?? null, updatedAt: at })
      .where(
        and(
          eq(caseFile.councilId, ctx.councilId),
          eq(caseFile.id, input.caseFileId),
          isNull(caseFile.deletedAt),
        ),
      )
      .returning({ id: caseFile.id });
    if (updated.length === 0) {
      throw new ConflictError(`${current.caseNumber} was cancelled a moment ago by someone else.`);
    }

    const followupsCancelled = await this.followups.cancelForCase(tx, ctx, {
      caseFileId: input.caseFileId,
      note: cancellationNote(reason),
      at,
    });

    // The mail filed on it goes back to the tray, where it can be added to the case it
    // duplicates or marked not a complaint - left here, it could be neither, and a
    // duplicate's complaint text and evidence would never reach the real case. Its letter
    // and documents stay on this case as the record of what it held. See mail/cancelled-case.
    const mailReturnedToTray = await returnMailToTray(tx, ctx, input.caseFileId);

    await tx.insert(caseStateHistory).values({
      councilId: ctx.councilId,
      caseFileId: input.caseFileId,
      fromState: current.state,
      toState: current.state,
      event: CANCEL_EVENT,
      reason,
      actorUserId: ctx.userId ?? null,
      isSystem: false,
      occurredAt: at,
      // Never backdated: a cancellation happens when the officer presses it.
      dateSource: 'recorded',
    });

    return {
      caseFileId: input.caseFileId,
      caseNumber: current.caseNumber,
      cancelledAt: at,
      followupsCancelled,
      mailReturnedToTray,
    };
  }

  /**
   * Undo a cancellation. The safety net the officer asked for: taking a case off every
   * list must never be one careless click that cannot be taken back.
   *
   * Clears the three columns together, so the case is on every list again, in the state it
   * was cancelled in, with its original waiting_since - the days it spent cancelled count
   * as days waiting, because they were.
   *
   * The chase comes back too. There is no "plan the next reminder from the state" in the
   * follow-up engine - reminders are opened by the transitions that create the obligation,
   * not derived from where a case stands - so the follow-ups the cancellation stopped are
   * reopened instead (see FollowupService.reopenAfterCancellation), then the no-next-step
   * sweep runs at once rather than waiting for the night: if nothing was live when the case
   * was cancelled, it is flagged on Today straight away as having no next step, which is
   * the truth about it. The mail the cancellation sent back to the tray comes back too,
   * unless the officer has already put it somewhere else.
   *
   * A closed case that is restored gets no chase back: a closed case is not followed up,
   * and the sweep passes closed cases by (see reopenAfterCancellation).
   */
  async restore(
    tx: Tx,
    ctx: EngineContext,
    input: { caseFileId: string },
    now?: Date,
  ): Promise<RestoreResult> {
    const current = await this.findForCancellation(tx, ctx, input.caseFileId);
    if (!current.deletedAt) {
      throw new ConflictError(`${current.caseNumber} is not cancelled, so there is nothing to restore.`);
    }
    const cancelledAt = current.deletedAt;

    const updated = await tx
      .update(caseFile)
      .set({ deletedAt: null, deletionReason: null, deletedBy: null, updatedAt: new Date() })
      .where(
        and(
          eq(caseFile.councilId, ctx.councilId),
          eq(caseFile.id, input.caseFileId),
          isNotNull(caseFile.deletedAt),
        ),
      )
      .returning({ id: caseFile.id });
    if (updated.length === 0) {
      throw new ConflictError(`${current.caseNumber} was restored a moment ago by someone else.`);
    }

    // The reason column is what the case page's chronology prints, so the restore says
    // what it undid. Without it the timeline would show a cancellation and then silence.
    const cancelledOn = todayIn(ctx.config.calendar.timezone, cancelledAt);
    await tx.insert(caseStateHistory).values({
      councilId: ctx.councilId,
      caseFileId: input.caseFileId,
      fromState: current.state,
      toState: current.state,
      event: RESTORE_EVENT,
      reason:
        `Restored. It had been cancelled on ${cancelledOn} as opened in error` +
        (current.deletionReason ? `: ${current.deletionReason}` : '.'),
      actorUserId: ctx.userId ?? null,
      isSystem: false,
      occurredAt: now ?? new Date(),
      dateSource: 'recorded',
    });

    const followupsReopened = await this.followups.reopenAfterCancellation(
      tx,
      ctx,
      {
        caseFileId: input.caseFileId,
        cancelledAt,
        // deletion_reason is NOT NULL whenever deleted_at is set (the CHECK from 0016).
        note: cancellationNote(current.deletionReason ?? ''),
      },
      now,
    );
    await this.followups.sweepNoNextStep(tx, ctx, now);

    // And the mail the cancellation sent back to the tray, where nobody has touched it
    // since. See mail/cancelled-case for why a message dealt with in the meantime stays put.
    const mailRefiled = await refileMailFromTray(tx, ctx, input.caseFileId);

    return {
      caseFileId: input.caseFileId,
      caseNumber: current.caseNumber,
      followupsReopened,
      mailRefiled,
    };
  }

  private async findForCancellation(tx: Tx, ctx: EngineContext, caseFileId: string) {
    const [row] = await tx
      .select({
        caseNumber: caseFile.caseNumber,
        state: caseFile.state,
        deletedAt: caseFile.deletedAt,
        deletionReason: caseFile.deletionReason,
      })
      .from(caseFile)
      .where(and(eq(caseFile.councilId, ctx.councilId), eq(caseFile.id, caseFileId)))
      .limit(1);
    if (!row) throw new NotFoundError('That case is not in the register.');
    return row;
  }

  /** Drives every button on every client, so no UI re-implements a guard. */
  availableFor(state: CaseState, ctx: EngineContext, onHold?: boolean) {
    return availableEvents(state, { phase: ctx.config.buildPhase, ...(onHold === undefined ? {} : { onHold }) }).map((t) => ({
      event: t.event,
      to: t.to,
      scope: t.scope,
      requiresReason: t.requiresReason ?? false,
      description: t.description,
    }));
  }
}
