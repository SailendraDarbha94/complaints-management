import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import { OPEN_STATES, STATE_WORDS, type CaseState } from '@ksdc/contracts';
import type { IsoDate } from '../../common/working-days.js';
import type { EngineContext } from '../followups/followup.service.js';
import type { QueueItem, TodayQueue } from '../followups/queue.service.js';
import { fiscalYearOfDay } from '../cases/case-history-copy.service.js';

/**
 * The Dashboard: the numbers the officer lands on after signing in
 * (docs/dashboard-redesign-plan.md, sections 1.2 and 3.6).
 *
 * Counts only. Every number is read straight from the register, so it cannot drift from
 * the pages it links to: the follow-up figures are copied from the very queue the
 * Follow-ups page shows (the caller passes it in), the RTI figures use the RTI page's own
 * idea of "open", and the case figures leave out a case cancelled as opened in error,
 * exactly as the Cases list does.
 *
 * Every table in every FROM and JOIN names its council explicitly, on top of row-level
 * security, as every service query here does. Nothing reads now() or the session time
 * zone: "today" is the council's calendar day, handed in, and dates are read in the
 * council's own time zone, so the numbers on a given day are the same whoever asks.
 */

export interface DashboardTiles {
  /** case_file not cancelled and not closed. */
  openCases: number;
  /** Of those, on hold. */
  onHold: number;
  /** Distinct open cases with at least one notice still unanswered. */
  casesAwaitingReply: number;
  /** Respondents whose notice is still unanswered, on open cases. */
  respondentsAwaitingReply: number;
  /** RTI applications neither replied to nor closed: the RTI page's "open". */
  rtiPending: number;
  /** Of those, due between today and today + 7, both included. */
  rtiDueWithin7: number;
  /** Of those, due before today. */
  rtiPastDue: number;
  /** Closed (not cancelled) since 1 April of the current financial year, read in IST. */
  closedThisYear: number;
  /** Inward mail waiting in the tray, counted in full (the tray itself stops at 200). */
  mailWaiting: number;
  /** Of those, from a listed sender the mail provider could not confirm. */
  mailUnconfirmed: number;
  /** From the Follow-ups queue's own summary, so the two pages never disagree. */
  overdue: number;
  dueToday: number;
  needsDecision: number;
  snoozedOverdue: number;
}

export interface DashboardStage {
  state: CaseState;
  label: string;
  count: number;
}

export interface DashboardMonth {
  /** 'YYYY-MM', the council's calendar month. */
  month: string;
  count: number;
}

export interface Dashboard {
  today: IsoDate;
  /** 1 April of today's financial year. */
  yearStart: IsoDate;
  tiles: DashboardTiles;
  /** Every open state, in lifecycle order, zeros kept. Folding into slices is the page's. */
  byStage: DashboardStage[];
  /** Exactly 12 months, oldest first, ending with the current month, zero-filled. */
  byMonth: DashboardMonth[];
  /** Needs a decision, overdue and due today, in the queue's order. */
  needsAttention: { total: number; items: QueueItem[] };
}

/** The groups the dashboard's short list is drawn from, in the Follow-ups page's order. */
const ATTENTION_GROUPS = new Set<string>(['needs_decision', 'overdue', 'due_today']);

