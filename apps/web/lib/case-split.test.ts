import { describe, expect, it } from 'vitest';
import type { CaseListRow } from './api';
import { archivedCases, openCases } from './case-split';

/**
 * Cases shows the open cases; the Archive shows the closed ones. A case is on one list or
 * the other, never both and never neither.
 */

function row(sl: number, state: string, over: Partial<CaseListRow> = {}): CaseListRow {
  return {
    id: `case-${sl}`,
    register_sl_no: sl,
    case_number: `KSDC/2026/${String(sl).padStart(4, '0')}`,
    case_kind: 'patient_complaint',
    state,
    waiting_on: state === 'closed' ? 'nobody' : 'council_officer',
    on_hold: false,
    summary: `Test grievance ${sl}`,
    intake_source: 'email',
    days_waiting: state === 'closed' ? null : 3,
    closed_at: null,
    closure_reason: null,
    is_backfilled: false,
    complainant_name: `Test Complainant ${sl}`,
    ...over,
  };
}

function closed(sl: number, closedAt: string | null): CaseListRow {
  return row(sl, 'closed', { closed_at: closedAt, closure_reason: 'withdrawn' });
}

// As the API orders them: newest Sl. first.
const ROWS: CaseListRow[] = [
  row(9, 'intake_received'),
  closed(8, '2026-11-02T06:00:00Z'),
  row(7, 'under_scrutiny', { on_hold: true }),
  closed(6, '2026-11-20T09:30:00Z'),
  closed(5, '2026-11-02T06:00:00Z'),
  row(4, 'awaiting_respondent_reply'),
  closed(3, '2026-04-01T00:00:00Z'),
];

describe('openCases', () => {
  it('keeps every case that is not closed, on hold included, in the API order', () => {
    expect(openCases(ROWS).map((r) => r.register_sl_no)).toEqual([9, 7, 4]);
  });
});

describe('archivedCases', () => {
  it('keeps the closed cases, most recently closed first, then the later Sl. first', () => {
    expect(archivedCases(ROWS).map((r) => r.register_sl_no)).toEqual([6, 8, 5, 3]);
  });

  it('puts a closed row with no closing date last, by Sl., rather than dropping it', () => {
    const rows = [closed(1, null), closed(2, '2026-01-05T00:00:00Z'), closed(3, null)];
    expect(archivedCases(rows).map((r) => r.register_sl_no)).toEqual([2, 3, 1]);
  });

  it('does not reorder the rows it was given', () => {
    const before = ROWS.map((r) => r.id);
    archivedCases(ROWS);
    expect(ROWS.map((r) => r.id)).toEqual(before);
  });
});

describe('the two lists together', () => {
  it('never puts a case on both', () => {
    const open = new Set(openCases(ROWS).map((r) => r.id));
    expect(archivedCases(ROWS).filter((r) => open.has(r.id))).toEqual([]);
  });

  it('between them hold exactly the rows given', () => {
    const both = [...openCases(ROWS), ...archivedCases(ROWS)].map((r) => r.id).sort();
    expect(both).toEqual(ROWS.map((r) => r.id).sort());
  });

  it('are both empty for an empty register', () => {
    expect(openCases([])).toEqual([]);
    expect(archivedCases([])).toEqual([]);
  });
});
