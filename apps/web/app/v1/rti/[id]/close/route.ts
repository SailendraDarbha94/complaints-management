import { z } from 'zod';
import { jsonBody, withAuth } from '@/lib/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Close an RTI file, with the reason the register keeps. Stops every reminder on it. */
const closeSchema = z.object({
  note: z.string().trim().min(1, 'Say why the file is finished.').max(2000),
});

export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const body = closeSchema.parse(await jsonBody(req));
  await services.rti.close(tx, ctx, { rtiRequestId: params.id, note: body.note });
  return { ok: true };
});
