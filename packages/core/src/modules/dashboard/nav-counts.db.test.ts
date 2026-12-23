import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { CaseIntakeService } from '../cases/case-intake.service.js';
import { CaseLifecycleService } from '../cases/case-lifecycle.service.js';
import { workingCaseList } from '../cases/case-list.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { LocalStorage } from '../documents/storage.js';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { QueueService } from '../followups/queue.service.js';
import { MailIntakeService } from '../mail/mail-intake.service.js';
import { RtiService } from '../rti/rti.service.js';
import { EthicsService } from '../ethics/ethics.service.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';
import { dashboard, navCounts, type NavCounts } from './dashboard.js';

/**
 * The sidebar's badges (navCounts): each number is exactly what its page lists.
 *
 * What these defend: the officer reads "Cases 4" in the sidebar and finds four cases on the
 * Cases page, not three or five. So every number here is checked against the very query
 * or service that page is drawn from, on a council seeded with one of every awkward kind -
 * on hold, closed by state, closed by a date alone, cancelled, entered from the book; mail
 * waiting, filed and set aside; RTI open, late, transferred, replied and closed; ethics
 * notices waiting for an address, ready, sent and cancelled; reminders
 * of every urgency, and one left live on a closed case - and the two red flags are right.
 *
 * Each test seeds its own council, because withCouncil commits and every count is
 * council-wide. One other council, seeded once with a row of every kind, sits beside them,
 * so every expectation is also a proof that its rows are not counted.
 */

const TODAY = '2026-12-03';
/** 11:30 in Bengaluru on TODAY: what the RTI register reads its clock against. */
const NOW = new Date(`${TODAY}T06:00:00Z`);

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const queue = new QueueService();
const rti = new RtiService();
const ethics = new EthicsService();
const storage = new LocalStorage();
const correspondence = new CorrespondenceService(lifecycle, followups);
const documents = new DocumentsService(storage);
const mail = new MailIntakeService(storage, intake, correspondence, documents, followups);

// No sender rule: the test messages come from test addresses, and a rule would set them
// aside on arrival.
const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };

interface Council {
  ctx: EngineContext;
  run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
}

let councils = 0;
async function freshCouncil(): Promise<Council> {
  const councilId = crypto.randomUUID();
  const officerId = crypto.randomUUID();
  const k = councils++;
  const code = `NV${String.fromCharCode(65 + Math.floor(k / 26))}${String.fromCharCode(65 + (k % 26))}`;
  await withCouncil({ councilId }, (tx) => seedCouncilAndOfficer(tx, { councilId, officerId, code }));
  return {
    ctx: { councilId, userId: officerId, config },
    run: (fn) => withCouncil({ councilId, userId: officerId }, fn),
  };
}

const RECEIVED = new Date('2026-09-01T04:00:00Z');

let n = 0;
const newCase = (tx: Tx, ctx: EngineContext, extra: { isBackfilled?: boolean } = {}) =>
  intake.create(tx, ctx, {
    summary: `Badge complaint ${++n}`,
    receivedAt: extra.isBackfilled ? new Date('2026-03-02T04:00:00Z') : RECEIVED,
    complainant: { fullName: `Test Complainant ${n}` },
    ...(extra.isBackfilled ? { isBackfilled: true, dateSource: 'from_physical_register' as const } : {}),
  });

const close = (tx: Tx, ctx: EngineContext, caseFileId: string) =>
  lifecycle.apply(tx, ctx, {
    caseFileId,
    event: 'CLOSE',
    reason: 'Withdrawn by the complainant',
    closureReason: 'withdrawn',
    occurredAt: new Date('2026-10-01T05:00:00Z'),
  });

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
    NOW,
  );

