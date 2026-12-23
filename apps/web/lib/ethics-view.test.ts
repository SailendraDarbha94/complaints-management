import { describe, expect, it } from 'vitest';
import type { EthicsNoticeListRow } from './api';
import {
  agoWords,
  clauseList,
  daysSince,
  groupNotices,
  matchesNotice,
  violationSummary,
  webSearchUrl,
} from './ethics-view';

/** An invented notice. No dentist, clinic or address here is real. */
function row(over: Partial<EthicsNoticeListRow> = {}): EthicsNoticeListRow {
  return {
    id: 'n1',
    notice_no: 'KSDC/ETH/2026-27/0001',
    fiscal_year: '2026-27',
    register_sl_no: 1,
    found_on: '2026-12-01',
    source: 'council_noticed',
    source_note: null,
    dentist_name: 'Dr. Invented Dentist',
    registration_no: 'T-100',
    clinic_name: 'Invented Dental Care',
    place: 'Mysuru',
    address_lines: [],
    email: null,
    mobile: null,
    email_source: null,
    email_source_note: null,
    search_notes: null,
    violations: [{ code: 'advert_rebates', label: 'Publicity promising rebates', clauses: ['8.1.3'] }],
    what_was_found: 'An advertisement.',
    medium: 'instagram',
    link: null,
    asks_to_stop: true,
    asks_for_explanation: false,
    reply_days: 7,
    sent_on: null,
    sent_by: null,
    reply_received_on: null,
    outcome: null,
    outcome_note: null,
    outcome_on: null,
    cancelled_at: null,
    cancellation_reason: null,
    created_at: '2026-12-01T05:00:00.000Z',
    status: 'email_needed',
    status_words: 'Email address needed',
    ...over,
  };
}

describe('clauseList', () => {
  it('says one clause or several', () => {
    expect(clauseList(['8.1.1'])).toBe('Clause 8.1.1');
    expect(clauseList(['3.4.2', ' 8.9.3 '])).toBe('Clauses 3.4.2, 8.9.3');
    expect(clauseList([])).toBe('');
  });
});

describe('violationSummary', () => {
  it('gives the first violation, and how many more', () => {
    expect(violationSummary([{ code: 'a', label: 'Publicity promising rebates', clauses: [] }])).toBe(
      'Publicity promising rebates',
    );
    expect(
      violationSummary([
        { code: 'a', label: 'Publicity promising rebates', clauses: [] },
        { code: 'b', label: 'Something else', clauses: [] },
        { code: 'c', label: 'A third', clauses: [] },
      ]),
    ).toBe('Publicity promising rebates, and 2 more');
  });

  it('cuts a long one short, with an ellipsis', () => {
    const long = 'Advertising through a corporate body, or through camps or handbills aimed at schools';
    const out = violationSummary([{ code: 'a', label: long, clauses: [] }], 40);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith('\u2026')).toBe(true);
  });

  it('says so when a row has none', () => {
    expect(violationSummary([])).toBe('No violation recorded');
  });
});

describe('groupNotices', () => {
  it('puts every notice in exactly one list, the longest wait first and the newest sent first', () => {
    const g = groupNotices([
      row({ id: 'a', status: 'email_needed', created_at: '2026-12-05T05:00:00.000Z' }),
      row({ id: 'b', status: 'email_needed', created_at: '2026-12-01T05:00:00.000Z' }),
      row({ id: 'c', status: 'ready', email: 'x@example.test' }),
      row({ id: 'd', status: 'sent', sent_on: '2026-12-02' }),
      row({ id: 'e', status: 'finished', sent_on: '2026-12-09', outcome: 'complied' }),
      row({ id: 'f', status: 'replied', sent_on: '2026-12-04' }),
      row({ id: 'g', status: 'cancelled', cancelled_at: '2026-12-03T05:00:00.000Z' }),
    ]);
    expect(g.emailNeeded.map((n) => n.id)).toEqual(['b', 'a']);
    expect(g.ready.map((n) => n.id)).toEqual(['c']);
    expect(g.sent.map((n) => n.id)).toEqual(['e', 'f', 'd']);
    expect(g.cancelled.map((n) => n.id)).toEqual(['g']);
  });
});

describe('matchesNotice', () => {
  const n = row();
  it('finds a notice by part of the name, the clinic, the place or a number', () => {
    expect(matchesNotice(n, '')).toBe(true);
    expect(matchesNotice(n, 'invented')).toBe(true);
    expect(matchesNotice(n, 'MYSURU')).toBe(true);
    expect(matchesNotice(n, 't-100')).toBe(true);
    expect(matchesNotice(n, '0001')).toBe(true);
    expect(matchesNotice(n, 'dental care mysuru')).toBe(true);
  });

  it('ignores a typed "Dr", and needs every other word', () => {
    expect(matchesNotice(n, 'dr invented')).toBe(true);
    expect(matchesNotice(n, 'Dr. dentist')).toBe(true);
    expect(matchesNotice(n, 'invented bengaluru')).toBe(false);
  });
});

describe('webSearchUrl', () => {
  it('searches for the clinic, the dentist and the place, encoded', () => {
    const url = webSearchUrl({ dentist_name: 'Dr. A & B', clinic_name: 'Smile Care', place: 'Mysuru' });
    expect(url).toBe(
      'https://www.google.com/search?q=' + encodeURIComponent('Smile Care Dr. A & B Mysuru dental clinic email'),
    );
  });

  it('leaves out what is not known', () => {
    expect(webSearchUrl({ dentist_name: 'Dr. A', clinic_name: null, place: null })).toBe(
      'https://www.google.com/search?q=' + encodeURIComponent('Dr. A dental clinic email'),
    );
  });
});

describe('agoWords', () => {
  it('says today, yesterday, and a number of days', () => {
    expect(agoWords('2026-12-22', '2026-12-22')).toBe('today');
    expect(agoWords('2026-12-21', '2026-12-22')).toBe('yesterday');
    expect(agoWords('2026-12-10', '2026-12-22')).toBe('12 days ago');
    // Never negative: a clock that disagrees does not say "in 2 days".
    expect(daysSince('2026-12-24', '2026-12-22')).toBe(0);
  });
});
