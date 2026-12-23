import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { CaseIntakeService } from '../cases/case-intake.service.js';
import { CaseLifecycleService } from '../cases/case-lifecycle.service.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { LocalStorage } from '../documents/storage.js';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { MailIntakeService, type MailAssistantHook } from '../mail/mail-intake.service.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';
import { EthicsMailService, noticesAnswering } from './ethics-mail.js';
import { EthicsService } from './ethics.service.js';

/**
 * A dentist's emailed reply, from Inward mail onto its notice, against a real database.
 *
 * Every dentist and address here is invented.
 */

const councilId = 'e7430303-0303-4303-8303-030303030303';
const officer = 'e7440404-0404-4404-8404-040404040404';
const TODAY = '2026-12-22';
const NOW = new Date(`${TODAY}T06:00:00Z`);

// No sender rule unless a test sets one: the test messages come from test addresses.
const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };
const ctx: EngineContext = { councilId, userId: officer, config };

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const correspondence = new CorrespondenceService(lifecycle, followups);
let storage: LocalStorage;
let documents: DocumentsService;
let mail: MailIntakeService;
const ethics = new EthicsService();
let ethicsMail: EthicsMailService;

const officerActed = vi.fn<MailAssistantHook['officerActed']>(async () => undefined);
const hook: MailAssistantHook = { officerActed, suggestAfterSweep: async () => undefined };

const run = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  process.env.STORAGE_ROOT = `${process.cwd()}/var/test-documents`;
  storage = new LocalStorage();
  documents = new DocumentsService(storage);
  mail = new MailIntakeService(storage, intake, correspondence, documents, followups, hook);
  ethicsMail = new EthicsMailService(ethics, documents, () => mail.assistantHook);
  await withCouncil({ councilId }, (tx) => seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'ETHM' }));
});

afterAll(async () => {
  await closeDb();
});

let dentists = 0;
/** A notice to an invented dentist, sent by email on the given day unless told otherwise. */
async function sentNotice(tx: Tx, o: { email?: string; sentOn?: string | null } = {}) {
  dentists++;
  const email = o.email ?? `dentist${dentists}@reply.example`;
  const opened = await ethics.open(
    tx,
    ctx,
    {
      foundOn: '2026-12-10',
      source: 'council_noticed',
      dentistName: `Dr. Reply Dentist ${dentists}`,
      violations: [{ code: 'advert_rebates' }],
      whatWasFound: 'An invented advertisement.',
      asksToStop: true,
      asksForExplanation: true,
      email,
      emailSource: 'registration_records',
    },
    NOW,
  );
  if (o.sentOn !== null) {
    await ethics.recordSent(tx, ctx, { ethicsNoticeId: opened.ethicsNoticeId, sentOn: o.sentOn ?? '2026-12-20', sentBy: 'email' }, NOW);
  }
  return { ...opened, email };
}

// A one-pixel PNG, so a reply can carry a file the register accepts.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let seq = 0;
async function arrive(
  tx: Tx,
  o: { from: string; subject: string; body?: string; date?: string; attach?: boolean; config?: CouncilConfig },
) {
  seq++;
  const head = [
    `From: Some Dentist <${o.from}>`,
    'To: intake@example.test',
    `Subject: ${o.subject}`,
    `Message-ID: <ethics-reply-${seq}@mail.test>`,
    `Date: ${o.date ?? 'Mon, 21 Dec 2026 23:40:00 +0530'}`,
    'MIME-Version: 1.0',
  ];
  const text = o.body ?? 'Respected Sir, the post has been removed.';
  const lines = o.attach
    ? [
        ...head,
        'Content-Type: multipart/mixed; boundary="b1"',
        '',
        '--b1',
        'Content-Type: text/plain; charset=utf-8',
        '',
        text,
        '--b1',
        'Content-Type: image/png; name="removed.png"',
        'Content-Disposition: attachment; filename="removed.png"',
        'Content-Transfer-Encoding: base64',
        '',
        PNG_BASE64,
        '--b1--',
        '',
      ]
    : [...head, 'Content-Type: text/plain; charset=utf-8', '', text];
  const bytes = Buffer.from(lines.join('\r\n'), 'utf8');
  return mail.ingest(tx, { ...ctx, config: o.config ?? config }, await simpleParser(bytes), {
    mailbox: 'INBOX',
    uid: 9000 + seq,
    uidValidity: '1',
    raw: bytes,
  });
}

