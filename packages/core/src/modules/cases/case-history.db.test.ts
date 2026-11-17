import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { READY_FOR_COMMITTEE_WORDS, type CaseHistory, type HistoryEntry } from '@ksdc/contracts';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { LocalStorage } from '../documents/storage.js';
import { MailIntakeService } from '../mail/mail-intake.service.js';
import { CaseIntakeService } from './case-intake.service.js';
import { CaseLifecycleService } from './case-lifecycle.service.js';
import { RespondentService } from './respondent.service.js';
import { forCopy } from './case-history.js';
import { caseHistoryFor, loadCaseHistorySources } from './case-history-sources.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * The Case history against a real database: the rows the services actually write, read by
 * the loader, built by the builder. The pure rules are in case-history.test.ts; what is
 * held here is that the loader reads what the services write, that copies of the Council's
 * letters and the papers they carry land where they belong, and that another council reads
 * nothing. Invented names throughout.
 */

const councilId = 'c4157111-1111-4111-8111-111111111111';
const otherCouncilId = 'c4157333-3333-4333-8333-333333333333';
const officer = 'c4157222-2222-4222-8222-222222222222';
const otherOfficer = 'c4157444-4444-4444-8444-444444444444';
const MAILBOX = 'intake@chst.test/INBOX';

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const correspondence = new CorrespondenceService(lifecycle, followups);
const storage = new LocalStorage();
const documents = new DocumentsService(storage);
const mail = new MailIntakeService(storage, intake, correspondence, documents, followups);
const respondents = new RespondentService();

// No sender rule: these messages come from test addresses (see council-copy.service.test.ts).
const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };
const ctx: EngineContext = { councilId, userId: officer, config };
const otherCtx: EngineContext = { councilId: otherCouncilId, userId: otherOfficer, config };

/** A one-pixel PNG, standing in for the complainant's bill. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, async (tx) => {
    await seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'CHST' });
    await tx.execute(sql`
      INSERT INTO council_config (council_id, config)
      VALUES (${councilId}::uuid, ${JSON.stringify(KSDC_CONFIG)}::jsonb)
      ON CONFLICT (council_id) DO UPDATE SET config = EXCLUDED.config
    `);
  });
  await withCouncil({ councilId: otherCouncilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId: otherCouncilId, officerId: otherOfficer, code: 'CHSO' }),
  );
  await withCouncil({ councilId, userId: officer }, (tx) => correspondence.seedTemplates(tx, ctx));
});

afterAll(async () => {
  await closeDb();
});

const asOfficer = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

let seq = 0;
const someone = (who: string) => `${who}.${++seq}.${randomUUID().slice(0, 6)}@example.in`;
const mime = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

async function ingest(tx: Tx, bytes: Buffer) {
  return mail.ingest(tx, ctx, await simpleParser(bytes), { mailbox: MAILBOX, uid: ++seq, uidValidity: '1', raw: bytes });
}

/** The complainant's own email to the intake address, with their bill attached. */
function complaint(from: string): Buffer {
  seq++;
  return mime([
    `From: Kavitha Devi <${from}>`,
    'To: intake@chst.test',
    'Subject: Complaint against my dentist',
    `Message-ID: <hist-complaint-${seq}-${randomUUID()}@mail.test>`,
    'Date: Mon, 05 Oct 2026 10:00:00 +0530',
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The crown came off within a week. The bill is attached.',
    '--b1',
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="bill.png"',
    '',
    PNG.toString('base64'),
    '--b1--',
    '',
  ]);
}

/** A letter sent from Council webmail with the intake address in Cc. */
function ccCopy(args: { subject: string; to: string }): Buffer {
  seq++;
  return mime([
    'From: Registrar CHST <registrar@chst.test>',
    `To: ${args.to}`,
    'Cc: intake@chst.test',
    `Subject: ${args.subject}`,
    `Message-ID: <hist-cc-${seq}-${randomUUID()}@chst.test>`,
    'Date: Sat, 10 Oct 2026 10:00:00 +0530',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Dear Doctor, you are called upon to explain the treatment given.',
  ]);
}

