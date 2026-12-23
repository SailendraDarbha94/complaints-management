import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, recordSent } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * "I have sent this." From here the notice is a fact and is no longer edited. Refused by
 * email with no address on the notice: say how else it went, or add the address.
 */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = recordSent.parse(await jsonBody(req));
  await services.ethics.recordSent(tx, ctx, { ethicsNoticeId: id, ...input });
  return { ok: true };
});