describe('which notice a message answers', () => {
  const notices = [
    { id: 'a', notice_no: 'KSDC/ETH/2026-27/0001', dentist_name: 'Dr. A', email: 'a@x.example', sent_on: '2026-12-01', reply_received_on: null, outcome: null },
    { id: 'b', notice_no: 'KSDC/ETH/2026-27/0002', dentist_name: 'Dr. A', email: 'a@x.example', sent_on: '2026-12-10', reply_received_on: null, outcome: null },
    { id: 'c', notice_no: 'KSDC/ETH/2026-27/0003', dentist_name: 'Dr. C', email: null, sent_on: '2026-12-12', reply_received_on: '2026-12-14', outcome: null },
  ] as const;

  it('puts the number in the subject first, then in the text, then the address', () => {
    const out = noticesAnswering(notices, {
      subject: 'Re: Notice regarding violation of the Code of Ethics [KSDC/ETH/2026-27/0003]',
      body: 'On 1 Dec you wrote: Ref: Notice No. KSDC/ETH/2026-27/0001',
      senders: ['A@X.example'],
    });
    expect(out.map((n) => [n.ethicsNoticeId, n.because])).toEqual([
      ['c', 'The subject quotes KSDC/ETH/2026-27/0003.'],
      ['a', 'The message quotes KSDC/ETH/2026-27/0001.'],
      ['b', 'It is from a@x.example, the address this notice was sent to.'],
    ]);
    expect(out[0]!.statusWords).toBe('Reply received');
  });

  it('offers the notice sent last when only the address says which', () => {
    const out = noticesAnswering(notices, { subject: 'Regarding your letter', body: '', senders: ['a@x.example'] });
    expect(out.map((n) => n.ethicsNoticeId)).toEqual(['b', 'a']);
  });

  it('offers nothing for a case number, another council, or a stranger', () => {
    expect(
      noticesAnswering(notices, {
        subject: 'Re: KSDC/COMP/2026-27/0001 and TNDC/ETH/2026-27/0001',
        body: '',
        senders: ['stranger@x.example'],
      }),
    ).toEqual([]);
  });
});

