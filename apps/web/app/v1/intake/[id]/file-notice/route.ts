import { z } from 'zod';
import { jsonBody, withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ ethicsNoticeId: z.string().uuid('Choose the notice this is a reply to.') });
const MESSAGE_ID = z.string().uuid('That is not a message.');

/**
 * File a message from Inward mail under an ethics notice, as the dentist's reply.
 *
 * Always the officer's press: nothing files itself under a notice. From the tray or from
 * "Set aside" alike - a reply the sender rule turned away on arrival is still a reply.
 */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const mailMessageId = MESSAGE_ID.parse(params.id);
  const { ethicsNoticeId } = schema.parse(await jsonBody(req));
  return services.ethicsMail.fileOnNotice(tx, ctx, { mailMessageId, ethicsNoticeId });
});
