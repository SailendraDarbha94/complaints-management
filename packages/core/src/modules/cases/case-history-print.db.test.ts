import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { simpleParser } from 'mailparser';
import { PDFDocument } from 'pdf-lib';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { CONFIDENTIAL_INFORMANT_WORDS, type DocumentClass } from '@ksdc/contracts';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { CorrespondenceService } from '../correspondence/correspondence.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { LocalStorage } from '../documents/storage.js';
import { MailIntakeService } from '../mail/mail-intake.service.js';
import { CaseIntakeService } from './case-intake.service.js';
import { CaseLifecycleService } from './case-lifecycle.service.js';
import { RespondentService } from './respondent.service.js';
import { generateCaseHistory, HISTORY_EXPORT_ACTION, OFFICE_ONLY_APPENDICES_MESSAGE } from './case-history-print.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * The Case history page's generation (step 2), against a real database: what the committee
 * copy carries when every kind of thing members must not see is on the case, that a
 * committee copy of a cancelled case is refused, and that every load is one attributed
 * event on an audit chain that still verifies. Invented names throughout.
 */

const councilId = 'c4158111-1111-4111-8111-111111111111';
const officer = 'c4158222-2222-4222-8222-222222222222';
const MAILBOX = 'intake@chpr.test/INBOX';

process.env.STORAGE_ROOT = join(process.cwd(), 'var', 'test-documents');

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const correspondence = new CorrespondenceService(lifecycle, followups);
const storage = new LocalStorage();
const documents = new DocumentsService(storage);
const mail = new MailIntakeService(storage, intake, correspondence, documents, followups);
const respondents = new RespondentService();

const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };
const ctx: EngineContext = { councilId, userId: officer, config };

/** A one-pixel PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function pdfOf(pages: number): Promise<Buffer> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < pages; i++) pdf.addPage();
  return Buffer.from(await pdf.save());
}

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, async (tx) => {
    await seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'CHPR' });
    await tx.execute(sql`
      UPDATE council SET address_lines = '["12 Council Road", "Bengaluru 560001"]'::jsonb
      WHERE id = ${councilId}::uuid`);
  });
  await withCouncil({ councilId, userId: officer }, (tx) => correspondence.seedTemplates(tx, ctx));
});

afterAll(async () => {
  await closeDb();
});

const asOfficer = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

let seq = 0;
const mime = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

async function ingest(tx: Tx, bytes: Buffer) {
  return mail.ingest(tx, ctx, await simpleParser(bytes), { mailbox: MAILBOX, uid: ++seq, uidValidity: '1', raw: bytes });
}

function complaint(from: string): Buffer {
  seq++;
  return mime([
    `From: Kavitha Devi <${from}>`,
    'To: intake@chpr.test',
    'Subject: Complaint against my dentist',
    `Message-ID: <print-complaint-${seq}-${randomUUID()}@mail.test>`,
    'Date: Mon, 05 Oct 2026 10:00:00 +0530',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The crown came off within a week.',
  ]);
}

/** The officer forwarding a copy of a Council letter, with a file that came with it. */
function forwardedCopy(args: { subject: string; to: string; file: Buffer; filename: string }): Buffer {
  seq++;
  return mime([
    'From: Registrar CHPR <registrar@chpr.test>',
    'To: intake@chpr.test',
    `Subject: Fwd: ${args.subject}`,
    `Message-ID: <print-fwd-${seq}-${randomUUID()}@chpr.test>`,
    'Date: Sat, 10 Oct 2026 10:00:00 +0530',
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'For the record.',
    '',
    '---------- Forwarded message ---------',
    'From: Registrar CHPR <registrar@chpr.test>',
    'Date: Fri, 9 Oct 2026 at 11:30',
    `Subject: ${args.subject}`,
    `To: ${args.to}`,
    '',
    'Sir/Madam, please send the bills.',
    '--b1',
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${args.filename}"`,
    '',
    args.file.toString('base64'),
    '--b1--',
    '',
  ]);
}

