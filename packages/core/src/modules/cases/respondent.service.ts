import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import type { PartyRole } from '@ksdc/contracts';
import { ConflictError, DomainError, NotFoundError } from '../../common/domain-error.js';
import { Logger } from '../../common/logger.js';
import type { EngineContext } from '../followups/followup.service.js';
import { assertCaseLive } from './case-guard.js';

/**
 * Naming the dentist a complaint is about.
 *
 * Until this existed, nothing in the running system could put a respondent on a case —
 * only the tests and the demo script could — so the notice ladder, ex parte eligibility,
 * every respondent letter and every per-respondent follow-up were unreachable in practice.
 * This is the missing step, and it is three rows rather than one:
 *
 *   party            the person. Reused across cases, so a dentist accrues a history.
 *   case_party       their role ON THIS CASE: respondent_dentist, or the establishment.
 *   case_respondent  their own notice ladder, independent of the case's state.
 *
 * THE DECISION THIS SERVICE IS BUILT AROUND: it never silently merges two people.
 *
 * A respondent's history is the point of reusing a party row — "this is the third
 * complaint against Dr Bhat this year" is a fact the committee should have, and it exists
 * only if the three complaints point at one party. But two dentists genuinely share a
 * name, and quietly merging them would attach one person's notice history to another and
 * put it in front of a committee deciding whether to suspend somebody. So matching is
 * offered as a SUGGESTION with the evidence attached, and the officer says which.
 *
 * The one exception is a registration number, which is unique in the register by
 * definition: same number, same dentist.
 */

export interface RespondentCandidate {
  partyId: string;
  fullName: string;
  registrationNo: string | null;
  clinicName: string | null;
  email: string | null;
  mobile: string | null;
  /** How many other cases already name this person as a respondent. */
  priorCases: number;
  /**
   * WHICH cases, most recent first.
   *
   * Without this the suggestions are unusable in the one situation they exist for. Two
   * dentists sharing a name produce two candidates reading "Dr N. Bhat - named on one
   * other case" and nothing else, and the officer cannot tell which is which, so the
   * safeguard against merging them turns into a coin toss.
   */
  priorCaseNumbers: string[];
  /** Set when the person is in the Council's own register of dentists. */
  registeredDentistId: string | null;
  /** Why they are being offered, in words. */
  because: string;
}

export interface AddRespondentInput {
  caseFileId: string;
  /** Use an existing person. The officer picked them from the suggestions. */
  partyId?: string;
  /** Or name a new one. */
  fullName?: string;
  registrationNo?: string | null;
  clinicName?: string | null;
  email?: string | null;
  mobile?: string | null;
  addressLines?: string[];
  /** An establishment rather than a person: a clinic or a chain. */
  isEstablishment?: boolean;
  note?: string | null;
}

/**
 * The audit event a change to a respondent's phone, email or address records, tagged with
 * the case it was made from. The party row's own trigger records the change too, but a
 * party belongs to no case, so without this the change would show against nothing.
 * Issued copies of the case history count it by the person, not the case it was made
 * from, on whichever copies print that person's contact details (case-history-copy.service).
 */
export const RESPONDENT_CONTACT_ACTION = 'RESPONDENT_CONTACT_CHANGED';

/** As many address lines as an envelope has room for, and each one a line, not a paragraph. */
export const ADDRESS_MAX_LINES = 6;
export const ADDRESS_LINE_MAX_LENGTH = 200;

/** What the officer is told when a change of contact details is refused, word for word. */
export const CONTACT_MESSAGES = {
  notOnCase: 'That dentist is not named on this case. Reload the page and try again.',
  // Never "reopen it": REOPEN is for a disputed order or a rehearing, and closing again
  // cannot restore a committee's closure reason - the record of how the case ended would
  // be lost to correct a phone number.
  closed:
    'This case is closed, so the dentist’s contact details cannot be changed from it. ' +
    'Nothing was saved. Change them from an open case that names them, or when they are ' +
    'next named on a case.',
  email: 'That is not an email address. Check it, or leave the box empty.',
  phone:
    'That does not look like a phone number. Use 6 to 15 digits; spaces, +, - and ' +
    'brackets are fine. Or leave the box empty.',
  addressLines:
    `An address can have at most ${ADDRESS_MAX_LINES} lines. Put more than one part on a ` +
    'line, separated by commas.',
  addressLine:
    `One line of the address is longer than ${ADDRESS_LINE_MAX_LENGTH} characters. Break it ` +
    'over two lines.',
} as const;

