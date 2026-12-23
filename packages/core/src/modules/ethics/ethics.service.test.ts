import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import type { EngineContext } from '../followups/followup.service.js';
import { makeCaseFile, makeRespondent, seedCouncilAndOfficer } from '../../test-support/fixtures.js';
import { EthicsService, type OpenEthicsNoticeInput } from './ethics.service.js';

/**
 * The register of ethics notices against a real database.
 *
 * Every dentist, clinic and address here is invented. Nothing is ever deleted - the
 * application role has no DELETE grant - so each test names its own dentist and the reset
 * cancels whatever the last test left unsent.
 */

let db: Db;
const councilId = 'e7410101-0101-4101-8101-010101010101';
const officer = 'e7420202-0202-4202-8202-020202020202';
const ethics = new EthicsService();

const config: CouncilConfig = KSDC_CONFIG;
const ctx: EngineContext = { councilId, userId: officer, config };

/** Mid-morning IST on the given day, so `todayIn('Asia/Kolkata')` lands on that date. */
const at = (isoDate: string) => new Date(`${isoDate}T04:00:00Z`);
const TODAY = '2026-12-22';

const run = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

beforeAll(async () => {
  db = initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'ETHK' }),
  );
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await withCouncil({ councilId }, (tx) =>
    tx.execute(sql`UPDATE ethics_notice SET cancelled_at = now(), cancellation_reason = 'test reset'
                   WHERE council_id = ${councilId}::uuid AND sent_on IS NULL AND cancelled_at IS NULL`),
  );
});

const NOTICE: OpenEthicsNoticeInput = {
  foundOn: '2026-12-20',
  source: 'council_noticed',
  dentistName: 'Dr. Invented Dentist',
  registrationNo: 'T-1001',
  clinicName: 'Invented Dental Care',
  place: 'Mysuru',
  violations: [{ code: 'advert_false_promises' }],
  whatWasFound: 'An advertisement on the clinic page promising "painless implants, 50% off".',
  medium: 'instagram',
  link: 'https://instagram.example/invented',
  asksToStop: true,
  asksForExplanation: false,
};

function open(tx: Tx, over: Partial<OpenEthicsNoticeInput> = {}) {
  return ethics.open(tx, ctx, { ...NOTICE, ...over }, at(TODAY));
}

async function file(tx: Tx, id: string) {
  const f = await ethics.get(tx, ctx, id);
  if (!f) throw new Error('notice not found');
  return f;
}

describe('opening a notice', () => {
  it('takes a number in the ETH series and waits for an email address', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId, noticeNo } = await open(tx);
      expect(noticeNo).toMatch(/^ETHK\/ETH\/2026-27\/\d{4}$/);

      const f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('email_needed');
      expect(f.statusWords).toBe('Email address needed');
      expect(f.notice.violations).toEqual([
        {
          code: 'advert_false_promises',
          label: 'Advertisement involving demeaning solicitation or false promises, including on social media',
          clauses: ['8.1.1'],
        },
      ]);
      expect(f.notice.reply_days).toBe(7);

      const allocated = await tx.execute<{ formatted: string }>(sql`
        SELECT formatted FROM number_allocation
        WHERE council_id = ${councilId}::uuid AND series = 'ETH' AND formatted = ${noticeNo}
      `);
      expect(allocated.rows).toHaveLength(1);
    });
  });

  it('is ready to send when the address is known from the start', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, {
        dentistName: 'Dr. Ready Dentist',
        registrationNo: 'T-1002',
        email: '  Clinic@Ready.Example ',
        emailSource: 'website_or_social',
      });
      const f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('ready');
      expect(f.notice.email).toBe('clinic@ready.example');
      expect(f.notice.email_source).toBe('website_or_social');
    });
  });

  it('keeps the officer own words for a violation that is not on the list', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, {
        dentistName: 'Dr. Other Dentist',
        registrationNo: 'T-1003',
        violations: [
          { code: 'other', label: 'Offering dental treatment at a salon', clauses: ['9.1', ' '] },
          { code: 'advert_rebates' },
          { code: 'advert_rebates' },
        ],
      });
      const f = await file(tx, ethicsNoticeId);
      expect(f.notice.violations.map((v) => v.code)).toEqual(['other', 'advert_rebates']);
      expect(f.notice.violations[0]).toEqual({
        code: 'other',
        label: 'Offering dental treatment at a salon',
        clauses: ['9.1'],
      });
    });
  });

  it('refuses a notice that is missing what a notice needs, in plain words', async () => {
    await run(async (tx) => {
      await expect(open(tx, { violations: [] })).rejects.toThrow(/Tick at least one violation/);
      await expect(open(tx, { violations: [{ code: 'no_such_code' }] })).rejects.toThrow(/not on the list/);
      await expect(open(tx, { violations: [{ code: 'other', label: ' ' }] })).rejects.toThrow(/in your own words/);
      await expect(open(tx, { asksToStop: false, asksForExplanation: false })).rejects.toThrow(/asks of the dentist/);
      await expect(open(tx, { foundOn: '2026-12-23' })).rejects.toThrow(/cannot be in the future/);
      await expect(open(tx, { dentistName: '  ' })).rejects.toThrow(/name of the dentist/);
      await expect(open(tx, { whatWasFound: '' })).rejects.toThrow(/Describe what was found/);
      await expect(open(tx, { email: 'not-an-address', emailSource: 'phone_call' })).rejects.toThrow(
        /does not look like an email address/,
      );
      await expect(open(tx, { email: 'a@b.example' })).rejects.toThrow(/where the email address was found/);
    });
  });
});