async function upload(
  tx: Tx,
  caseFileId: string,
  args: { bytes: Buffer; filename: string; title: string; documentClass?: DocumentClass },
) {
  const ticket = await documents.requestUpload('application/octet-stream');
  await storage.write(ticket.storageKey, args.bytes, 'application/octet-stream');
  return documents.commit(tx, ctx, {
    caseFileId,
    storageKey: ticket.storageKey,
    title: args.title,
    originalFilename: args.filename,
    documentClass: args.documentClass,
  });
}

/** Everything on the case that the committee must never be shown, each findable by its words. */
const SECRET = {
  mobile: '9845012345',
  address: '7 Secret Lane',
  remarks: 'Officer suspects the bill was altered',
  informant: 'Sri Hidden Witness',
  informantNote: 'Told the office by telephone',
  filenameTitle: 'IMG_20260302_114233',
  withdrawnTitle: 'OPG of another patient',
  copyFilename: 'bills-with-the-copy.png',
} as const;

/** A case carrying every kind of thing the committee copy must leave out. */
async function caseWithEverything(tx: Tx) {
  const email = `kdevi.${++seq}.${randomUUID().slice(0, 6)}@example.in`;
  const msg = await ingest(tx, complaint(email));
  const opened = await mail.openCase(tx, ctx, { mailMessageId: msg.mailMessageId, summary: 'Crown came off within a week' });
  const caseFileId = opened.caseFileId;

  // Contact details and the officer's own reading of the case.
  await tx.execute(sql`
    UPDATE party SET mobile = ${SECRET.mobile}, address_lines = ${JSON.stringify([SECRET.address, 'Mysuru'])}::jsonb
    WHERE id = (SELECT party_id FROM case_party WHERE case_file_id = ${caseFileId}::uuid AND role = 'complainant')`);
  await tx.execute(sql`UPDATE case_file SET remarks = ${SECRET.remarks} WHERE id = ${caseFileId}::uuid`);

  // A confidential informant. Nothing in the software writes the flag yet, so it is seeded.
  const informant = await tx.execute<{ id: string }>(sql`
    INSERT INTO party (council_id, full_name, mobile, is_confidential)
    VALUES (${councilId}::uuid, ${SECRET.informant}, '9900990099', true) RETURNING id`);
  await tx.execute(sql`
    INSERT INTO case_party (council_id, case_file_id, party_id, role, note)
    VALUES (${councilId}::uuid, ${caseFileId}::uuid, ${informant.rows[0]!.id}::uuid, 'informant', ${SECRET.informantNote})`);

  // Papers: a photo titled only by its filename, the dentist's explanation (a 3-page PDF)
  // whose title names the informant, and one withdrawn as misfiled.
  await upload(tx, caseFileId, { bytes: PNG, filename: `${SECRET.filenameTitle}.jpg`, title: SECRET.filenameTitle });
  const explanation = await upload(tx, caseFileId, {
    bytes: await pdfOf(3),
    filename: 'reply.pdf',
    title: `Reply naming ${SECRET.informant}`,
    documentClass: 'respondent_explanation',
  });
  const wrong = await upload(tx, caseFileId, { bytes: await pdfOf(1), filename: 'opg.pdf', title: SECRET.withdrawnTitle });
  await documents.markMisfiled(tx, ctx, { documentId: wrong.documentId, reason: 'Belongs to another case' });

  // A letter sent, and a copy of a Council letter carrying a paper of its own.
  const draft = await correspondence.draft(tx, ctx, { caseFileId, kind: 'request_docs' });
  await correspondence.markSent(tx, ctx, { correspondenceId: draft.correspondenceId, sentAt: new Date('2026-10-06T06:00:00Z') });
  // Different bytes from the photo above, so it is a paper of its own and not a duplicate.
  const copyFile = Buffer.concat([PNG, Buffer.from([0, 1, 2, 3])]);
  const copy = await ingest(tx, forwardedCopy({ subject: `Documents required - ${opened.caseNumber}`, to: email, file: copyFile, filename: SECRET.copyFilename }));
  // Sure of the match, the reader may have filed it with its letter on arrival already.
  if (copy.status !== 'filed') {
    await mail.fileCouncilCopy(tx, ctx, { mailMessageId: copy.mailMessageId, caseFileId, mode: 'record_only' });
  }

  // A respondent, so there is a notice and its letter and dispatch details on the case.
  const dr = await respondents.add(tx, ctx, { caseFileId, fullName: 'Dr. P. Shetty', registrationNo: `KA-P-${seq}` });
  await lifecycle.apply(tx, ctx, { caseFileId, event: 'DOCUMENTS_RECEIVED' });
  await lifecycle.apply(tx, ctx, {
    caseFileId,
    event: 'ISSUE_RESPONDENT_NOTICE',
    caseRespondentId: dr.caseRespondentId,
    notice: { serviceMode: 'speed_post', sentAt: new Date() },
  });

  return { caseFileId, caseNumber: opened.caseNumber, email, explanation, letterSubject: draft.subject };
}

