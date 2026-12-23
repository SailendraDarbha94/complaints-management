import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, emailSearch } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Where the search for the dentist's address has got to: the address and where it was
 * found, and a running note of where the officer has looked. A field left out is left as
 * it is; an address sent empty is cleared.
 */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = emailSearch.parse(await jsonBody(req));
  await services.ethics.recordEmailSearch(tx, ctx, { ethicsNoticeId: id, ...input });
  return { ok: true };
});
