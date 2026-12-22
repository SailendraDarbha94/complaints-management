import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { QueueService } from '../followups/queue.service.js';
import { CaseIntakeService } from '../cases/case-intake.service.js';
import { CaseLifecycleService } from '../cases/case-lifecycle.service.js';
import { DigestService, digestSubject, renderDigest, renderNudge, onCouncilDomain } from './digest.service.js';
import { MailerPort, assertSendable, type OutboundMessage } from './mailer.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * The daily digest. Its job is to be the one message that reaches the officer when they
 * are not looking at the app, so the tests are mostly about when it does and does not go.
 */

let db: Db;
const councilId = '10101010-1010-4101-8101-101010101010';
const officerId = '20202020-2020-4202-8202-202020202020';

class CapturingMailer extends MailerPort {
  sent: OutboundMessage[] = [];
  failNext = false;
  async send(message: OutboundMessage) {
    assertSendable(message.to);
    if (this.failNext) {
      this.failNext = false;
      throw new Error('SMTP unavailable');
    }
    this.sent.push(message);
    return { transport: 'console' as const, messageId: crypto.randomUUID() };
  }
}

const followups = new FollowupService();
const queue = new QueueService();
const intake = new CaseIntakeService(followups);
const lifecycle = new CaseLifecycleService(followups);

let mailer: CapturingMailer;
let digest: DigestService;

const ctx: EngineContext = { councilId, userId: officerId, config: KSDC_CONFIG };

beforeAll(async () => {
  db = initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId, code: 'DGST' }),
  );
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  mailer = new CapturingMailer();
  digest = new DigestService(queue, mailer);
  await withCouncil({ councilId }, async (tx) => {
    await tx.execute(sql`
      UPDATE notification_log SET logical_date = logical_date - interval '400 days'
      WHERE council_id = ${councilId}::uuid
    `);
    await tx.execute(sql`UPDATE follow_up SET status = 'cancelled', resolution_note = 'reset'
                         WHERE council_id = ${councilId}::uuid AND status IN ('open','snoozed')`);
    await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = now(),
                           closure_reason = 'withdrawn'
                         WHERE council_id = ${councilId}::uuid AND state <> 'closed'`);
  });
});

let serial = 500;
async function overdueCase(tx: Tx, summary: string) {
  const received = new Date('2026-08-01T05:30:00Z');
  const c = await intake.create(tx, ctx, {
    summary,
    receivedAt: received,
    complainant: { fullName: 'Smt. Test Complainant', mobile: '9800000000' },
  });
  serial++;
  await lifecycle.apply(tx, ctx, {
    caseFileId: c.caseFileId,
    event: 'REQUEST_DOCUMENTS',
    occurredAt: received,
  });
  return c;
}

// Thursday 10 September 2026 — a working day for KSDC (Mon–Sat).
const WORKING_DAY = '2026-09-10';
const SUNDAY = '2026-09-13';

describe('sending', () => {
  it('emails the officer, with the counts in the subject line', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      await overdueCase(tx, 'Crown came off within a week');
      const result = await digest.sendDaily(tx, ctx, WORKING_DAY);

      expect(result.sent).toBe(1);
      expect(mailer.sent).toHaveLength(1);
      expect(mailer.sent[0]!.to).toBe('officer@dgst.test');
      // Read on a lock screen, one-handed.
      expect(mailer.sent[0]!.subject).toMatch(/^\[DGST\] .*overdue/);
      expect(mailer.sent[0]!.text).toContain('DGST/COMP/2026-27/');
    });
  });

  it('sends on a quiet day too, because an empty digest is proof it is alive', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const result = await digest.sendDaily(tx, ctx, WORKING_DAY);
      expect(result.sent).toBe(1);
      expect(mailer.sent[0]!.subject).toMatch(/Nothing needs you today/);
      expect(mailer.sent[0]!.text).toMatch(/Nothing needs you today/);
    });
  });

  it('stays quiet on a day the office is shut', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      await overdueCase(tx, 'Sunday probe');
      const result = await digest.sendDaily(tx, ctx, SUNDAY);
      expect(result.sent).toBe(0);
      expect(mailer.sent).toHaveLength(0);
    });
  });

  it('stays quiet on a declared holiday', async () => {
    const withHoliday: CouncilConfig = {
      ...KSDC_CONFIG,
      calendar: { ...KSDC_CONFIG.calendar, holidays: [WORKING_DAY] },
    };
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const result = await digest.sendDaily(tx, { ...ctx, config: withHoliday }, WORKING_DAY);
      expect(result.sent).toBe(0);
    });
  });

  it('leaves out a closed case, even one a reminder was left live on', async () => {
    // Closed by hand, keeping its overdue reminder live, as a closure before the fix did.
    // The digest is built from the Follow-ups queue, so the queue's rule carries over.
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await overdueCase(tx, 'Closed, reminder left live');
      await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = '2026-09-05T06:00:00Z',
                             closure_reason = 'withdrawn'
                           WHERE id = ${c.caseFileId}::uuid`);
      expect(await followups.liveForCase(tx, ctx, c.caseFileId)).not.toEqual([]);

      const result = await digest.sendDaily(tx, ctx, WORKING_DAY);
      expect(result.sent).toBe(1);
      expect(mailer.sent[0]!.subject).toMatch(/Nothing needs you today/);
      expect(mailer.sent[0]!.text).not.toContain(c.caseNumber);
    });
  });

  it('does not send twice for the same day', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      await overdueCase(tx, 'Retry probe');
      const first = await digest.sendDaily(tx, ctx, WORKING_DAY);
      const second = await digest.sendDaily(tx, ctx, WORKING_DAY);

      // A retried Cloud Scheduler delivery must not mail the officer twice.
      expect(first.sent).toBe(1);
      expect(second.sent).toBe(0);
      expect(second.skipped).toBe(1);
      expect(mailer.sent).toHaveLength(1);
    });
  });

  it('retries a send that failed, rather than marking the day done', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      await overdueCase(tx, 'Failure probe');

      mailer.failNext = true;
      const failed = await digest.sendDaily(tx, ctx, WORKING_DAY);
      expect(failed.failed).toBe(1);
      expect(mailer.sent).toHaveLength(0);

      // The claim row exists but was never sent, so the next run may re-claim it.
      // Otherwise a transient SMTP blip would silently cost a whole day's reminder.
      const retried = await digest.sendDaily(tx, ctx, WORKING_DAY);
      expect(retried.sent).toBe(1);
      expect(mailer.sent).toHaveLength(1);
    });
  });

  it('records what it reported, so a later question has an answer', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await overdueCase(tx, 'Payload probe');
      await digest.sendDaily(tx, ctx, WORKING_DAY);

      const row = await tx.execute<{
        item_count: number;
        payload: { items: Array<{ caseNumber: string }> };
      }>(sql`
        SELECT item_count, payload FROM notification_log
        WHERE app_user_id = ${officerId}::uuid AND logical_date = ${WORKING_DAY}::date
      `);
      expect(row.rows[0]!.item_count).toBeGreaterThan(0);
      expect(row.rows[0]!.payload.items.map((i) => i.caseNumber)).toContain(c.caseNumber);
    });
  });

  it('never writes to the inbox complaints arrive in', async () => {
    // The digest goes to a person. registrar@ is the pile they are digging out of.
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      await tx.execute(sql`
        UPDATE app_user SET email = 'registrar@ksdc.in' WHERE id = ${officerId}::uuid
      `);
      const result = await digest.sendDaily(tx, ctx, WORKING_DAY);
      expect(result.failed).toBe(1);
      expect(mailer.sent).toHaveLength(0);

      const err = await tx.execute<{ error: string }>(sql`
        SELECT error FROM notification_log
        WHERE app_user_id = ${officerId}::uuid AND logical_date = ${WORKING_DAY}::date
      `);
      expect(err.rows[0]!.error).toMatch(/Refusing to send/);

      await tx.execute(sql`
        UPDATE app_user SET email = 'officer@dgst.test' WHERE id = ${officerId}::uuid
      `);
    });
  });
});

