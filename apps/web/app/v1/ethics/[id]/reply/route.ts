import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, recordReply } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A reply came. Recorded beside the notice; it finishes nothing by itself. */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = recordReply.parse(await jsonBody(req));
  return services.ethics.recordReply(tx, ctx, { ethicsNoticeId: id, ...input });
});
