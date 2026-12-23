import { jsonBody, withAuth } from '@/lib/route';
import { lookupDentist } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the register already knows about a dentist, by part of a name or by registration
 * number: earlier notices, the register of dentists, and respondents on complaint cases.
 *
 * A POST although it only reads. The search text is a person's name, and a name in an
 * address ends up in server logs and browser history; a body does not.
 */
export const POST = withAuth(async ({ req, tx, ctx, services }) => {
  const { q } = lookupDentist.parse(await jsonBody(req));
  return { known: await services.ethics.lookupDentist(tx, ctx, q) };
});
