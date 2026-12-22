import { describe, expect, it } from 'vitest';
import { STALE_AFTER_MS, staleOnReturn } from '@/app/components/use-fresh-on-return';

/** When a page left in the background is read again on return (use-fresh-on-return.ts). */
describe('staleOnReturn', () => {
  const at = (iso: string) => Date.parse(iso);

  it('reads the page again after a minute away, not after a glance at another window', () => {
    const left = at('2026-12-22T05:00:00Z');
    expect(staleOnReturn(left, left + 20_000)).toBe(false);
    expect(staleOnReturn(left, left + STALE_AFTER_MS)).toBe(true);
  });

  it("reads it again on a new day in India, however short the absence", () => {
    // 23:59:30 and 00:00:10 in Bengaluru: forty seconds, but yesterday's "due today" is stale.
    expect(staleOnReturn(at('2026-12-22T18:29:30Z'), at('2026-12-22T18:30:10Z'))).toBe(true);
    // The same forty seconds at UTC midnight is still the same day in India.
    expect(staleOnReturn(at('2026-12-22T23:59:30Z'), at('2026-12-23T00:00:10Z'))).toBe(false);
  });
});
