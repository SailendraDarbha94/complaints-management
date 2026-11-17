import { DomainError, generateCaseHistory } from '@ksdc/core';
import { historyCopySchema } from '@ksdc/contracts';
import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A tick box in the address: "1" ticked, absent (or "0") not. Anything else is a mistake. */
function ticked(value: string | null, what: string): boolean {
  if (value === null || value === '0') return false;
  if (value === '1') return true;
  throw new DomainError(`The choice for ${what} was not understood. Tick or untick the box and try again.`);
}

/**
 * The Case history, for the officer to read, print or save as PDF.
 *
 *   GET /v1/cases/{id}/history?copy=office|committee&complaint=1&letters=1
 *
 * The officer's alone, as every route is unless it says otherwise (ADR-0003): the office
 * copy carries phone numbers, addresses and the officer's own remarks, and committee
 * members are given their copy on paper, by the officer. The complaint and the letter texts
 * come only on the office copy and only when ticked (decision 7); asking for them on the
 * committee copy is refused, and so is a committee copy of a cancelled case - it was never
 * before the committee.
 *
 * Every load is logged: one EXPORT_GENERATED event on the audit chain, whose number the page
 * prints as "Reference R-<seq>" (modules/cases/case-history-print.ts in @ksdc/core). That
 * is why the case page links here with prefetch off: a prefetch would log a copy nobody
 * asked for. The committee question box never comes here - it lives in the browser only.
 */
export const GET = withAuth<{ id: string }>(async ({ req, params, tx, ctx }) => {
  if (!UUID.test(params.id)) throw new DomainError('That is not a case in this register.');
  const search = req.nextUrl.searchParams;
  const copy = historyCopySchema.safeParse(search.get('copy') ?? 'office');
  if (!copy.success) throw new DomainError('Choose the office copy or the committee copy.');

  return generateCaseHistory(tx, ctx, params.id, {
    copy: copy.data,
    complaint: ticked(search.get('complaint'), 'the complaint'),
    letters: ticked(search.get('letters'), 'the letter texts'),
  });
});
