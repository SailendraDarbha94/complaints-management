import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, cancelNotice } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cancel a notice opened by mistake. It keeps its number and stays in the register. */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const { reason } = cancelNotice.parse(await jsonBody(req));
  await services.ethics.cancel(tx, ctx, { ethicsNoticeId: id, reason });
  return { ok: true };
});