/** Every key and value in a JSON tree, with the path to it. */
function walk(value: unknown, path: string[] = [], out: Array<{ path: string[]; value: unknown }> = []) {
  out.push({ path, value });
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, String(i)], out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, [...path, k], out);
  return out;
}

const empty = (v: unknown) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && Object.keys(v).length === 0);

/** Keys a committee copy may carry only empty: they exist in the shape, never in the content. */
const NEVER_FILLED = ['mobile', 'email', 'addressLines', 'address_lines', 'filename', 'body', 'remarks', 'merge_context', 'mergeContext', 'copy_mail_id', 'copyMailId', 'original', 'letter', 'despatchNo', 'by', 'enteredOn', 'referrerDueOn', 'complaint', 'letters', 'reminders', 'rti'];

describe('the committee copy, walked field by field', () => {
  it('carries no contact, remark, filename, text, letter, copy, reminder, withdrawn paper or confidential name', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      const printed = await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'committee' });
      const nodes = walk(JSON.parse(JSON.stringify(printed)));

      // Keys that must be empty wherever they appear.
      for (const n of nodes) {
        const key = n.path.at(-1);
        if (key && NEVER_FILLED.includes(key)) expect(empty(n.value), `${n.path.join('.')} = ${JSON.stringify(n.value)}`).toBe(true);
      }
      expect(printed.history.withdrawn).toEqual({ count: 0, reasons: [] });
      // Only what happened on the case: no reminder, letter, email, call, note or RTI line.
      const kinds = new Set(printed.history.timeline.flatMap((t) => (t.type === 'entry' ? [t.kind] : [])));
      for (const k of ['reminder', 'letter_sent', 'letter_received', 'email_received', 'email_returned', 'original_returned', 'call', 'note', 'rti']) {
        expect(kinds.has(k as never), k).toBe(false);
      }
      expect(kinds.has('event')).toBe(true);

      // No string anywhere says any of it.
      const strings = nodes.filter((n) => typeof n.value === 'string').map((n) => ({ at: n.path.join('.'), s: n.value as string }));
      const banned = [
        SECRET.mobile,
        '9900990099',
        SECRET.address,
        c.email,
        SECRET.remarks,
        SECRET.informant,
        SECRET.informantNote,
        SECRET.withdrawnTitle,
        'Belongs to another case',
        SECRET.copyFilename,
        'reply.pdf',
        c.letterSubject,
        'Request for documents', // the letter's kind: no letter is on the committee copy
        'With the copy of', // a paper that came with a copy of a Council letter
        'Copy on file',
      ];
      for (const b of banned) {
        const hit = strings.find((x) => x.s.toLowerCase().includes(b.toLowerCase()));
        expect(hit, `"${b}" found at ${hit?.at}`).toBeUndefined();
      }
      // Never a title that is only the filename, with or without its extension.
      for (const x of strings) {
        expect(x.s.toLowerCase(), x.at).not.toBe(SECRET.filenameTitle.toLowerCase());
        expect(x.s.toLowerCase(), x.at).not.toBe(`${SECRET.filenameTitle}.jpg`.toLowerCase());
      }
      // Papers from the copy are not there at all; the photo is, by its kind.
      // Filed in one transaction, the papers share a moment and fall back to their random
      // ids for order, so the order is not what is held here.
      const titles = printed.history.papers.map((p) => p.title);
      expect(titles).toHaveLength(2);
      expect(titles).toEqual(expect.arrayContaining([null, `Reply naming ${CONFIDENTIAL_INFORMANT_WORDS}`]));
      // The informant is there, as the register's words for one.
      expect(printed.history.parties.find((p) => p.role === 'informant')!.name).toBe(CONFIDENTIAL_INFORMANT_WORDS);
      expect(JSON.stringify(printed)).toContain(CONFIDENTIAL_INFORMANT_WORDS);

      // And the office copy of the same case has all of it, so the walk is not vacuous.
      const office = JSON.stringify(await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office' }));
      for (const s of [SECRET.mobile, SECRET.remarks, SECRET.informant, c.email, 'With the copy of']) expect(office).toContain(s);
    });
  });

  it('takes out the informant\'s name however the officer typed it', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      await upload(tx, c.caseFileId, { bytes: await pdfOf(2), filename: 'a.pdf', title: 'Statement of SRI HIDDEN WITNESS' });
      await upload(tx, c.caseFileId, { bytes: await pdfOf(4), filename: 'b.pdf', title: 'Statement of Hidden  Witness' });
      await tx.execute(sql`
        UPDATE case_file SET summary = 'hidden witness says the bill was altered' WHERE id = ${c.caseFileId}::uuid`);

      const committee = JSON.stringify(await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'committee' })).toLowerCase();
      for (const form of ['hidden witness', 'hidden  witness']) expect(committee, form).not.toContain(form);
      expect(committee).toContain('statement of informant (confidential)');
      expect(committee).toContain('informant (confidential) says the bill was altered');

      // The office copy still has the names as typed.
      const office = JSON.stringify(await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office' }));
      for (const typed of ['SRI HIDDEN WITNESS', 'Hidden  Witness', 'hidden witness says']) expect(office).toContain(typed);
    });
  });

  it('refuses to carry the complaint or the letters', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      for (const ticks of [{ complaint: true }, { letters: true }]) {
        await expect(generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'committee', ...ticks })).rejects.toThrow(
          OFFICE_ONLY_APPENDICES_MESSAGE,
        );
      }
    });
  });
});