let mailSeq = 0;
async function ingestMail(tx: Tx, ctx: EngineContext): Promise<string> {
  mailSeq++;
  const bytes = Buffer.from(
    [
      'From: Test Sender <sender@example.test>',
      'To: intake@example.test',
      `Subject: Complaint ${mailSeq}`,
      `Message-ID: <badge-${mailSeq}-${ctx.councilId}@mail.test>`,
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

let notices = 0;
/** An ethics notice for an invented dentist: unsent, and with no address unless one is given. */
async function newNotice(tx: Tx, ctx: EngineContext, email?: string): Promise<string> {
  notices++;
  const { ethicsNoticeId } = await ethics.open(
    tx,
    ctx,
    {
      foundOn: '2026-12-01',
      source: 'council_noticed',
      dentistName: `Dr. Badge Dentist ${notices}`,
      violations: [{ code: 'advert_rebates' }],
      whatWasFound: 'An invented advertisement.',
      asksToStop: true,
      asksForExplanation: false,
      ...(email ? { email, emailSource: 'registration_records' as const } : {}),
    },
    NOW,
  );
  return ethicsNoticeId;
}

/**
 * Stop every reminder the council's intake and RTI receipts opened, so the ones a test
 * writes next are the only ones live and their urgencies are known.
 */
const resetReminders = (tx: Tx, ctx: EngineContext) =>
  tx.execute(sql`
    UPDATE follow_up SET status = 'cancelled', resolution_note = 'test reset'
    WHERE council_id = ${ctx.councilId}::uuid AND status IN ('open', 'snoozed')`);

let reminders = 0;
/** A live reminder on a case, as the engine writes one. */
async function reminder(
  tx: Tx,
  ctx: EngineContext,
  caseFileId: string,
  o: { dueOn: string; stage?: string; snoozedUntil?: string },
): Promise<void> {
  reminders++;
  await tx.execute(sql`
    INSERT INTO follow_up (council_id, case_file_id, stage, waiting_on_kind, title, opened_on, due_on,
                           status, snoozed_until, dedupe_key)
    VALUES (${ctx.councilId}::uuid, ${caseFileId}::uuid, ${o.stage ?? 'await_patient_docs'}::followup_stage,
            'complainant', ${`Test reminder ${reminders}`}, '2026-11-01'::date, ${o.dueOn}::date,
            ${o.snoozedUntil ? 'snoozed' : 'open'}::followup_status, ${o.snoozedUntil ?? null}::date,
            ${`badge:${caseFileId}:${reminders}`})
  `);
}

/** What each page itself shows, from the query or service that page is drawn from. */
async function whatThePagesShow(tx: Tx, ctx: EngineContext) {
  // Cases and the Archive: GET /v1/cases, split as apps/web/lib/case-split.ts splits it.
  const list = await workingCaseList(tx, ctx);
  // Inward mail: the Waiting tray, GET /v1/intake.
  const tray = await mail.tray(tx, ctx, 'unfiled');
  // RTI: the register and its clock, split as apps/web/app/rti/page.tsx splits it - a
  // transferred application, or one waiting for a further fee, is open but never late there.
  const register = await rti.list(tx, ctx, NOW);
  const live = register.filter((r) => !r.closed_at && !r.reply_despatched_on);
  // Ethics notices: the register, split as apps/web/lib/ethics-view.ts splits it - its two
  // working lists, "Email address needed" and "Ready to send".
  const notSent = (await ethics.list(tx, ctx)).filter((n) => n.status === 'email_needed' || n.status === 'ready');
  // Follow-ups: the queue, and the Dashboard's "needs attention" drawn from it.
  const q = await queue.today(tx, ctx, TODAY);
  return {
    queue: q,
    counts: {
      cases: list.filter((r) => r.state !== 'closed').length,
      inwardMail: tray.length,
      rti: live.length,
      rtiLate: live.filter((r) => !r.transferred_on && !r.clock.onFeeHold && r.clock.daysRemaining < 0).length,
      ethics: notSent.length,
      archive: list.filter((r) => r.state === 'closed').length,
      followUps: q.summary.needsDecision + q.summary.overdue + q.summary.dueToday,
      followUpsOverdue: q.summary.overdue,
    } satisfies NavCounts,
  };
}

// ─── The other council: one row of every kind, never to be counted ───────────

let other: Council;

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  other = await freshCouncil();
  await other.run(async (tx) => {
    const { ctx } = other;
    const open = await newCase(tx, ctx);
    const closed = await newCase(tx, ctx);
    await close(tx, ctx, closed.caseFileId);
    await ingestMail(tx, ctx);
    await receiveRti(tx, ctx, '2026-11-02'); // past due
    await newNotice(tx, ctx);
    await resetReminders(tx, ctx);
    await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-11-20' }); // overdue
    await reminder(tx, ctx, open.caseFileId, { dueOn: TODAY, stage: 'await_respondent_explanation' });
  });
});

afterAll(async () => {
  await closeDb();
});

describe('the sidebar’s badges', () => {
  it('give exactly what each page lists, on a council with one of every kind', async () => {
    const c = await freshCouncil();
    const { counts, pages } = await c.run(async (tx) => {
      const { ctx } = c;
      // Cases: open, on hold, closed, closed by a date alone, cancelled, and two entered
      // from the book, one open and one closed.
      const open = await newCase(tx, ctx);
      const held = await newCase(tx, ctx);
      await lifecycle.apply(tx, ctx, { caseFileId: held.caseFileId, event: 'PUT_ON_HOLD', reason: 'Sub judice' });
      const closed = await newCase(tx, ctx);
      await close(tx, ctx, closed.caseFileId);
      const dateOnly = await newCase(tx, ctx);
      await tx.execute(sql`UPDATE case_file SET closed_at = '2026-10-01T05:00:00Z' WHERE id = ${dateOnly.caseFileId}::uuid`);
      const cancelled = await newCase(tx, ctx);
      await lifecycle.cancel(tx, ctx, { caseFileId: cancelled.caseFileId, reason: 'Duplicate entry, opened in error' });
      await newCase(tx, ctx, { isBackfilled: true });
      const bookClosed = await newCase(tx, ctx, { isBackfilled: true });
      await close(tx, ctx, bookClosed.caseFileId);

      // Inward mail: two waiting, one filed, one set aside.
      await ingestMail(tx, ctx);
      await ingestMail(tx, ctx);
      const filed = await ingestMail(tx, ctx);
      await mail.fileOnCase(tx, ctx, { mailMessageId: filed, caseFileId: open.caseFileId });
      const setAside = await ingestMail(tx, ctx);
      await mail.dismiss(tx, ctx, { mailMessageId: setAside, reason: 'Not a complaint' });

      // RTI: one open and in time, one open and late, one transferred but not yet closed,
      // one replied and one closed (the last three past their dates, which no longer
      // matters).
      await receiveRti(tx, ctx, '2026-11-20'); // due 2026-12-20
      await receiveRti(tx, ctx, '2026-11-02'); // due 2026-12-02, yesterday
      const transferred = await receiveRti(tx, ctx, '2026-11-01');
      await rti.transfer(tx, ctx, {
        rtiRequestId: transferred.rtiRequestId,
        toAuthority: 'Dental Council of India',
        transferredOn: '2026-11-04',
      });
      const replied = await receiveRti(tx, ctx, '2026-11-01');
      await tx.execute(sql`
        UPDATE rti_request SET reply_despatched_on = '2026-11-25', state = 'replied'::rti_state
        WHERE id = ${replied.rtiRequestId}::uuid`);
      const rtiClosed = await receiveRti(tx, ctx, '2026-11-01');
      await rti.close(tx, ctx, { rtiRequestId: rtiClosed.rtiRequestId, note: 'Transferred and finished' });

      // Ethics notices: one waiting for an address, one ready, one sent, one cancelled.
      await newNotice(tx, ctx);
      await newNotice(tx, ctx, 'ready@badge.example');
      const gone = await newNotice(tx, ctx, 'gone@badge.example');
      await ethics.recordSent(tx, ctx, { ethicsNoticeId: gone, sentOn: '2026-12-02', sentBy: 'email' }, NOW);
      const mistaken = await newNotice(tx, ctx);
      await ethics.cancel(tx, ctx, { ethicsNoticeId: mistaken, reason: 'Entered twice' });

      // Reminders: two overdue, one due today, one needing a decision, one later, one
      // snoozed (late, but snoozed), and three the list leaves out: one on the case on hold,
      // one on the case closed by a date, and one left live on the closed case.
      await resetReminders(tx, ctx);
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-11-30' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-12-01', stage: 'await_ev_explanation' });
      await reminder(tx, ctx, held.caseFileId, { dueOn: '2026-12-01' });
      await reminder(tx, ctx, dateOnly.caseFileId, { dueOn: '2026-12-01' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: TODAY, stage: 'await_respondent_explanation' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-12-20', stage: 'propose_closure' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2027-01-20', stage: 'await_gdc_report' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-11-25', stage: 'await_compliance', snoozedUntil: '2026-12-10' });
      await reminder(tx, ctx, closed.caseFileId, { dueOn: '2026-11-01' });

      const pages = await whatThePagesShow(tx, ctx);
      return { counts: await navCounts(tx, ctx, TODAY, pages.queue), pages };
    });

    // Every badge is its page's own number.
    expect(counts).toEqual(pages.counts);

    // And those numbers are the ones this council was given. A case on hold is open; one
    // with a closing date but no closed state is still on the Cases page, as it lists them.
    expect(counts).toEqual({
      cases: 4, // open, on hold, closed by date only, entered from the book
      inwardMail: 2,
      rti: 3, // in time, late, and transferred
      rtiLate: 1, // the transferred one is answered, not late
      ethics: 2, // waiting for an address, and ready; not the sent one, not the cancelled one
      archive: 2, // closed, and the closed one from the book
      followUps: 4, // two overdue, one due today, one needing a decision
      followUpsOverdue: 2,
    });
    // The red flags: a reminder overdue, an application past its date.
    expect(counts.followUpsOverdue > 0).toBe(true);
    expect(counts.rtiLate > 0).toBe(true);
  });

  it('adds up to the Dashboard’s "needs attention" number', async () => {
    const c = await freshCouncil();
    const { counts, attention } = await c.run(async (tx) => {
      const { ctx } = c;
      const open = await newCase(tx, ctx);
      await resetReminders(tx, ctx);
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-11-30' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: TODAY, stage: 'await_respondent_explanation' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-12-20', stage: 'propose_ex_parte' });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-12-07', stage: 'await_gdc_report' }); // this week
      const q = await queue.today(tx, ctx, TODAY);
      const d = await dashboard(tx, ctx, TODAY, q);
      return { counts: await navCounts(tx, ctx, TODAY, q), attention: d.needsAttention.total };
    });

    expect(counts.followUps).toBe(3);
    expect(counts.followUps).toBe(attention);
  });

  it('agrees with the Dashboard about ethics notices, which never open a reminder', async () => {
    const c = await freshCouncil();
    const { counts, tiles, reminders: live } = await c.run(async (tx) => {
      const { ctx } = c;
      await newNotice(tx, ctx);
      await newNotice(tx, ctx);
      await newNotice(tx, ctx, 'ready@badge.example');
      const gone = await newNotice(tx, ctx, 'gone@badge.example');
      await ethics.recordSent(tx, ctx, { ethicsNoticeId: gone, sentOn: '2026-12-02', sentBy: 'email' }, NOW);
      const q = await queue.today(tx, ctx, TODAY);
      const d = await dashboard(tx, ctx, TODAY, q);
      const open = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM follow_up WHERE council_id = ${ctx.councilId}::uuid`);
      return { counts: await navCounts(tx, ctx, TODAY, q), tiles: d.tiles, reminders: Number(open.rows[0]!.n) };
    });

    expect(counts.ethics).toBe(3);
    expect(tiles.ethicsUnsent).toBe(3);
    expect(tiles.ethicsEmailNeeded).toBe(2);
    // Nothing to chase: a notice waiting for an address is not a task with a date.
    expect(live).toBe(0);
    expect(counts).toMatchObject({ followUps: 0, followUpsOverdue: 0 });
  });

  it('is never red when nothing is late', async () => {
    const c = await freshCouncil();
    const counts = await c.run(async (tx) => {
      const { ctx } = c;
      const open = await newCase(tx, ctx);
      await receiveRti(tx, ctx, '2026-11-03'); // due today: not yet late
      await resetReminders(tx, ctx);
      await reminder(tx, ctx, open.caseFileId, { dueOn: TODAY });
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-12-20', stage: 'propose_closure' });
      // Snoozed past its date: still late, but not overdue on the list, so not red.
      await reminder(tx, ctx, open.caseFileId, { dueOn: '2026-11-25', stage: 'await_compliance', snoozedUntil: '2026-12-10' });
      return navCounts(tx, ctx, TODAY, await queue.today(tx, ctx, TODAY));
    });

    expect(counts).toMatchObject({ rti: 1, rtiLate: 0, followUps: 2, followUpsOverdue: 0 });
  });

  it('never calls a transferred application late or due soon: the transfer answered it', async () => {
    const c = await freshCouncil();
    const { counts, tiles, pages, clocks } = await c.run(async (tx) => {
      const { ctx } = c;
      // Transferred under s.6(3) and not yet closed: one whose date has passed, and one
      // whose date is three days off. The RTI clock counts both as answered.
      const past = await receiveRti(tx, ctx, '2026-11-01'); // due 2026-12-01
      await rti.transfer(tx, ctx, { rtiRequestId: past.rtiRequestId, toAuthority: 'Dental Council of India', transferredOn: '2026-11-04' });
      const near = await receiveRti(tx, ctx, '2026-11-06'); // due 2026-12-06
      await rti.transfer(tx, ctx, { rtiRequestId: near.rtiRequestId, toAuthority: 'Dental Council of India', transferredOn: '2026-11-09' });
      // Beside them, one late in earnest: due 2 December, nothing sent.
      await receiveRti(tx, ctx, '2026-11-02');
      const pages = await whatThePagesShow(tx, ctx);
      // One after the other: both run on the one connection inside this transaction.
      const clocks = [];
      for (const r of [past, near]) clocks.push((await rti.get(tx, ctx, r.rtiRequestId, NOW))!.clock);
      return {
        counts: await navCounts(tx, ctx, TODAY, pages.queue),
        tiles: (await dashboard(tx, ctx, TODAY, pages.queue)).tiles,
        pages: pages.counts,
        clocks,
      };
    });

    // What the application's own page says: neither is a deemed refusal, nor warned about.
    for (const clock of clocks) {
      expect(clock.deemedRefusal).toBe(false);
      expect(clock.warnings.join(' ')).not.toMatch(/deemed refusal|days? left/);
    }
    // Still open on the RTI page until the letter goes or the file closes, but not late.
    expect(counts).toEqual(pages);
    expect(counts).toMatchObject({ rti: 3, rtiLate: 1 });
    // The Dashboard's tiles agree: the late one is the only one past due, none is due soon.
    expect(tiles).toMatchObject({ rtiPending: 3, rtiPastDue: 1, rtiDueWithin7: 0 });
  });

  it('never calls an application waiting for a further fee late: its clock is stopped', async () => {
    const c = await freshCouncil();
    const { counts, tiles, pages, clock, chased } = await c.run(async (tx) => {
      const { ctx } = c;
      // Due 1 December with nothing excluded yet; the fee intimated on 5 November is unpaid,
      // so the true deadline is later and not yet known (s.7(3)(a)).
      const held = await receiveRti(tx, ctx, '2026-11-01');
      await rti.intimateFurtherFee(tx, ctx, { rtiRequestId: held.rtiRequestId, amount: 40, intimatedOn: '2026-11-05' }, NOW);
      const pages = await whatThePagesShow(tx, ctx);
      const chased = pages.queue.byUrgency.flatMap((g) => g.items).filter((i) => i.rtiRequestId === held.rtiRequestId);
      return {
        counts: await navCounts(tx, ctx, TODAY, pages.queue),
        tiles: (await dashboard(tx, ctx, TODAY, pages.queue)).tiles,
        pages: pages.counts,
        clock: (await rti.get(tx, ctx, held.rtiRequestId, NOW))!.clock,
        chased,
      };
    });

    expect(clock).toMatchObject({ onFeeHold: true, deemedRefusal: false, penaltyExposureRupees: 0 });
    expect(counts).toEqual(pages);
    expect(counts).toMatchObject({ rti: 1, rtiLate: 0 });
    expect(tiles).toMatchObject({ rtiPending: 1, rtiPastDue: 0, rtiDueWithin7: 0 });
    // On Follow-ups only the chase for the fee, not a red statutory deadline.
    expect(chased.map((i) => i.stage)).toEqual(['rti_await_fee']);
  });

  it('counts only its own council', async () => {
    const empty = await freshCouncil();
    const mine = await empty.run(async (tx) => navCounts(tx, empty.ctx, TODAY, await queue.today(tx, empty.ctx, TODAY)));
    const theirs = await other.run(async (tx) => {
      const pages = await whatThePagesShow(tx, other.ctx);
      return { counts: await navCounts(tx, other.ctx, TODAY, pages.queue), pages: pages.counts };
    });

    expect(mine).toEqual({
      cases: 0,
      inwardMail: 0,
      rti: 0,
      rtiLate: 0,
      ethics: 0,
      archive: 0,
      followUps: 0,
      followUpsOverdue: 0,
    });
    // The other council's rows are really there, so the zeros above mean something.
    expect(theirs.counts).toEqual(theirs.pages);
    expect(theirs.counts).toEqual({
      cases: 1,
      inwardMail: 1,
      rti: 1,
      rtiLate: 1,
      ethics: 1,
      archive: 1,
      followUps: 2,
      followUpsOverdue: 1,
    });
  });
});
