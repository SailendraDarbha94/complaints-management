import { withAuth, jsonBody } from '@/lib/route';
import { NOTICE_ID, saveWording } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The wording of the notice, as it stands: worked out from the details until the officer
 * edits it, theirs afterwards, and the letter as it went once it is sent. Reading it
 * stores nothing.
 */
export const GET = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  return services.ethics.composeNotice(tx, ctx, { ethicsNoticeId: id });
});

/** Throw away the officer's own wording and write it afresh from the details. */
export const POST = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  return services.ethics.composeNotice(tx, ctx, { ethicsNoticeId: id, reset: true });
});

/** Keep the officer's own wording. From here it is no longer worked out from the details. */
export const PUT = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = saveWording.parse(await jsonBody(req));
  return services.ethics.saveWording(tx, ctx, { ethicsNoticeId: id, ...input });
});