describe('finding the email address', () => {
  it('records the address with where it came from, and the notice becomes ready', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, { dentistName: 'Dr. Search Dentist', registrationNo: 'T-2001' });

      await ethics.recordEmailSearch(tx, ctx, {
        ethicsNoticeId,
        searchNotes: 'Not in the registration file. Rang the clinic 21 Dec, no answer.',
      });
      let f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('email_needed');
      expect(f.notice.search_notes).toContain('Rang the clinic');

      await expect(
        ethics.recordEmailSearch(tx, ctx, { ethicsNoticeId, email: 'found@search.example' }),
      ).rejects.toThrow(/where the email address was found/);

      await ethics.recordEmailSearch(tx, ctx, {
        ethicsNoticeId,
        email: 'found@search.example',
        emailSource: 'phone_call',
        emailSourceNote: 'Given by the receptionist',
      });
      f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('ready');
      expect(f.notice.email).toBe('found@search.example');
      expect(f.notice.email_source_note).toBe('Given by the receptionist');
      // The running note is left alone when it is not sent.
      expect(f.notice.search_notes).toContain('Rang the clinic');

      await ethics.recordEmailSearch(tx, ctx, { ethicsNoticeId, email: '' });
      f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('email_needed');
      expect(f.notice.email_source).toBeNull();
    });
  });

  it('finds a dentist the register already knows: an earlier notice, or a complaint case', async () => {
    await run(async (tx) => {
      await open(tx, {
        dentistName: 'Dr. Lookup Zephyrine',
        registrationNo: 'T-2002',
        email: 'zephyrine@lookup.example',
        emailSource: 'registration_records',
      });
      const caseFileId = await makeCaseFile(tx, { councilId, serial: 9201, councilCode: 'ETHK' });
      await makeRespondent(tx, { councilId, caseFileId, name: 'Dr Lookup Quillon' });

      const byName = await ethics.lookupDentist(tx, ctx, 'zephyr');
      expect(byName).toHaveLength(1);
      expect(byName[0]).toMatchObject({
        from: 'notice',
        name: 'Dr. Lookup Zephyrine',
        registrationNo: 'T-2002',
        email: 'zephyrine@lookup.example',
      });

      const byReg = await ethics.lookupDentist(tx, ctx, 't-2002');
      expect(byReg.map((k) => k.name)).toEqual(['Dr. Lookup Zephyrine']);

      const fromCase = await ethics.lookupDentist(tx, ctx, 'Quillon');
      expect(fromCase).toHaveLength(1);
      expect(fromCase[0]).toMatchObject({ from: 'case', ref: 'ETHK/COMP/2026-27/9201' });

      // Two letters is not a search.
      expect(await ethics.lookupDentist(tx, ctx, 'ze')).toEqual([]);
    });
  });
});

