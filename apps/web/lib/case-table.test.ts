import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CaseTable } from '@/app/cases/case-table';
import type { CaseListRow } from './api';

/**
 * The working list's table, as Cases and the Archive draw it.
 *
 * Cases' table must come out exactly as it did before it moved into its own file; the
 * Archive's adds why each case was closed. Rendered to static HTML, as the Case history's
 * printed view is (a .ts file, because the web tests include only *.test.ts).
 */

// A plain anchor in place of next/link: the router is not here, and only the href matters.
vi.mock('@/app/components/pending-link', () => ({
  PendingLink: ({ href, className, children }: { href: string; className?: string; children?: ReactNode }) =>
    createElement('a', { href, className }, children),
}));

function row(over: Partial<CaseListRow> = {}): CaseListRow {
  return {
    id: 'case-1',
    register_sl_no: 14,
    case_number: 'KSDC/2026/0014',
    case_kind: 'patient_complaint',
    state: 'awaiting_respondent_reply',
    waiting_on: 'respondent',
    on_hold: false,
    summary: 'Test grievance: crown came off within a week',
    intake_source: 'email',
    days_waiting: 6,
    closed_at: null,
    closure_reason: null,
    is_backfilled: false,
    complainant_name: 'Test Complainant A',
    ...over,
  };
}

function render(rows: CaseListRow[], archive?: boolean): string {
  return renderToStaticMarkup(createElement(CaseTable, { title: archive ? 'Closed' : 'Open', rows, archive }));
}

/** The <thead> row, as markup. */
function headRow(html: string): string {
  return /<thead>([\s\S]*?)<\/thead>/.exec(html)![1]!;
}

describe('CaseTable on Cases (no archive prop)', () => {
  it('has exactly the columns it had before', () => {
    expect(headRow(render([row()]))).toBe(
      '<tr><th class="num">Sl.</th><th>Case no.</th><th>Complainant</th><th>Grievance</th>' +
        '<th>Waiting on</th><th class="num">Days</th></tr>',
    );
  });

  // The same cells as before; the classes and data-label say where each goes on a phone,
  // where the table becomes stacked rows (screens.css).
  it('draws an open row with the same cells, each marked for the phone rows', () => {
    expect(render([row()])).toBe(
      '<section class="panel"><div class="panel-head"><h2>Open <span class="n">1</span></h2></div>' +
        '<div class="table-scroll"><table class="inner-table"><thead>' +
        headRow(render([row()])) +
        '</thead><tbody><tr>' +
        '<td class="num mono list-aside" data-label="Sl.">14</td>' +
        '<td class="list-title"><a href="/cases/case-1" class="case-link">KSDC/2026/0014</a></td>' +
        '<td class="list-who">Test Complainant A</td>' +
        '<td class="grievance">Test grievance: crown came off within a week</td>' +
        '<td>Waiting on a dentist<span class="meta">Awaiting the dentist</span></td>' +
        '<td class="num mono list-end" data-label="Days">6</td>' +
        '</tr></tbody></table></div></section>',
    );
  });

  it('keeps the chips, suo motu and the dash for no days', () => {
    const html = render([
      row({ on_hold: true, is_backfilled: true, complainant_name: null, days_waiting: null }),
    ]);
    expect(html).toContain('<span class="chip chip-hold">on hold</span>');
    expect(html).toContain('<span class="chip chip-reconstructed">from the book</span>');
    expect(html).toContain('<td class="list-who"><span class="muted">suo motu</span></td>');
    expect(html).toContain('<td class="num mono list-end" data-label="Days">-</td>');
  });

  it('has no Why closed column', () => {
    expect(render([row()])).not.toContain('Why closed');
  });
});

describe('CaseTable on the Archive (archive)', () => {
  const closed = row({
    state: 'closed',
    waiting_on: 'nobody',
    days_waiting: null,
    closed_at: '2026-11-20T09:30:00Z',
    closure_reason: 'amicable_settlement',
  });

  it('shows when each case was closed, then why', () => {
    expect(headRow(render([closed], true))).toBe(
      '<tr><th class="num">Sl.</th><th>Case no.</th><th>Complainant</th><th>Grievance</th>' +
        '<th>Closed</th><th>Why closed</th></tr>',
    );
  });

  it('words the reason as the register does, and links the case', () => {
    const html = render([closed], true);
    expect(html).toContain('<td data-label="Why closed">Settled between the parties</td>');
    expect(html).toContain('<a href="/cases/case-1" class="case-link">KSDC/2026/0014</a>');
    expect(html).toMatch(/<td class="nowrap list-end" data-label="Closed">20 Nov 2026<\/td>/);
    expect(html).not.toContain('Waiting on');
  });

  it('shows a dash, not a blank, when a reason is missing', () => {
    const html = render([{ ...closed, closure_reason: null }], true);
    expect(html).toMatch(/<td data-label="Why closed">-<\/td><\/tr>/);
  });
});
