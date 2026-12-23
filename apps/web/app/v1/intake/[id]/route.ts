import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One message: what arrived, what was unwrapped from it, and which cases it might belong to.
 *
 * Also the mail assistant's latest suggestion for it, and whether the assistant is on at
 * all - for THIS council, whose own AI switch counts as much as the environment's - with
 * the reason when it is not, so the page can say "switched off: ..." rather than offering
 * a button that will only refuse.
 */
export const GET = withAuth<{ id: string }>(async ({ params, tx, ctx, services }) => {
  const assistant = services.assistant.status(ctx);
  const found = await services.mail.get(tx, ctx, params.id);
  if (!found) return { message: null, suggestion: null, assistant };
  const suggestions = await services.assistant.latestFor(tx, ctx, [params.id]);
  // Whether it looks like a dentist's reply to an ethics notice, or is already filed under
  // one. Worked out now, not kept from arrival: see EthicsMailService.
  const answering = await services.ethicsMail.forMessage(tx, ctx, params.id);
  // Not for a copy of a letter the Council itself sent - the notice forwarded to the intake
  // address, or sent with it in Cc. It quotes the notice's number because it IS the notice,
  // and filing it as "the reply" would record a reply the dentist never sent.
  const isOwnLetter = Boolean((found.message as { councilCopy?: unknown }).councilCopy);
  const notices = isOwnLetter ? { ...answering, candidates: [], sent: [] } : answering;
  return { ...found, notices, suggestion: suggestions.get(params.id) ?? null, assistant };
});