describe('what the digest says', () => {
  const emptyQueue = {
    summary: {
      today: WORKING_DAY,
      total: 0,
      needsDecision: 0,
      overdue: 0,
      dueToday: 0,
      thisWeek: 0,
      snoozed: 0,
      snoozedOverdue: 0,
    },
    byUrgency: [],
    byWaitingOn: [],
  };

  it('leads the subject with decisions, then lateness', async () => {
    const q = {
      ...emptyQueue,
      summary: { ...emptyQueue.summary, needsDecision: 2, overdue: 3, dueToday: 1, total: 6 },
    };
    expect(digestSubject(q, 'KSDC')).toBe('[KSDC] 2 to decide, 3 overdue, 1 due today');
  });

  it('says so plainly when there is nothing', () => {
    expect(digestSubject(emptyQueue, 'KSDC')).toBe('[KSDC] Nothing needs you today');
    const body = renderDigest(emptyQueue, { councilName: 'KSDC', officerName: 'Officer' });
    expect(body).toMatch(/Nothing needs you today/);
    expect(body).toMatch(/Open the queue/);
  });

  it('names snoozed items that are already late', () => {
    const q = {
      ...emptyQueue,
      summary: { ...emptyQueue.summary, snoozed: 2, snoozedOverdue: 1 },
    };
    const body = renderDigest(q, { councilName: 'KSDC', officerName: 'Officer' });
    // Snoozing never moved the due date, so pressing snooze cannot make the count vanish.
    expect(body).toMatch(/1 snoozed item is already past its due date/);
  });

  it('says it is not council correspondence', () => {
    const body = renderDigest(emptyQueue, { councilName: 'KSDC', officerName: 'Officer' });
    // The officer must never mistake a reminder for something a party was sent.
    expect(body).toMatch(/not council correspondence/i);
  });
});

