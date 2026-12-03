import { describe, expect, it } from 'vitest';
import { lastRanWords } from './ticker-words';

/**
 * The reminder line under the Dashboard's date (plan 1.2 B, and Today bug 1): the day word
 * is the whole-day difference in India between the last run and the council's today.
 */
describe('lastRanWords', () => {
  it('says "today" for a run earlier on the same Indian day', () => {
    // 01:32 UTC is 07:02 in India.
    expect(lastRanWords('2026-12-03T01:32:00Z', '2026-12-03')).toBe('at 07:02 today');
  });

  it('reads the day in India, not in UTC', () => {
    // 19:00 UTC on 2 December is 00:30 on 3 December in India: today, not yesterday.
    expect(lastRanWords('2026-12-02T19:00:00Z', '2026-12-03')).toBe('at 00:30 today');
    // 18:20 UTC on 2 December is 23:50 on 2 December in India: yesterday.
    expect(lastRanWords('2026-12-02T18:20:00Z', '2026-12-03')).toBe('at 23:50 yesterday');
  });

  it('says "yesterday" for one day back', () => {
    expect(lastRanWords('2026-12-02T01:32:00Z', '2026-12-03')).toBe('at 07:02 yesterday');
  });

  it('prints the date for two days back or more', () => {
    expect(lastRanWords('2026-12-01T01:32:00Z', '2026-12-03')).toBe('at 07:02 on 1 December');
    expect(lastRanWords('2026-11-20T01:32:00Z', '2026-12-03')).toBe('at 07:02 on 20 November');
  });

  it('gives the date, not "yesterday", for 22:30 two days ago read at 00:30 today (26 hours: still healthy)', () => {
    // 22:30 IST on 1 December is 17:00 UTC; 00:30 IST on 3 December is 19:00 UTC on 2 December.
    const ran = '2026-12-01T17:00:00Z';
    const readAt = Date.parse('2026-12-02T19:00:00Z');
    expect((readAt - Date.parse(ran)) / 3_600_000).toBe(26);
    expect(lastRanWords(ran, '2026-12-03')).toBe('at 22:30 on 1 December');
  });

  it('adds the year when the run was in another year', () => {
    expect(lastRanWords('2025-12-30T05:00:00Z', '2026-01-02')).toBe('at 10:30 on 30 December 2025');
    expect(lastRanWords('2025-12-31T05:00:00Z', '2026-01-01')).toBe('at 10:30 yesterday');
  });

  it('calls a run stamped a little after today (a clock ahead) today', () => {
    expect(lastRanWords('2026-12-03T19:00:00Z', '2026-12-03')).toBe('at 00:30 today');
  });
});