describe('a reply in Inward mail', () => {
  it('is offered its notice, files under it with its own date and its files, and leaves the tray', async () => {
    await run(async (tx) => {
      const n = await sentNotice(tx);
      const arrived = await arrive(tx, {
        from: 'someone.else@clinic.example',
        subject: `Re: Notice regarding violation of the Code of Ethics [${n.noticeNo}]`,
        attach: true,
      });
      // Nothing files itself under a notice: it is in the tray, waiting for the officer.
      expect(arrived.status).toBe('unfiled');

      const tray = await mail.tray(tx, ctx, 'unfiled');
      const hints = await ethicsMail.hintsFor(tx, ctx, tray);
      expect(hints.get(arrived.mailMessageId)).toEqual({
        ethicsNoticeId: n.ethicsNoticeId,
        noticeNo: n.noticeNo,
        because: `The subject quotes ${n.noticeNo}.`,
      });

      const before = await ethicsMail.forMessage(tx, ctx, arrived.mailMessageId);
      expect(before.filedOn).toBeNull();
      expect(before.candidates).toHaveLength(1);
      expect(before.candidates[0]).toMatchObject({ ethicsNoticeId: n.ethicsNoticeId, statusWords: 'Sent, no reply recorded' });
      // And every sent notice is there to choose from, for a reply that names none.
      expect(before.sent.map((s) => s.noticeNo)).toContain(n.noticeNo);

      officerActed.mockClear();
      const out = await ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW);
      expect(out).toEqual({ noticeNo: n.noticeNo, documentsFiled: 1, documentsHeld: 0 });

      const file = (await ethics.get(tx, ctx, n.ethicsNoticeId))!;
      expect(file.status).toBe('replied');
      // 23:40 on the 21st in India is the 21st, though it is the 21st 18:10 in UTC either way;
      // the email's own moment is kept, not noon of a typed day.
      expect(file.notice.reply_received_on).toBe('2026-12-21');
      expect(file.replies).toHaveLength(1);
      expect(file.replies[0]).toMatchObject({
        fromEmail: 'someone.else@clinic.example',
        body: 'Respected Sir, the post has been removed.',
        subject: `Re: Notice regarding violation of the Code of Ethics [${n.noticeNo}]`,
      });
      expect(new Date(file.replies[0]!.receivedAt!).toISOString()).toBe('2026-12-21T18:10:00.000Z');
      expect(file.documents).toHaveLength(1);
      expect(file.documents[0]).toMatchObject({ title: 'removed.png', document_class: 'respondent_explanation' });

      const m = await tx.execute<{ status: string; ethics_notice_id: string; case_file_id: string | null; matched_rung: string }>(sql`
        SELECT status::text, ethics_notice_id, case_file_id, matched_rung::text FROM mail_message
        WHERE id = ${arrived.mailMessageId}::uuid
      `);
      expect(m.rows[0]).toEqual({ status: 'filed', ethics_notice_id: n.ethicsNoticeId, case_file_id: null, matched_rung: 'officer' });
      expect((await mail.tray(tx, ctx, 'unfiled')).map((r) => r.id)).not.toContain(arrived.mailMessageId);

      const after = await ethicsMail.forMessage(tx, ctx, arrived.mailMessageId);
      expect(after).toEqual({
        candidates: [],
        filedOn: { ethicsNoticeId: n.ethicsNoticeId, noticeNo: n.noticeNo, dentistName: expect.stringMatching(/^Dr\. Reply Dentist/) },
        sent: [],
      });

      // The assistant is told it was not a complaint, so no suggestion is left pending on it.
      expect(officerActed).toHaveBeenCalledTimes(1);
      expect(officerActed.mock.calls[0]![3]).toEqual({
        action: 'set_aside',
        reason: `Not a complaint: filed under ethics notice ${n.noticeNo}.`,
      });

      await expect(
        ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW),
      ).rejects.toThrow(/already filed under a notice/);

      // No reminder was opened or needed at any point.
      const reminders = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM follow_up WHERE council_id = ${councilId}::uuid AND status IN ('open','snoozed')
      `);
      expect(Number(reminders.rows[0]!.n)).toBe(0);
    });
  });

  it('is offered by the address alone, and keeps a date earlier than the day the notice was recorded', async () => {
    await run(async (tx) => {
      // Emailed on the 20th in fact, but recorded as sent on the 22nd.
      const n = await sentNotice(tx, { sentOn: TODAY });
      const arrived = await arrive(tx, { from: n.email, subject: 'Regarding your letter' });

      const { candidates } = await ethicsMail.forMessage(tx, ctx, arrived.mailMessageId);
      expect(candidates.map((c) => c.because)).toEqual([`It is from ${n.email}, the address this notice was sent to.`]);

      await ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW);
      expect((await ethics.get(tx, ctx, n.ethicsNoticeId))!.notice.reply_received_on).toBe('2026-12-21');
    });
  });

  it('is not offered, and not taken, by a notice that has not gone or was cancelled', async () => {
    await run(async (tx) => {
      const unsent = await sentNotice(tx, { sentOn: null });
      const arrived = await arrive(tx, { from: unsent.email, subject: `Re: [${unsent.noticeNo}]` });
      expect((await ethicsMail.forMessage(tx, ctx, arrived.mailMessageId)).candidates).toEqual([]);
      await expect(
        ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: unsent.ethicsNoticeId }, NOW),
      ).rejects.toThrow(/has not been sent yet/);

      await ethics.cancel(tx, ctx, { ethicsNoticeId: unsent.ethicsNoticeId, reason: 'Entered twice' });
      await expect(
        ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: unsent.ethicsNoticeId }, NOW),
      ).rejects.toThrow(/was cancelled/);
      // Refused, so it is still in the tray.
      expect((await mail.tray(tx, ctx, 'unfiled')).map((r) => r.id)).toContain(arrived.mailMessageId);
    });
  });

  it('can be filed from "Set aside" when the sender rule turned it away on arrival', async () => {
    await run(async (tx) => {
      const n = await sentNotice(tx);
      // A council that takes complaints only from its Registrar's address.
      const strict: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: ['registrar@ethm.test'] };
      const arrived = await arrive(tx, { from: n.email, subject: `Re: [${n.noticeNo}]`, config: strict });
      // The rule stands: it is set aside, with its reason, exactly as before.
      expect(arrived.status).toBe('dismissed');

      // But it is still recognised there, and can be filed from there.
      const setAside = await mail.tray(tx, ctx, 'dismissed');
      expect((await ethicsMail.hintsFor(tx, ctx, setAside)).get(arrived.mailMessageId)?.noticeNo).toBe(n.noticeNo);
      expect((await ethicsMail.forMessage(tx, ctx, arrived.mailMessageId)).candidates).toHaveLength(1);

      await ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: arrived.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW);
      expect((await ethics.get(tx, ctx, n.ethicsNoticeId))!.replies).toHaveLength(1);
      expect((await mail.tray(tx, ctx, 'dismissed')).map((r) => r.id)).not.toContain(arrived.mailMessageId);
      expect((await mail.tray(tx, ctx, 'filed')).map((r) => r.id)).toContain(arrived.mailMessageId);
    });
  });

  it('records an email with no text by saying so, and a message already on a case is left alone', async () => {
    await run(async (tx) => {
      const n = await sentNotice(tx);
      const empty = await arrive(tx, { from: n.email, subject: `Re: [${n.noticeNo}]`, body: ' ', attach: true });
      await ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: empty.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW);
      expect((await ethics.get(tx, ctx, n.ethicsNoticeId))!.replies[0]!.body).toBe(
        '(The email had no text. See the files that came with it.)',
      );

      const onCase = await arrive(tx, { from: n.email, subject: 'A complaint, as it happens' });
      const opened = await mail.openCase(tx, ctx, {
        mailMessageId: onCase.mailMessageId,
        summary: 'A complaint',
        complainantName: 'Test Complainant',
      });
      expect(opened.caseFileId).toBeTruthy();
      expect(await ethicsMail.forMessage(tx, ctx, onCase.mailMessageId)).toEqual({ candidates: [], filedOn: null, sent: [] });
      await expect(
        ethicsMail.fileOnNotice(tx, ctx, { mailMessageId: onCase.mailMessageId, ethicsNoticeId: n.ethicsNoticeId }, NOW),
      ).rejects.toThrow(/already on a case/);
    });
  });
});
