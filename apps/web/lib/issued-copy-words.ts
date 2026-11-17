/**
 * What the page of an issued copy says, on screen only, about the copy: whether what the
 * register keeps is still what was issued, and how far the case has moved on since. In
 * plain words for the officer; never printed on the copy, which must reprint as it was.
 */

/**
 * "Intact" or not, in words. No more than the check shows (plan section 2.7): the contents
 * kept with the copy, and what is printed beside them (recipient, purpose, question,
 * issuer, issue date, replacement), still match
 * what the register recorded when it was issued. It says nothing of a paper copy.
 */
export function intactWords(intact: boolean): string {
  return intact
    ? 'Intact: the contents kept with this copy, and what is printed beside them (who it is for and why, its question, who issued it and when, and what it replaces), still match what the register recorded when it was issued.'
    : 'Not intact: what the register keeps of this copy no longer matches what it recorded when the copy was issued, so it has been altered since. It is not shown and cannot be printed; tell the Registrar.';
}

/** "N changes recorded since this copy", in words. */
export function changesWords(changes: number, copy: 'office' | 'committee'): string {
  const skipped = copy === 'committee' ? ' Reminders are not counted, because the committee copy does not print them.' : '';
  if (changes === 0) return `No changes recorded since this copy was issued.${skipped}`;
  const n = changes === 1 ? '1 change' : `${changes.toLocaleString('en-IN')} changes`;
  return (
    `${n} recorded since this copy was issued. The case has moved on and this copy does not show it: ` +
    `open the Case history for the case as it stands today.${skipped}`
  );
}
