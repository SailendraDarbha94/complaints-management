import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import {
  ETHICS_OTHER_VIOLATION,
  ETHICS_OUTCOMES_NEEDING_NOTE,
  ETHICS_OUTCOME_WORDS,
  ethicsLetterKind,
  ethicsStatus,
  ethicsStatusWords,
  fiscalYearOf,
  formatCaseNumber,
  subjectWithReference,
  type EthicsEmailSource,
  type EthicsMedium,
  type EthicsOutcome,
  type EthicsSource,
  type EthicsStatus,
  type EthicsViolationCited,
  type ServiceMode,
} from '@ksdc/contracts';
import { ethicsConfigFor, type EthicsViolation } from '@ksdc/config';
import { ConflictError, DomainError, NotFoundError } from '../../common/domain-error.js';
import { Logger } from '../../common/logger.js';
import { allocateSerial } from '../../common/serials.js';
import { todayIn, type IsoDate } from '../../common/working-days.js';
import type { EngineContext } from '../followups/followup.service.js';
import { composeEthicsNotice, type EthicsLetterInput } from './ethics-letter.js';

/**
 * The register of ethics notices.
 *
 * Open, find the address, write, send - and afterwards, if anything comes back, say so.
 * The Council writes to a dentist it has found breaking the Code of Ethics; nobody
 * complains and nothing is heard, so there is no case here and NO REMINDER OF ANY KIND.
 * This service never opens a follow-up, and that is the design, not an omission: the
 * officer asked for a register, and a notice nobody answers is not a task.
 *
 * What it refuses, and why:
 *
 *   - It will not record a notice as sent by email with no email address on it. Finding
 *     the address is the hard part of this work, and "sent" against a blank is exactly
 *     the entry that makes a register useless when a dentist says they never got it.
 *
 *   - It will not change a notice after it has gone. What the row says is what was sent.
 *     A reply and how it ended are added beside it; the notice itself is not edited.
 *
 *   - It will not cancel a notice that was sent. A notice opened by mistake is cancelled
 *     and keeps its number; a notice the Council takes back after sending is an outcome
 *     ("withdrawn"), because the dentist did receive it.
 *
 * What it never prints: how the Council came to know. See ethics-letter.ts.
 */

const ETH_SERIES = 'ETH';

/** Every column the screens read, with every date as text - see RTI_COLUMNS for why. */
const NOTICE_COLUMNS = sql`
  id, notice_no, fiscal_year, register_sl_no,
  found_on::text AS found_on, source, source_note,
  dentist_name, registration_no, clinic_name, place, address_lines, email, mobile,
  registered_dentist_id, email_source, email_source_note, search_notes,
  violations, what_was_found, medium, link,
  asks_to_stop, asks_for_explanation, reply_days,
  notice_correspondence_id, sent_on::text AS sent_on, sent_by,
  reply_received_on::text AS reply_received_on,
  outcome, outcome_note, outcome_on::text AS outcome_on,
  cancelled_at, cancellation_reason, created_at
`;

/**
 * A name as it is compared: lower case, without a leading "Dr." or "Prof.". The officer
 * types "Dr. Asha Rao" on one notice and "Asha Rao" on the next, and they are one dentist.
 */
const nameKey = (column: ReturnType<typeof sql>) =>
  sql`regexp_replace(lower(btrim(${column})), '^((dr|prof)(\\.\\s*|\\s+))+', '')`;

const RESPONDENT_ROLES = sql`('respondent_dentist', 'respondent_establishment')`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type EthicsNoticeRow = {
  id: string;
  notice_no: string;
  fiscal_year: string;
  register_sl_no: number;
  found_on: IsoDate;
  source: EthicsSource;
  source_note: string | null;
  dentist_name: string;
  registration_no: string | null;
  clinic_name: string | null;
  place: string | null;
  address_lines: string[];
  email: string | null;
  mobile: string | null;
  registered_dentist_id: string | null;
  email_source: EthicsEmailSource | null;
  email_source_note: string | null;
  search_notes: string | null;
  violations: EthicsViolationCited[];
  what_was_found: string;
  medium: EthicsMedium | null;
  link: string | null;
  asks_to_stop: boolean;
  asks_for_explanation: boolean;
  reply_days: number;
  notice_correspondence_id: string | null;
  sent_on: IsoDate | null;
  sent_by: ServiceMode | null;
  reply_received_on: IsoDate | null;
  outcome: EthicsOutcome | null;
  outcome_note: string | null;
  outcome_on: IsoDate | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  created_at: Date;
};

/** A row of the register, with where it stands. */
export type EthicsNoticeListRow = EthicsNoticeRow & { status: EthicsStatus; status_words: string };

/** What the officer ticks: a code from the list, or "other" with their own words. */
export interface EthicsViolationInput {
  code: string;
  /** Read only for the "other" entry. */
  label?: string | null;
  /** Read only for the "other" entry. */
  clauses?: string[] | null;
}

/** Everything about a notice the officer can change before it is sent. */
export interface EthicsNoticeDetails {
  foundOn: IsoDate;
  source: EthicsSource;
  sourceNote?: string | null;
  dentistName: string;
  registrationNo?: string | null;
  clinicName?: string | null;
  place?: string | null;
  addressLines?: string[];
  mobile?: string | null;
  violations: EthicsViolationInput[];
  whatWasFound: string;
  medium?: EthicsMedium | null;
  link?: string | null;
  asksToStop: boolean;
  asksForExplanation: boolean;
  replyDays?: number;
}

export interface OpenEthicsNoticeInput extends EthicsNoticeDetails {
  email?: string | null;
  emailSource?: EthicsEmailSource | null;
  emailSourceNote?: string | null;
}

/** What the register already knows about a dentist, and where it knows it from. */
export interface KnownDentist {
  from: 'notice' | 'register' | 'case';
  /** The notice or case number it came from; null for the register of dentists. */
  ref: string | null;
  name: string;
  registrationNo: string | null;
  clinicName: string | null;
  place: string | null;
  addressLines: string[];
  email: string | null;
  mobile: string | null;
}