describe('the wording of the notice', () => {
  it('is written from the details, and follows them until the officer edits it', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId, noticeNo } = await open(tx, { dentistName: 'Dr. Wording Dentist', registrationNo: 'T-3001' });

      const first = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));
      expect(first.edited).toBe(false);
      // Nothing is stored for reading it: opening the page leaves no trace.
      expect(first.correspondenceId).toBeNull();
      expect(first.subject).toBe(`Notice regarding violation of the Code of Ethics [${noticeNo}]`);
      expect(first.body).toContain('Dr. Wording Dentist');
      expect(first.body).toContain('(Clause 8.1.1)');

      await ethics.update(
        tx,
        ctx,
        { ...NOTICE, ethicsNoticeId, dentistName: 'Dr. Wording Dentist', registrationNo: 'T-3001', violations: [{ code: 'specialist_claim' }] },
        at(TODAY),
      );
      const second = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));
      expect(second.body).toContain('(Clause 8.3.3)');
      expect(second.body).not.toContain('(Clause 8.1.1)');

      const stored = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM correspondence WHERE ethics_notice_id = ${ethicsNoticeId}::uuid
      `);
      expect(Number(stored.rows[0]!.n)).toBe(0);
    });
  });

  it('keeps wording the officer wrote, says when the details have moved on, and can start again', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId, noticeNo } = await open(tx, { dentistName: 'Dr. Edited Dentist', registrationNo: 'T-3002' });

      const saved = await ethics.saveWording(
        tx,
        ctx,
        { ethicsNoticeId, subject: 'Your advertisement', body: 'Respected Doctor,\n\nPlease take it down.\n\n' },
        at(TODAY),
      );
      // The number is put back: it is the only thing a reply is matched by.
      expect(saved.subject).toBe(`Your advertisement [${noticeNo}]`);
      expect(saved.body).toBe('Respected Doctor,\n\nPlease take it down.');

      await expect(
        ethics.saveWording(tx, ctx, { ethicsNoticeId, subject: 'x', body: '   ' }, at(TODAY)),
      ).rejects.toThrow(/has no wording/);

      let draft = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));
      expect(draft).toMatchObject({ edited: true, outOfDate: false, body: 'Respected Doctor,\n\nPlease take it down.' });

      await ethics.update(
        tx,
        ctx,
        { ...NOTICE, ethicsNoticeId, dentistName: 'Dr. Edited Dentist', registrationNo: 'T-3002', replyDays: 15 },
        at(TODAY),
      );
      draft = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));
      expect(draft).toMatchObject({ edited: true, outOfDate: true });
      expect(draft.body).toBe('Respected Doctor,\n\nPlease take it down.');

      draft = await ethics.composeNotice(tx, ctx, { ethicsNoticeId, reset: true }, at(TODAY));
      expect(draft).toMatchObject({ edited: false, outOfDate: false });
      expect(draft.body).toContain('within 15 days');
      // Thrown away for good: the next reading is from the details again.
      draft = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));
      expect(draft).toMatchObject({ edited: false, correspondenceId: saved.correspondenceId });
      expect(draft.body).toContain('within 15 days');

      // And when it is sent, that one row becomes the letter: there is never a second.
      await ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: TODAY, sentBy: 'courier' }, at(TODAY));
      const letters = await tx.execute<{ id: string }>(sql`
        SELECT id FROM correspondence WHERE ethics_notice_id = ${ethicsNoticeId}::uuid
      `);
      expect(letters.rows.map((l) => l.id)).toEqual([saved.correspondenceId]);
      expect((await file(tx, ethicsNoticeId)).letter?.body).toContain('within 15 days');
    });
  });
});

describe('sending', () => {
  it('will not record a notice as emailed to nobody, but lets it go another way', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, { dentistName: 'Dr. Postal Dentist', registrationNo: 'T-4001' });
      await expect(
        ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: TODAY, sentBy: 'email' }, at(TODAY)),
      ).rejects.toThrow(/no email address on this notice/);

      await ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: TODAY, sentBy: 'registered_post_ad' }, at(TODAY));
      const f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('sent');
      expect(f.statusWords).toBe('Sent, no reply recorded');
      expect(f.notice.sent_by).toBe('registered_post_ad');
      expect(f.letter?.sentAt).not.toBeNull();
    });
  });

  it('keeps a sent notice exactly as it went', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, {
        dentistName: 'Dr. Sent Dentist',
        registrationNo: 'T-4002',
        email: 'sent@dentist.example',
        emailSource: 'registration_records',
      });
      const draft = await ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY));

      await expect(
        ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: '2026-12-23', sentBy: 'email' }, at(TODAY)),
      ).rejects.toThrow(/cannot be in the future/);
      await expect(
        ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: '2026-12-19', sentBy: 'email' }, at(TODAY)),
      ).rejects.toThrow(/before the day the violation came to notice/);

      await ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: TODAY, sentBy: 'email', despatchNo: 'ETHK/901/2026-27' }, at(TODAY));

      const f = await file(tx, ethicsNoticeId);
      expect(f.notice.sent_on).toBe(TODAY);
      expect(f.letter).toMatchObject({ subject: draft.subject, body: draft.body, despatchNo: 'ETHK/901/2026-27' });

      const letter = await tx.execute<{ to_email: string; sent_day: string; kind: string }>(sql`
        SELECT to_email, to_char(sent_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS sent_day, kind::text
        FROM correspondence WHERE id = ${f.letter!.id}::uuid
      `);
      expect(letter.rows[0]).toEqual({ to_email: 'sent@dentist.example', sent_day: TODAY, kind: 'ethics_cease_desist' });

      await expect(
        ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: TODAY, sentBy: 'email' }, at(TODAY)),
      ).rejects.toThrow(/already recorded as sent/);
      await expect(
        ethics.update(tx, ctx, { ...NOTICE, ethicsNoticeId }, at(TODAY)),
      ).rejects.toThrow(/cannot be changed: the register keeps it as it went/);
      await expect(
        ethics.recordEmailSearch(tx, ctx, { ethicsNoticeId, email: 'other@dentist.example', emailSource: 'other' }),
      ).rejects.toThrow(/cannot be changed/);
      await expect(
        ethics.saveWording(tx, ctx, { ethicsNoticeId, subject: 's', body: 'b' }, at(TODAY)),
      ).rejects.toThrow(/cannot be reworded/);
      await expect(ethics.cancel(tx, ctx, { ethicsNoticeId, reason: 'mistake' })).rejects.toThrow(
        /cannot be cancelled as opened by mistake/,
      );

      // Reading the wording again gives the letter as it went, even a day later.
      const after = await ethics.composeNotice(tx, ctx, { ethicsNoticeId, reset: true }, at('2026-12-30'));
      expect(after.body).toBe(draft.body);
    });
  });

  it('refuses an outward number already used on another letter', async () => {
    await run(async (tx) => {
      const a = await open(tx, { dentistName: 'Dr. Outward One', registrationNo: 'T-4003' });
      const b = await open(tx, { dentistName: 'Dr. Outward Two', registrationNo: 'T-4004' });
      await ethics.recordSent(tx, ctx, { ethicsNoticeId: a.ethicsNoticeId, sentOn: TODAY, sentBy: 'speed_post', despatchNo: 'ETHK/902/2026-27' }, at(TODAY));
      await expect(
        ethics.recordSent(tx, ctx, { ethicsNoticeId: b.ethicsNoticeId, sentOn: TODAY, sentBy: 'speed_post', despatchNo: 'ETHK/902/2026-27' }, at(TODAY)),
      ).rejects.toThrow(/already recorded against another letter/);
    });
  });
});

describe('afterwards', () => {
  it('records a reply and how it ended, and opens no reminder at any point', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId } = await open(tx, {
        dentistName: 'Dr. Reply Dentist',
        registrationNo: 'T-5001',
        email: 'reply@dentist.example',
        emailSource: 'registration_records',
      });

      await expect(
        ethics.recordReply(tx, ctx, { ethicsNoticeId, receivedOn: TODAY, summary: 'Removed.' }, at(TODAY)),
      ).rejects.toThrow(/once the notice has been sent/);
      await expect(
        ethics.recordOutcome(tx, ctx, { ethicsNoticeId, outcome: 'complied', on: TODAY }, at(TODAY)),
      ).rejects.toThrow(/once the notice has been sent/);

      await ethics.recordSent(tx, ctx, { ethicsNoticeId, sentOn: '2026-12-21', sentBy: 'email' }, at(TODAY));

      await expect(
        ethics.recordReply(tx, ctx, { ethicsNoticeId, receivedOn: '2026-12-20', summary: 'x' }, at(TODAY)),
      ).rejects.toThrow(/before the notice went/);

      await ethics.recordReply(
        tx,
        ctx,
        { ethicsNoticeId, receivedOn: TODAY, summary: 'Says the page is run by an agency.', fromEmail: 'reply@dentist.example' },
        at(TODAY),
      );
      let f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('replied');
      expect(f.notice.reply_received_on).toBe(TODAY);
      expect(f.replies).toHaveLength(1);
      expect(f.replies[0]).toMatchObject({ body: 'Says the page is run by an agency.', fromEmail: 'reply@dentist.example' });

      // A second, earlier-dated letter moves the first-reply date back; a later one would not.
      await ethics.recordReply(tx, ctx, { ethicsNoticeId, receivedOn: '2026-12-21', summary: 'Telephoned first.' }, at(TODAY));
      f = await file(tx, ethicsNoticeId);
      expect(f.notice.reply_received_on).toBe('2026-12-21');
      expect(f.replies).toHaveLength(2);

      await expect(
        ethics.recordOutcome(tx, ctx, { ethicsNoticeId, outcome: 'no_reply', on: TODAY }, at(TODAY)),
      ).rejects.toThrow(/cannot end as "No reply"/);
      await expect(
        ethics.recordOutcome(tx, ctx, { ethicsNoticeId, outcome: 'other', on: TODAY }, at(TODAY)),
      ).rejects.toThrow(/needs a note/);

      await ethics.recordOutcome(tx, ctx, { ethicsNoticeId, outcome: 'disputed', on: TODAY }, at(TODAY));
      f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('finished');
      expect(f.statusWords).toBe('Disputed by the dentist');

      // It can be said again when more is known.
      await ethics.recordOutcome(tx, ctx, { ethicsNoticeId, outcome: 'complied', note: 'Page taken down.', on: TODAY }, at(TODAY));
      f = await file(tx, ethicsNoticeId);
      expect(f.statusWords).toBe('Complied');
      expect(f.notice.outcome_note).toBe('Page taken down.');

      const reminders = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM follow_up WHERE council_id = ${councilId}::uuid
      `);
      expect(Number(reminders.rows[0]!.n)).toBe(0);
    });
  });
});