/** The officer forwarding a copy of a letter to the intake address, with a file attached. */
function forwardedCopy(args: { subject: string; to: string; file?: Buffer }): Buffer {
  seq++;
  const text = [
    'For the record.',
    '',
    '---------- Forwarded message ---------',
    'From: Registrar CHST <registrar@chst.test>',
    'Date: Fri, 9 Oct 2026 at 11:30',
    `Subject: ${args.subject}`,
    `To: ${args.to}`,
    '',
    'Sir/Madam, please send the bills, prescriptions and a timeline of your treatment.',
  ];
  const head = [
    'From: Registrar CHST <registrar@chst.test>',
    'To: intake@chst.test',
    `Subject: Fwd: ${args.subject}`,
    `Message-ID: <hist-fwd-${seq}-${randomUUID()}@chst.test>`,
    'Date: Sat, 10 Oct 2026 10:00:00 +0530',
  ];
  if (!args.file) return mime([...head, 'Content-Type: text/plain; charset=utf-8', '', ...text]);
  return mime([
    ...head,
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    ...text,
    '--b1',
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="bill-again.png"',
    '',
    args.file.toString('base64'),
    '--b1--',
    '',
  ]);
}

const entries = (h: CaseHistory) => h.timeline.filter((t): t is HistoryEntry => t.type === 'entry');
const texts = (h: CaseHistory) => entries(h).map((e) => e.text);

/** A case opened from the complainant's email, as the tray opens one. */
async function caseFromEmail(tx: Tx) {
  const email = someone('kdevi');
  const msg = await ingest(tx, complaint(email));
  const opened = await mail.openCase(tx, ctx, { mailMessageId: msg.mailMessageId, summary: 'Crown came off within a week' });
  return { ...opened, email, mailMessageId: msg.mailMessageId };
}

