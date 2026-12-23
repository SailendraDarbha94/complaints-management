import { ConflictError } from '@ksdc/core';
import { withAuth } from '@/lib/route';
import { NOTICE_ID } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Step one of filing a paper on a notice: a link the browser PUTs the bytes to, straight to
 * storage and not through here.
 *
 * Commit refuses a paper for a notice that is not in the register or was cancelled. Asking
 * here as well means the officer is told before the upload rather than after it, and no
 * bytes are left in staging for a file that was never going to be filed.
 */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const notice = await services.ethics.mustFind(tx, ctx, id);
  if (notice.cancelled_at) {
    throw new ConflictError('This notice was cancelled. Restore it before filing anything on it.');
  }
  // A query parameter, as on a case: the ticket is signed against the content type.
  const contentType = req.nextUrl.searchParams.get('contentType') ?? undefined;
  return services.documents.requestUpload(contentType ?? 'application/octet-stream');
});