export interface EthicsNoticeDraft {
  /** The stored letter, once there is one: the officer's own wording, or the letter as sent. */
  correspondenceId: string | null;
  subject: string;
  body: string;
  /** The officer changed the wording by hand; it is no longer rewritten from the details. */
  edited: boolean;
  /** Edited, and the notice's details have changed since. */
  outOfDate: boolean;
  /** The day the wording was written. Printed in its "Date:" line. */
  composedOn: IsoDate;
}

export interface EthicsNoticeFile {
  notice: EthicsNoticeRow;
  status: EthicsStatus;
  statusWords: string;
  /** The letter as it went. Null until the notice is sent: see composeNotice() before that. */
  letter: { id: string; subject: string; body: string; sentAt: Date | null; despatchNo: string | null } | null;
  /** Replies recorded, oldest first. */
  replies: Array<{ id: string; receivedAt: Date | null; fromEmail: string | null; subject: string; body: string }>;
  documents: Array<{
    id: string;
    title: string;
    document_class: string;
    status: string;
    original_filename: string;
    mime_type: string;
    size_bytes: string;
    created_at: Date;
  }>;
  /** Other notices to what looks like the same dentist, newest first. */
  earlier: Array<{
    id: string;
    notice_no: string;
    sent_on: IsoDate | null;
    violations: EthicsViolationCited[];
    status_words: string;
    /** False when only the name matched: it may be a different dentist. */
    same_registration: boolean;
  }>;
  /** Complaint cases naming what looks like the same dentist. */
  cases: Array<{ id: string; case_number: string; same_registration: boolean }>;
  /** Addresses the register already holds for what looks like this dentist. */
  known: KnownDentist[];
}

const clean = (s: string | null | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};

export class EthicsService {
  private readonly log = new Logger('ethics');

  private today(ctx: EngineContext, now?: Date): IsoDate {
    return todayIn(ctx.config.calendar.timezone, now);
  }

  /** The list the officer ticks from, and the days a notice gives unless they change it. */
  options(ctx: EngineContext): { violations: EthicsViolation[]; replyDays: number } {
    const cfg = ethicsConfigFor(ctx.config);
    return { violations: cfg.violations, replyDays: cfg.replyDays };
  }

  // ─── Open ──────────────────────────────────────────────────────────────────

  /**
   * Enter a notice. It takes its number now, because the number goes in the subject line
   * of the email and that is what a reply is matched by.
   *
   * The number's year is the day it is ENTERED, not the day the violation was found: a
   * notice raised in April about something seen in March is this year's notice.
   */
  async open(
    tx: Tx,
    ctx: EngineContext,
    input: OpenEthicsNoticeInput,
    now?: Date,
  ): Promise<{ ethicsNoticeId: string; noticeNo: string }> {
    const [council] = (
      await tx.execute<{ code: string; production_authorised_at: Date | null; is_synthetic: boolean }>(
        sql`SELECT code, production_authorised_at, is_synthetic FROM council WHERE id = ${ctx.councilId}::uuid`,
      )
    ).rows;
    if (!council) throw new Error(`Council ${ctx.councilId} not found`);
    if (!council.production_authorised_at && !council.is_synthetic) {
      throw new DomainError(
        'This council is not authorised for production data yet. Four artefacts must be ' +
          'filed in docs/authorisation/ first.',
      );
    }

    const today = this.today(ctx, now);
    const d = this.checkedDetails(ctx, input, today);
    const email = this.checkedEmail(input.email, input.emailSource);

    const fiscalYear = fiscalYearOf(now ?? new Date());
    const serial = await allocateSerial(tx, ctx.councilId, ETH_SERIES, fiscalYear);
    const noticeNo = formatCaseNumber(council.code, 'ETH', fiscalYear, serial);

    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO ethics_notice (
        council_id, notice_no, fiscal_year, register_sl_no, found_on, source, source_note,
        dentist_name, registration_no, clinic_name, place, address_lines, email, mobile,
        email_source, email_source_note, violations, what_was_found, medium, link,
        asks_to_stop, asks_for_explanation, reply_days, created_by
      ) VALUES (
        ${ctx.councilId}::uuid, ${noticeNo}, ${fiscalYear}, ${serial}, ${d.foundOn}::date,
        ${d.source}, ${d.sourceNote}, ${d.dentistName}, ${d.registrationNo}, ${d.clinicName},
        ${d.place}, ${JSON.stringify(d.addressLines)}::jsonb, ${email.email}, ${d.mobile},
        ${email.source}, ${email.email ? clean(input.emailSourceNote) : null},
        ${JSON.stringify(d.violations)}::jsonb, ${d.whatWasFound}, ${d.medium}, ${d.link},
        ${d.asksToStop}, ${d.asksForExplanation}, ${d.replyDays}, ${ctx.userId ?? null}
      )
      RETURNING id
    `);
    const id = inserted.rows[0]!.id;

    await tx.execute(sql`
      INSERT INTO number_allocation (council_id, series, fiscal_year, value, formatted, allocated_by)
      VALUES (${ctx.councilId}::uuid, ${ETH_SERIES}, ${fiscalYear}, ${serial}, ${noticeNo},
              ${ctx.userId ?? null})
    `);

    this.log.log(`ethics notice ${noticeNo} opened`);
    return { ethicsNoticeId: id, noticeNo };
  }

  /** Change the details of a notice that has not gone yet. */
  async update(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string } & EthicsNoticeDetails,
    now?: Date,
  ): Promise<void> {
    await this.mustBeUnsent(tx, ctx, args.ethicsNoticeId, 'changed');
    const d = this.checkedDetails(ctx, args, this.today(ctx, now));
    await tx.execute(sql`
      UPDATE ethics_notice SET
        found_on = ${d.foundOn}::date, source = ${d.source}, source_note = ${d.sourceNote},
        dentist_name = ${d.dentistName}, registration_no = ${d.registrationNo},
        clinic_name = ${d.clinicName}, place = ${d.place},
        address_lines = ${JSON.stringify(d.addressLines)}::jsonb, mobile = ${d.mobile},
        violations = ${JSON.stringify(d.violations)}::jsonb, what_was_found = ${d.whatWasFound},
        medium = ${d.medium}, link = ${d.link}, asks_to_stop = ${d.asksToStop},
        asks_for_explanation = ${d.asksForExplanation}, reply_days = ${d.replyDays},
        updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
  }

