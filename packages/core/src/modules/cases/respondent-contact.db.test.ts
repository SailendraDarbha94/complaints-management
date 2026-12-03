import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { CaseIntakeService } from './case-intake.service.js';
import { CaseLifecycleService } from './case-lifecycle.service.js';
import {
  CONTACT_MESSAGES,
  RESPONDENT_CONTACT_ACTION,
  RespondentService,
  type UpdateContactInput,
} from './respondent.service.js';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { buildMergeContext } from '../correspondence/merge-context.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * Correcting a respondent's phone, email and address from the case page.
 *
 * What these defend: the change goes on the PERSON, never on the Council's register of
 * dentists; it is tidied the way adding a respondent tidies it, so search and the inward-mail
 * matcher still find them; what cannot be right is refused in words; a cancelled or closed
 * case, or a respondent who is not on the case, is refused; and the change is in the audit trail
 * against the case, attributed to the officer, with what it was before.
 */

const councilId = 'c0a71111-1111-4111-8111-111111111111';
const otherCouncil = 'c0a71999-9999-4999-8999-999999999999';
const officer = 'c0a72222-2222-4222-8222-222222222222';
const otherOfficer = 'c0a72888-8888-4888-8888-888888888888';

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const respondents = new RespondentService();

const config: CouncilConfig = KSDC_CONFIG;
const ctx: EngineContext = { councilId, userId: officer, config };
const otherCtx: EngineContext = { councilId: otherCouncil, userId: otherOfficer, config };

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'RCON' }),
  );
  await withCouncil({ councilId: otherCouncil }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId: otherCouncil, officerId: otherOfficer, code: 'RCOQ' }),
  );
});

afterAll(async () => {
  await closeDb();
});

const asOfficer = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

let n = 0;
const newCase = (tx: Tx, on: EngineContext = ctx) =>
  intake.create(tx, on, {
    summary: `Complaint ${++n}`,
    receivedAt: new Date('2026-09-01T04:00:00Z'),
    complainant: { fullName: `Complainant ${n}` },
  });

/** A case with one dentist named on it. */
async function caseWithDentist(tx: Tx, over: Record<string, unknown> = {}) {
  const c = await newCase(tx);
  const r = await respondents.add(tx, ctx, { caseFileId: c.caseFileId, fullName: `Dr Contact ${n}`, ...over });
  return { caseFileId: c.caseFileId, caseNumber: c.caseNumber, ...r };
}

const contact = (
  at: { caseFileId: string; caseRespondentId: string },
  over: Partial<UpdateContactInput> = {},
): UpdateContactInput => ({
  caseFileId: at.caseFileId,
  caseRespondentId: at.caseRespondentId,
  mobile: null,
  email: null,
  addressLines: [],
  ...over,
});

async function partyRow(tx: Tx, partyId: string) {
  const row = await tx.execute<{
    mobile: string | null;
    mobile_normalised: string | null;
    email: string | null;
    address_lines: string[] | null;
  }>(sql`SELECT mobile, mobile_normalised, email, address_lines FROM party WHERE id = ${partyId}::uuid`);
  return row.rows[0]!;
}

async function contactEvents(tx: Tx, partyId: string) {
  const rows = await tx.execute<{
    action: string;
    entity_table: string;
    case_file_id: string;
    actor_user_id: string | null;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    metadata: { unattributed: boolean };
  }>(sql`
    SELECT action, entity_table, case_file_id, actor_user_id, before, after, metadata
    FROM audit.events
    WHERE council_id = ${councilId}::uuid AND action = ${RESPONDENT_CONTACT_ACTION}
      AND entity_id = ${partyId}::uuid
    ORDER BY seq`);
  return rows.rows;
}

