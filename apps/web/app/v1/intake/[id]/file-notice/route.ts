import { z } from 'zod';
import { DomainError } from '@ksdc/core';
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
  // A copy of the Council's own letter is never a reply. The page does not offer this for
  // one; a tab opened before it was recognised still could.
  if (await services.mail.isCouncilCopy(tx, ctx, mailMessageId)) {
    throw new DomainError(
      'This is a copy of a letter the Council itself sent, not a reply from the dentist, so ' +
        'it cannot be filed as the reply to a notice.',
    );
  }
  return services.ethicsMail.fileOnNotice(tx, ctx, { mailMessageId, ethicsNoticeId });
});
