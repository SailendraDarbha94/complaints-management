import { NotFoundError } from '@ksdc/core';
import { jsonBody, withAuth } from '@/lib/route';
import { NOTICE_ID, noticeDetails } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One notice and everything beside it: its wording, any replies, the evidence, earlier
 * notices to the same dentist, and the addresses the register already holds for them.
 * One call feeds the whole page.
 */
export const GET = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const file = await services.ethics.get(tx, ctx, id);
  if (!file) throw new NotFoundError('That notice is not in the register.');
  return { ...file, options: services.ethics.options(ctx) };
});

/** Change the details of a notice that has not gone yet. */
export const PUT = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = noticeDetails.parse(await jsonBody(req));
  await services.ethics.update(tx, ctx, { ethicsNoticeId: id, ...input });
  return { ok: true };
});
