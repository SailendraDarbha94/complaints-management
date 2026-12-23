import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, recordOutcome } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** How it ended. Recorded when somebody knows, and it can be recorded again. */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = recordOutcome.parse(await jsonBody(req));
  await services.ethics.recordOutcome(tx, ctx, { ethicsNoticeId: id, ...input });
  return { ok: true };
});
