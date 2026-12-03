import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { OPEN_STATES, STATE_WORDS } from '@ksdc/contracts';
import { CaseIntakeService } from '../cases/case-intake.service.js';
import { CaseLifecycleService } from '../cases/case-lifecycle.service.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { LocalStorage } from '../documents/storage.js';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { QueueService, type QueueGroup, type QueueItem, type TodayQueue, type Urgency } from '../followups/queue.service.js';
import { MailIntakeService } from '../mail/mail-intake.service.js';
import { RtiService } from '../rti/rti.service.js';
import { makeCaseFile, makeRespondent, seedCouncilAndOfficer } from '../../test-support/fixtures.js';
import { dashboard, type Dashboard } from './dashboard.js';

/**
 * The Dashboard's numbers (docs/dashboard-redesign-plan.md, sections 3.6 and 5.1).
 *
 * What these defend: a case cancelled as opened in error is on no tile, slice or bar; the
 * edges of every window are where the plan puts them (today and today + 7 for the RTI clock,
 * 1 April in IST for "closed this year", the IST month for "received"); and the counts are
 * the council's own. A wrong number here is worse than none: the officer lands on this page
 * every morning and believes it.
 *
 * Each test seeds its own council, because withCouncil commits and every count here is
 * council-wide. One other council, seeded once with a row of every kind, sits beside them
 * all, so every expectation below is also a proof that its rows are not counted.
 */

const TODAY = '2026-12-03';

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const rti = new RtiService();
const storage = new LocalStorage();
const correspondence = new CorrespondenceService(lifecycle, followups);
const documents = new DocumentsService(storage);
const mail = new MailIntakeService(storage, intake, correspondence, documents, followups);

// No sender rule: the test messages come from test addresses, and a rule would set them
// aside on arrival. Whether a sender was confirmed is set on the row where a test needs it.
const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };

interface Council {
  ctx: EngineContext;
  code: string;
  run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
}

let councils = 0;
async function freshCouncil(): Promise<Council> {
  const councilId = crypto.randomUUID();
  const officerId = crypto.randomUUID();
  const k = councils++;
  const code = `DB${String.fromCharCode(65 + Math.floor(k / 26))}${String.fromCharCode(65 + (k % 26))}`;
  await withCouncil({ councilId }, (tx) => seedCouncilAndOfficer(tx, { councilId, officerId, code }));
  return {
    ctx: { councilId, userId: officerId, config },
    code,
    run: (fn) => withCouncil({ councilId, userId: officerId }, fn),
  };
}

