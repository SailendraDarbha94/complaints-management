import { navCounts } from '@ksdc/core';
import { withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The counts beside the sidebar's links: each exactly what its page lists. The layout asks
 * it as a page is drawn, and the page asks again on every change of address and on coming
 * back to the window (lib/nav-counts.ts). Officer-only: withAuth without `roles`.
 */
export const GET = withAuth(async ({ tx, ctx, services }) => {
  const today = services.followups.today(ctx.config);
  // The Follow-ups number is taken from the very queue Follow-ups shows, for the same day,
  // as the Dashboard's is, so the badge, that page and the Dashboard never disagree.
  const queue = await services.queue.today(tx, ctx, today);
  return navCounts(tx, ctx, today, queue);
});
