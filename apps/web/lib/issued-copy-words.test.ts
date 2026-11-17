import { describe, expect, it } from 'vitest';
import { changesWords, intactWords } from './issued-copy-words';

/** What the page of an issued copy tells the officer about it, in plain words. */
describe('an issued copy, reopened', () => {
  it('says whether it is intact', () => {
    expect(intactWords(true)).toMatch(/^Intact: the contents kept with this copy, .* still match what the register recorded when it was issued\.$/);
    expect(intactWords(false)).toMatch(/^Not intact: .* It is not shown and cannot be printed; tell the Registrar\.$/);
    // No more than the check shows (plan section 2.7): nothing about the paper, and no proof.
    for (const words of [intactWords(true), intactWords(false)]) {
      expect(words).not.toMatch(/exactly as it was issued|\bproves?\b|\bcertif|\bauthentic|\bguarantee|\bseal/i);
    }
  });

  it('says how many changes have been recorded since, in words', () => {
    expect(changesWords(0, 'office')).toBe('No changes recorded since this copy was issued.');
    expect(changesWords(1, 'office')).toMatch(/^1 change recorded since this copy was issued\./);
    expect(changesWords(1200, 'office')).toMatch(/^1,200 changes recorded since this copy was issued\./);
    // The committee copy does not print reminders, so their comings and goings are not counted.
    expect(changesWords(3, 'committee')).toMatch(/^3 changes recorded since this copy .* Reminders are not counted/);
  });
});
