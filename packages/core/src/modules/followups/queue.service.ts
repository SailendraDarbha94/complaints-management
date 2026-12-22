import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import type { FollowupStage, WaitingOn } from '@ksdc/contracts';
// Proposals are decisions the engine refused to make; they head the list.
import { DECISION_STAGES, WAITING_ON_LABEL } from '@ksdc/contracts';
import { daysOverdue, type IsoDate } from '../../common/working-days.js';
import type { EngineContext } from './followup.service.js';

/**
 * The Today screen.
 *
 * One list, grouped by who you are chasing, sorted by how late they are. This is the
 * whole product in Phase 1 — the officer opens it and knows what to do today, which is
 * the thing the paper register could never tell them.
 *
 * Priority is derived in the query and never stored: a stored priority is a second thing
 * to keep in step with reality, and it would be wrong within a month.
 */

export type Urgency = 'needs_decision' | 'overdue' | 'due_today' | 'this_week' | 'later' | 'snoozed';

export interface QueueItem {
  followUpId: string;
  stage: FollowupStage;
  urgency: Urgency;
  title: string;
  detail: string | null;
  dueOn: IsoDate;
  daysOverdue: number;
  snoozedUntil: IsoDate | null;
  escalationLevel: number;
  waitingOnKind: WaitingOn;
  caseFileId: string | null;
  caseNumber: string | null;
  caseSummary: string | null;
  /** Where the case stands and what kind it is, so a row can say what comes next on it. */
  caseState: string | null;
  caseKind: string | null;
  /** An email is filed on the case: said on the row, because filing it is not the next step. */
  caseHasEmail: boolean;
  /**
   * The day of the latest email received on the case since it began waiting at its current
   * step - null if none. Filing an email ends no reminder (the officer records the reply
   * or the documents, which does), so a row waiting for a reply says one may have come.
   * Copies of the Council's own letters are not counted: they are not mail received.
   */
  emailSinceWaiting: IsoDate | null;
  /** How long the case itself has been parked, which is not the same as this timer. */
  caseQuietDays: number | null;
  /**
   * An RTI application, where this row belongs to one instead of to a case.
   *
   * The Today screen is one list and stays one list. An officer with four complaints and
   * an RTI application does not have two queues in their head, and a statutory deadline
   * sitting on a separate screen is a statutory deadline nobody looks at.
   */
  rtiRequestId: string | null;
  rtiNo: string | null;
  /** The statutory date itself, which is not always this row's due date. */
  rtiDueOn: IsoDate | null;
  partyName: string | null;
  partyMobile: string | null;
  isStatutory: boolean;
}

export interface QueueGroup {
  key: Urgency | WaitingOn;
  label: string;
  count: number;
  overdueCount: number;
  items: QueueItem[];
}

export interface QueueSummary {
  today: IsoDate;
  total: number;
  needsDecision: number;
  overdue: number;
  dueToday: number;
  thisWeek: number;
  snoozed: number;
  snoozedOverdue: number;
}

export interface TodayQueue {
  summary: QueueSummary;
  /** By urgency: what must happen today. */
  byUrgency: QueueGroup[];
  /** By who you are chasing: the register's own question, answered. */
  byWaitingOn: QueueGroup[];
}


const URGENCY_LABEL: Record<Urgency, string> = {
  needs_decision: 'Needs a decision',
  overdue: 'Overdue',
  due_today: 'Due today',
  this_week: 'This week',
  later: 'Later',
  snoozed: 'Snoozed',
};

