import { z } from 'zod';
import { jsonBody, withAuth } from '@/lib/route';
import { ETHICS_DOCUMENT_CLASSES, NOTICE_ID } from '@/lib/ethics-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const commitSchema = z.object({
  storageKey: z.string().min(1),
  title: z.string().trim().min(1, 'A title for the file.').max(200),
  originalFilename: z.string().min(1),
  // Only the kinds of paper a notice has. A complaint's kinds are not offered here.
  documentClass: z.enum(ETHICS_DOCUMENT_CLASSES).optional(),
});

/** Step two: check what actually landed, then file it on the notice. */
export const POST = withAuth<{ id: string }>(async ({ req, params, tx, ctx, services }) => {
  const id = NOTICE_ID.parse(params.id);
  const input = commitSchema.parse(await jsonBody(req));
  return services.documents.commit(tx, ctx, { ethicsNoticeId: id, ...input });
});
