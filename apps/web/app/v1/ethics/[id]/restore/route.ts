import { withAuth } from '@/lib/route';
import { NOTICE_ID } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Bring back a notice that was cancelled by mistake. */
export const POST = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  await services.ethics.restore(tx, ctx, { ethicsNoticeId: id });
  return { ok: true };
});