  // ─── Finding the address ───────────────────────────────────────────────────

  /**
   * Record where the search for the dentist's address has got to: the address itself and
   * where it came from, once found; and a running note of where the officer has looked,
   * found or not.
   *
   * A field left out is left alone. An address sent as an empty string is cleared, and
   * its source with it.
   */
  async recordEmailSearch(
    tx: Tx,
    ctx: EngineContext,
    args: {
      ethicsNoticeId: string;
      email?: string | null;
      emailSource?: EthicsEmailSource | null;
      emailSourceNote?: string | null;
      mobile?: string | null;
      searchNotes?: string | null;
    },
  ): Promise<void> {
    const row = await this.mustBeUnsent(tx, ctx, args.ethicsNoticeId, 'changed');

    let email = row.email;
    let source = row.email_source;
    let sourceNote = row.email_source_note;
    if (args.email !== undefined) {
      const checked = this.checkedEmail(args.email, args.emailSource ?? row.email_source);
      email = checked.email;
      source = checked.source;
      sourceNote = checked.email ? clean(args.emailSourceNote ?? row.email_source_note) : null;
    } else if (args.emailSource !== undefined || args.emailSourceNote !== undefined) {
      if (!row.email) {
        throw new DomainError('Enter the email address before saying where it was found.');
      }
      source = args.emailSource ?? row.email_source;
      sourceNote = args.emailSourceNote === undefined ? row.email_source_note : clean(args.emailSourceNote);
    }

    await tx.execute(sql`
      UPDATE ethics_notice SET
        email = ${email}, email_source = ${source}, email_source_note = ${sourceNote},
        mobile = ${args.mobile === undefined ? row.mobile : clean(args.mobile)},
        search_notes = ${args.searchNotes === undefined ? row.search_notes : clean(args.searchNotes)},
        updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
  }

  /**
   * What the register already holds about a dentist, by part of a name or by registration
   * number: earlier notices, the register of dentists, and respondents on complaint cases.
   *
   * This is the cheap half of "digging for the address" - the half where the Council
   * already wrote to this dentist last year and nobody remembers.
   */
  async lookupDentist(tx: Tx, ctx: EngineContext, query: string): Promise<KnownDentist[]> {
    const q = query.trim().toLowerCase();
    if (q.length < 3) return [];
    return this.knownDentists(tx, ctx, {
      notice: sql`(position(${q}::text in lower(n.dentist_name)) > 0 OR lower(n.registration_no) = ${q}::text)`,
      register: sql`(position(${q}::text in lower(rd.full_name)) > 0 OR lower(rd.registration_no) = ${q}::text)`,
      party: sql`(position(${q}::text in lower(p.full_name)) > 0 OR lower(rd.registration_no) = ${q}::text)`,
      excludeNoticeId: null,
    });
  }

  private async knownDentists(
    tx: Tx,
    ctx: EngineContext,
    where: {
      notice: ReturnType<typeof sql>;
      register: ReturnType<typeof sql>;
      party: ReturnType<typeof sql>;
      excludeNoticeId: string | null;
    },
  ): Promise<KnownDentist[]> {
    type Hit = {
      ref: string | null;
      name: string;
      registration_no: string | null;
      clinic_name: string | null;
      place: string | null;
      address_lines: string[] | null;
      email: string | null;
      mobile: string | null;
    };
    const shape = (from: KnownDentist['from']) => (h: Hit): KnownDentist => ({
      from,
      ref: h.ref,
      name: h.name,
      registrationNo: h.registration_no,
      clinicName: h.clinic_name,
      place: h.place,
      addressLines: h.address_lines ?? [],
      email: h.email,
      mobile: h.mobile,
    });

    // One row per dentist, the newest notice first: last year's address is the one to offer.
    const notices = await tx.execute<Hit>(sql`
      SELECT DISTINCT ON (coalesce(lower(n.registration_no), ${nameKey(sql`n.dentist_name`)}))
             n.notice_no AS ref, n.dentist_name AS name, n.registration_no, n.clinic_name,
             n.place, n.address_lines, n.email, n.mobile
      FROM ethics_notice n
      WHERE n.council_id = ${ctx.councilId}::uuid
        AND n.cancelled_at IS NULL
        AND (${where.excludeNoticeId}::uuid IS NULL OR n.id <> ${where.excludeNoticeId}::uuid)
        AND ${where.notice}
      ORDER BY coalesce(lower(n.registration_no), ${nameKey(sql`n.dentist_name`)}), n.created_at DESC
      LIMIT 8
    `);
    const register = await tx.execute<Hit>(sql`
      SELECT NULL::text AS ref, rd.full_name AS name, rd.registration_no, rd.clinic_name,
             NULL::text AS place, rd.address_lines, rd.email, rd.mobile
      FROM registered_dentist rd
      WHERE rd.council_id = ${ctx.councilId}::uuid AND ${where.register}
      ORDER BY rd.full_name
      LIMIT 8
    `);
    // Respondents on complaint cases, cancelled cases left out: a case opened in error is
    // not a record of anybody.
    const parties = await tx.execute<Hit>(sql`
      SELECT DISTINCT ON (p.id)
             c.case_number AS ref, p.full_name AS name, rd.registration_no, rd.clinic_name,
             NULL::text AS place, p.address_lines, p.email, p.mobile
      FROM party p
      JOIN case_party cp ON cp.party_id = p.id AND cp.role IN ${RESPONDENT_ROLES}
      JOIN case_file c ON c.id = cp.case_file_id AND c.deleted_at IS NULL
      LEFT JOIN registered_dentist rd ON rd.id = p.registered_dentist_id
      WHERE p.council_id = ${ctx.councilId}::uuid AND ${where.party}
      ORDER BY p.id, c.created_at DESC
      LIMIT 8
    `);

    return [
      ...notices.rows.map(shape('notice')),
      ...register.rows.map(shape('register')),
      ...parties.rows.map(shape('case')),
    ];
  }

  // ─── The notice ────────────────────────────────────────────────────────────

  /**
   * The wording of the notice, as it stands. Reading it writes nothing.
   *
   * Until the officer edits it, the wording is worked out from the notice's details every
   * time it is read, so it can never fall behind them - and nothing is stored, so opening
   * the page leaves no trace in the audit trail. Once edited by hand it is theirs and is
   * kept as they left it; the page says so, and says when the details have moved on since.
   * `reset` (the one thing here that does write) throws the hand-edited wording away.
   *
   * After the notice has gone this returns the letter exactly as it went.
   */
  async composeNotice(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string; reset?: boolean },
    now?: Date,
  ): Promise<EthicsNoticeDraft> {
    const row = await this.mustFind(tx, ctx, args.ethicsNoticeId);
    if (row.cancelled_at) throw new ConflictError('This notice was cancelled. Restore it to write it.');
    const w = await this.wording(tx, ctx, row, this.today(ctx, now));
    if (args.reset && w.edited && !row.sent_on && w.correspondenceId) {
      const fresh = composeEthicsNotice(w.input!);
      const context: DraftContext = { composedOn: w.today, edited: false, facts: w.facts };
      await this.saveDraft(tx, ctx, row, w.correspondenceId, fresh.subject, fresh.body, context);
      return {
        correspondenceId: w.correspondenceId,
        subject: fresh.subject,
        body: fresh.body,
        edited: false,
        outOfDate: false,
        composedOn: w.today,
      };
    }
    return {
      correspondenceId: w.correspondenceId,
      subject: w.subject,
      body: w.body,
      edited: w.edited,
      outOfDate: w.outOfDate,
      composedOn: w.composedOn,
    };
  }

  /**
   * The wording and where it comes from: the letter as sent; else the officer's own
   * wording, if they wrote one; else the details, worked out now. Never writes.
   */
  private async wording(tx: Tx, ctx: EngineContext, row: EthicsNoticeRow, today: IsoDate) {
    type Saved = { id: string; subject: string; body: string; merge_context: DraftContext | null };
    if (row.sent_on) {
      const sent = (
        await tx.execute<Saved>(sql`
          SELECT id, subject, body, merge_context FROM correspondence
          WHERE council_id = ${ctx.councilId}::uuid AND id = ${row.notice_correspondence_id}::uuid
        `)
      ).rows[0];
      if (!sent) throw new Error(`Sent notice ${row.notice_no} has no letter`);
      return {
        correspondenceId: sent.id as string | null,
        subject: sent.subject,
        body: sent.body,
        edited: Boolean(sent.merge_context?.edited),
        outOfDate: false,
        composedOn: sent.merge_context?.composedOn ?? row.sent_on,
        facts: sent.merge_context?.facts ?? '',
        today,
        input: null as EthicsLetterInput | null,
      };
    }

    const input = await this.letterInput(tx, ctx, row, today);
    const facts = factsOf(input);
    // At most one unsent row: the officer's own wording, or what is left of one they
    // threw away (kept, because nothing here is ever deleted, and reused when it is sent).
    const existing = (
      await tx.execute<Saved>(sql`
        SELECT id, subject, body, merge_context FROM correspondence
        WHERE council_id = ${ctx.councilId}::uuid
          AND ethics_notice_id = ${row.id}::uuid
          AND direction = 'out'::contact_direction
          AND sent_at IS NULL
        ORDER BY created_at LIMIT 1
      `)
    ).rows[0];

    if (existing?.merge_context?.edited) {
      return {
        correspondenceId: existing.id as string | null,
        subject: existing.subject,
        body: existing.body,
        edited: true,
        outOfDate: existing.merge_context.facts !== facts,
        composedOn: existing.merge_context.composedOn ?? today,
        facts,
        today,
        input: input as EthicsLetterInput | null,
      };
    }
    const letter = composeEthicsNotice(input);
    return {
      correspondenceId: (existing?.id ?? null) as string | null,
      subject: letter.subject,
      body: letter.body,
      edited: false,
      outOfDate: false,
      composedOn: today,
      facts,
      today,
      input: input as EthicsLetterInput | null,
    };
  }

  /**
   * Keep the officer's own wording. From here the notice is no longer rewritten from its
   * details: what they typed is what goes.
   *
   * The notice number is put back in the subject if it was taken out. It is the only
   * thing a reply can be matched by, and a subject line is the first thing to be tidied.
   */
  async saveWording(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string; subject: string; body: string },
    now?: Date,
  ): Promise<EthicsNoticeDraft> {
    const row = await this.mustBeUnsent(tx, ctx, args.ethicsNoticeId, 'reworded');
    const subject = args.subject?.trim();
    const body = args.body?.replace(/\s+$/, '');
    if (!subject) throw new DomainError('The notice needs a subject line.');
    if (!body?.trim()) throw new DomainError('The notice has no wording. Write it, or start again from the details.');

    const today = this.today(ctx, now);
    const w = await this.wording(tx, ctx, row, today);

    const withNumber = subjectWithReference(subject, row.notice_no);
    const context: DraftContext = { composedOn: today, edited: true, facts: w.facts };
    const id = await this.saveDraft(tx, ctx, row, w.correspondenceId, withNumber, body, context);
    return { correspondenceId: id, subject: withNumber, body, edited: true, outOfDate: false, composedOn: today };
  }

  /**
   * "I have sent this." The notice is now a fact, and stops being editable.
   *
   * By email it needs an address. Where none can be found the notice can still go - by
   * post, by courier, by hand, by WhatsApp - and the register says which.
   */
  async recordSent(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string; sentOn: IsoDate; sentBy: ServiceMode; despatchNo?: string | null },
    now?: Date,
  ): Promise<void> {
    const row = await this.mustFind(tx, ctx, args.ethicsNoticeId);
    if (row.cancelled_at) throw new ConflictError('This notice was cancelled. Restore it before sending it.');
    if (row.sent_on) {
      throw new ConflictError(`This notice is already recorded as sent on ${row.sent_on}.`);
    }
    if (args.sentBy === 'email' && !row.email) {
      throw new DomainError(
        'There is no email address on this notice. Add the address it went to, or choose ' +
          'how else it was sent.',
      );
    }
    const today = this.today(ctx, now);
    if (args.sentOn > today) throw new DomainError('The date sent cannot be in the future.');
    if (args.sentOn < row.found_on) {
      throw new DomainError(
        `The date sent (${args.sentOn}) is before the day the violation came to notice ` +
          `(${row.found_on}). Correct whichever is wrong.`,
      );
    }

    const despatchNo = clean(args.despatchNo);
    if (despatchNo) {
      // The office's outward number is one book for every letter the Council sends.
      const taken = await tx.execute<{ id: string }>(sql`
        SELECT id FROM correspondence
        WHERE council_id = ${ctx.councilId}::uuid AND despatch_no = ${despatchNo} LIMIT 1
      `);
      if (taken.rows.length > 0) {
        throw new ConflictError(
          `Outward number ${despatchNo} is already recorded against another letter. Check ` +
            'the number in the dispatch book.',
        );
      }
    }

    // The wording is stored now, as it stands at this moment: this is the letter that went.
    const w = await this.wording(tx, ctx, row, today);
    const draft = {
      correspondenceId: await this.saveDraft(tx, ctx, row, w.correspondenceId, w.subject, w.body, {
        composedOn: w.composedOn,
        edited: w.edited,
        facts: w.facts,
      }),
    };
    // Noon in India: the same calendar day whichever zone later reads the timestamp.
    await tx.execute(sql`
      UPDATE correspondence
      SET sent_at = ${`${args.sentOn}T12:00:00+05:30`}::timestamptz,
          sent_date_source = 'recorded'::date_source,
          to_name = ${row.dentist_name},
          to_email = ${row.email},
          despatch_no = COALESCE(${despatchNo}, despatch_no),
          despatch_date = CASE WHEN ${despatchNo}::text IS NOT NULL
                               THEN ${args.sentOn}::date ELSE despatch_date END
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${draft.correspondenceId}::uuid
    `);
    await tx.execute(sql`
      UPDATE ethics_notice
      SET sent_on = ${args.sentOn}::date, sent_by = ${args.sentBy}::service_mode,
          notice_correspondence_id = ${draft.correspondenceId}::uuid, updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
    this.log.log(`ethics notice ${row.notice_no} sent ${args.sentOn} by ${args.sentBy}`);
  }

  // ─── Afterwards ────────────────────────────────────────────────────────────

  /**
   * A reply came. Recorded beside the notice; it finishes nothing by itself, because a
   * reply that says "I will not" is still a reply.
   */
  async recordReply(
    tx: Tx,
    ctx: EngineContext,
    args: {
      ethicsNoticeId: string;
      receivedOn: IsoDate;
      summary: string;
      fromEmail?: string | null;
      subject?: string | null;
      messageId?: string | null;
      /**
       * The moment an EMAIL arrived, when the reply is one filed from Inward mail. Its date
       * is then a fact the officer did not type and cannot correct, so it is kept exactly
       * and not checked against the day the notice was recorded as sent: a notice emailed
       * on the 20th and recorded on the 22nd can have a reply dated the 21st.
       */
      receivedAt?: Date | null;
    },
    now?: Date,
  ): Promise<{ correspondenceId: string }> {
    const row = await this.mustBeSent(tx, ctx, args.ethicsNoticeId, 'A reply');
    const summary = args.summary?.trim();
    if (!summary) throw new DomainError('Say what the reply said, in a line or two.');
    if (!args.receivedAt) {
      if (args.receivedOn > this.today(ctx, now)) {
        throw new DomainError('The date the reply came cannot be in the future.');
      }
      if (args.receivedOn < row.sent_on!) {
        throw new DomainError(
          `The reply is dated ${args.receivedOn}, before the notice went on ${row.sent_on}. ` +
            'Correct the date.',
        );
      }
    }
    // Noon in India for a typed date: the same calendar day whichever zone reads it.
    const receivedAt = args.receivedAt ?? new Date(`${args.receivedOn}T12:00:00+05:30`);

    const saved = await tx.execute<{ id: string }>(sql`
      INSERT INTO correspondence (council_id, ethics_notice_id, kind, direction, subject, body,
                                  from_email, received_at, message_id, created_by)
      VALUES (${ctx.councilId}::uuid, ${args.ethicsNoticeId}::uuid, 'inbound'::correspondence_kind,
              'in'::contact_direction, ${clean(args.subject) ?? `Reply to notice ${row.notice_no}`},
              ${summary}, ${clean(args.fromEmail)}, ${receivedAt},
              ${clean(args.messageId)}, ${ctx.userId ?? null})
      RETURNING id
    `);
    // The FIRST reply's date: a second letter does not move when the dentist first answered.
    await tx.execute(sql`
      UPDATE ethics_notice
      SET reply_received_on = LEAST(COALESCE(reply_received_on, ${args.receivedOn}::date),
                                    ${args.receivedOn}::date),
          updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
    return { correspondenceId: saved.rows[0]!.id };
  }

  /**
   * How it ended. Recorded when somebody knows, and it can be recorded again: "no reply"
   * in March becomes "complied" when the letter turns up in April.
   */
  async recordOutcome(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string; outcome: EthicsOutcome; note?: string | null; on: IsoDate },
    now?: Date,
  ): Promise<void> {
    const row = await this.mustBeSent(tx, ctx, args.ethicsNoticeId, 'How it ended');
    const note = clean(args.note);
    if (ETHICS_OUTCOMES_NEEDING_NOTE.includes(args.outcome) && !note) {
      throw new DomainError(`"${ETHICS_OUTCOME_WORDS[args.outcome]}" needs a note saying what happened.`);
    }
    if (args.outcome === 'no_reply' && row.reply_received_on) {
      throw new DomainError(
        `A reply is recorded on this notice (${row.reply_received_on}), so it cannot end as ` +
          '"No reply". Choose what the reply amounted to.',
      );
    }
    if (args.on > this.today(ctx, now)) throw new DomainError('That date cannot be in the future.');
    if (args.on < row.sent_on!) {
      throw new DomainError(`That date is before the notice went on ${row.sent_on}. Correct the date.`);
    }
    await tx.execute(sql`
      UPDATE ethics_notice
      SET outcome = ${args.outcome}, outcome_note = ${note}, outcome_on = ${args.on}::date,
          updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
  }

  // ─── Opened by mistake ─────────────────────────────────────────────────────

  /** Cancel a notice opened by mistake. It keeps its number and stays in the register. */
  async cancel(
    tx: Tx,
    ctx: EngineContext,
    args: { ethicsNoticeId: string; reason: string },
  ): Promise<void> {
    const reason = args.reason?.trim();
    if (!reason) throw new DomainError('Cancelling a notice needs a reason. It stays in the register.');
    const row = await this.mustFind(tx, ctx, args.ethicsNoticeId);
    if (row.cancelled_at) throw new ConflictError('This notice is already cancelled.');
    if (row.sent_on) {
      throw new ConflictError(
        `This notice was sent on ${row.sent_on}, so it cannot be cancelled as opened by ` +
          'mistake. If the Council is taking it back, record that under "How it ended".',
      );
    }
    await tx.execute(sql`
      UPDATE ethics_notice
      SET cancelled_at = now(), cancelled_by = ${ctx.userId ?? null}, cancellation_reason = ${reason},
          updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
  }

  async restore(tx: Tx, ctx: EngineContext, args: { ethicsNoticeId: string }): Promise<void> {
    const row = await this.mustFind(tx, ctx, args.ethicsNoticeId);
    if (!row.cancelled_at) throw new ConflictError('This notice is not cancelled.');
    await tx.execute(sql`
      UPDATE ethics_notice
      SET cancelled_at = NULL, cancelled_by = NULL, cancellation_reason = NULL, updated_at = now()
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${args.ethicsNoticeId}::uuid
    `);
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  /** The register: every notice, newest first, with where it stands. */
  async list(tx: Tx, ctx: EngineContext): Promise<EthicsNoticeListRow[]> {
    const rows = await tx.execute<EthicsNoticeRow>(sql`
      SELECT ${NOTICE_COLUMNS} FROM ethics_notice
      WHERE council_id = ${ctx.councilId}::uuid
      ORDER BY created_at DESC, register_sl_no DESC
    `);
    return rows.rows.map((r) => ({ ...r, ...statusOf(r) }));
  }

  /** One notice and everything beside it. One call feeds the whole page. */
  async get(tx: Tx, ctx: EngineContext, id: string): Promise<EthicsNoticeFile | null> {
    const row = await this.find(tx, ctx, id);
    if (!row) return null;

    const letters = await tx.execute<{
      id: string;
      direction: 'in' | 'out';
      subject: string;
      body: string;
      sent_at: Date | null;
      received_at: Date | null;
      from_email: string | null;
      despatch_no: string | null;
    }>(sql`
      SELECT id, direction, subject, body, sent_at, received_at, from_email, despatch_no
      FROM correspondence
      WHERE council_id = ${ctx.councilId}::uuid AND ethics_notice_id = ${id}::uuid
      ORDER BY coalesce(received_at, created_at), created_at
    `);
    const out = letters.rows.filter((l) => l.direction === 'out');
    // The letter that went. Before that the wording is read through composeNotice().
    const own = out.find((l) => l.id === row.notice_correspondence_id) ?? null;

    const documents = await tx.execute<EthicsNoticeFile['documents'][number]>(sql`
      SELECT d.id, d.title, d.document_class, d.status, dv.original_filename, dv.mime_type,
             dv.size_bytes, d.created_at
      FROM document d
      JOIN document_version dv ON dv.id = d.current_version_id
      WHERE d.council_id = ${ctx.councilId}::uuid AND d.ethics_notice_id = ${id}::uuid
      ORDER BY d.created_at
    `);

    const reg = row.registration_no?.trim().toLowerCase() || null;
    const earlier = await tx.execute<EthicsNoticeRow & { same_registration: boolean }>(sql`
      SELECT ${NOTICE_COLUMNS},
             COALESCE(${reg}::text IS NOT NULL AND lower(registration_no) = ${reg}, false)
               AS same_registration
      FROM ethics_notice
      WHERE council_id = ${ctx.councilId}::uuid
        AND id <> ${id}::uuid
        AND cancelled_at IS NULL
        AND ((${reg}::text IS NOT NULL AND lower(registration_no) = ${reg})
             OR ${nameKey(sql`dentist_name`)} = ${nameKey(sql`${row.dentist_name}::text`)})
      ORDER BY created_at DESC
    `);
    const cases = await tx.execute<{ id: string; case_number: string; same_registration: boolean }>(sql`
      SELECT c.id, c.case_number,
             COALESCE(bool_or(${reg}::text IS NOT NULL AND lower(rd.registration_no) = ${reg}), false)
               AS same_registration
      FROM party p
      JOIN case_party cp ON cp.party_id = p.id AND cp.role IN ${RESPONDENT_ROLES}
      JOIN case_file c ON c.id = cp.case_file_id AND c.deleted_at IS NULL
      LEFT JOIN registered_dentist rd ON rd.id = p.registered_dentist_id
      WHERE p.council_id = ${ctx.councilId}::uuid
        AND ((${reg}::text IS NOT NULL AND lower(rd.registration_no) = ${reg})
             OR ${nameKey(sql`p.full_name`)} = ${nameKey(sql`${row.dentist_name}::text`)})
      GROUP BY c.id, c.case_number
      ORDER BY c.case_number DESC
    `);

    // Offered only while there is an address still to find.
    const known = row.sent_on
      ? []
      : (
          await this.knownDentists(tx, ctx, {
            notice: sql`((${reg}::text IS NOT NULL AND lower(n.registration_no) = ${reg})
                         OR ${nameKey(sql`n.dentist_name`)} = ${nameKey(sql`${row.dentist_name}::text`)})`,
            register: sql`((${reg}::text IS NOT NULL AND lower(rd.registration_no) = ${reg})
                           OR ${nameKey(sql`rd.full_name`)} = ${nameKey(sql`${row.dentist_name}::text`)})`,
            party: sql`((${reg}::text IS NOT NULL AND lower(rd.registration_no) = ${reg})
                        OR ${nameKey(sql`p.full_name`)} = ${nameKey(sql`${row.dentist_name}::text`)})`,
            excludeNoticeId: id,
          })
        ).filter((k) => k.email || k.mobile);

    return {
      notice: row,
      ...(({ status, status_words }) => ({ status, statusWords: status_words }))(statusOf(row)),
      letter: own
        ? { id: own.id, subject: own.subject, body: own.body, sentAt: own.sent_at, despatchNo: own.despatch_no }
        : null,
      replies: letters.rows
        .filter((l) => l.direction === 'in')
        .map((l) => ({
          id: l.id,
          receivedAt: l.received_at,
          fromEmail: l.from_email,
          subject: l.subject,
          body: l.body,
        })),
      documents: documents.rows,
      earlier: earlier.rows.map((e) => ({
        id: e.id,
        notice_no: e.notice_no,
        sent_on: e.sent_on,
        violations: e.violations,
        status_words: statusOf(e).status_words,
        same_registration: e.same_registration,
      })),
      cases: cases.rows,
      known,
    };
  }

  /** Notices not yet sent: the number beside the sidebar's link. */
  async unsentCount(tx: Tx, ctx: EngineContext): Promise<number> {
    const r = await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM ethics_notice
      WHERE council_id = ${ctx.councilId}::uuid AND sent_on IS NULL AND cancelled_at IS NULL
    `);
    return Number(r.rows[0]?.n ?? 0);
  }

  // ─── Plumbing ──────────────────────────────────────────────────────────────

  private async find(tx: Tx, ctx: EngineContext, id: string): Promise<EthicsNoticeRow | null> {
    const rows = await tx.execute<EthicsNoticeRow>(sql`
      SELECT ${NOTICE_COLUMNS} FROM ethics_notice
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${id}::uuid
    `);
    return rows.rows[0] ?? null;
  }

  async mustFind(tx: Tx, ctx: EngineContext, id: string): Promise<EthicsNoticeRow> {
    const row = await this.find(tx, ctx, id);
    if (!row) throw new NotFoundError('That notice is not in the register.');
    return row;
  }

  private async mustBeUnsent(
    tx: Tx,
    ctx: EngineContext,
    id: string,
    verb: string,
  ): Promise<EthicsNoticeRow> {
    const row = await this.mustFind(tx, ctx, id);
    if (row.cancelled_at) throw new ConflictError(`This notice was cancelled and cannot be ${verb}.`);
    if (row.sent_on) {
      throw new ConflictError(
        `This notice was sent on ${row.sent_on} and cannot be ${verb}: the register keeps ` +
          'it as it went.',
      );
    }
    return row;
  }

  private async mustBeSent(
    tx: Tx,
    ctx: EngineContext,
    id: string,
    what: string,
  ): Promise<EthicsNoticeRow> {
    const row = await this.mustFind(tx, ctx, id);
    if (row.cancelled_at) throw new ConflictError('This notice was cancelled.');
    if (!row.sent_on) {
      throw new DomainError(`${what} can be recorded once the notice has been sent.`);
    }
    return row;
  }

  /** Trimmed and checked, with the ticked violations turned into what the notice stores. */
  private checkedDetails(ctx: EngineContext, input: EthicsNoticeDetails, today: IsoDate) {
    const dentistName = input.dentistName?.trim();
    if (!dentistName) throw new DomainError('Enter the name of the dentist the notice is for.');
    const whatWasFound = input.whatWasFound?.trim();
    if (!whatWasFound) {
      throw new DomainError(
        'Describe what was found, in a few lines. It is printed in the notice, and it is ' +
          'what the dentist is asked to answer.',
      );
    }
    if (!input.foundOn) throw new DomainError('Enter the date the violation came to notice.');
    if (input.foundOn > today) {
      throw new DomainError('The date the violation came to notice cannot be in the future.');
    }
    if (!input.asksToStop && !input.asksForExplanation) {
      throw new DomainError(
        'Choose what the notice asks of the dentist: to stop, to explain, or both.',
      );
    }
    const cfg = ethicsConfigFor(ctx.config);
    const replyDays = input.replyDays ?? cfg.replyDays;
    if (!Number.isInteger(replyDays) || replyDays < 1 || replyDays > 90) {
      throw new DomainError('The days given to the dentist must be between 1 and 90.');
    }

    const violations: EthicsViolationCited[] = [];
    for (const v of input.violations ?? []) {
      if (violations.some((x) => x.code === v.code)) continue;
      if (v.code === ETHICS_OTHER_VIOLATION) {
        const label = v.label?.trim();
        if (!label || label.length < 3) {
          throw new DomainError('Say what the other violation is, in your own words.');
        }
        violations.push({
          code: ETHICS_OTHER_VIOLATION,
          label,
          clauses: (v.clauses ?? []).map((c) => c.trim()).filter(Boolean).slice(0, 12),
        });
        continue;
      }
      const listed = cfg.violations.find((x) => x.code === v.code);
      if (!listed) throw new DomainError('One of the violations chosen is not on the list.');
      violations.push({ code: listed.code, label: listed.label, clauses: [...listed.clauses] });
    }
    if (violations.length === 0) {
      throw new DomainError('Tick at least one violation, or choose "Other" and describe it.');
    }

    return {
      foundOn: input.foundOn,
      source: input.source,
      sourceNote: clean(input.sourceNote),
      dentistName,
      registrationNo: clean(input.registrationNo),
      clinicName: clean(input.clinicName),
      place: clean(input.place),
      addressLines: (input.addressLines ?? []).map((l) => l.trim()).filter(Boolean),
      mobile: clean(input.mobile),
      violations,
      whatWasFound,
      medium: input.medium ?? null,
      link: clean(input.link),
      asksToStop: input.asksToStop,
      asksForExplanation: input.asksForExplanation,
      replyDays,
    };
  }

  /** An address is kept lower-cased and always with where it came from. */
  private checkedEmail(
    email: string | null | undefined,
    source: EthicsEmailSource | null | undefined,
  ): { email: string | null; source: EthicsEmailSource | null } {
    const e = email?.trim().toLowerCase();
    if (!e) return { email: null, source: null };
    if (!EMAIL_RE.test(e)) {
      throw new DomainError(`"${email?.trim()}" does not look like an email address.`);
    }
    if (!source) {
      throw new DomainError(
        'Say where the email address was found. If the dentist later says the notice ' +
          'never reached them, that is the first thing asked.',
      );
    }
    return { email: e, source };
  }

  private async letterInput(
    tx: Tx,
    ctx: EngineContext,
    row: EthicsNoticeRow,
    today: IsoDate,
  ): Promise<EthicsLetterInput> {
    const council = (
      await tx.execute<{ name: string; registrar_name: string; registrar_title: string }>(sql`
        SELECT name, registrar_name, registrar_title FROM council WHERE id = ${ctx.councilId}::uuid
      `)
    ).rows[0];
    if (!council) throw new Error('Council not found');
    return {
      council: {
        name: council.name,
        registrarName: council.registrar_name,
        registrarTitle: council.registrar_title,
      },
      notice: {
        noticeNo: row.notice_no,
        dentistName: row.dentist_name,
        registrationNo: row.registration_no,
        clinicName: row.clinic_name,
        place: row.place,
        addressLines: row.address_lines ?? [],
        email: row.email,
        violations: row.violations ?? [],
        whatWasFound: row.what_was_found,
        medium: row.medium,
        link: row.link,
        asksToStop: row.asks_to_stop,
        asksForExplanation: row.asks_for_explanation,
        replyDays: row.reply_days,
      },
      wording: ethicsConfigFor(ctx.config).wording,
      letterDate: today,
    };
  }

  /** Rewrite the unsent draft, or create it. A sent letter is never touched. */
  private async saveDraft(
    tx: Tx,
    ctx: EngineContext,
    row: EthicsNoticeRow,
    existingId: string | null,
    subject: string,
    body: string,
    context: DraftContext,
  ): Promise<string> {
    if (existingId) {
      await tx.execute(sql`
        UPDATE correspondence SET
          kind = ${ethicsLetterKind(row.asks_to_stop)}::correspondence_kind,
          subject = ${subject}, body = ${body},
          to_name = ${row.dentist_name}, to_email = ${row.email},
          merge_context = ${JSON.stringify(context)}::jsonb
        WHERE council_id = ${ctx.councilId}::uuid AND id = ${existingId}::uuid AND sent_at IS NULL
      `);
      return existingId;
    }
    const created = await tx.execute<{ id: string }>(sql`
      INSERT INTO correspondence (council_id, ethics_notice_id, kind, direction, to_name, to_email,
                                  subject, body, merge_context, created_by)
      VALUES (${ctx.councilId}::uuid, ${row.id}::uuid,
              ${ethicsLetterKind(row.asks_to_stop)}::correspondence_kind, 'out'::contact_direction,
              ${row.dentist_name}, ${row.email}, ${subject}, ${body},
              ${JSON.stringify(context)}::jsonb, ${ctx.userId ?? null})
      RETURNING id
    `);
    return created.rows[0]!.id;
  }
}

/** What is kept beside a draft: when it was written, by whom in effect, and from what. */
interface DraftContext {
  composedOn: IsoDate;
  /** The officer rewrote it by hand. */
  edited: boolean;
  /** A fingerprint of the details it was written from. */
  facts: string;
}

/**
 * A fingerprint of everything the wording is built from, the date apart: a draft written
 * yesterday from the same details is not out of date.
 */
function factsOf(input: EthicsLetterInput): string {
  return createHash('sha256')
    .update(JSON.stringify({ council: input.council, notice: input.notice, wording: input.wording }))
    .digest('hex')
    .slice(0, 32);
}

function statusOf(r: EthicsNoticeRow): { status: EthicsStatus; status_words: string } {
  const facts = {
    cancelledAt: r.cancelled_at,
    sentOn: r.sent_on,
    email: r.email,
    replyReceivedOn: r.reply_received_on,
    outcome: r.outcome,
  };
  return { status: ethicsStatus(facts), status_words: ethicsStatusWords(facts) };
}
