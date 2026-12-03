import type { CaseListRow } from './api';

/**
 * The two lists the working list is split into: Cases (open) and the Archive (closed).
 *
 * The rows come from GET /v1/cases, which already leaves cancelled cases out (a case
 * cancelled as opened in error is on neither list; the register keeps it). So every row is
 * either open or closed, and lands on exactly one of the two.
 */

/** Every case not closed, in the order the API gave them. On hold is still open. */
export function openCases(rows: readonly CaseListRow[]): CaseListRow[] {
  return rows.filter((r) => r.state !== 'closed');
}

/**
 * Every closed case, most recently closed first; on the same instant, the later Sl. No.
 * first. A closed row without a closing date (it should not happen) goes last rather than
 * disappearing.
 */
export function archivedCases(rows: readonly CaseListRow[]): CaseListRow[] {
  return rows
    .filter((r) => r.state === 'closed')
    .sort((a, b) => closedTime(b) - closedTime(a) || b.register_sl_no - a.register_sl_no);
}

function closedTime(r: CaseListRow): number {
  const t = r.closed_at ? new Date(r.closed_at).getTime() : Number.NaN;
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}
