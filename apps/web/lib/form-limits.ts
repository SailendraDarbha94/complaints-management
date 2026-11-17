/**
 * Limits the forms show and the routes enforce, in a file the browser can load: the route
 * checks (lib/case-event.ts) bring @ksdc/core with them, which a client component must not.
 */

/**
 * The longest note a step takes: a reason, or the committee's decision in its own words.
 * Long enough for a resolution of a paragraph or two; anything longer is a paper, and
 * belongs on the file as one, where it is kept whole rather than squeezed into a line of
 * the history.
 */
export const REASON_MAX_LENGTH = 1000;

/**
 * The refusal for a note over the limit, said in the same words by the form (before it
 * sends) and by the route (lib/case-event.ts), so the officer reads one sentence wherever
 * it is caught.
 */
export const REASON_TOO_LONG =
  `What you wrote is longer than ${REASON_MAX_LENGTH.toLocaleString('en-IN')} characters. ` +
  'Shorten it to what the register needs; a longer text belongs on the file as a paper.';