describe('section 3a', () => {
  it('lists the dentist\'s explanation with its page count', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      expect(c.explanation.pageCount).toBe(3);
      for (const copy of ['office', 'committee'] as const) {
        const { history } = await generateCaseHistory(tx, ctx, c.caseFileId, { copy });
        expect(history.explanations.papers.map((p) => p.pages)).toEqual([3]);
        expect(history.explanations.noExplanation).toBe(false);
      }
    });
  });
});

describe('the office copy', () => {
  it('reads the complaint and the letters only when ticked', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      const plain = await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office' });
      expect(plain.history.complaint).toBeNull();
      expect(plain.history.letters.every((l) => l.body === null)).toBe(true);
      const full = await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office', complaint: true, letters: true });
      expect(full.history.complaint?.body).toContain('The crown came off within a week');
      expect(full.history.letters.some((l) => Boolean(l.body))).toBe(true);
      expect(full.generatedBy).toBe('Test Officer');
      expect(full.generatedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
});

describe('a cancelled case', () => {
  it('has no committee copy, says why in plain words, and logs nothing for the refusal', async () => {
    await asOfficer(async (tx) => {
      const c = await caseWithEverything(tx);
      await lifecycle.cancel(tx, ctx, { caseFileId: c.caseFileId, reason: 'Opened twice by mistake' });
      const exports = () =>
        tx.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM audit.events
          WHERE council_id = ${councilId}::uuid AND action = ${HISTORY_EXPORT_ACTION} AND entity_id = ${c.caseFileId}::uuid`);
      const before = (await exports()).rows[0]!.n;
      await expect(generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'committee' })).rejects.toThrow(
        'A committee copy cannot be made of a cancelled case: it was opened in error and was never before the committee.',
      );
      expect((await exports()).rows[0]!.n).toBe(before);
      // The office copy still opens, and says it is cancelled.
      const office = await generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office' });
      expect(office.history.header.cancelled).toBe(true);
      expect((await exports()).rows[0]!.n).toBe(before + 1);
    });
  });
});

describe('every load is logged', () => {
  it('as one attributed EXPORT_GENERATED event, whose number is the printed reference', async () => {
    const c = await asOfficer((tx) => caseWithEverything(tx));
    const first = await asOfficer((tx) => generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office', complaint: true }));
    const second = await asOfficer((tx) => generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'committee' }));
    expect(second.reference).toBeGreaterThan(first.reference);

    const rows = await asOfficer((tx) =>
      tx.execute<{
        seq: string;
        actor_user_id: string | null;
        case_file_id: string;
        entity_table: string;
        after: Record<string, unknown>;
        metadata: Record<string, unknown>;
      }>(sql`
        SELECT seq, actor_user_id, case_file_id, entity_table, after, metadata FROM audit.events
        WHERE council_id = ${councilId}::uuid AND action = ${HISTORY_EXPORT_ACTION} AND entity_id = ${c.caseFileId}::uuid
        ORDER BY seq`),
    );
    // One per load, no more: nothing else the generation does writes an export event.
    expect(rows.rows.map((r) => Number(r.seq))).toEqual([first.reference, second.reference]);
    for (const r of rows.rows) {
      expect(r.actor_user_id).toBe(officer);
      expect(r.metadata.unattributed).toBe(false);
      expect(r.case_file_id).toBe(c.caseFileId);
      expect(r.entity_table).toBe('case_file');
    }
    // What was in each copy is in the hashed part of the event.
    expect(rows.rows[0]!.after).toEqual({
      kind: 'case_history',
      copy: 'office',
      complaint: true,
      letters: false,
      complaintTicked: true,
      lettersTicked: false,
      entries: first.history.timeline.filter((t) => t.type === 'entry').length,
    });
    expect(rows.rows[1]!.after).toMatchObject({
      kind: 'case_history',
      copy: 'committee',
      complaint: false,
      letters: false,
      complaintTicked: false,
      lettersTicked: false,
    });

    // A load writes nothing else: generating the same copy again adds exactly one event.
    const count = () =>
      asOfficer((tx) =>
        tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM audit.events WHERE council_id = ${councilId}::uuid`),
      );
    const before = (await count()).rows[0]!.n;
    await asOfficer((tx) => generateCaseHistory(tx, ctx, c.caseFileId, { copy: 'office' }));
    expect((await count()).rows[0]!.n).toBe(before + 1);
  });

  it('records what the copy carries, not only what was ticked', async () => {
    // A complaint that came by post: there is no complaint email, so no text to print.
    const posted = await asOfficer((tx) =>
      intake.create(tx, ctx, {
        summary: 'Came by post',
        receivedAt: new Date('2026-10-01T05:30:00Z'),
        complainant: { fullName: 'Smt. Posted Complainant' },
      }),
    );
    const printed = await asOfficer((tx) =>
      generateCaseHistory(tx, ctx, posted.caseFileId, { copy: 'office', complaint: true, letters: true }),
    );
    expect(printed.history.complaint).toBeNull();
    expect(printed.history.letters).toEqual([]);
    const row = await asOfficer((tx) =>
      tx.execute<{ after: Record<string, unknown> }>(sql`
        SELECT after FROM audit.events WHERE council_id = ${councilId}::uuid AND seq = ${printed.reference}`),
    );
    expect(row.rows[0]!.after).toMatchObject({ complaint: false, letters: false, complaintTicked: true, lettersTicked: true });
  });

  it('leaves the audit chain whole', async () => {
    const c = await asOfficer((tx) => caseWithEverything(tx));
    for (const copy of ['office', 'committee', 'office'] as const) {
      await asOfficer((tx) => generateCaseHistory(tx, ctx, c.caseFileId, { copy }));
    }
    const broken = await asOfficer((tx) =>
      tx.execute<{ broken_seq: string; reason: string }>(sql`SELECT * FROM audit.verify_chain(${councilId}::uuid)`),
    );
    expect(broken.rows).toEqual([]);
  });
});

describe('migration 0023', () => {
  it('gives every version a nullable page count that must be positive', async () => {
    await asOfficer(async (tx) => {
      const col = await tx.execute<{ data_type: string; is_nullable: string }>(sql`
        SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'document_version' AND column_name = 'page_count'`);
      expect(col.rows).toEqual([{ data_type: 'integer', is_nullable: 'YES' }]);
      const check = await tx.execute<{ conname: string }>(sql`
        SELECT conname FROM pg_constraint WHERE conname = 'document_version_page_count_positive'`);
      expect(check.rows).toHaveLength(1);
    });
  });
});