describe('a notice opened by mistake', () => {
  it('is cancelled with a reason, keeps its number, and can be restored', async () => {
    await run(async (tx) => {
      const { ethicsNoticeId, noticeNo } = await open(tx, { dentistName: 'Dr. Mistake Dentist', registrationNo: 'T-6001' });
      expect(await ethics.unsentCount(tx, ctx)).toBe(1);

      await expect(ethics.cancel(tx, ctx, { ethicsNoticeId, reason: '  ' })).rejects.toThrow(/needs a reason/);
      await ethics.cancel(tx, ctx, { ethicsNoticeId, reason: 'Entered twice.' });

      let f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('cancelled');
      expect(f.notice.notice_no).toBe(noticeNo);
      expect(f.notice.cancellation_reason).toBe('Entered twice.');
      expect(await ethics.unsentCount(tx, ctx)).toBe(0);

      await expect(ethics.composeNotice(tx, ctx, { ethicsNoticeId }, at(TODAY))).rejects.toThrow(/was cancelled/);
      await expect(ethics.cancel(tx, ctx, { ethicsNoticeId, reason: 'again' })).rejects.toThrow(/already cancelled/);

      await ethics.restore(tx, ctx, { ethicsNoticeId });
      f = await file(tx, ethicsNoticeId);
      expect(f.status).toBe('email_needed');
      expect(await ethics.unsentCount(tx, ctx)).toBe(1);

      const listed = await ethics.list(tx, ctx);
      expect(listed.find((n) => n.id === ethicsNoticeId)).toMatchObject({ status: 'email_needed', notice_no: noticeNo });
    });
  });
});