describe('a case through its whole life', () => {
  it('reads as one history: intake, papers, three notices (one from a copy), reply, hold, close, reopen, cancel, restore', async () => {
    await asOfficer(async (tx) => {
      // Each step on its own day in October, as typed dates are stored (06:00 UTC), so the
      // order under test is the register's and not the speed of this machine's clock.
      const oct = (d: number) => new Date(`2026-10-${String(d).padStart(2, '0')}T06:00:00Z`);
      const c = await caseFromEmail(tx);
      const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'request_docs' });
      await correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: oct(6) });
      await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'DOCUMENTS_RECEIVED', occurredAt: oct(7) });

      const dr = await respondents.add(tx, ctx, { caseFileId: c.caseFileId, fullName: 'Dr. P. Shetty', registrationNo: `KA-${seq}` });
      // Named on the 8th: created_at is the transaction's clock, which this test does not run on.
      await tx.execute(sql`UPDATE case_respondent SET created_at = ${oct(8)} WHERE id = ${dr.caseRespondentId}::uuid`);
      // Notice 1, recorded from a copy of the letter that reached the intake mailbox.
      const copy = await ingest(tx, ccCopy({ subject: `Explanation called for - ${c.caseNumber}`, to: `Dr. P. Shetty <${someone('shetty')}>` }));
      const filed = await mail.fileCouncilCopy(tx, ctx, {
        mailMessageId: copy.mailMessageId,
        caseFileId: c.caseFileId,
        mode: 'record_sent',
        sentAt: oct(10),
        caseRespondentId: dr.caseRespondentId,
      });
      expect(filed.transitioned).toBe('ISSUE_RESPONDENT_NOTICE');
      // Notice 2, sent outside the software and entered from the case page.
      await lifecycle.apply(tx, ctx, {
        caseFileId: c.caseFileId,
        event: 'ISSUE_RESPONDENT_NOTICE',
        caseRespondentId: dr.caseRespondentId,
        occurredAt: oct(12),
        notice: { serviceMode: 'speed_post', sentAt: oct(12) },
      });
      // Notice 3, drafted here and confirmed sent.
      const reminder = await correspondence.draft(tx, ctx, {
        caseFileId: c.caseFileId,
        kind: 'respondent_reminder',
        caseRespondentId: dr.caseRespondentId,
      });
      await correspondence.markSent(tx, ctx, {
        correspondenceId: reminder.correspondenceId,
        sentAt: oct(14),
        serviceMode: 'registered_post_ad',
        caseRespondentId: dr.caseRespondentId,
      });
      // A draft never sent: it must not appear.
      await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'closure_intimation' });

      const step = (event: Parameters<typeof lifecycle.apply>[2]['event'], d: number, more: object = {}) =>
        lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event, occurredAt: oct(d), ...more });
      await step('RECORD_RESPONDENT_REPLY', 16, { caseRespondentId: dr.caseRespondentId });
      await step('PUT_ON_HOLD', 18, { reason: 'Matter before the City Civil Court' });
      await step('RESUME', 20);
      await step('CLOSE', 22, { reason: 'Withdrawn by the complainant', closureReason: 'withdrawn' });
      await step('REOPEN', 24, { reason: 'Complainant asked to continue' });
      await lifecycle.cancel(tx, ctx, { caseFileId: c.caseFileId, reason: 'Opened twice by mistake' });
      await lifecycle.restore(tx, ctx, { caseFileId: c.caseFileId }, new Date(Date.now() + 1000));

      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      const t = texts(h);
      const at = (s: string | RegExp) => t.findIndex((x) => (typeof s === 'string' ? x === s : s.test(x)));

      const sequence = [
        'Complaint received by email',
        'Acknowledged; documents asked for from the complainant',
        'Documents complete',
        'Dr. P. Shetty named as a respondent on the system',
        'Notice 1 sent to Dr. P. Shetty',
        'Notice 2 sent to Dr. P. Shetty',
        'Notice 3 sent to Dr. P. Shetty',
        'Dr. P. Shetty replied',
        READY_FOR_COMMITTEE_WORDS,
        'Put on hold',
        'Hold lifted after 2 days',
        'Closed',
        'Reopened',
        'Cancelled - opened in error',
        'Restored after cancellation',
      ];
      const positions = sequence.map(at);
      expect(positions.every((p) => p > -1), JSON.stringify(t, null, 1)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);

      // The copy is on its notice's line, never an email received.
      const n1 = entries(h).find((e) => e.text === 'Notice 1 sent to Dr. P. Shetty')!;
      expect(n1.details.map((d) => d.text)).toEqual(
        expect.arrayContaining(['By email', expect.stringMatching(/^Copy on file, emailed /)]),
      );
      const emails = entries(h).filter((e) => e.kind === 'email_received');
      expect(emails.map((e) => e.text)).toEqual(['Email received from Kavitha Devi']);
      // The documents request sent from the composer is on its step's line, not a second line.
      expect(entries(h).filter((e) => e.kind === 'letter_sent')).toEqual([]);
      expect(JSON.stringify(h)).not.toContain('Closure intimation');
      // The bill came by email, kind unconfirmed, and is the committee's to see.
      expect(h.papers.map((p) => p.provenanceWords)).toEqual(['Received by email - type not confirmed']);
      expect(h.explanations.unconfirmedByEmail).toBe(1);
      // Reminders: the restore brought the chase back.
      expect(h.reminders.length).toBeGreaterThan(0);
      expect(h.reminders.some((r) => /stopped on .* when the case was cancelled/.test(r.text))).toBe(true);

      // The respondent and the summary.
      expect(h.respondents[0]!.notices.map((n) => n.how)).toEqual(['by email', 'by speed post', 'by registered post with acknowledgement due']);
      expect(h.summary.find((s) => s.key === `respondent:${dr.caseRespondentId}`)!.text).toMatch(
        /^Three notices were sent to Dr\. P\. Shetty, the last on .*; proof of service is recorded for none\. Dr\. P\. Shetty replied on /,
      );

      // A restored case has a committee copy, without the cancellation in it.
      const committee = forCopy(h, 'committee');
      expect(texts(committee)).not.toContain('Cancelled - opened in error');
      expect(JSON.stringify(committee)).not.toContain(c.email);
    });
  });
});

