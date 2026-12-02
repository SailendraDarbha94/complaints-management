import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import {
  CASE_HISTORY_NUMBER_PREFIX,
  CASE_HISTORY_SERIES,
  ISSUED_COPY_PURPOSE_WORDS,
  sameRecipient,
  type CaseHistory,
  type CommitteeMemberChoice,
  type HistoryCopy,
  type IssuedCopyPurpose,
  type IssuedCopySummary,
  type OpenedIssuedCopy,
} from '@ksdc/contracts';
import type { EngineContext } from '../followups/followup.service.js';
import { DomainError, NotFoundError } from '../../common/domain-error.js';
import { allocateSerial } from '../../common/serials.js';
import { dayOf } from './case-history.js';
import { HISTORY_EXPORT_ACTION, buildHistoryCopy, type BuiltHistoryCopy } from './case-history-print.js';
import { RESPONDENT_CONTACT_ACTION } from './respondent.service.js';

/**
 * Numbered, frozen copies of the Case history (docs/case-history-plan.md section 2.2,
 * step 4; the officer's decisions 4 and 5).
 *
 * A working copy of the Case history is the officer's to read and print, and each opening
 * is logged (case-history-print.ts). Anything that LEAVES the officer's desk is issued
 * here instead: to a named person, for a stated purpose, with its own number from the
 * CASE_HISTORY series (KSDC/CH/2026-27/0001), and frozen - the projected history is kept
 * exactly as it printed, wording and all, so a later change to the record never changes a
 * reprint. The page's own furniture (section titles, footer, notes) is laid out afresh by
 * the view on each reprint, so a reprint is exact only while that view and HISTORY_FORMAT
 * are unchanged; history-view.test.ts pins both against a checked-in frozen copy (plan
 * section 2.7). Before a sitting the officer issues one numbered committee copy per
 * member, each with the member's name on it.
 *
 * The fingerprint (content_sha256) is the SHA-256 of the copy's canonical JSON. The same
 * record gives the same fingerprint, so it shows which state of the record a copy came
 * from. Reopening a copy re-computes it and compares it, and everything else the row
 * holds that prints on the copy (see open()), with what the
 * hash-chained EXPORT_ISSUED event recorded when the copy was issued: the copy's own row
 * cannot vouch for itself, since whoever could alter its contents could alter its stored
 * fingerprint too. It is NOT a seal and must never be described as one: it proves nothing
 * about who made the copy or who wrote anything in it (plan section 2.7).
 *
 * Nothing here ever changes or removes a copy (migration 0025 refuses both, for anyone).
 * A copy that was wrong is replaced by a new one that names it and says why.
 */

export const HISTORY_ISSUED_ACTION = 'EXPORT_ISSUED';
export const HISTORY_REOPENED_ACTION = 'EXPORT_REOPENED';

/** As long as the question box on the Case history page allows. */
export const QUESTION_MAX_LENGTH = 600;
export const RECIPIENT_MAX_LENGTH = 200;
export const REPLACEMENT_REASON_MAX_LENGTH = 1000;

export interface IssueCopyInput {
  copy: HistoryCopy;
  purpose: IssuedCopyPurpose;
  /** Who it is for, as typed. Taken from the account instead when recipientUserId is set. */
  recipient?: string | null;
  /** A current committee member with an account: their own numbered copy. */
  recipientUserId?: string | null;
  /** "The committee is asked: ...", committee copy only. */
  question?: string | null;
  /** Office copy only, as on the Case history page: off unless ticked. */
  complaint?: boolean;
  letters?: boolean;
  /** An earlier copy of this case that this one replaces; the reason is then required. */
  replacesCopyId?: string | null;
  replacementReason?: string | null;
  /**
   * The officer ticked "send the office copy, with phone numbers, addresses and my remarks,
   * to someone outside". Without it an office copy for someone outside is refused: the
   * committee copy is the default for anyone outside (plan section 2.2), and the office
   * copy goes only when the officer has said in so many words that it should.
   */
  outsideOfficeCopyConfirmed?: boolean;
  /**
   * The reference (R-<n>) of the working copy the officer read on the Case history page,
   * when the copy is issued from it. The issue is refused if anything the copy prints has
   * been recorded on the case since: the form says it issues "the copy shown below", and an
   * entry the officer never read must not go out under those words.
   */
  drawnAt?: number | null;
}

export interface IssueForMembersInput {
  /** The members ticked: each gets a numbered committee copy with their name on it. */
  memberIds: string[];
  question?: string | null;
  /** As IssueCopyInput.drawnAt. */
  drawnAt?: number | null;
}

export interface IssuedCopyRef {
  id: string;
  copyNo: string;
  recipient: string;
  /** The audit chain's number for the issue: "Reference R-<n>" on the copy. */
  reference: number;
}

// ─── The fingerprint ─────────────────────────────────────────────────────────