function emptyQueue(): TodayQueue {
  return {
    summary: {
      today: TODAY,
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
}

const read = (tx: Tx, ctx: EngineContext, queue: TodayQueue = emptyQueue()): Promise<Dashboard> =>
  dashboard(tx, ctx, TODAY, queue);

const stageTotal = (d: Dashboard) => d.byStage.reduce((sum, s) => sum + s.count, 0);
const monthTotal = (d: Dashboard) => d.byMonth.reduce((sum, m) => sum + m.count, 0);
const monthOf = (d: Dashboard, month: string) => d.byMonth.find((m) => m.month === month)?.count;

let n = 0;
const newCase = (tx: Tx, ctx: EngineContext, receivedAt: Date | string) =>
  intake.create(tx, ctx, {
    summary: `Dashboard complaint ${++n}`,
    receivedAt: new Date(receivedAt),
    complainant: { fullName: `Test Complainant ${n}` },
  });

const close = (tx: Tx, ctx: EngineContext, caseFileId: string, occurredAt?: Date | string) =>
  lifecycle.apply(tx, ctx, {
    caseFileId,
    event: 'CLOSE',
    reason: 'Withdrawn by the complainant',
    closureReason: 'withdrawn',
    ...(occurredAt ? { occurredAt: new Date(occurredAt) } : {}),
  });

const cancel = (tx: Tx, ctx: EngineContext, caseFileId: string) =>
  lifecycle.cancel(tx, ctx, { caseFileId, reason: 'Duplicate entry, opened in error' });

const RECEIVED = new Date('2026-09-01T04:00:00Z');

/** A case at the dentist's stage, with `notified` respondents served a notice. */
async function caseAwaitingReply(tx: Tx, ctx: EngineContext, notified: number) {
  const c = await newCase(tx, ctx, RECEIVED);
  await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL', occurredAt: RECEIVED });
  for (let i = 0; i < notified; i++) {
    const r = await makeRespondent(tx, { councilId: ctx.councilId, caseFileId: c.caseFileId, name: `Dr Test Respondent ${n}-${i}` });
    await lifecycle.apply(tx, ctx, {
      caseFileId: c.caseFileId,
      event: 'ISSUE_RESPONDENT_NOTICE',
      caseRespondentId: r.caseRespondentId,
      occurredAt: RECEIVED,
      notice: { serviceMode: 'email', sentAt: RECEIVED },
    });
  }
  return c;
}

/** An RTI application received on a given day; its statutory date is thirty days on. */
const receiveRti = (tx: Tx, ctx: EngineContext, receivedOn: string) =>
  rti.receive(
    tx,
    ctx,
    {
      receivedOn,
      receivedVia: 'post',
      applicantName: `Test Applicant ${++n}`,
      requestText: 'Copies of the register entries for my complaint.',
      applicationFeeReceived: true,
    },
    new Date(`${TODAY}T06:00:00Z`),
  );

let mailSeq = 0;
async function ingestMail(tx: Tx, ctx: EngineContext) {
  mailSeq++;
  const bytes = Buffer.from(
    [
      'From: Test Sender <sender@example.test>',
      'To: intake@example.test',
      `Subject: Complaint ${mailSeq}`,
      `Message-ID: <dash-${mailSeq}-${ctx.councilId}@mail.test>`,
      'Date: Wed, 02 Dec 2026 10:14:00 +0530',
      'Content-Type: text/plain; charset=utf-8',
      '',
      `A complaint about treatment, number ${mailSeq}.`,
    ].join('\r\n'),
    'utf8',
  );
  const out = await mail.ingest(tx, ctx, await simpleParser(bytes), {
    mailbox: 'INBOX',
    uid: mailSeq,
    uidValidity: '1',
    raw: bytes,
  });
  expect(out.status).toBe('unfiled');
  return out.mailMessageId;
}

// ─── The other council: one row of every kind, never to be counted ───────────

let other: Council;

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  other = await freshCouncil();
  await other.run(async (tx) => {
    const { ctx } = other;
    await newCase(tx, ctx, RECEIVED); // open
    const held = await newCase(tx, ctx, '2026-11-15T05:00:00Z');
    await lifecycle.apply(tx, ctx, { caseFileId: held.caseFileId, event: 'PUT_ON_HOLD', reason: 'Sub judice' });
    await caseAwaitingReply(tx, ctx, 2);
    const closed = await newCase(tx, ctx, RECEIVED);
    await close(tx, ctx, closed.caseFileId, '2026-10-01T05:00:00Z');
    const cancelled = await newCase(tx, ctx, RECEIVED);
    await cancel(tx, ctx, cancelled.caseFileId);
    await receiveRti(tx, ctx, '2026-11-02'); // past due
    await receiveRti(tx, ctx, '2026-11-05'); // due within 7
    await receiveRti(tx, ctx, '2026-11-20'); // pending
    await ingestMail(tx, ctx);
    const unconfirmed = await ingestMail(tx, ctx);
    await tx.execute(sql`UPDATE mail_message SET sender_check = 'unverified' WHERE id = ${unconfirmed}::uuid`);
  });
});

afterAll(async () => {
  await closeDb();
});