export class QueueService {
  async today(tx: Tx, ctx: EngineContext, todayDate: IsoDate): Promise<TodayQueue> {
    const rows = await tx.execute<{
      follow_up_id: string;
      stage: FollowupStage;
      title: string;
      detail: string | null;
      due_on: string;
      snoozed_until: string | null;
      escalation_level: number;
      waiting_on_kind: WaitingOn;
      status: string;
      is_statutory: boolean;
      case_file_id: string | null;
      case_number: string | null;
      case_summary: string | null;
      case_state: string | null;
      case_kind: string | null;
      case_has_email: boolean;
      email_since_waiting: string | null;
      case_quiet_days: number | null;
      party_name: string | null;
      party_mobile: string | null;
      rti_request_id: string | null;
      rti_no: string | null;
      rti_due_on: string | null;
    }>(sql`
      SELECT f.id                AS follow_up_id,
             f.stage,
             f.title,
             f.detail,
             f.due_on::text      AS due_on,
             f.snoozed_until::text AS snoozed_until,
             f.escalation_level,
             f.waiting_on_kind,
             f.status,
             f.is_statutory,
             f.case_file_id,
             c.case_number,
             c.summary           AS case_summary,
             c.state::text       AS case_state,
             c.case_kind::text   AS case_kind,
             EXISTS (SELECT 1 FROM mail_message m
                     WHERE m.council_id = f.council_id
                       AND m.case_file_id = f.case_file_id
                       AND m.status = 'filed') AS case_has_email,
             (SELECT max(coalesce(m.original_date, m.envelope_date))::date::text
                FROM mail_message m
                JOIN correspondence k ON k.id = m.correspondence_id AND k.direction = 'in'
               WHERE m.council_id = f.council_id
                 AND m.case_file_id = f.case_file_id
                 AND m.status = 'filed'
                 AND coalesce(m.original_date, m.envelope_date) >= c.waiting_since) AS email_since_waiting,
             CASE WHEN c.id IS NULL THEN NULL
                  ELSE (${todayDate}::date - c.waiting_since::date) END AS case_quiet_days,
             p.full_name         AS party_name,
             p.mobile            AS party_mobile,
             f.rti_request_id,
             r.rti_no,
             r.due_on::text      AS rti_due_on
      FROM follow_up f
      LEFT JOIN case_file   c ON c.id = f.case_file_id
      LEFT JOIN party       p ON p.id = f.waiting_on_party_id
      LEFT JOIN rti_request r ON r.id = f.rti_request_id
      WHERE f.council_id = ${ctx.councilId}::uuid
        AND f.status IN ('open', 'snoozed')
        -- A case on hold is suppressed, not chased: sub judice, or a party indisposed.
        -- A case cancelled as opened in error is not a case at all, and a closed case is
        -- finished: closed is the state or a closing date, as it is read everywhere.
        -- Cancelling and closing both stop the case's follow-ups, and the nightly job
        -- stops any an older closure left behind, so this is the second line of defence,
        -- not the first. This one query feeds Follow-ups, the Dashboard and the morning
        -- email, so all three leave such a case out together.
        AND (c.id IS NULL OR (c.on_hold = false AND c.deleted_at IS NULL
                              AND c.state <> 'closed' AND c.closed_at IS NULL))
        -- A closed RTI file is finished. There is no on_hold for one: nothing suspends a
        -- statutory period, and pretending otherwise is how the thirty days is missed.
        AND (r.id IS NULL OR r.closed_at IS NULL)
      ORDER BY f.due_on ASC, f.escalation_level DESC
    `);

    const items: QueueItem[] = rows.rows.map((r) => ({
      followUpId: r.follow_up_id,
      stage: r.stage,
      urgency: this.urgencyOf(r.stage, r.status, r.due_on, r.snoozed_until, todayDate),
      title: r.title,
      detail: r.detail,
      dueOn: r.due_on,
      daysOverdue: daysOverdue(r.due_on, todayDate),
      snoozedUntil: r.snoozed_until,
      escalationLevel: r.escalation_level,
      waitingOnKind: r.waiting_on_kind,
      caseFileId: r.case_file_id,
      caseNumber: r.case_number,
      caseSummary: r.case_summary,
      caseState: r.case_state,
      caseKind: r.case_kind,
      caseHasEmail: r.case_has_email,
      emailSinceWaiting: r.email_since_waiting,
      caseQuietDays: r.case_quiet_days == null ? null : Number(r.case_quiet_days),
      partyName: r.party_name,
      partyMobile: r.party_mobile,
      isStatutory: r.is_statutory,
      rtiRequestId: r.rti_request_id,
      rtiNo: r.rti_no,
      rtiDueOn: r.rti_due_on,
    }));

    const byUrgency = this.group<Urgency>(
      items,
      (i) => i.urgency,
      (k) => URGENCY_LABEL[k],
      ['needs_decision', 'overdue', 'due_today', 'this_week', 'later', 'snoozed'],
    );

    const byWaitingOn = this.group<WaitingOn>(
      // Snoozed rows are excluded here so "waiting on a dentist" means what it says.
      items.filter((i) => i.urgency !== 'snoozed'),
      (i) => i.waitingOnKind,
      (k) => WAITING_ON_LABEL[k],
      ['council_officer', 'respondent', 'complainant', 'expert_body', 'committee', 'nobody'],
    );

    const snoozed = items.filter((i) => i.urgency === 'snoozed');

    return {
      summary: {
        today: todayDate,
        total: items.length,
        needsDecision: items.filter((i) => i.urgency === 'needs_decision').length,
        overdue: items.filter((i) => i.urgency === 'overdue').length,
        dueToday: items.filter((i) => i.urgency === 'due_today').length,
        thisWeek: items.filter((i) => i.urgency === 'this_week').length,
        snoozed: snoozed.length,
        // Snoozing never moved the due date, so a snoozed case that was already late is
        // still counted as late. The number cannot be made to disappear.
        snoozedOverdue: snoozed.filter((i) => i.daysOverdue > 0).length,
      },
      byUrgency,
      byWaitingOn,
    };
  }