export async function dashboard(
  tx: Tx,
  ctx: EngineContext,
  today: IsoDate,
  queue: TodayQueue,
  opts: { attentionLimit?: number } = {},
): Promise<Dashboard> {
  const cid = ctx.councilId;
  const tz = ctx.config.calendar.timezone;
  const yearStart: IsoDate = `${fiscalYearOfDay(today).slice(0, 4)}-04-01`;

  // ── (a) The tiles, in one row ───────────────────────────────────────────────
  //
  // case_respondent.reply_due_at is never written, so it is not used. The RTI predicates
  // are the RTI page's (apps/web/app/rti/page.tsx), so the two pages agree.
  const tileRows = await tx.execute<{
    open_cases: number;
    on_hold: number;
    respondents_awaiting_reply: number;
    cases_awaiting_reply: number;
    rti_pending: number;
    rti_due_within_7: number;
    rti_past_due: number;
    closed_this_year: number;
    mail_waiting: number;
    mail_unconfirmed: number;
  }>(sql`
    SELECT
      (SELECT count(*)::int FROM case_file c
        WHERE c.council_id = ${cid}::uuid AND c.deleted_at IS NULL AND c.state <> 'closed') AS open_cases,
      (SELECT count(*)::int FROM case_file c
        WHERE c.council_id = ${cid}::uuid AND c.deleted_at IS NULL AND c.state <> 'closed'
          AND c.on_hold) AS on_hold,
      (SELECT count(*)::int FROM case_respondent cr
         JOIN case_file c ON c.id = cr.case_file_id AND c.council_id = ${cid}::uuid
        WHERE cr.council_id = ${cid}::uuid AND cr.notice_state = 'awaiting_reply'
          AND c.deleted_at IS NULL AND c.state <> 'closed') AS respondents_awaiting_reply,
      (SELECT count(DISTINCT cr.case_file_id)::int FROM case_respondent cr
         JOIN case_file c ON c.id = cr.case_file_id AND c.council_id = ${cid}::uuid
        WHERE cr.council_id = ${cid}::uuid AND cr.notice_state = 'awaiting_reply'
          AND c.deleted_at IS NULL AND c.state <> 'closed') AS cases_awaiting_reply,
      (SELECT count(*)::int FROM rti_request r
        WHERE r.council_id = ${cid}::uuid AND r.closed_at IS NULL
          AND r.reply_despatched_on IS NULL) AS rti_pending,
      (SELECT count(*)::int FROM rti_request r
        WHERE r.council_id = ${cid}::uuid AND r.closed_at IS NULL AND r.reply_despatched_on IS NULL
          AND r.due_on BETWEEN ${today}::date AND ${today}::date + 7) AS rti_due_within_7,
      (SELECT count(*)::int FROM rti_request r
        WHERE r.council_id = ${cid}::uuid AND r.closed_at IS NULL AND r.reply_despatched_on IS NULL
          AND r.due_on < ${today}::date) AS rti_past_due,
      (SELECT count(*)::int FROM case_file c
        WHERE c.council_id = ${cid}::uuid AND c.deleted_at IS NULL AND c.state = 'closed'
          AND (c.closed_at AT TIME ZONE ${tz})::date
              BETWEEN ${yearStart}::date AND ${today}::date) AS closed_this_year,
      (SELECT count(*)::int FROM mail_message m
        WHERE m.council_id = ${cid}::uuid AND m.status = 'unfiled') AS mail_waiting,
      (SELECT count(*)::int FROM mail_message m
        WHERE m.council_id = ${cid}::uuid AND m.status = 'unfiled'
          AND m.sender_check = 'unverified') AS mail_unconfirmed
  `);
  const t = tileRows.rows[0]!;

  // ── (b) Open cases by stage ─────────────────────────────────────────────────
  //
  // A case on hold is counted in its stage: the hold is a flag, not a stage.
  const stageRows = await tx.execute<{ state: string; n: number }>(sql`
    SELECT c.state::text AS state, count(*)::int AS n
    FROM case_file c
    WHERE c.council_id = ${cid}::uuid AND c.deleted_at IS NULL AND c.state <> 'closed'
    GROUP BY c.state
  `);
  const byState = new Map(stageRows.rows.map((r) => [r.state, Number(r.n)]));
  const byStage: DashboardStage[] = OPEN_STATES.map((s) => ({
    state: s,
    label: STATE_WORDS[s],
    count: byState.get(s) ?? 0,
  }));

  // ── (c) Cases received each month: the last 12 council months, zero-filled ──
  //
  // A case falls in the month of its first `received` milestone, read in the council's
  // time zone; one with none (a row made outside intake) falls back to created_at. The
  // ::timestamp casts keep date_trunc from resolving in the session's time zone.
  const monthRows = await tx.execute<{ month: string; n: number }>(sql`
    WITH months AS (
      SELECT generate_series(
               date_trunc('month', ${today}::date::timestamp) - interval '11 months',
               date_trunc('month', ${today}::date::timestamp),
               interval '1 month')::date AS month_start
    ),
    rcv AS (
      SELECT date_trunc('month', coalesce(m.occurred_at, c.created_at) AT TIME ZONE ${tz})::date
               AS month_start
      FROM case_file c
      LEFT JOIN LATERAL (
        SELECT cm.occurred_at FROM case_milestone cm
        WHERE cm.council_id = ${cid}::uuid AND cm.case_file_id = c.id AND cm.milestone = 'received'
        ORDER BY cm.occurred_at
        LIMIT 1
      ) m ON true
      WHERE c.council_id = ${cid}::uuid AND c.deleted_at IS NULL
    )
    SELECT to_char(mo.month_start, 'YYYY-MM') AS month, count(rcv.month_start)::int AS n
    FROM months mo
    LEFT JOIN rcv ON rcv.month_start = mo.month_start
    GROUP BY mo.month_start
    ORDER BY mo.month_start
  `);
  const byMonth: DashboardMonth[] = monthRows.rows.map((r) => ({ month: r.month, count: Number(r.n) }));

  // ── (d) Needs attention: no SQL, the queue's own rows in its own order ──────
  const attention = queue.byUrgency
    .filter((g) => ATTENTION_GROUPS.has(g.key))
    .flatMap((g) => g.items);

  return {
    today,
    yearStart,
    tiles: {
      openCases: Number(t.open_cases),
      onHold: Number(t.on_hold),
      casesAwaitingReply: Number(t.cases_awaiting_reply),
      respondentsAwaitingReply: Number(t.respondents_awaiting_reply),
      rtiPending: Number(t.rti_pending),
      rtiDueWithin7: Number(t.rti_due_within_7),
      rtiPastDue: Number(t.rti_past_due),
      closedThisYear: Number(t.closed_this_year),
      mailWaiting: Number(t.mail_waiting),
      mailUnconfirmed: Number(t.mail_unconfirmed),
      overdue: queue.summary.overdue,
      dueToday: queue.summary.dueToday,
      needsDecision: queue.summary.needsDecision,
      snoozedOverdue: queue.summary.snoozedOverdue,
    },
    byStage,
    byMonth,
    needsAttention: {
      total: attention.length,
      items: attention.slice(0, opts.attentionLimit ?? 8),
    },
  };
}