describe('the dashboard', () => {
  it('leaves a cancelled case out of every number', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      await newCase(tx, c.ctx, '2026-09-01T04:00:00Z');
      const closed = await newCase(tx, c.ctx, '2026-09-02T04:00:00Z');
      await close(tx, c.ctx, closed.caseFileId, '2026-10-01T05:00:00Z');
      const cancelled = await newCase(tx, c.ctx, '2026-08-03T04:00:00Z');
      await cancel(tx, c.ctx, cancelled.caseFileId);
      return read(tx, c.ctx);
    });

    expect(d.tiles.openCases).toBe(1);
    expect(d.tiles.closedThisYear).toBe(1);
    expect(stageTotal(d)).toBe(1);
    // The open and the closed case were both received in September; the cancelled one,
    // received in August, is in no month at all.
    expect(monthOf(d, '2026-09')).toBe(2);
    expect(monthOf(d, '2026-08')).toBe(0);
    expect(monthTotal(d)).toBe(2);
  });

  it('counts a case on hold as open, on hold, and in its stage', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      const held = await newCase(tx, c.ctx, RECEIVED);
      await lifecycle.apply(tx, c.ctx, { caseFileId: held.caseFileId, event: 'PUT_ON_HOLD', reason: 'Sub judice' });
      await newCase(tx, c.ctx, RECEIVED);
      return read(tx, c.ctx);
    });

    expect(d.tiles.openCases).toBe(2);
    expect(d.tiles.onHold).toBe(1);
    expect(d.byStage.find((s) => s.state === 'intake_received')?.count).toBe(2);
  });

  it('counts unanswered notices by respondent and by case, on open cases only', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      const two = await caseAwaitingReply(tx, c.ctx, 2);
      // A respondent named but not yet served is not awaiting anything.
      await makeRespondent(tx, { councilId: c.ctx.councilId, caseFileId: two.caseFileId, name: 'Dr Not Yet Served' });
      await caseAwaitingReply(tx, c.ctx, 1);
      const closed = await caseAwaitingReply(tx, c.ctx, 1);
      await close(tx, c.ctx, closed.caseFileId);
      const cancelled = await caseAwaitingReply(tx, c.ctx, 1);
      await cancel(tx, c.ctx, cancelled.caseFileId);
      return read(tx, c.ctx);
    });

    expect(d.tiles.respondentsAwaitingReply).toBe(3);
    expect(d.tiles.casesAwaitingReply).toBe(2);
  });

  it('puts the RTI clock’s edges where the RTI page does', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      // Due on: received + 30.
      await receiveRti(tx, c.ctx, '2026-11-02'); // due 2026-12-02, today - 1: past due
      await receiveRti(tx, c.ctx, '2026-11-03'); // due 2026-12-03, today: within 7
      await receiveRti(tx, c.ctx, '2026-11-10'); // due 2026-12-10, today + 7: within 7
      await receiveRti(tx, c.ctx, '2026-11-11'); // due 2026-12-11, today + 8: pending only
      // Replied: off every count, though its date has passed. Set on the row, because
      // recording a reply as sent needs a decision and a composed letter first, which is
      // the RTI tests' business, not this one's.
      const replied = await receiveRti(tx, c.ctx, '2026-11-01');
      await tx.execute(sql`
        UPDATE rti_request SET reply_despatched_on = '2026-11-25', state = 'replied'::rti_state
        WHERE id = ${replied.rtiRequestId}::uuid`);
      // Closed: off every count too.
      const closed = await receiveRti(tx, c.ctx, '2026-11-01');
      await rti.close(tx, c.ctx, { rtiRequestId: closed.rtiRequestId, note: 'Transferred and finished' });
      return read(tx, c.ctx);
    });

    expect(d.tiles.rtiPending).toBe(4);
    expect(d.tiles.rtiDueWithin7).toBe(2);
    expect(d.tiles.rtiPastDue).toBe(1);
  });

  it('starts "closed this year" at midnight on 1 April, in IST', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      const before = await newCase(tx, c.ctx, '2026-03-01T04:00:00Z');
      await close(tx, c.ctx, before.caseFileId, '2026-03-31T18:00:00Z'); // 23:30 IST, 31 March
      const after = await newCase(tx, c.ctx, '2026-03-02T04:00:00Z');
      await close(tx, c.ctx, after.caseFileId, '2026-03-31T19:00:00Z'); // 00:30 IST, 1 April
      return read(tx, c.ctx);
    });

    expect(d.yearStart).toBe('2026-04-01');
    expect(d.tiles.closedThisYear).toBe(1);
  });

  it('gives exactly twelve IST months of cases received, zero-filled', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      await newCase(tx, c.ctx, '2026-10-31T19:00:00Z'); // 00:30 IST, 1 November
      await newCase(tx, c.ctx, '2026-10-31T18:00:00Z'); // 23:30 IST, 31 October
      await newCase(tx, c.ctx, '2025-12-15T05:00:00Z'); // before the window
      // A row made outside intake has no `received` milestone, so it falls back to
      // created_at. That defaults to now(), which would tie this test to the real clock,
      // so it is pinned first.
      const bare = await makeCaseFile(tx, { councilId: c.ctx.councilId, serial: 901, councilCode: c.code });
      await tx.execute(sql`UPDATE case_file SET created_at = '2026-06-10T06:00:00Z' WHERE id = ${bare}::uuid`);
      return read(tx, c.ctx);
    });

    expect(d.byMonth.map((m) => m.month)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
    ]);
    expect(monthOf(d, '2026-11')).toBe(1);
    expect(monthOf(d, '2026-10')).toBe(1);
    expect(monthOf(d, '2026-06')).toBe(1);
    expect(monthTotal(d)).toBe(3);
  });

  it('lists every open stage in lifecycle order, in the register’s words, zeros kept', async () => {
    const c = await freshCouncil();
    const d = await c.run(async (tx) => {
      await newCase(tx, c.ctx, RECEIVED);
      const { councilId } = c.ctx;
      await makeCaseFile(tx, { councilId, serial: 901, councilCode: c.code, state: 'under_scrutiny' });
      await makeCaseFile(tx, { councilId, serial: 902, councilCode: c.code, state: 'under_scrutiny' });
      await makeCaseFile(tx, { councilId, serial: 903, councilCode: c.code, state: 'ready_for_committee' });
      const closed = await newCase(tx, c.ctx, RECEIVED);
      await close(tx, c.ctx, closed.caseFileId);
      return read(tx, c.ctx);
    });

    const expected: Record<string, number> = { intake_received: 1, under_scrutiny: 2, ready_for_committee: 1 };
    expect(d.byStage).toEqual(
      OPEN_STATES.map((state) => ({ state, label: STATE_WORDS[state], count: expected[state] ?? 0 })),
    );
    expect(d.byStage.some((s) => s.state === 'closed')).toBe(false);
  });

  it('counts the inward mail waiting in full, and the unconfirmed among it', async () => {
    const c = await freshCouncil();
    const { d, trayLength, bulk } = await c.run(async (tx) => {
      const filedCase = await newCase(tx, c.ctx, RECEIVED);
      await ingestMail(tx, c.ctx); // waiting
      const unconfirmed = await ingestMail(tx, c.ctx); // waiting, sender not confirmed
      await tx.execute(sql`UPDATE mail_message SET sender_check = 'unverified' WHERE id = ${unconfirmed}::uuid`);
      const filed = await ingestMail(tx, c.ctx);
      await mail.fileOnCase(tx, c.ctx, { mailMessageId: filed, caseFileId: filedCase.caseFileId });
      const dismissed = await ingestMail(tx, c.ctx);
      await mail.dismiss(tx, c.ctx, { mailMessageId: dismissed, reason: 'Not a complaint' });
      const small = await read(tx, c.ctx);
      expect(small.tiles.mailWaiting).toBe(2);
      expect(small.tiles.mailUnconfirmed).toBe(1);

      // More than the tray shows at once: the tile still counts every one.
      await tx.execute(sql`
        INSERT INTO mail_message (council_id, raw_sha256, mailbox, envelope_from, envelope_date, subject)
        SELECT ${c.ctx.councilId}::uuid, md5(${c.ctx.councilId} || ':' || i), 'INBOX',
               'bulk@example.test', '2026-12-02T05:00:00Z'::timestamptz, 'Bulk ' || i
        FROM generate_series(1, 205) AS i`);
      return { d: await read(tx, c.ctx), trayLength: (await mail.tray(tx, c.ctx)).length, bulk: 205 };
    });

    expect(trayLength).toBe(200);
    expect(d.tiles.mailWaiting).toBe(2 + bulk);
    expect(d.tiles.mailUnconfirmed).toBe(1);
  });

  it('builds "needs attention" from the queue: three groups, in order, sliced to the limit', async () => {
    const c = await freshCouncil();
    let id = 0;
    const item = (urgency: Urgency): QueueItem => ({
      followUpId: `f${++id}`,
      stage: 'await_respondent_explanation',
      urgency,
      title: `Item ${id}`,
      detail: null,
      dueOn: TODAY,
      daysOverdue: urgency === 'overdue' ? 2 : 0,
      snoozedUntil: null,
      escalationLevel: 0,
      waitingOnKind: 'respondent',
      caseFileId: null,
      caseNumber: null,
      caseSummary: null,
      caseQuietDays: null,
      rtiRequestId: null,
      rtiNo: null,
      rtiDueOn: null,
      partyName: null,
      partyMobile: null,
      isStatutory: false,
    });
    const group = (key: Urgency, count: number): QueueGroup => {
      const items = Array.from({ length: count }, () => item(key));
      return { key, label: key, count, overdueCount: key === 'overdue' ? count : 0, items };
    };
    const queue: TodayQueue = {
      summary: { today: TODAY, total: 12, needsDecision: 2, overdue: 3, dueToday: 1, thisWeek: 2, snoozed: 2, snoozedOverdue: 1 },
      byUrgency: [
        group('needs_decision', 2),
        group('overdue', 3),
        group('due_today', 1),
        group('this_week', 2),
        group('later', 2),
        group('snoozed', 2),
      ],
      byWaitingOn: [],
    };

    const [limited, whole] = await c.run(async (tx) => [
      await dashboard(tx, c.ctx, TODAY, queue, { attentionLimit: 4 }),
      await dashboard(tx, c.ctx, TODAY, queue),
    ]);

    // Needs a decision, then overdue, then due today; nothing from the other three groups.
    expect(whole.needsAttention.total).toBe(6);
    expect(whole.needsAttention.items.map((i) => i.followUpId)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    expect(limited.needsAttention.total).toBe(6);
    expect(limited.needsAttention.items.map((i) => i.followUpId)).toEqual(['f1', 'f2', 'f3', 'f4']);

    // The follow-up tiles are the queue's own numbers, so the two pages never disagree.
    expect(whole.tiles).toMatchObject({ overdue: 3, dueToday: 1, needsDecision: 2, snoozedOverdue: 1 });

    // Eight by default.
    const crowded: TodayQueue = { ...queue, byUrgency: [group('overdue', 11)] };
    const many = await c.run((tx) => dashboard(tx, c.ctx, TODAY, crowded));
    expect(many.needsAttention.total).toBe(11);
    expect(many.needsAttention.items).toHaveLength(8);
  });

  it('takes a closed case off the follow-up tiles and "needs attention", through the queue', async () => {
    // A closure before the fix left its reminders live. Closed by hand here to keep them so;
    // the Dashboard copies the queue, so the queue's rule is what keeps them off it.
    const c = await freshCouncil();
    const { d, open } = await c.run(async (tx) => {
      const open = await newCase(tx, c.ctx, RECEIVED);
      const closed = await newCase(tx, c.ctx, RECEIVED);
      await tx.execute(sql`UPDATE case_file SET state = 'closed', closed_at = '2026-10-01T05:00:00Z',
                             closure_reason = 'withdrawn'
                           WHERE id = ${closed.caseFileId}::uuid`);
      expect(await followups.liveForCase(tx, c.ctx, closed.caseFileId)).not.toEqual([]);
      const queue = await new QueueService().today(tx, c.ctx, TODAY);
      return { d: await read(tx, c.ctx, queue), open };
    });

    // Both reminders are long overdue; only the open case's is counted or listed.
    expect(d.tiles.overdue).toBe(1);
    expect(d.needsAttention.total).toBe(1);
    expect(d.needsAttention.items.map((i) => i.caseFileId)).toEqual([open.caseFileId]);
  });

  it('counts only its own council', async () => {
    const empty = await freshCouncil();
    const [mine, theirs] = await Promise.all([
      empty.run((tx) => read(tx, empty.ctx)),
      other.run((tx) => read(tx, other.ctx)),
    ]);

    expect(Object.values(mine.tiles).every((v) => v === 0)).toBe(true);
    expect(stageTotal(mine)).toBe(0);
    expect(monthTotal(mine)).toBe(0);

    // The other council's rows are really there, so the zeros above mean something.
    expect(theirs.tiles).toMatchObject({
      openCases: 3,
      onHold: 1,
      respondentsAwaitingReply: 2,
      casesAwaitingReply: 1,
      closedThisYear: 1,
      rtiPending: 3,
      rtiDueWithin7: 1,
      rtiPastDue: 1,
      mailWaiting: 2,
      mailUnconfirmed: 1,
    });
    expect(stageTotal(theirs)).toBe(3);
    expect(monthTotal(theirs)).toBe(4);
  });
});
