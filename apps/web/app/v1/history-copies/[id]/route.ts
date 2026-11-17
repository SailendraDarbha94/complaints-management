import { DomainError } from '@ksdc/core';
import { isUuid } from '@/lib/history-copy-request';
import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One issued copy of a Case history, opened again to read or reprint.
 *
 *   GET /v1/history-copies/{id}?case={caseId}
 *
 * The copy exactly as it was issued, with whether what is stored still gives its
 * fingerprint and how many changes have been recorded on the case since. Every opening is
 * logged (EXPORT_REOPENED), which is why the copy's page is linked with prefetch off.
 *
 * The segment is [id], as every route's is, so officer-only.test.ts can call it. An id
 * that is not a uuid is refused here; anything else goes to the register, which answers
 * "not in this register" for a copy that is not there or is another council's.
 *
 * `case` is the case the copy is being opened under (the copy page's address). A copy of
 * another case is then refused before the opening is logged, so a copy that is never shown
 * is never recorded as reopened.
 */
export const GET = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  if (!isUuid(params.id)) throw new DomainError('That is not an issued copy in this register.');
  const caseFileId = req.nextUrl.searchParams.get('case');
  if (caseFileId !== null && !isUuid(caseFileId)) throw new DomainError('That is not a case in this register.');
  return services.historyCopies.open(tx, ctx, params.id, caseFileId);
});