describe('papers and copies of the Council\'s letters', () => {
  it('a copy carrying a file already on the case leaves that paper where it was: complainant\'s, and the committee\'s', async () => {
    await asOfficer(async (tx) => {
      const c = await caseFromEmail(tx);
      const copy = await ingest(tx, forwardedCopy({ subject: `Documents required - ${c.caseNumber}`, to: c.email, file: PNG }));
      await mail.fileCouncilCopy(tx, ctx, { mailMessageId: copy.mailMessageId, caseFileId: c.caseFileId, mode: 'record_only' });

      // The copy's attachment was pointed at the bill already on the case.
      const pointed = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM mail_attachment a
        WHERE a.mail_message_id = ${copy.mailMessageId}::uuid AND a.document_id IS NOT NULL
      `);
      expect(pointed.rows[0]!.n).toBe(1);

      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(h.papers).toHaveLength(1);
      expect(h.papers[0]).toMatchObject({ provenance: 'email', provenanceWords: 'Received by email - type not confirmed' });
      expect(forCopy(h, 'committee').papers).toHaveLength(1);
      // The copy's letter, recorded from it, is a line of its own with the copy on it.
      const line = entries(h).find((e) => e.kind === 'letter_sent')!;
      expect(line.text).toMatch(/^Letter sent: Request for documents/);
      expect(line.details.map((d) => d.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Copy on file/)]));
    });
  });

  it('a letter recorded from a copy prints the same by every path: link, record as sent (draft or new), record only', async () => {
    await asOfficer(async (tx) => {
      // link: the letter is already recorded as sent; the copy is attached to it.
      const a = await caseFromEmail(tx);
      const sent = await correspondence.draft(tx, ctx, { caseFileId: a.caseFileId, kind: 'request_docs' });
      // Sent the day the copy's forward says, so the copy is that letter's beyond doubt.
      await correspondence.markSent(tx, ctx, { correspondenceId: sent.correspondenceId, sentAt: new Date('2026-10-09T06:00:00Z') });
      const linkCopy = await ingest(tx, forwardedCopy({ subject: sent.subject, to: a.email }));
      // Sure of the match, the reader may have filed it with its letter on arrival already.
      if (linkCopy.status !== 'filed') {
        await mail.fileCouncilCopy(tx, ctx, { mailMessageId: linkCopy.mailMessageId, caseFileId: a.caseFileId, mode: 'link' });
      }
      const linked = await tx.execute<{ correspondence_id: string }>(sql`
        SELECT correspondence_id FROM mail_message WHERE id = ${linkCopy.mailMessageId}::uuid`);
      expect(linked.rows[0]!.correspondence_id).toBe(sent.correspondenceId);
      const ha = await caseHistoryFor(tx, ctx, a.caseFileId);
      const stepA = entries(ha).find((e) => e.text === 'Acknowledged; documents asked for from the complainant')!;
      expect(stepA.details.map((d) => d.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Copy on file/)]));
      expect(entries(ha).filter((e) => e.kind === 'email_received')).toHaveLength(1);

      // record_sent over a draft: the draft is the letter; the step and its copy are one line.
      const b = await caseFromEmail(tx);
      const draft = await correspondence.draft(tx, ctx, { caseFileId: b.caseFileId, kind: 'request_docs' });
      const draftCopy = await ingest(tx, forwardedCopy({ subject: draft.subject, to: b.email }));
      const filedB = await mail.fileCouncilCopy(tx, ctx, { mailMessageId: draftCopy.mailMessageId, caseFileId: b.caseFileId, mode: 'record_sent' });
      expect(filedB.correspondenceId).toBe(draft.correspondenceId);
      const hb = await caseHistoryFor(tx, ctx, b.caseFileId);
      const stepB = entries(hb).find((e) => e.text === 'Acknowledged; documents asked for from the complainant')!;
      expect(stepB.details.map((d) => d.text)).toEqual(expect.arrayContaining([expect.stringMatching(/^Copy on file/)]));
      expect(entries(hb).filter((e) => e.kind === 'letter_sent')).toEqual([]);

      // record_sent with no draft: a new letter row, and the step it moved (the notice in the
      // whole-life test above is this path too).
      const c = await caseFromEmail(tx);
      const newCopy = await ingest(tx, forwardedCopy({ subject: `Documents required - ${c.caseNumber}`, to: c.email }));
      await mail.fileCouncilCopy(tx, ctx, { mailMessageId: newCopy.mailMessageId, caseFileId: c.caseFileId, mode: 'record_sent' });
      const hc = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(texts(hc)).toContain('Acknowledged; documents asked for from the complainant');
      expect(entries(hc).filter((e) => e.kind === 'email_received')).toHaveLength(1);

      // record only: no step, no milestone - only the letter's own line, with its copy.
      const d = await caseFromEmail(tx);
      const onlyCopy = await ingest(tx, forwardedCopy({ subject: `Documents required - ${d.caseNumber}`, to: d.email }));
      await mail.fileCouncilCopy(tx, ctx, { mailMessageId: onlyCopy.mailMessageId, caseFileId: d.caseFileId, mode: 'record_only' });
      const hd = await caseHistoryFor(tx, ctx, d.caseFileId);
      expect(texts(hd)).not.toContain('Acknowledged; documents asked for from the complainant');
      const line = entries(hd).find((e) => e.kind === 'letter_sent')!;
      expect(line.text).toMatch(/^Letter sent: Request for documents/);
      expect(line.committee).toBe(false);
    });
  });

  it('a copy sent back to Inward mail by a cancellation is said on its letter\'s line', async () => {
    await asOfficer(async (tx) => {
      const c = await caseFromEmail(tx);
      const copy = await ingest(tx, forwardedCopy({ subject: `Documents required - ${c.caseNumber}`, to: c.email }));
      await mail.fileCouncilCopy(tx, ctx, { mailMessageId: copy.mailMessageId, caseFileId: c.caseFileId, mode: 'record_only' });
      await lifecycle.cancel(tx, ctx, { caseFileId: c.caseFileId, reason: 'Opened twice by mistake' });
      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      const line = entries(h).find((e) => e.kind === 'letter_sent')!;
      expect(line.details.map((d) => d.text)).toContain('A copy was filed and went back to Inward mail');
      // The complaint went back too, and says so; nothing is printed as received twice.
      expect(entries(h).filter((e) => e.kind === 'email_returned')).toHaveLength(1);
      expect(() => forCopy(h, 'committee')).toThrow(/never before the committee/);
    });
  });
});

describe('a long case', () => {
  it('builds with 200 and more entries, and folds its reminder chains', async () => {
    await asOfficer(async (tx) => {
      const c = await caseFromEmail(tx);
      await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'MARK_COMPLETE_ON_ARRIVAL' });
      const start = Date.parse('2026-10-06T06:00:00Z');
      for (let i = 0; i < 110; i++) {
        const day = (k: number) => new Date(start + k * 86_400_000);
        await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'PUT_ON_HOLD', reason: `Hold ${i}`, occurredAt: day(2 * i) });
        await lifecycle.apply(tx, ctx, { caseFileId: c.caseFileId, event: 'RESUME', occurredAt: day(2 * i + 1) });
      }
      // A chase escalated five times, as the nightly tick writes it: each rung a new row.
      let from: string | null = null;
      for (let level = 0; level < 6; level++) {
        const id = randomUUID();
        await tx.execute(sql`
          INSERT INTO follow_up (id, council_id, case_file_id, stage, waiting_on_kind, title, opened_on, due_on,
                                 status, escalation_level, escalated_from_id, dedupe_key)
          VALUES (${id}::uuid, ${councilId}::uuid, ${c.caseFileId}::uuid, 'await_patient_docs', 'complainant',
                  'Complainant to send the bills', ${`2026-11-0${level + 1}`}::date, ${`2026-11-0${level + 1}`}::date,
                  ${level < 5 ? 'escalated' : 'open'}::followup_status, ${level}, ${from}::uuid,
                  ${`chain:${c.caseFileId}:${level}`})
        `);
        from = id;
      }
      const h = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(entries(h).length).toBeGreaterThanOrEqual(200);
      const chain = h.reminders.filter((r) => r.text.startsWith('Complainant to send the bills'));
      expect(chain).toEqual([expect.objectContaining({ text: expect.stringMatching(/reminded six times, 1 Nov 2026 - 6 Nov 2026; still open$/) })]);
      expect(texts(h).filter((t) => t === 'Put on hold')).toHaveLength(110);
    });
  });
});

describe('what the loader reads', () => {
  it('reads no email or letter text unless asked, and then only the complaint\'s', async () => {
    await asOfficer(async (tx) => {
      const c = await caseFromEmail(tx);
      // A second email on the case: its text is never read for the history.
      await ingest(tx, mime([
        `From: Kavitha Devi <${c.email}>`,
        'To: intake@chst.test',
        `Subject: Re: ${c.caseNumber} - more about my complaint`,
        `Message-ID: <hist-more-${++seq}-${randomUUID()}@mail.test>`,
        'Date: Tue, 06 Oct 2026 10:00:00 +0530',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'A second message with words of its own.',
      ]));
      const draft = await correspondence.draft(tx, ctx, { caseFileId: c.caseFileId, kind: 'request_docs' });
      await correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: new Date('2026-10-06T06:00:00Z') });

      // The case page's read: no bodies at all.
      const plain = await loadCaseHistorySources(tx, ctx, c.caseFileId);
      expect(plain.mail.every((m) => m.body === null)).toBe(true);
      expect(plain.letters.every((l) => l.body === null)).toBe(true);
      const page = await caseHistoryFor(tx, ctx, c.caseFileId);
      expect(page.complaint).toBeNull();
      expect(forCopy(page, 'office', { complaint: true }).complaint).toBeNull();

      // The print route's read, with both ticks: the complaint's body and the letters', no other mail.
      const full = await loadCaseHistorySources(tx, ctx, c.caseFileId, { bodies: { complaint: true, letters: true } });
      expect(full.mail.filter((m) => m.body !== null)).toHaveLength(1);
      expect(JSON.stringify(full.mail)).not.toContain('A second message');
      expect(full.letters.find((l) => l.id === draft.correspondenceId)!.body).toBeTruthy();
      const printed = await caseHistoryFor(tx, ctx, c.caseFileId, { bodies: { complaint: true, letters: true } });
      expect(forCopy(printed, 'office', { complaint: true }).complaint?.body).toContain('The crown came off within a week');
    });
  });

  it('finds a paper\'s attachment and a letter\'s copy by index, not by scanning the mailbox', async () => {
    await asOfficer(async (tx) => {
      const found = await tx.execute<{ indexname: string }>(sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND indexname IN ('mail_attachment_document_ix', 'mail_message_correspondence_ix')
        ORDER BY indexname`);
      expect(found.rows.map((r) => r.indexname)).toEqual(['mail_attachment_document_ix', 'mail_message_correspondence_ix']);
    });
  });
});

describe('another council', () => {
  it('reads nothing of this case, by its own context or under this council\'s', async () => {
    const c = await asOfficer((tx) => caseFromEmail(tx));
    // Its own session: row-level security hides the case.
    await withCouncil({ councilId: otherCouncilId, userId: otherOfficer }, async (tx) => {
      await expect(loadCaseHistorySources(tx, otherCtx, c.caseFileId)).rejects.toMatchObject({ status: 404 });
      // Even claiming this council's id in the context: the session's council decides.
      await expect(loadCaseHistorySources(tx, ctx, c.caseFileId)).rejects.toMatchObject({ status: 404 });
    });
    // This council's session, the other's context: every query names the council too.
    await asOfficer(async (tx) => {
      await expect(loadCaseHistorySources(tx, otherCtx, c.caseFileId)).rejects.toMatchObject({ status: 404 });
    });
  });
});
