import { todayIn } from '@ksdc/core';
import { letterSentInput } from '@/lib/letter-sent';
import { jsonBody, withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The click that starts the clock. The body is checked first (lib/letter-sent.ts), so a bad
 * date is a sentence for the officer rather than "Invalid Date"; "today" is the Council's
 * own day, so a letter sent today is not refused as in the future by a server in UTC. How
 * the officer knows the date goes through to the step the letter moves, whose history
 * line carries its mark.
 */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const now = new Date();
  const input = letterSentInput(await jsonBody(req), todayIn(ctx.config.calendar.timezone, now), now);
  return services.correspondence.markSent(tx, ctx, {
    correspondenceId: params.id,
    sentAt: input.sentAt,
    serviceMode: input.serviceMode,
    caseRespondentId: input.caseRespondentId,
    dateSource: input.dateSource,
  });
});