describe('the same dentist again', () => {
  it('shows earlier notices and complaint cases, and offers the address already on file', async () => {
    await run(async (tx) => {
      const first = await open(tx, {
        dentistName: 'Dr. Repeat Marlowe',
        registrationNo: 'T-7001',
        email: 'marlowe@repeat.example',
        emailSource: 'registration_records',
      });
      await ethics.recordSent(tx, ctx, { ethicsNoticeId: first.ethicsNoticeId, sentOn: TODAY, sentBy: 'email' }, at(TODAY));

      // The same registration number under a differently typed name...
      const second = await open(tx, { dentistName: 'Repeat Marlowe', registrationNo: 't-7001' });
      // ...and a namesake with no number at all, who may be somebody else.
      const namesake = await open(tx, { dentistName: 'Dr Repeat Marlowe', registrationNo: null });

      const caseFileId = await makeCaseFile(tx, { councilId, serial: 9301, councilCode: 'ETHK' });
      await makeRespondent(tx, { councilId, caseFileId, name: 'Dr. Repeat Marlowe' });

      const f = await file(tx, second.ethicsNoticeId);
      expect(f.earlier.map((e) => [e.notice_no, e.same_registration])).toEqual(
        expect.arrayContaining([
          [first.noticeNo, true],
          [namesake.noticeNo, false],
        ]),
      );
      expect(f.earlier.find((e) => e.notice_no === first.noticeNo)?.status_words).toBe('Sent, no reply recorded');
      expect(f.cases).toEqual([{ id: caseFileId, case_number: 'ETHK/COMP/2026-27/9301', same_registration: false }]);
      expect(f.known).toEqual([
        expect.objectContaining({ from: 'notice', ref: first.noticeNo, email: 'marlowe@repeat.example' }),
      ]);

      // "Drishti" is a name, not a title: it is not shortened to match "ishti".
      const drishti = await open(tx, { dentistName: 'Drishti Example', registrationNo: null });
      await open(tx, { dentistName: 'ishti Example', registrationNo: null });
      expect((await file(tx, drishti.ethicsNoticeId)).earlier).toEqual([]);
    });
  });
});