describe('where the reminder goes, and what it may carry', () => {
  /**
   * KSDC's officer has no council mailbox that reaches them. The only inbox they read is
   * registrar@ksdc.in - the one address this system refuses to write to, because it is
   * where complaints land and it is the pile the digest exists to help them escape.
   *
   * So the digest was sending, every morning, to an address nobody reads, and reporting
   * success. The single reminder this product exists to deliver was going nowhere.
   *
   * The answer is not to relax the refusal, and not to post complaint content to a
   * personal Gmail. It is to separate the notification from its content: counts and a link
   * can travel anywhere, case details stay on council infrastructure.
   */
  it('sends the full digest to an address on the council domain', () => {
    expect(onCouncilDomain('officer@ksdc.in', 'ksdc.in')).toBe(true);
    expect(onCouncilDomain('Officer@KSDC.IN', 'ksdc.in')).toBe(true);
  });

  it('treats anything else as outside, including lookalike domains', () => {
    expect(onCouncilDomain('officer@gmail.com', 'ksdc.in')).toBe(false);
    // The one that would actually be attempted by a careless config.
    expect(onCouncilDomain('officer@ksdc.in.example.com', 'ksdc.in')).toBe(false);
    expect(onCouncilDomain('officer@notksdc.in', 'ksdc.in')).toBe(false);
    // No council domain known: refuse to assume anything is inside.
    expect(onCouncilDomain('officer@ksdc.in', '')).toBe(false);
  });

  it('puts NO case detail in a reminder bound for a personal inbox', () => {
    const queue = {
      summary: {
        today: '2026-09-11',
        total: 3,
        needsDecision: 1,
        overdue: 2,
        dueToday: 0,
        thisWeek: 0,
        snoozed: 0,
        snoozedOverdue: 0,
      },
      byUrgency: [
        {
          key: 'overdue',
          label: 'Overdue',
          count: 1,
          overdueCount: 1,
          items: [
            {
              followUpId: 'f1',
              stage: 'await_respondent_reply',
              urgency: 'overdue',
              title: 'Dr N. Bhat to send an explanation',
              detail: null,
              dueOn: '2026-09-04',
              daysOverdue: 7,
              snoozedUntil: null,
              escalationLevel: 1,
              waitingOnKind: 'respondent',
              caseFileId: 'c1',
              caseNumber: 'KSDC/COMP/2026-27/0010',
              caseSummary: 'Implant failure at a chain clinic; two dentists treated the patient',
              caseQuietDays: 23,
              partyName: 'Sri Prakash Shetty',
              partyMobile: '9741100220',
              isStatutory: false,
            },
          ],
        },
      ],
      byWaitingOn: [],
    } as unknown as Parameters<typeof renderNudge>[0];

    const nudge = renderNudge(queue, { councilName: 'KSDC', officerName: 'Dental Officer' });

    // The counts are the point, and they are there.
    expect(nudge).toContain('3 items need attention');
    expect(nudge).toContain('2 overdue');
    expect(nudge).toContain('/today');

    // None of this may appear in a personal inbox.
    for (const secret of [
      'KSDC/COMP/2026-27/0010',
      'Implant failure',
      'Dr N. Bhat',
      'Sri Prakash Shetty',
      '9741100220',
    ]) {
      expect(nudge, `"${secret}" leaked into a reminder sent outside the council`).not.toContain(
        secret,
      );
    }
  });

  it('still says something useful on a quiet day', () => {
    const empty = {
      summary: { total: 0, needsDecision: 0, overdue: 0, dueToday: 0, thisWeek: 0, snoozed: 0 },
      byUrgency: [],
      byWaitingOn: [],
    } as unknown as Parameters<typeof renderNudge>[0];
    const nudge = renderNudge(empty, { councilName: 'KSDC', officerName: 'Dental Officer' });
    expect(nudge).toContain('Nothing needs you today');
  });

  it('counts what the sidebar counts: a decision, something late, something due today', () => {
    // One decision, two later this month, one snoozed: the queue's total is 4, but one
    // thing needs the officer today - the badge says 1, and so must the email.
    const queue = {
      summary: { total: 4, needsDecision: 1, overdue: 0, dueToday: 0, thisWeek: 0, snoozed: 1 },
      byUrgency: [],
      byWaitingOn: [],
    } as unknown as Parameters<typeof renderNudge>[0];
    const nudge = renderNudge(queue, { councilName: 'KSDC', officerName: 'Dental Officer' });
    expect(nudge).toContain('1 item needs attention:');
    expect(nudge).not.toMatch(/4 items/);

    // Only later and snoozed items: nothing today, as the full digest's subject says.
    const later = {
      summary: { total: 3, needsDecision: 0, overdue: 0, dueToday: 0, thisWeek: 2, snoozed: 1 },
      byUrgency: [],
      byWaitingOn: [],
    } as unknown as Parameters<typeof renderNudge>[0];
    const quiet = renderNudge(later, { councilName: 'KSDC', officerName: 'Dental Officer' });
    expect(quiet).toContain('Nothing needs you today');
    expect(quiet).toContain('Coming up: 2 later this week.');
    expect(digestSubject(later, 'KSDC')).toBe('[KSDC] Nothing needs you today');
  });
});
