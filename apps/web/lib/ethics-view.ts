import type { EthicsViolationCited } from '@ksdc/contracts';
import type { EthicsNoticeListRow } from './api';

/**
 * What the Ethics notices pages work out from a notice before drawing it.
 *
 * Pure, so it is tested without a browser (ethics-view.test.ts). Client-safe: nothing here
 * reads next/headers, so the list's search box can import it.
 */

/** "Clause 8.1.1" / "Clauses 3.4.2, 8.9.3" - beside a violation, in a list. */
export function clauseList(clauses: readonly string[]): string {
  const c = clauses.map((x) => x.trim()).filter(Boolean);
  if (c.length === 0) return '';
  return `${c.length === 1 ? 'Clause' : 'Clauses'} ${c.join(', ')}`;
}

function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}\u2026`;
}

/**
 * One line for a table cell: the first violation, cut short, and how many more there are.
 * A notice always cites at least one; a row without any (it cannot be entered) says so.
 */
export function violationSummary(violations: readonly EthicsViolationCited[], max = 64): string {
  const first = violations[0];
  if (!first) return 'No violation recorded';
  const more = violations.length - 1;
  return shorten(first.label, max) + (more > 0 ? `, and ${more} more` : '');
}

export interface NoticeGroups {
  /** Not sent, and no address to send to. Oldest first: the longest wait leads. */
  emailNeeded: EthicsNoticeListRow[];
  /** Not sent, address in hand. Oldest first. */
  ready: EthicsNoticeListRow[];
  /** Sent, newest first by the day it went. */
  sent: EthicsNoticeListRow[];
  cancelled: EthicsNoticeListRow[];
}

/** The register's four lists. Every notice lands in exactly one. */
export function groupNotices(rows: readonly EthicsNoticeListRow[]): NoticeGroups {
  const oldestFirst = (a: EthicsNoticeListRow, b: EthicsNoticeListRow) =>
    a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.register_sl_no - b.register_sl_no;
  const g: NoticeGroups = { emailNeeded: [], ready: [], sent: [], cancelled: [] };
  for (const r of rows) {
    if (r.status === 'cancelled') g.cancelled.push(r);
    else if (r.status === 'email_needed') g.emailNeeded.push(r);
    else if (r.status === 'ready') g.ready.push(r);
    else g.sent.push(r);
  }
  g.emailNeeded.sort(oldestFirst);
  g.ready.sort(oldestFirst);
  g.sent.sort((a, b) => {
    const byDay = (b.sent_on ?? '').localeCompare(a.sent_on ?? '');
    return byDay !== 0 ? byDay : b.register_sl_no - a.register_sl_no;
  });
  return g;
}

/**
 * Whether a notice answers what was typed in the search box: part of the dentist's name,
 * the clinic, the place, the registration number or the notice number. Every word typed
 * must be found somewhere; case and a leading "Dr." are ignored.
 */
export function matchesNotice(row: EthicsNoticeListRow, query: string): boolean {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^dr\.?$/, ''))
    .filter(Boolean);
  if (words.length === 0) return true;
  const hay = [row.dentist_name, row.clinic_name, row.place, row.registration_no, row.notice_no]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * A web search for the clinic, opened by the officer in a new tab: the app itself fetches
 * nothing. The clinic and the place lead, because a clinic's own page is where a contact
 * address is printed; the dentist's name is added so a common clinic name still finds it.
 */
export function webSearchUrl(n: {
  dentist_name: string;
  clinic_name: string | null;
  place: string | null;
}): string {
  const terms = [n.clinic_name, n.dentist_name, n.place, 'dental clinic email']
    .map((t) => t?.trim())
    .filter(Boolean)
    .join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(terms)}`;
}

/** Whole days from one 'YYYY-MM-DD' to another; never negative. */
export function daysSince(from: string, today: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

/** "today", "yesterday", "12 days ago" - how long a notice has sat, said plainly. */
export function agoWords(from: string, today: string): string {
  const d = daysSince(from, today);
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d} days ago`;
}
