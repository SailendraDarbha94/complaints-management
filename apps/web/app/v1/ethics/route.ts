import { jsonBody, withAuth } from '@/lib/route';
import { openNotice } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The register of ethics notices.
 *
 * Every notice, newest first, each with where it stands; and beside them the list a
 * notice is ticked from, so the form and the register read one catalogue. A third book,
 * separate from /v1/cases and /v1/rti: nobody complains, nothing is heard, and nothing
 * here is ever chased.
 */
export const GET = withAuth(async ({ tx, ctx, services }) => {
  const notices = await services.ethics.list(tx, ctx);
  return { notices, options: services.ethics.options(ctx) };
});

/** Entering a notice. It takes its number now: the number goes in the email's subject. */
export const POST = withAuth(async ({ req, tx, ctx, services }) => {
  const input = openNotice.parse(await jsonBody(req));
  return services.ethics.open(tx, ctx, input);
});