/**
 * JSON with every object's keys in sorted order and no spaces, so the same history always
 * gives the same text - whatever order the builder or the database put the keys in (jsonb
 * reorders them). Undefined object members are left out, as JSON.stringify leaves them.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('A copy cannot hold a number that is not finite.');
    }
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

/** The copy's fingerprint: the SHA-256 of its canonical JSON, as 64 hex digits. */
export function fingerprintOf(snapshot: unknown): string {
  return createHash('sha256').update(canonicalJson(snapshot), 'utf8').digest('hex');
}

/** KSDC/CH/2026-27/0001: the council, the series, the financial year, the serial. */
export function formatCopyNumber(councilCode: string, fiscalYear: string, serial: number): string {
  return `${councilCode.toUpperCase()}/${CASE_HISTORY_NUMBER_PREFIX}/${fiscalYear}/${String(serial).padStart(4, '0')}`;
}

/** The Indian financial year (1 April to 31 March) of a council-local day, "2026-27". */
export function fiscalYearOfDay(day: string): string {
  const y = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// ─── Plain-English refusals ──────────────────────────────────────────────────

export const COPY_MESSAGES = {
  recipient: 'Say who this copy is for.',
  recipientTooLong: `Shorten the name of the person this copy is for to ${RECIPIENT_MAX_LENGTH} characters or fewer.`,
  memberCopyIsCommittee:
    'A copy for a member of the committee is the committee copy. Switch to the committee copy and issue it again.',
  memberNotCurrent:
    'That person is not a current member of the committee with an account. Reload the page and choose again, or type their name instead.',
  noMembers: 'Tick at least one member of the committee.',
  questionOfficeCopy: 'The question to the committee is printed on the committee copy only.',
  questionTooLong: `Shorten the question to the committee to ${QUESTION_MAX_LENGTH} characters or fewer.`,
  reasonWithoutCopy: 'Choose the copy this one replaces, or leave the reason empty.',
  copyWithoutReason: 'Say why this copy replaces the earlier one. The reason is kept with both copies.',
  reasonTooLong: `Shorten the reason to ${REPLACEMENT_REASON_MAX_LENGTH.toLocaleString('en-IN')} characters or fewer.`,
  replacesOtherCase: 'The copy chosen to be replaced is not a copy of this case.',
  replacementOneAtATime: 'A replacement is issued one copy at a time. Choose one recipient for it.',
  outsideOfficeCopy:
    'For someone outside the Council, choose "Committee copy" at the top of the page first. To send the office copy, with phone numbers, addresses and your remarks, tick the box that says so.',
  notFound: 'That issued copy is not in this register.',
  notInCase: 'That issued copy is not a copy of this case.',
  changedSinceDrawn:
    'The case has changed since this page was opened. Reload it and read the copy again before issuing.',
  drawnElsewhere:
    'The copy on this page is not the one being issued. Reload the page and read the copy again before issuing.',
} as const;

const blank = (s: string | null | undefined) => !s || !s.trim();

/** What the EXPORT_ISSUED event records of a copy (its p_after, which the chain hashes). */
interface IssuedAfter extends Record<string, unknown> {
  kind: 'case_history_copy';
  copyNo: string;
  copy: HistoryCopy;
  /** What was ticked (the row's options), after the office-only rule. */
  complaintTicked: boolean;
  lettersTicked: boolean;
  formatVersion: number;
  /** The row's issued_at, as an ISO timestamp. */
  issuedAt: string;
  purpose: IssuedCopyPurpose;
  recipient: string;
  recipientUserId: string | null;
  question: string | null;
  issuedByName: string | null;
  sha256: string;
  chainSeqBefore: number;
  replacesCopyId: string | null;
  replacementReason: string | null;
  outsideOfficeCopyConfirmed: boolean;
}

interface CopyRow extends Record<string, unknown> {
  id: string;
  case_file_id: string;
  copy_no: string;
  copy: HistoryCopy;
  purpose: IssuedCopyPurpose;
  recipient: string;
  recipient_user_id: string | null;
  question: string | null;
  options: { complaint?: boolean; letters?: boolean } | null;
  snapshot: CaseHistory;
  content_sha256: string;
  format_version: number;
  chain_seq_before: string | number;
  replaces_copy_id: string | null;
  replacement_reason: string | null;
  issued_at: string | Date;
  issued_by_name: string | null;
  replaces_copy_no: string | null;
  replaced_by_copy_no: string | null;
}

/** The copy a replacement stands in for, as checkReplaceable needs it. */
interface ReplacedRow extends Record<string, unknown> {
  case_file_id: string;
  copy_no: string;
  copy: HistoryCopy;
  purpose: IssuedCopyPurpose;
  recipient: string;
  recipient_user_id: string | null;
  options: { complaint?: boolean; letters?: boolean } | null;
  replaced_by: string | null;
}

export class CaseHistoryCopyService {
  /**
   * Issue one numbered copy, in the caller's transaction: lock the case, build and project
   * the history, fingerprint it, take the next number, keep the copy, log the issue. A
   * refusal (a committee copy of a cancelled case, a missing reason) comes before the
   * number is taken, and a failure after it rolls the number back with everything else,
   * so the series has no gaps.
   */
  async issue(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    input: IssueCopyInput,
    now: Date = new Date(),
  ): Promise<IssuedCopyRef> {
    const question = this.checkQuestion(input.copy, input.question);
    const typed = input.recipient?.trim() ?? '';
    if (input.recipientUserId) {
      if (input.copy !== 'committee' || input.purpose !== 'committee') {
        throw new DomainError(COPY_MESSAGES.memberCopyIsCommittee);
      }
    } else {
      if (!typed) throw new DomainError(COPY_MESSAGES.recipient);
      if (typed.length > RECIPIENT_MAX_LENGTH) throw new DomainError(COPY_MESSAGES.recipientTooLong);
    }
    if (input.purpose === 'committee' && input.copy !== 'committee') {
      throw new DomainError(COPY_MESSAGES.memberCopyIsCommittee);
    }
    const outsideOfficeCopy = input.copy === 'office' && input.purpose === 'outside';
    if (outsideOfficeCopy && input.outsideOfficeCopyConfirmed !== true) {
      throw new DomainError(COPY_MESSAGES.outsideOfficeCopy);
    }
    const reason = input.replacementReason?.trim() ?? '';
    if (input.replacesCopyId && !reason) throw new DomainError(COPY_MESSAGES.copyWithoutReason);
    if (!input.replacesCopyId && reason) throw new DomainError(COPY_MESSAGES.reasonWithoutCopy);
    if (reason.length > REPLACEMENT_REASON_MAX_LENGTH) throw new DomainError(COPY_MESSAGES.reasonTooLong);

    // What the copy will carry, after buildHistoryCopy's office-only rule.
    const complaint = input.copy === 'office' && Boolean(input.complaint);
    const letters = input.copy === 'office' && Boolean(input.letters);

    await this.lockCase(tx, ctx, caseFileId);
    await this.lockChain(tx, ctx);
    await this.checkDrawn(tx, ctx, caseFileId, input.drawnAt, { copy: input.copy, complaint, letters });

    const old = input.replacesCopyId ? await this.copyToReplace(tx, ctx, caseFileId, input.replacesCopyId) : null;
    let recipient = typed;
    if (input.recipientUserId) {
      if (old && old.recipient_user_id === input.recipientUserId) {
        // A replacement of a member's own copy goes to the same member, whose term may have
        // ended since: they were a current member when the copy it replaces was issued. The
        // name is the one that copy was issued under, not the account's name today.
        recipient = old.recipient;
      } else {
        const member = (await this.members(tx, ctx, now)).find((m) => m.userId === input.recipientUserId);
        if (!member) throw new DomainError(COPY_MESSAGES.memberNotCurrent);
        recipient = member.name;
      }
    }
    if (old) {
      this.checkReplaceable(old, {
        copy: input.copy,
        purpose: input.purpose,
        recipient,
        recipientUserId: input.recipientUserId ?? null,
        complaint,
        letters,
      });
    }

    const chainSeqBefore = await this.chainHead(tx, ctx);
    const built = await buildHistoryCopy(tx, ctx, caseFileId, {
      copy: input.copy,
      complaint: input.complaint,
      letters: input.letters,
    });
    return this.keep(tx, ctx, caseFileId, built, now, {
      purpose: input.purpose,
      recipient,
      recipientUserId: input.recipientUserId ?? null,
      question,
      chainSeqBefore,
      replacesCopyId: input.replacesCopyId ?? null,
      replacementReason: input.replacesCopyId ? reason : null,
      outsideOfficeCopyConfirmed: outsideOfficeCopy,
    });
  }

  /**
   * One numbered committee copy for each member ticked (decision 5), in one transaction:
   * the same frozen history for all of them, a number each, and each member's name in the
   * footer of their own copy. Only current members with an active account can be ticked;
   * anyone else is issued an ordinary copy with their name typed.
   */
  async issueForMembers(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    input: IssueForMembersInput,
    now: Date = new Date(),
  ): Promise<IssuedCopyRef[]> {
    const wanted = new Set(input.memberIds);
    if (wanted.size === 0) throw new DomainError(COPY_MESSAGES.noMembers);
    const question = this.checkQuestion('committee', input.question);

    await this.lockCase(tx, ctx, caseFileId);
    await this.lockChain(tx, ctx);
    await this.checkDrawn(tx, ctx, caseFileId, input.drawnAt, { copy: 'committee', complaint: false, letters: false });
    const members = await this.members(tx, ctx, now);
    for (const id of wanted) {
      if (!members.some((m) => m.userId === id)) throw new DomainError(COPY_MESSAGES.memberNotCurrent);
    }

    const chainSeqBefore = await this.chainHead(tx, ctx);
    const built = await buildHistoryCopy(tx, ctx, caseFileId, { copy: 'committee' });
    const issued: IssuedCopyRef[] = [];
    // In the order the form lists them (by name), so the numbers run down the list.
    for (const member of members.filter((m) => wanted.has(m.userId))) {
      issued.push(
        await this.keep(tx, ctx, caseFileId, built, now, {
          purpose: 'committee',
          recipient: member.name,
          recipientUserId: member.userId,
          question,
          chainSeqBefore,
          replacesCopyId: null,
          replacementReason: null,
          outsideOfficeCopyConfirmed: false,
        }),
      );
    }
    return issued;
  }

  /** The copies issued of one case, oldest first. Their contents stay in the register. */
  async list(tx: Tx, ctx: EngineContext, caseFileId: string): Promise<IssuedCopySummary[]> {
    await this.caseExists(tx, ctx, caseFileId);
    const rows = await tx.execute<CopyRow>(sql`
      ${this.selectCopies(ctx, false)}
      WHERE h.council_id = ${ctx.councilId}::uuid AND h.case_file_id = ${caseFileId}::uuid
      ORDER BY h.issued_at, h.copy_no
    `);
    return rows.rows.map((r) => this.summaryOf(ctx, r));
  }

  /**
   * The members who can be ticked for a per-member copy: a committee_member membership
   * that has started and not ended (council_membership.ends_on is the end of a term: the
   * day it ends they are no longer a member), on an account that is active. By name.
   */
  async members(tx: Tx, ctx: EngineContext, now: Date = new Date()): Promise<CommitteeMemberChoice[]> {
    const today = dayOf(now.toISOString(), ctx.config.calendar.timezone);
    const rows = await tx.execute<{ user_id: string; name: string }>(sql`
      SELECT u.id AS user_id, coalesce(nullif(btrim(u.full_name), ''), u.email) AS name
      FROM council_membership m
      JOIN app_user u ON u.id = m.app_user_id
      WHERE m.council_id = ${ctx.councilId}::uuid
        AND m.role = 'committee_member'::council_role
        AND m.starts_on <= ${today}::date
        AND (m.ends_on IS NULL OR m.ends_on > ${today}::date)
        AND u.is_active
      ORDER BY lower(coalesce(nullif(btrim(u.full_name), ''), u.email)), u.id
    `);
    return rows.rows.map((r) => ({ userId: r.user_id, name: r.name }));
  }

  /**
   * Open an issued copy again, to read or reprint it. Says whether what is stored still
   * matches what the chain recorded when it was issued, and how many changes have been
   * recorded on the case since; and logs the opening (EXPORT_REOPENED), as every opening of
   * a copy is.
   *
   * Given the case the copy is being opened under (the copy page's address), a copy of
   * another case is refused before anything is logged: a copy that is never shown is not
   * recorded as reopened.
   *
   * Intact means all of these hold: the stored contents still give the stored fingerprint;
   * the stored fingerprint is the one the EXPORT_ISSUED event recorded; and everything else
   * the row holds that prints on the copy or decides where it is listed - which copy it is,
   * the purpose, the recipient, the question, the issuer's name, the copy it replaces and
   * why, what was ticked, its place in the chain, its format, when it was issued, and the
   * case it belongs to - is what that event recorded. The row alone cannot
   * vouch for itself: whoever can rewrite the contents can rewrite the fingerprint beside
   * them, but not the hash-chained event without breaking the chain (audit.verify_chain).
   *
   * "Changes since" counts the case's own audit events after the copy's place in the chain.
   * It leaves out what changes nothing the copy says: printing and issuing (EXPORT_*), other
   * issued copies, their numbers, and - on a committee copy, which prints no reminders - the
   * reminders' own comings and goings (nightly escalations, snoozes, sweeps).
   */
  async open(tx: Tx, ctx: EngineContext, copyId: string, caseFileId?: string | null): Promise<OpenedIssuedCopy> {
    const rows = await tx.execute<CopyRow>(sql`
      ${this.selectCopies(ctx, true)}
      WHERE h.council_id = ${ctx.councilId}::uuid AND h.id = ${copyId}::uuid
    `);
    const row = rows.rows[0];
    if (!row) throw new NotFoundError(COPY_MESSAGES.notFound);
    if (caseFileId && row.case_file_id !== caseFileId) throw new NotFoundError(COPY_MESSAGES.notInCase);

    const issue = await tx.execute<{ seq: string | number; case_file_id: string | null; after: IssuedAfter | null }>(sql`
      SELECT seq, case_file_id, after FROM audit.events
      WHERE council_id = ${ctx.councilId}::uuid AND action = ${HISTORY_ISSUED_ACTION}
        AND entity_id = ${row.id}::uuid
      ORDER BY seq LIMIT 1
    `);
    const issued = issue.rows[0];
    const recorded = issued?.after ?? null;
    const snapshotCopy = (row.snapshot as { copy?: unknown } | null)?.copy;
    // A copy with no issue event in the chain is not one the register can vouch for. Every
    // field the copy prints, or that decides where it is listed or what its appendices say,
    // is checked against the event.
    const intact =
      recorded !== null &&
      issued!.case_file_id === row.case_file_id &&
      fingerprintOf(row.snapshot) === row.content_sha256 &&
      recorded.sha256 === row.content_sha256 &&
      recorded.copyNo === row.copy_no &&
      recorded.copy === row.copy &&
      snapshotCopy === row.copy &&
      recorded.purpose === row.purpose &&
      recorded.recipient === row.recipient &&
      (recorded.recipientUserId ?? null) === row.recipient_user_id &&
      (recorded.question ?? null) === row.question &&
      (recorded.issuedByName ?? null) === row.issued_by_name &&
      (recorded.replacesCopyId ?? null) === row.replaces_copy_id &&
      (recorded.replacementReason ?? null) === row.replacement_reason &&
      recorded.complaintTicked === Boolean(row.options?.complaint) &&
      recorded.lettersTicked === Boolean(row.options?.letters) &&
      Number(recorded.chainSeqBefore) === Number(row.chain_seq_before) &&
      recorded.formatVersion === row.format_version &&
      recorded.issuedAt === new Date(row.issued_at).toISOString();
    const chainSeqBefore = Number(row.chain_seq_before);
    const changesSince = await this.changesAfter(tx, ctx, row.case_file_id, chainSeqBefore, row.copy);

    const after = {
      kind: 'case_history_copy',
      copyNo: row.copy_no,
      purpose: row.purpose,
      recipient: row.recipient,
      sha256: row.content_sha256,
      intact,
      changesSince,
    };
    await tx.execute(sql`
      SELECT audit.append(
        ${ctx.councilId}::uuid, ${HISTORY_REOPENED_ACTION}, 'case_history_copy', ${row.id}::uuid,
        ${row.case_file_id}::uuid, NULL, ${JSON.stringify(after)}::jsonb, NULL
      )
    `);

    return {
      ...this.summaryOf(ctx, row),
      question: row.question,
      options: { complaint: Boolean(row.options?.complaint), letters: Boolean(row.options?.letters) },
      formatVersion: row.format_version,
      snapshot: row.snapshot,
      reference: Number(issued?.seq ?? chainSeqBefore),
      intact,
      changesSince,
    };
  }

  // ─── Inside ────────────────────────────────────────────────────────────────

  private checkQuestion(copy: HistoryCopy, question: string | null | undefined): string | null {
    if (blank(question)) return null;
    if (copy !== 'committee') throw new DomainError(COPY_MESSAGES.questionOfficeCopy);
    const q = question!.trim();
    if (q.length > QUESTION_MAX_LENGTH) throw new DomainError(COPY_MESSAGES.questionTooLong);
    return q;
  }

  /**
   * Locked, as a step on the case locks it (CaseLifecycleService.apply): nothing recorded
   * on the case can land between building the copy and keeping it, so the copy is of one
   * state of the record and its place in the chain is that state's.
   */
  private async lockCase(tx: Tx, ctx: EngineContext, caseFileId: string): Promise<void> {
    const locked = await tx.execute<{ id: string }>(sql`
      SELECT id FROM case_file
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${caseFileId}::uuid
      FOR UPDATE
    `);
    if (!locked.rows[0]) throw new NotFoundError('That case is not in the register.');
  }

  /**
   * The council's audit lock, the one audit.append takes (0001_rls_and_audit.sql), held
   * from before the chain head is read until the copy is kept. The case lock above already
   * keeps out respondents, papers, letters and mail filing, which lock the case row through
   * assertCaseLive. This keeps out the writers that do not: chiefly the reminders' own tick,
   * snooze and dismiss, and anything else that writes rows tagged with the case without
   * locking it. Without it, one of them could commit between reading the head and building
   * the copy: its entry would be in the copy and yet, being after the head, be counted as a
   * change since it.
   *
   * Taken after the case lock, as keep() already took it before this lock existed (the
   * number_sequence upsert in allocateSerial is audited). Mail intake takes the two the
   * other way round - its mail_message insert takes the audit lock before assertCaseLive
   * locks the case it is filed to - so an issue and an intake on the same case can deadlock.
   * Postgres then aborts one of them whole: the copy is not issued and its number rolls back
   * with it (no gap), or the email waits for the next poll.
   */
  private async lockChain(tx: Tx, ctx: EngineContext): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('audit:' || ${ctx.councilId}::text))`);
  }

  private async caseExists(tx: Tx, ctx: EngineContext, caseFileId: string): Promise<void> {
    const found = await tx.execute<{ id: string }>(sql`
      SELECT id FROM case_file WHERE council_id = ${ctx.councilId}::uuid AND id = ${caseFileId}::uuid
    `);
    if (!found.rows[0]) throw new NotFoundError('That case is not in the register.');
  }

  /**
   * Refuses an issue from a page whose copy is no longer the record as it stands: the form
   * says it issues "the copy shown below". drawnAt is the reference of the generation the
   * page drew (EXPORT_GENERATED); it must be of this case, with the same copy and the same
   * ticks, and nothing the copy prints may have been recorded on the case since - counted
   * as open() counts changes since an issued copy. Taken under both locks, so nothing can
   * land between this check and the build.
   */
  private async checkDrawn(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    drawnAt: number | null | undefined,
    what: { copy: HistoryCopy; complaint: boolean; letters: boolean },
  ): Promise<void> {
    if (drawnAt === null || drawnAt === undefined) return;
    const drawn = await tx.execute<{ after: { copy?: string; complaintTicked?: boolean; lettersTicked?: boolean } | null }>(sql`
      SELECT after FROM audit.events
      WHERE council_id = ${ctx.councilId}::uuid AND seq = ${drawnAt}
        AND action = ${HISTORY_EXPORT_ACTION} AND case_file_id = ${caseFileId}::uuid
    `);
    const after = drawn.rows[0]?.after;
    if (
      !after ||
      after.copy !== what.copy ||
      Boolean(after.complaintTicked) !== what.complaint ||
      Boolean(after.lettersTicked) !== what.letters
    ) {
      throw new DomainError(COPY_MESSAGES.drawnElsewhere);
    }
    if ((await this.changesAfter(tx, ctx, caseFileId, drawnAt, what.copy)) > 0) {
      throw new DomainError(COPY_MESSAGES.changedSinceDrawn);
    }
  }

  /**
   * The case's own audit events after a place in the chain, leaving out what changes
   * nothing a copy says: printing and issuing (EXPORT_*), issued copies, their numbers, and
   * - on a committee copy, which prints no reminders - the reminders' own comings and goings.
   * Shared by open() ("changes since this copy") and checkDrawn().
   *
   * A change to a person's phone, email or address (RESPONDENT_CONTACT_ACTION) is counted by
   * whom it is about, not by the case it was made from. One person's record serves every
   * case that names them, and the only place a copy prints contact details is the office
   * copy's list of who is involved - which lists everyone on the case BUT the respondents.
   * So the change counts on an office copy of any case naming that person in such a role,
   * whichever case it was made from, and on no other copy: neither a committee copy, which
   * prints no contact details, nor a copy that shows the person only as a respondent, whose
   * contact details no copy prints.
   */
  private async changesAfter(tx: Tx, ctx: EngineContext, caseFileId: string, seq: number, copy: HistoryCopy): Promise<number> {
    const changes = await tx.execute<{ n: number }>(sql`
      SELECT (
        SELECT count(*)::int
        FROM audit.events e
        WHERE e.council_id = ${ctx.councilId}::uuid
          AND e.case_file_id = ${caseFileId}::uuid
          AND e.seq > ${seq}
          AND left(e.action, 7) <> 'EXPORT_'
          AND e.action <> ${RESPONDENT_CONTACT_ACTION}
          AND coalesce(e.entity_table, '') <> 'case_history_copy'
          AND NOT (
            coalesce(e.entity_table, '') = 'number_allocation'
            AND coalesce(e.after ->> 'series', e.before ->> 'series') = ${CASE_HISTORY_SERIES}
          )
          AND (${copy} = 'office' OR coalesce(e.entity_table, '') <> 'follow_up')
      ) + (
        SELECT count(*)::int
        FROM audit.events e
        WHERE ${copy} = 'office'
          AND e.council_id = ${ctx.councilId}::uuid
          AND e.entity_table = 'party'
          AND e.action = ${RESPONDENT_CONTACT_ACTION}
          AND e.seq > ${seq}
          -- The same roles the office copy lists with contact details (case-history-sources).
          AND e.entity_id IN (
            SELECT cp.party_id FROM case_party cp
            WHERE cp.council_id = ${ctx.councilId}::uuid AND cp.case_file_id = ${caseFileId}::uuid
              AND cp.role NOT IN ('respondent_dentist', 'respondent_establishment')
          )
      ) AS n
    `);
    return changes.rows[0]?.n ?? 0;
  }

  /** The copy a replacement names: one of this case, or the replacement is refused. */
  private async copyToReplace(tx: Tx, ctx: EngineContext, caseFileId: string, copyId: string): Promise<ReplacedRow> {
    const found = await tx.execute<ReplacedRow>(sql`
      SELECT h.case_file_id, h.copy_no, h.copy, h.purpose, h.recipient, h.recipient_user_id, h.options,
             (SELECT r.copy_no FROM case_history_copy r
              WHERE r.council_id = h.council_id AND r.replaces_copy_id = h.id) AS replaced_by
      FROM case_history_copy h
      WHERE h.council_id = ${ctx.councilId}::uuid AND h.id = ${copyId}::uuid
    `);
    const old = found.rows[0];
    if (!old || old.case_file_id !== caseFileId) throw new DomainError(COPY_MESSAGES.replacesOtherCase);
    return old;
  }

  /**
   * A replacement stands in for the copy it replaces - the old copy's page says to print
   * the new one instead - so it may never carry more than the old one did, or go to anyone
   * else, or for anything else: a committee copy is replaced by a committee copy (an office
   * copy may be replaced by either); an office copy by one with no appendix the old one did
   * not have; a copy for one purpose by a copy for the same purpose; a member's own copy by
   * a copy to the same member; and a copy to a typed name by a copy to the same name. A copy
   * for someone else, or for another purpose, is issued as a new copy.
   */
  private checkReplaceable(
    old: ReplacedRow,
    next: {
      copy: HistoryCopy;
      purpose: IssuedCopyPurpose;
      recipient: string;
      recipientUserId: string | null;
      complaint: boolean;
      letters: boolean;
    },
  ): void {
    const asNew = 'A copy for someone else, or for anything else, is issued as a new copy, not as a replacement.';
    if (old.copy === 'committee' && next.copy !== 'committee') {
      throw new DomainError(
        `Copy ${old.copy_no} was a committee copy, so its replacement must be a committee copy too. Switch to the committee copy and issue it again.`,
      );
    }
    if (old.purpose !== next.purpose) {
      throw new DomainError(
        `Copy ${old.copy_no} was issued "${ISSUED_COPY_PURPOSE_WORDS[old.purpose]}", so its replacement must be issued for that too. ${asNew}`,
      );
    }
    if (old.copy === 'office' && next.copy === 'office') {
      const added = [
        next.complaint && !old.options?.complaint ? 'the complaint' : null,
        next.letters && !old.options?.letters ? 'the letters' : null,
      ].filter((x): x is string => x !== null);
      if (added.length > 0) {
        const what = added.join(' and ');
        throw new DomainError(
          `Copy ${old.copy_no} did not carry ${what} in full, so its replacement may not carry ${added.length > 1 ? 'them' : 'it'} either. Untick ${what}, or issue this as a new copy.`,
        );
      }
    }
    if (old.recipient_user_id && old.recipient_user_id !== next.recipientUserId) {
      throw new DomainError(
        `Copy ${old.copy_no} was ${old.recipient}'s own copy, so its replacement must be issued to ${old.recipient}. Tick only ${old.recipient}.`,
      );
    }
    if (!old.recipient_user_id && (next.recipientUserId || !sameRecipient(old.recipient, next.recipient))) {
      throw new DomainError(
        `Copy ${old.copy_no} was issued to ${old.recipient}, so its replacement must be issued to ${old.recipient} too, with the name typed as before. ${asNew}`,
      );
    }
    if (old.replaced_by) {
      throw new DomainError(
        `Copy ${old.copy_no} has already been replaced by copy ${old.replaced_by}. Replace ${old.replaced_by} instead.`,
      );
    }
  }

  /** The council's audit chain head: where the record stands before anything is written. */
  private async chainHead(tx: Tx, ctx: EngineContext): Promise<number> {
    const head = await tx.execute<{ seq: string | number | null }>(sql`
      SELECT max(seq) AS seq FROM audit.events WHERE council_id = ${ctx.councilId}::uuid
    `);
    return Number(head.rows[0]?.seq ?? 0);
  }

  /** Number it, keep it, log it. */
  private async keep(
    tx: Tx,
    ctx: EngineContext,
    caseFileId: string,
    built: BuiltHistoryCopy,
    now: Date,
    who: {
      purpose: IssuedCopyPurpose;
      recipient: string;
      recipientUserId: string | null;
      question: string | null;
      chainSeqBefore: number;
      replacesCopyId: string | null;
      replacementReason: string | null;
      outsideOfficeCopyConfirmed: boolean;
    },
  ): Promise<IssuedCopyRef> {
    const snapshot = canonicalJson(built.history);
    const sha256 = createHash('sha256').update(snapshot, 'utf8').digest('hex');

    // Frozen with the copy, as its heading prints it: a later change to the account's name
    // must not change a reprint of a copy that has already gone out.
    const issuer = ctx.userId
      ? await tx.execute<{ name: string | null }>(sql`
          SELECT coalesce(nullif(btrim(full_name), ''), email) AS name FROM app_user WHERE id = ${ctx.userId}::uuid
        `)
      : null;
    const issuedByName = issuer?.rows[0]?.name ?? null;

    const council = await tx.execute<{ code: string }>(sql`
      SELECT code FROM council WHERE id = ${ctx.councilId}::uuid
    `);
    const fiscalYear = fiscalYearOfDay(dayOf(now.toISOString(), ctx.config.calendar.timezone));
    const serial = await allocateSerial(tx, ctx.councilId, CASE_HISTORY_SERIES, fiscalYear);
    const copyNo = formatCopyNumber(council.rows[0]!.code, fiscalYear, serial);

    // Recorded as every serial is, so a gap could be explained. case_file_id is left NULL on
    // purpose: the row trigger tags an event with the case when the row names one, and
    // issuing another copy would then count as a change to the case (see open()).
    await tx.execute(sql`
      INSERT INTO number_allocation (council_id, series, fiscal_year, value, formatted, allocated_by)
      VALUES (${ctx.councilId}::uuid, ${CASE_HISTORY_SERIES}, ${fiscalYear}, ${serial}, ${copyNo},
              ${ctx.userId ?? null})
    `);

    const inserted = await tx.execute<{ id: string }>(sql`
      INSERT INTO case_history_copy (
        council_id, case_file_id, copy_no, copy, purpose, recipient, recipient_user_id,
        question, options, snapshot, content_sha256, format_version, chain_seq_before,
        replaces_copy_id, replacement_reason, issued_at, issued_by, issued_by_name
      ) VALUES (
        ${ctx.councilId}::uuid, ${caseFileId}::uuid, ${copyNo}, ${built.history.copy}, ${who.purpose},
        ${who.recipient}, ${who.recipientUserId}::uuid, ${who.question},
        ${JSON.stringify({ complaint: built.complaint, letters: built.letters })}::jsonb,
        ${snapshot}::jsonb, ${sha256}, ${built.history.format}, ${who.chainSeqBefore},
        ${who.replacesCopyId}::uuid, ${who.replacementReason}, ${now.toISOString()}::timestamptz,
        ${ctx.userId ?? null}::uuid, ${issuedByName}
      )
      RETURNING id
    `);
    const id = inserted.rows[0]!.id;

    // In p_after, which the chain hashes: who it went to, why, which state of the record it
    // holds, and everything else the copy prints. open() checks the row against this.
    const after: IssuedAfter = {
      ...built.after,
      kind: 'case_history_copy',
      copyNo,
      copy: built.history.copy,
      complaintTicked: built.complaint,
      lettersTicked: built.letters,
      formatVersion: built.history.format,
      issuedAt: now.toISOString(),
      purpose: who.purpose,
      recipient: who.recipient,
      recipientUserId: who.recipientUserId,
      question: who.question,
      issuedByName,
      sha256,
      chainSeqBefore: who.chainSeqBefore,
      replacesCopyId: who.replacesCopyId,
      replacementReason: who.replacementReason,
      outsideOfficeCopyConfirmed: who.outsideOfficeCopyConfirmed,
    };
    const appended = await tx.execute<{ seq: string | number }>(sql`
      SELECT audit.append(
        ${ctx.councilId}::uuid, ${HISTORY_ISSUED_ACTION}, 'case_history_copy', ${id}::uuid,
        ${caseFileId}::uuid, NULL, ${JSON.stringify(after)}::jsonb, NULL
      ) AS seq
    `);

    return { id, copyNo, recipient: who.recipient, reference: Number(appended.rows[0]!.seq) };
  }

  /** The list leaves the frozen contents in the register: only an opening reads them. */
  private selectCopies(ctx: EngineContext, withSnapshot: boolean) {
    return sql`
      SELECT h.id, h.case_file_id, h.copy_no, h.copy, h.purpose, h.recipient, h.recipient_user_id,
             h.question, h.options, ${withSnapshot ? sql`h.snapshot` : sql`NULL::jsonb AS snapshot`},
             h.content_sha256, h.format_version,
             h.chain_seq_before, h.replaces_copy_id, h.replacement_reason, h.issued_at,
             h.issued_by_name,
             o.copy_no AS replaces_copy_no,
             (SELECT r.copy_no FROM case_history_copy r
              WHERE r.council_id = ${ctx.councilId}::uuid AND r.replaces_copy_id = h.id) AS replaced_by_copy_no
      FROM case_history_copy h
      LEFT JOIN case_history_copy o ON o.council_id = h.council_id AND o.id = h.replaces_copy_id
    `;
  }

  private summaryOf(ctx: EngineContext, r: CopyRow): IssuedCopySummary {
    const issuedAt = r.issued_at instanceof Date ? r.issued_at.toISOString() : new Date(r.issued_at).toISOString();
    return {
      id: r.id,
      caseFileId: r.case_file_id,
      copyNo: r.copy_no,
      copy: r.copy,
      purpose: r.purpose,
      recipient: r.recipient,
      recipientUserId: r.recipient_user_id,
      complaint: Boolean(r.options?.complaint),
      letters: Boolean(r.options?.letters),
      issuedOn: dayOf(issuedAt, ctx.config.calendar.timezone),
      issuedBy: r.issued_by_name,
      contentSha256: r.content_sha256,
      replacesCopyNo: r.replaces_copy_no,
      replacementReason: r.replacement_reason,
      replacedByCopyNo: r.replaced_by_copy_no,
    };
  }
}