  private urgencyOf(
    stage: FollowupStage,
    status: string,
    dueOn: IsoDate,
    snoozedUntil: IsoDate | null,
    today: IsoDate,
  ): Urgency {
    // A proposal outranks everything: the engine stopped and is waiting for a person.
    if (DECISION_STAGES.includes(stage)) return 'needs_decision';
    if (status === 'snoozed' && snoozedUntil && snoozedUntil > today) return 'snoozed';
    if (dueOn < today) return 'overdue';
    if (dueOn === today) return 'due_today';

    const overdueIn = daysOverdue(today, dueOn);
    return overdueIn <= 7 ? 'this_week' : 'later';
  }

  private group<K extends Urgency | WaitingOn>(
    items: QueueItem[],
    keyOf: (i: QueueItem) => K,
    labelOf: (k: K) => string,
    order: readonly K[],
  ): QueueGroup[] {
    const buckets = new Map<K, QueueItem[]>();
    for (const item of items) {
      const k = keyOf(item);
      const list = buckets.get(k);
      if (list) list.push(item);
      else buckets.set(k, [item]);
    }
    return order
      .filter((k) => buckets.has(k))
      .map((k) => {
        const list = buckets.get(k)!;
        return {
          key: k,
          label: labelOf(k),
          count: list.length,
          overdueCount: list.filter((i) => i.daysOverdue > 0).length,
          items: list,
        };
      });
  }

  /**
   * The health banner on Today: "Reminders last ran 09:02 today", red past 26 hours.
   *
   * A silently dead ticker recreates the exact pain this product exists to remove, so the
   * person most harmed by it can see its status without depending on any alerting
   * infrastructure at all.
   */
  async tickerHealth(
    tx: Tx,
    jobName = 'daily',
  ): Promise<{ lastSuccessAt: Date | null; stale: boolean; hoursSince: number | null }> {
    const r = await tx.execute<{ finished_at: Date | null }>(sql`
      SELECT finished_at FROM job_run
      WHERE job_name = ${jobName} AND status = 'ok'
      ORDER BY finished_at DESC NULLS LAST
      LIMIT 1
    `);
    const last = r.rows[0]?.finished_at ?? null;
    if (!last) return { lastSuccessAt: null, stale: true, hoursSince: null };

    const hours = (Date.now() - new Date(last).getTime()) / 3_600_000;
    return { lastSuccessAt: new Date(last), stale: hours > 26, hoursSince: hours };
  }
}