export interface UpdateContactInput {
  caseFileId: string;
  /** The respondent on THIS case: case_respondent.id, the id the case page holds. */
  caseRespondentId: string;
  /** An empty value clears the person's own record of it. */
  mobile: string | null;
  email: string | null;
  addressLines: string[];
}

/** What the case page shows after the change, and where each value comes from. */
export interface RespondentContact {
  mobile: string | null;
  email: string | null;
  addressLines: string[];
  /** True where nothing is on the person's own record, so the register's value shows. */
  fromRegister: { mobile: boolean; email: boolean; addressLines: boolean };
  /** How many other cases, not cancelled, name the same person: the change shows on them too. */
  otherCases: number;
}

interface ContactValues {
  mobile: string | null;
  email: string | null;
  addressLines: string[];
}

/** Digits, spaces, +, - and brackets, and nothing else. */
const PHONE_CHARACTERS = /^[0-9+\-\s()]+$/;
/** Deliberately forgiving: one @, something either side, and a dot in the domain. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class RespondentService {
  private readonly log = new Logger('respondents');

  /**
   * Who might this be?
   *
   * Searches three places at once and says which. A dentist the Council has dealt with
   * before is the most useful answer, because picking them is what gives the committee the
   * history; the register of dentists is the most authoritative; and neither may have
   * heard of the person, which is an ordinary outcome rather than an error.
   */
  async search(
    tx: Tx,
    ctx: EngineContext,
    query: string,
  ): Promise<RespondentCandidate[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    const digits = q.replace(/\D/g, '');

    const rows = await tx.execute<{
      party_id: string | null;
      registered_dentist_id: string | null;
      full_name: string;
      registration_no: string | null;
      clinic_name: string | null;
      email: string | null;
      mobile: string | null;
      prior_cases: number;
      prior_case_numbers: string[];
      source: string;
    }>(sql`
      -- People this Council has already named as a respondent. Picking one of these is
      -- what makes "the third complaint against this dentist" visible to a committee.
      SELECT p.id AS party_id, p.registered_dentist_id, p.full_name,
             coalesce(rd.registration_no, NULL) AS registration_no,
             coalesce(rd.clinic_name, NULL) AS clinic_name,
             p.email, p.mobile,
             -- The HISTORY counts only cases that stand. A case cancelled as opened in
             -- error was never a complaint against this dentist, and "named on two other
             -- cases" in front of a committee must not include a duplicate or a test.
             (SELECT count(DISTINCT cp2.case_file_id)::int
                FROM case_party cp2 JOIN case_file c1 ON c1.id = cp2.case_file_id
               WHERE cp2.party_id = p.id
                 AND cp2.role IN ('respondent_dentist','respondent_establishment')
                 AND c1.deleted_at IS NULL) AS prior_cases,
             (SELECT coalesce(array_agg(x.case_number ORDER BY x.register_sl_no DESC), '{}')
                FROM (SELECT DISTINCT c2.case_number, c2.register_sl_no
                        FROM case_party cp3 JOIN case_file c2 ON c2.id = cp3.case_file_id
                       WHERE cp3.party_id = p.id
                         AND cp3.role IN ('respondent_dentist','respondent_establishment')
                         AND c2.deleted_at IS NULL
                       ORDER BY c2.register_sl_no DESC LIMIT 4) x) AS prior_case_numbers,
             'seen_before'::text AS source
      FROM party p
      LEFT JOIN registered_dentist rd ON rd.id = p.registered_dentist_id
      WHERE p.council_id = ${ctx.councilId}::uuid
        -- The PERSON is still offered when their only case was cancelled, deliberately.
        -- Their party row exists either way, and createParty() refuses a second record
        -- with the same registration number, telling the officer to pick this one from
        -- the suggestions - so hiding them here would leave a dentist nobody can name.
        AND EXISTS (
          SELECT 1 FROM case_party cp
           WHERE cp.party_id = p.id
             AND cp.role IN ('respondent_dentist','respondent_establishment'))
        AND (p.full_name ILIKE ${like}
          OR (${digits} <> '' AND p.mobile_normalised LIKE ${`%${digits}`})
          OR (rd.registration_no IS NOT NULL AND rd.registration_no ILIKE ${like}))

      UNION ALL

      -- The Council's own register of dentists. Empty until the registry import lands;
      -- this half of the query starts working the day it does, with no change here.
      SELECT NULL, rd.id, rd.full_name, rd.registration_no, rd.clinic_name,
             rd.email, rd.mobile, 0, '{}'::text[], 'register'::text
      FROM registered_dentist rd
      WHERE rd.council_id = ${ctx.councilId}::uuid
        AND NOT EXISTS (SELECT 1 FROM party p2 WHERE p2.registered_dentist_id = rd.id)
        AND (rd.full_name ILIKE ${like} OR rd.registration_no ILIKE ${like})

      ORDER BY prior_cases DESC, full_name
      LIMIT 10
    `);

    return rows.rows.map((r) => ({
      partyId: r.party_id ?? '',
      fullName: r.full_name,
      registrationNo: r.registration_no,
      clinicName: r.clinic_name,
      email: r.email,
      mobile: r.mobile,
      priorCases: r.prior_cases,
      priorCaseNumbers: r.prior_case_numbers ?? [],
      registeredDentistId: r.registered_dentist_id,
      // Name the cases. Two dentists with one name are otherwise indistinguishable, and
      // the whole point of offering a suggestion is that it can be told apart from the
      // alternative.
      because:
        r.source === 'register'
          ? 'in the register of dentists'
          : r.prior_cases === 0
            ? // Known, but only from a case cancelled as opened in error - see above.
              'named before only on a case cancelled as opened in error'
            : `named on ${(r.prior_case_numbers ?? []).join(', ') || `${r.prior_cases} other case(s)`}`,
    }));
  }

  /**
   * Put a respondent on a case.
   *
   * Either `partyId` — the officer picked somebody the register already knows — or the
   * details of a new person. Nothing is merged on a name match; if the officer wants the
   * history joined up they pick from the suggestions, which is a decision they can see
   * themselves making.
   */
  async add(
    tx: Tx,
    ctx: EngineContext,
    input: AddRespondentInput,
  ): Promise<{ caseRespondentId: string; partyId: string; fullName: string }> {
    // A cancelled case is refused by name rather than as "not in the register", which is
    // what the old `deleted_at IS NULL` filter here used to say: it IS in the register,
    // and the officer needs to know that restoring it is the way on. See case-guard.
    await assertCaseLive(tx, ctx, input.caseFileId);
    const caseRow = await tx.execute<{ id: string; state: string; closed_at: Date | null }>(
      sql`SELECT id, state::text, closed_at FROM case_file
          WHERE council_id = ${ctx.councilId}::uuid AND id = ${input.caseFileId}::uuid`,
    );
    if (!caseRow.rows[0]) throw new DomainError('That case is not in the register.');
    if (caseRow.rows[0].closed_at) {
      throw new ConflictError(
        'That case is closed. Reopen it before naming another dentist on it — a notice ' +
          'cannot be issued on a closed case, so adding a respondent to one would create a ' +
          'respondent nothing can ever be done about.',
      );
    }
    // For the same reason, once the committee has decided: no notice can go out from there.
    // (A case ready for the committee can still take one - see ISSUE_RESPONDENT_NOTICE - so
    // a dentist named after the others have all answered is served, and the case waits
    // for them again.)
    if (caseRow.rows[0].state === 'awaiting_order_despatch') {
      throw new ConflictError(
        'The committee has already decided this case, so no notice could be sent to a dentist ' +
          'named on it now. If another dentist must answer, close and reopen the case first, ' +
          'or open a new case for them.',
      );
    }

    const role: PartyRole = input.isEstablishment
      ? 'respondent_establishment'
      : 'respondent_dentist';

    const partyId = input.partyId
      ? await this.useExisting(tx, ctx, input.partyId)
      : await this.createParty(tx, ctx, input);

    // Already on this case in this role. The unique index would catch it, but a constraint
    // violation is not an answer the officer can act on.
    const already = await tx.execute<{ id: string; dropped_at: Date | null }>(sql`
      SELECT cr.id, cr.dropped_at
      FROM case_respondent cr JOIN case_party cp ON cp.id = cr.case_party_id
      WHERE cr.case_file_id = ${input.caseFileId}::uuid AND cp.party_id = ${partyId}::uuid
    `);
    if (already.rows[0]) {
      throw new ConflictError(
        already.rows[0].dropped_at
          ? 'That dentist was named on this case and then dropped. The record of that stays; ' +
            'if they should be back on it, that is a decision to record rather than to repeat.'
          : 'That dentist is already named on this case.',
      );
    }

    const casePartyId = randomUUID();
    await tx.execute(sql`
      INSERT INTO case_party (id, council_id, case_file_id, party_id, role, note)
      VALUES (${casePartyId}::uuid, ${ctx.councilId}::uuid, ${input.caseFileId}::uuid,
              ${partyId}::uuid, ${role}::party_role, ${input.note ?? null})
    `);

    const caseRespondentId = randomUUID();
    await tx.execute(sql`
      INSERT INTO case_respondent (id, council_id, case_file_id, case_party_id)
      VALUES (${caseRespondentId}::uuid, ${ctx.councilId}::uuid, ${input.caseFileId}::uuid,
              ${casePartyId}::uuid)
    `);

    const name = await tx.execute<{ full_name: string }>(
      sql`SELECT full_name FROM party WHERE id = ${partyId}::uuid`,
    );

    // Deliberately no follow-up and no state change. Naming a dentist is not serving them:
    // the case moves to awaiting_respondent_reply when a notice is DESPATCHED and the
    // officer confirms it, and the ladder starts from that confirmation. Opening a chase
    // here would start a clock against a dentist who has not been written to.
    this.log.log(`respondent ${name.rows[0]?.full_name} added to ${input.caseFileId}`);

    return {
      caseRespondentId,
      partyId,
      fullName: name.rows[0]?.full_name ?? '',
    };
  }

  /**
   * Correct how to reach a respondent: their phone, email and postal address.
   *
   * Written to the PERSON (party), never to the Council's register of dentists: that
   * register is the Council's record of who is registered, kept by its own process, and a
   * case officer's correction does not belong in it. An empty value clears the person's
   * own. Where the person has nothing of their own the case page shows the register's
   * value, but nothing else does: notices, letters and mail matching read the person's own
   * record alone. So the form sends what each box shows, the register's value included
   * (apps/web/lib/respondent-contact-request.ts).
   *
   * A party is reused across cases - that is how a dentist's complaints join up into one
   * history - so a change made here shows on every case that names them. The answer says
   * how many other cases that is; the form says so before the officer saves.
   *
   * Refused on a cancelled case, as every write onto one is (case-guard), and on a closed
   * one, as the officer decided on 2026-12-03: a closed case is finished with, and the case
   * page offers no Edit there. The person can still be corrected from any open case that
   * names them, and the change shows on the closed one too, since it is the same person.
   */
  async updateContact(tx: Tx, ctx: EngineContext, input: UpdateContactInput): Promise<RespondentContact> {
    const live = await assertCaseLive(tx, ctx, input.caseFileId);
    // The row is locked by assertCaseLive, so a close in another tab is either seen here or
    // waits for this save. Both columns, as add() and the assistant read "closed": REOPEN
    // clears closed_at, and the CHECK constraint ties state 'closed' to it.
    const state = await tx.execute<{ closed: boolean }>(sql`
      SELECT (state = 'closed' OR closed_at IS NOT NULL) AS closed FROM case_file
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${input.caseFileId}::uuid`);
    if (state.rows[0]?.closed) throw new ConflictError(CONTACT_MESSAGES.closed);
    const next = this.checkContact(input);

    // The respondent must be on THIS case: an id from another case, or another council, is
    // "not named on this case" rather than a quiet write to somebody else's record. The
    // person's row is locked so two saves from two tabs cannot interleave their before and
    // after in the audit trail.
    const found = await tx.execute<{
      party_id: string;
      full_name: string;
      mobile: string | null;
      email: string | null;
      address_lines: unknown;
      rd_mobile: string | null;
      rd_email: string | null;
      rd_address_lines: unknown;
    }>(sql`
      SELECT p.id AS party_id, p.full_name, p.mobile, p.email, p.address_lines,
             rd.mobile AS rd_mobile, rd.email AS rd_email, rd.address_lines AS rd_address_lines
      FROM case_respondent cr
      JOIN case_party cp ON cp.id = cr.case_party_id AND cp.council_id = ${ctx.councilId}::uuid
      JOIN party p ON p.id = cp.party_id AND p.council_id = ${ctx.councilId}::uuid
      LEFT JOIN registered_dentist rd
        ON rd.id = p.registered_dentist_id AND rd.council_id = ${ctx.councilId}::uuid
      WHERE cr.council_id = ${ctx.councilId}::uuid
        AND cr.case_file_id = ${input.caseFileId}::uuid
        AND cr.id = ${input.caseRespondentId}::uuid
      FOR UPDATE OF p
    `);
    const row = found.rows[0];
    if (!row) throw new NotFoundError(CONTACT_MESSAGES.notOnCase);

    const before: ContactValues = {
      mobile: row.mobile,
      email: row.email,
      addressLines: linesOf(row.address_lines),
    };

    // Saving the form unchanged is not a change, and must not read as one in the audit
    // trail or count as a "change since" on an issued copy of the case history.
    if (!sameContact(before, next)) {
      await tx.execute(sql`
        UPDATE party
        SET mobile = ${next.mobile},
            -- Digits only, exactly as createParty() does, so search still finds them by
            -- phone however the number was typed.
            mobile_normalised = ${next.mobile ? next.mobile.replace(/\D/g, '') : null},
            email = ${next.email},
            address_lines = ${JSON.stringify(next.addressLines)}::jsonb
        WHERE council_id = ${ctx.councilId}::uuid AND id = ${row.party_id}::uuid
      `);

      // In p_before and p_after, which the chain hashes: who, on which case, from what to what.
      const said = (v: ContactValues) => ({
        kind: 'respondent_contact',
        caseRespondentId: input.caseRespondentId,
        fullName: row.full_name,
        ...v,
      });
      await tx.execute(sql`
        SELECT audit.append(
          ${ctx.councilId}::uuid, ${RESPONDENT_CONTACT_ACTION}, 'party', ${row.party_id}::uuid,
          ${input.caseFileId}::uuid, ${JSON.stringify(said(before))}::jsonb,
          ${JSON.stringify(said(next))}::jsonb, NULL
        )
      `);
      this.log.log(`contact details of ${row.full_name} changed from ${live.caseNumber}`);
    }

    const other = await tx.execute<{ n: number }>(sql`
      SELECT count(DISTINCT cp.case_file_id)::int AS n
      FROM case_party cp
      JOIN case_file c ON c.id = cp.case_file_id AND c.council_id = ${ctx.councilId}::uuid
      WHERE cp.council_id = ${ctx.councilId}::uuid
        AND cp.party_id = ${row.party_id}::uuid
        AND cp.case_file_id <> ${input.caseFileId}::uuid
        -- A cancelled case is on no list and was never a complaint; see search().
        AND c.deleted_at IS NULL
    `);

    // What the case page will show, by the same rule as its query (GET /v1/cases/[id]):
    // the person's own value, else the register's.
    const registerLines = linesOf(row.rd_address_lines);
    return {
      mobile: next.mobile ?? (row.rd_mobile || null),
      email: next.email ?? (row.rd_email || null),
      addressLines: next.addressLines.length > 0 ? next.addressLines : registerLines,
      fromRegister: {
        mobile: !next.mobile && Boolean(row.rd_mobile),
        email: !next.email && Boolean(row.rd_email),
        addressLines: next.addressLines.length === 0 && registerLines.length > 0,
      },
      otherCases: other.rows[0]?.n ?? 0,
    };
  }

  /**
   * Tidy what was typed and refuse what cannot be right, in words.
   *
   * Kept forgiving on purpose. Indian numbers arrive as "+91 98450 12345", "080-2222 3333"
   * and "(080) 22223333", and a rule strict enough to reject a real number would only push
   * the officer into leaving it out. So: the characters a phone number is written with, and
   * a sensible count of digits.
   */
  private checkContact(input: UpdateContactInput): ContactValues {
    const mobile = input.mobile?.trim() || null;
    if (mobile) {
      const digits = mobile.replace(/\D/g, '').length;
      if (!PHONE_CHARACTERS.test(mobile) || digits < 6 || digits > 15 || mobile.length > 40) {
        throw new DomainError(CONTACT_MESSAGES.phone);
      }
    }

    // Lower-cased, as createParty() stores it, so a reply from this address in the inward
    // mail is matched to the case whatever case the dentist typed it in.
    const email = input.email?.trim().toLowerCase() || null;
    if (email && !EMAIL.test(email)) throw new DomainError(CONTACT_MESSAGES.email);

    const addressLines = (input.addressLines ?? []).map((l) => l.trim()).filter((l) => l !== '');
    if (addressLines.length > ADDRESS_MAX_LINES) throw new DomainError(CONTACT_MESSAGES.addressLines);
    if (addressLines.some((l) => l.length > ADDRESS_LINE_MAX_LENGTH)) {
      throw new DomainError(CONTACT_MESSAGES.addressLine);
    }

    return { mobile, email, addressLines };
  }

  /** Reuse a person the register already holds, after checking they are ours. */
  private async useExisting(tx: Tx, ctx: EngineContext, partyId: string): Promise<string> {
    const found = await tx.execute<{ id: string }>(
      sql`SELECT id FROM party WHERE council_id = ${ctx.councilId}::uuid AND id = ${partyId}::uuid`,
    );
    if (!found.rows[0]) throw new DomainError('That person is not in the register.');
    return partyId;
  }

  /**
   * A person the register has not met.
   *
   * The registration number is the one field worth chasing: it is unique in the Council's
   * own register, so recording it now is what lets this party be joined to the register of
   * dentists when that import lands, without anybody re-typing anything.
   *
   * The email address matters more than it looks. Intake only ever captures one for the
   * complainant, which is why a dentist's reply arriving in the inward tray can never be
   * matched to their case by sender — recording it here is what fixes that.
   */
  private async createParty(
    tx: Tx,
    ctx: EngineContext,
    input: AddRespondentInput,
  ): Promise<string> {
    const fullName = input.fullName?.trim();
    if (!fullName) {
      throw new DomainError('The dentist’s name is needed. It goes on the notice.');
    }

    // A registration number IS unique in the register, so the same number is the same
    // dentist - the one case where joining two records is a fact rather than a guess.
    const registrationNo = input.registrationNo?.trim() || null;
    let registeredDentistId: string | null = null;
    if (registrationNo) {
      const rd = await tx.execute<{ id: string }>(sql`
        SELECT id FROM registered_dentist
        WHERE council_id = ${ctx.councilId}::uuid AND registration_no = ${registrationNo}
      `);
      registeredDentistId = rd.rows[0]?.id ?? null;

      const clash = await tx.execute<{ id: string; full_name: string }>(sql`
        SELECT p.id, p.full_name FROM party p
        JOIN registered_dentist rd ON rd.id = p.registered_dentist_id
        WHERE p.council_id = ${ctx.councilId}::uuid AND rd.registration_no = ${registrationNo}
        LIMIT 1
      `);
      if (clash.rows[0]) {
        throw new ConflictError(
          `Registration number ${registrationNo} is already held by ${clash.rows[0].full_name} ` +
            'in this register. Pick them from the suggestions rather than creating a second ' +
            'record for the same dentist.',
        );
      }
    }

    const partyId = randomUUID();
    await tx.execute(sql`
      INSERT INTO party (id, council_id, kind, full_name, mobile, mobile_normalised, email,
                         address_lines, registered_dentist_id)
      VALUES (${partyId}::uuid, ${ctx.councilId}::uuid,
              ${input.isEstablishment ? 'organisation' : 'person'}::party_kind,
              ${fullName}, ${input.mobile?.trim() || null},
              -- Digits only, the same normalisation intake uses, so a caller can be matched
              -- against this party however the number was typed.
              ${input.mobile ? input.mobile.replace(/\D/g, '') : null},
              ${input.email?.trim().toLowerCase() || null},
              ${JSON.stringify(input.addressLines ?? [])}::jsonb,
              ${registeredDentistId}::uuid)
    `);

    // The clinic is a property of the dentist in the register rather than of the party, so
    // there is nowhere to put it on a party row. Recorded on the case_party note until the
    // registry import gives it a home; losing it entirely would be worse.
    if (input.clinicName?.trim() && !registeredDentistId) {
      input.note = [input.note, `Clinic: ${input.clinicName.trim()}`]
        .filter(Boolean)
        .join(' — ');
    }

    return partyId;
  }
}

/** An address as stored: a jsonb array of lines, or nothing usable. */
function linesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((l): l is string => typeof l === 'string') : [];
}

function sameContact(a: ContactValues, b: ContactValues): boolean {
  return (
    (a.mobile ?? null) === b.mobile &&
    (a.email ?? null) === b.email &&
    a.addressLines.length === b.addressLines.length &&
    a.addressLines.every((l, i) => l === b.addressLines[i])
  );
}
