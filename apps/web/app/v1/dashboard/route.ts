import { dashboard } from '@ksdc/core';
import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The Dashboard's numbers: the page the officer lands on after signing in. Officer-only:
 * withAuth without `roles`.
 */
export const GET = withAuth(async ({ tx, ctx, services }) => {
  const today = services.followups.today(ctx.config);
  const [queue, ticker] = await Promise.all([
    services.queue.today(tx, ctx, today),
    services.queue.tickerHealth(tx),
  ]);
  // The follow-up numbers come from the very queue Follow-ups shows, so the two never
  // disagree; and the ticker's health ships with them, as it does on Follow-ups, so a
  // dead reminder job is never something the officer has to go looking for.
  return { ...(await dashboard(tx, ctx, today, queue)), ticker };
});