describe('changing a respondent’s contact details', () => {
  it('writes the person’s own record, tidied as adding a respondent tidies it', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx);
      const out = await respondents.updateContact(
        tx,
        ctx,
        contact(at, {
          mobile: '  +91 (98450) 12-345 ',
          email: '  Dr.Contact@Example.IN ',
          addressLines: ['  12, 3rd Cross  ', '', '   ', 'Jayanagar, Bengaluru 560011'],
        }),
      );

      const p = await partyRow(tx, at.partyId);
      expect(p.mobile).toBe('+91 (98450) 12-345');
      // Digits only, as createParty() stores it, so search finds them by phone.
      expect(p.mobile_normalised).toBe('919845012345');
      // Lower-cased, so a reply from this address is matched in the inward mail.
      expect(p.email).toBe('dr.contact@example.in');
      // Trimmed, blank lines dropped.
      expect(p.address_lines).toEqual(['12, 3rd Cross', 'Jayanagar, Bengaluru 560011']);

      expect(out).toEqual({
        mobile: '+91 (98450) 12-345',
        email: 'dr.contact@example.in',
        addressLines: ['12, 3rd Cross', 'Jayanagar, Bengaluru 560011'],
        fromRegister: { mobile: false, email: false, addressLines: false },
        otherCases: 0,
      });

      // And search still finds them by the number, however it is typed now.
      const found = await respondents.search(tx, ctx, '98450 12345');
      expect(found.map((f) => f.partyId)).toContain(at.partyId);
    });
  });

  it('never writes to the register of dentists, and clearing a box shows the register’s on the case page', async () => {
    await asOfficer(async (tx) => {
      await tx.execute(sql`
        INSERT INTO registered_dentist (council_id, registration_no, full_name, mobile, email, address_lines)
        VALUES (${councilId}::uuid, 'KA-77001', 'Dr Registered Contact', '080 2222 3333',
                'register@ksdc.test', '["Register Road", "Mysuru"]'::jsonb)`);
      const at = await caseWithDentist(tx, { fullName: 'Dr Registered Contact', registrationNo: 'KA-77001' });

      await respondents.updateContact(
        tx,
        ctx,
        contact(at, { mobile: '98450 00000', email: 'own@example.in', addressLines: ['Own Street'] }),
      );
      const cleared = await respondents.updateContact(tx, ctx, contact(at));

      // The person's own values are gone...
      const p = await partyRow(tx, at.partyId);
      expect(p).toEqual({ mobile: null, mobile_normalised: null, email: null, address_lines: [] });
      // ...the register is exactly as it was...
      const rd = await tx.execute<{ mobile: string; email: string; address_lines: string[] }>(sql`
        SELECT mobile, email, address_lines FROM registered_dentist
        WHERE council_id = ${councilId}::uuid AND registration_no = 'KA-77001'`);
      expect(rd.rows[0]).toEqual({
        mobile: '080 2222 3333',
        email: 'register@ksdc.test',
        address_lines: ['Register Road', 'Mysuru'],
      });
      // ...and what the case page shows now is the register's, said to be so.
      expect(cleared).toMatchObject({
        mobile: '080 2222 3333',
        email: 'register@ksdc.test',
        addressLines: ['Register Road', 'Mysuru'],
        fromRegister: { mobile: true, email: true, addressLines: true },
      });
    });
  });

  it('puts the register’s address on the notice once the form is saved as the panel showed it', async () => {
    // Only the case page falls back to the register; a notice reads the person's own record.
    // So the form sends what each box shows, the register's value included, and the next
    // notice carries the address the officer saw.
    await asOfficer(async (tx) => {
      await tx.execute(sql`
        INSERT INTO registered_dentist (council_id, registration_no, full_name, mobile, email, address_lines)
        VALUES (${councilId}::uuid, 'KA-77002', 'Dr Register Only', '080 2222 4444',
                'only@ksdc.test', '["Register Lane", "Hubballi"]'::jsonb)`);
      const at = await caseWithDentist(tx, { fullName: 'Dr Register Only', registrationNo: 'KA-77002' });
      const notice = () =>
        buildMergeContext(tx, ctx, {
          caseFileId: at.caseFileId,
          kind: 'respondent_explanation_sought',
          caseRespondentId: at.caseRespondentId,
        });
      // Named from the case page, the person has no address of their own.
      expect((await notice()).respondent?.addressLines ?? []).toEqual([]);

      // The form, left as it opened, sends what the panel shows.
      const shown = await respondents.updateContact(
        tx,
        ctx,
        contact(at, { mobile: '080 2222 4444', email: 'only@ksdc.test', addressLines: ['Register Lane', 'Hubballi'] }),
      );
      expect(shown.addressLines).toEqual(['Register Lane', 'Hubballi']);
      expect((await notice()).respondent?.addressLines).toEqual(shown.addressLines);
      expect(await partyRow(tx, at.partyId)).toMatchObject({ email: 'only@ksdc.test', mobile_normalised: '08022224444' });
    });
  });

  it('refuses what cannot be right, each in words, and leaves the record alone', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx, { mobile: '98450 11111', email: 'kept@example.in' });
      const refused: Array<[Partial<UpdateContactInput>, string]> = [
        [{ email: 'not an email' }, CONTACT_MESSAGES.email],
        [{ email: 'someone@nowhere' }, CONTACT_MESSAGES.email],
        [{ mobile: 'call the clinic' }, CONTACT_MESSAGES.phone],
        [{ mobile: '98450 1111x' }, CONTACT_MESSAGES.phone],
        [{ mobile: '12345' }, CONTACT_MESSAGES.phone],
        [{ mobile: '1234567890123456' }, CONTACT_MESSAGES.phone],
        [{ addressLines: ['1', '2', '3', '4', '5', '6', '7'] }, CONTACT_MESSAGES.addressLines],
        [{ addressLines: ['x'.repeat(201)] }, CONTACT_MESSAGES.addressLine],
      ];
      for (const [over, message] of refused) {
        await expect(respondents.updateContact(tx, ctx, contact(at, over)), JSON.stringify(over)).rejects.toThrow(
          message,
        );
      }
      const p = await partyRow(tx, at.partyId);
      expect(p.mobile).toBe('98450 11111');
      expect(p.email).toBe('kept@example.in');
      expect(await contactEvents(tx, at.partyId)).toHaveLength(0);
    });
  });

  it('takes a phone number however it is usually written, and six lines of 200', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx);
      for (const mobile of ['(080) 2222-3333', '+91 98450 12345', '080-22223333', '123456', '123456789012345']) {
        await expect(respondents.updateContact(tx, ctx, contact(at, { mobile }))).resolves.toMatchObject({ mobile });
      }
      const lines = ['1', '2', '3', '4', '5', 'y'.repeat(200)];
      await expect(respondents.updateContact(tx, ctx, contact(at, { addressLines: lines }))).resolves.toMatchObject({
        addressLines: lines,
      });
    });
  });

  it('is refused on a case cancelled as opened in error', async () => {
    const at = await asOfficer((tx) => caseWithDentist(tx, { mobile: '98450 22222' }));
    await asOfficer((tx) => lifecycle.cancel(tx, ctx, { caseFileId: at.caseFileId, reason: 'Opened twice by mistake' }));
    await asOfficer(async (tx) => {
      await expect(
        respondents.updateContact(tx, ctx, contact(at, { mobile: '98450 33333' })),
      ).rejects.toThrow(/cancelled as opened in error/);
      expect((await partyRow(tx, at.partyId)).mobile).toBe('98450 22222');
    });
  });

  it('is refused on a closed case, changing nothing, and allowed again once it is reopened', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx, { email: 'before@example.in' });
      await lifecycle.apply(tx, ctx, {
        caseFileId: at.caseFileId,
        event: 'CLOSE',
        reason: 'Withdrawn by the complainant',
        closureReason: 'withdrawn',
      });
      // Refused before what was typed is looked at: a bad email is not the reason given.
      for (const email of ['closed@example.in', 'not an email']) {
        await expect(respondents.updateContact(tx, ctx, contact(at, { email }))).rejects.toThrow(
          CONTACT_MESSAGES.closed,
        );
      }
      expect((await partyRow(tx, at.partyId)).email).toBe('before@example.in');
      expect(await contactEvents(tx, at.partyId)).toHaveLength(0);
      // Never sends the officer to Reopen for a phone number: closing again cannot restore a
      // committee's closure reason, so the record of how the case ended would be lost.
      expect(CONTACT_MESSAGES.closed).not.toMatch(/reopen/i);
      expect(CONTACT_MESSAGES.closed).toMatch(/Nothing was saved/);

      await lifecycle.apply(tx, ctx, {
        caseFileId: at.caseFileId,
        event: 'REOPEN',
        reason: 'Complainant asked to continue',
      });
      await expect(
        respondents.updateContact(tx, ctx, contact(at, { email: 'reopened@example.in' })),
      ).resolves.toMatchObject({ email: 'reopened@example.in' });
    });
  });

  it('is refused on a case whose closing date stands, whatever its state says', async () => {
    // The two are kept together by REOPEN and the CHECK constraint; this is the belt to
    // that brace, read the way add() and the assistant read "closed".
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx);
      await tx.execute(sql`UPDATE case_file SET closed_at = now() WHERE id = ${at.caseFileId}::uuid`);
      await expect(
        respondents.updateContact(tx, ctx, contact(at, { email: 'stale@example.in' })),
      ).rejects.toThrow(CONTACT_MESSAGES.closed);
    });
  });

  it('corrects the person from an open case, and the closed case shows the change', async () => {
    await asOfficer(async (tx) => {
      const closed = await caseWithDentist(tx, { email: 'old@example.in' });
      await lifecycle.apply(tx, ctx, {
        caseFileId: closed.caseFileId,
        event: 'CLOSE',
        reason: 'Settled between the parties',
        closureReason: 'withdrawn',
      });
      // The same person named on a second, open case.
      const open = await newCase(tx);
      const again = await respondents.add(tx, ctx, {
        caseFileId: open.caseFileId,
        partyId: closed.partyId,
        fullName: closed.fullName,
      });
      expect(again.partyId).toBe(closed.partyId);
      await expect(
        respondents.updateContact(
          tx,
          ctx,
          contact({ caseFileId: open.caseFileId, caseRespondentId: again.caseRespondentId }, { email: 'new@example.in' }),
        ),
      ).resolves.toMatchObject({ email: 'new@example.in', otherCases: 1 });
      expect((await partyRow(tx, closed.partyId)).email).toBe('new@example.in');
    });
  });

  it('refuses a respondent who is not on this case, or is in another council', async () => {
    const { mine, theirs } = await asOfficer(async (tx) => ({
      mine: await caseWithDentist(tx, { mobile: '98450 44444' }),
      theirs: await caseWithDentist(tx, { mobile: '98450 55555' }),
    }));
    await asOfficer(async (tx) => {
      // The other case's dentist, through this case's address.
      await expect(
        respondents.updateContact(
          tx,
          ctx,
          contact({ caseFileId: mine.caseFileId, caseRespondentId: theirs.caseRespondentId }, { mobile: '98450 66666' }),
        ),
      ).rejects.toThrow(CONTACT_MESSAGES.notOnCase);
      expect((await partyRow(tx, theirs.partyId)).mobile).toBe('98450 55555');
    });

    // Another council's dentist, through this council's case.
    const foreign = await withCouncil({ councilId: otherCouncil, userId: otherOfficer }, async (tx) => {
      const c = await newCase(tx, otherCtx);
      return respondents.add(tx, otherCtx, { caseFileId: c.caseFileId, fullName: 'Dr Elsewhere', mobile: '98450 77777' });
    });
    await asOfficer(async (tx) => {
      await expect(
        respondents.updateContact(
          tx,
          ctx,
          contact({ caseFileId: mine.caseFileId, caseRespondentId: foreign.caseRespondentId }, { mobile: '98450 88888' }),
        ),
      ).rejects.toThrow(CONTACT_MESSAGES.notOnCase);
    });
    await withCouncil({ councilId: otherCouncil, userId: otherOfficer }, async (tx) => {
      expect((await partyRow(tx, foreign.partyId)).mobile).toBe('98450 77777');
    });
  });

  it('records the change against the case, attributed, with what it was before', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx, { mobile: '98450 99999', email: 'before@example.in' });
      await respondents.updateContact(
        tx,
        ctx,
        contact(at, { mobile: '98450 99990', email: 'After@Example.in', addressLines: ['New Clinic Road'] }),
      );

      const events = await contactEvents(tx, at.partyId);
      expect(events).toHaveLength(1);
      const e = events[0]!;
      expect(e.entity_table).toBe('party');
      expect(e.case_file_id).toBe(at.caseFileId);
      expect(e.actor_user_id).toBe(officer);
      expect(e.metadata.unattributed).toBe(false);
      expect(e.before).toMatchObject({
        caseRespondentId: at.caseRespondentId,
        mobile: '98450 99999',
        email: 'before@example.in',
        addressLines: [],
      });
      expect(e.after).toMatchObject({
        caseRespondentId: at.caseRespondentId,
        mobile: '98450 99990',
        email: 'after@example.in',
        addressLines: ['New Clinic Road'],
      });

      // The party row's own trigger records it too.
      const row = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM audit.events
        WHERE council_id = ${councilId}::uuid AND action = 'party.update' AND entity_id = ${at.partyId}::uuid`);
      expect(row.rows[0]!.n).toBe(1);
    });
  });

  it('records nothing when the form is saved unchanged', async () => {
    await asOfficer(async (tx) => {
      const at = await caseWithDentist(tx, { mobile: '98450 12121', email: 'same@example.in' });
      await respondents.updateContact(tx, ctx, contact(at, { mobile: ' 98450 12121 ', email: 'SAME@example.in' }));
      expect(await contactEvents(tx, at.partyId)).toHaveLength(0);
    });
  });

  it('says how many other cases name the same person, leaving out a cancelled one', async () => {
    const at = await asOfficer((tx) => caseWithDentist(tx));
    const others = await asOfficer(async (tx) => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const c = await newCase(tx);
        await respondents.add(tx, ctx, { caseFileId: c.caseFileId, partyId: at.partyId });
        ids.push(c.caseFileId);
      }
      return ids;
    });
    await asOfficer((tx) => lifecycle.cancel(tx, ctx, { caseFileId: others[2]!, reason: 'Opened twice by mistake' }));

    const out = await asOfficer((tx) =>
      respondents.updateContact(tx, ctx, contact(at, { mobile: '98450 31313' })),
    );
    expect(out.otherCases).toBe(2);
  });
});
