import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import type { CaseHistory, HistoryCopy } from '@ksdc/contracts';
import type { EngineContext } from '../followups/followup.service.js';
import { DomainError } from '../../common/domain-error.js';
import { dayOf, forCopy } from './case-history.js';
import { caseHistoryFor } from './case-history-sources.js';

/**
 * One generation of the Case history page, logged.
 *
 * Every time the officer opens the page - the office copy or the committee copy, with or
 * without the complaint and the letter texts - one EXPORT_GENERATED event goes on the audit
 * chain, and its number is printed on every page as "Reference R-<seq>". So any printout,
 * found later in a file or a member's bag, leads back to the moment it was made, by whom,
 * and with what in it. The server cannot see a print, so the event says "generated" and
 * claims nothing about printing (docs/case-history-plan.md §2.4).
 *
 * The details go in p_after, which the chain hashes, not in p_metadata, which it does not:
 * which copy it was, and whether the complaint and the letters were in it, is the part that
 * matters if anyone later asks what left the office.
 *
 * Runs inside the caller's transaction, after the copy is built: a copy that is refused (a
 * committee copy of a cancelled case) writes nothing, and a failure after the event rolls
 * the event back with everything else.
 */

export const HISTORY_EXPORT_ACTION = 'EXPORT_GENERATED';

export interface HistoryPrintOptions {
  copy: HistoryCopy;
  /** Appendix A, the complaint as received. Office copy only; off unless ticked. */
  complaint?: boolean;
  /** Appendix B, the letter texts. Office copy only; off unless ticked. */
  letters?: boolean;
}

export interface PrintedHistory {
  history: CaseHistory;
  /** The audit chain's number for this generation: printed as "Reference R-<seq>". */
  reference: number;
  /** The council-local day it was generated, for "printed on". */
  generatedOn: string;
  /** Who generated it, as the register names them: name, or email when there is none. */
  generatedBy: string | null;
}

/** Said when a committee copy is asked to carry what only the office copy may. */
export const OFFICE_ONLY_APPENDICES_MESSAGE =
  'The complaint and the letters can be printed on the office copy only, never on the committee copy.';

/** A copy built and projected for its reader, and what the chain should say it carries. */
export interface BuiltHistoryCopy {
  history: CaseHistory;
  /** What was ticked, after the office-only rule: both false on a committee copy. */
  complaint: boolean;
  letters: boolean;
  /** The hashed details of the event that records it (p_after). */
  after: {
    kind: 'case_history';
    copy: HistoryCopy;
    complaint: boolean;
    letters: boolean;
    complaintTicked: boolean;
    lettersTicked: boolean;
    entries: number;
  };
}

/**
 * Build one copy of the history and project it for its reader, writing nothing. Shared by
 * the logged generation below and by the numbered copies (case-history-copy.service.ts),
 * so a working copy and an issued copy of the same record are the same copy.
 */
export async function buildHistoryCopy(
  tx: Tx,
  ctx: EngineContext,
  caseFileId: string,
  options: HistoryPrintOptions,
): Promise<BuiltHistoryCopy> {
  const office = options.copy === 'office';
  if (!office && (options.complaint || options.letters)) {
    // Refused rather than quietly dropped: an officer who thinks the complaint is attached
    // to the members' copy should be told it is not, not handed a copy without it.
    throw new DomainError(OFFICE_ONLY_APPENDICES_MESSAGE);
  }
  const complaint = office && Boolean(options.complaint);
  const letters = office && Boolean(options.letters);

  // Texts are read only when ticked: the history reads no email or letter body otherwise.
  const built = await caseHistoryFor(tx, ctx, caseFileId, { bodies: { complaint, letters } });
  // forCopy refuses a committee copy of a cancelled case before anything is logged.
  const history = forCopy(built, options.copy, { complaint, letters });

  const entries = history.timeline.filter((t) => t.type === 'entry').length;
  // What the copy actually carries, beside what was ticked: a ticked complaint on a case with
  // no complaint email (it came by post, or is the Council's own notice) prints no text, and
  // the chain must not say the complaint was in a copy that does not contain it.
  const after = {
    kind: 'case_history' as const,
    copy: options.copy,
    complaint: history.complaint !== null,
    letters: history.letters.some((l) => l.body !== null),
    complaintTicked: complaint,
    lettersTicked: letters,
    entries,
  };
  return { history, complaint, letters, after };
}

/** Who did something, as the register names them: the name, or the email when there is none. */
export async function userNameOf(tx: Tx, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const who = await tx.execute<{ name: string | null }>(sql`
    SELECT coalesce(nullif(btrim(full_name), ''), email) AS name
    FROM app_user WHERE id = ${userId}::uuid`);
  return who.rows[0]?.name ?? null;
}

export async function generateCaseHistory(
  tx: Tx,
  ctx: EngineContext,
  caseFileId: string,
  options: HistoryPrintOptions,
  now: Date = new Date(),
): Promise<PrintedHistory> {
  const { history, after } = await buildHistoryCopy(tx, ctx, caseFileId, options);
  const appended = await tx.execute<{ seq: string | number }>(sql`
    SELECT audit.append(
      ${ctx.councilId}::uuid, ${HISTORY_EXPORT_ACTION}, 'case_file', ${caseFileId}::uuid,
      ${caseFileId}::uuid, NULL, ${JSON.stringify(after)}::jsonb, NULL
    ) AS seq
  `);

  return {
    history,
    reference: Number(appended.rows[0]!.seq),
    generatedOn: dayOf(now.toISOString(), ctx.config.calendar.timezone),
    generatedBy: await userNameOf(tx, ctx.userId),
  };
}
