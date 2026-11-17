/**
 * Count the pages of the papers already on file. Run once, after migration 0023.
 *
 *   pnpm --filter @ksdc/core documents:count-pages                say what it WOULD do, and stop
 *   pnpm --filter @ksdc/core documents:count-pages -- --confirm   write the counts
 *
 * Papers filed from now on are counted as they are filed (DocumentsService.commit). Those
 * filed before have no count, and the Case history prints none beside them - so the
 * committee copy cannot yet say "Explanation of Dr X, 14 pages" for an explanation that
 * came in last month. This reads each of those files from storage and counts it the same
 * way: pdf-lib for a PDF, 1 for a picture.
 *
 * Without --confirm nothing is written: every file is read and counted, and it prints how
 * many it could count and how many it could not, and stops. Only --confirm writes, and then
 * only to papers that still have no count; a damaged PDF, or a file storage cannot hand
 * back, is left without one. Nothing about a file is changed - only the count is recorded
 * beside it. Safe to run again. See src/modules/documents/page-count.ts.
 *
 * Counts only, never a title, a filename or a case number: the output of a command ends up
 * in terminals, logs and chat windows.
 *
 * WHICH DATABASE AND WHICH FILES. Like the mail reader (mail.ts), this loads .env.dev and
 * then apps/web/.env.local, and the second wins: it must count the papers the web app
 * shows, in the storage the web app uses. Check both before running it with --confirm.
 */
import { closeDb, withCouncil } from '@ksdc/db';
import { councilForMailbox } from '../src/modules/mail/sweep.js';
import { MAIL_ROBOT_USER_ID } from '../src/modules/mail/mail-intake.service.js';
import { backfillPageCounts, type PageCountBackfill } from '../src/modules/documents/page-count.js';
import { createStorage } from '../src/services.js';
import { isMainModule } from './is-main.js';

function usage(): string {
  return ['usage: documents:count-pages [--confirm]', 'Without --confirm nothing is changed.'].join('\n');
}

/** Anything unrecognised is an error, not ignored: a misspelt --confirm must not be a dry run that looks like a real one, or the reverse. */
export function parseArgs(argv: string[]): { confirm: boolean } {
  let confirm = false;
  for (const a of argv) {
    if (a === '--') continue;
    if (a === '--confirm') confirm = true;
    else if (a === '--help' || a === '-h') {
      console.log(usage());
      process.exit(0);
    } else throw new Error(`Unknown option ${a}.\n${usage()}`);
  }
  return { confirm };
}

/** What happened, or would, in lines for the terminal. Counts only. */
export function describeOutcome(out: PageCountBackfill, confirm: boolean): string[] {
  if (out.total === 0) return ['Every paper on file already has its pages counted. Nothing to do.'];
  const lines = [
    confirm
      ? `Counted the pages of ${out.counted} of ${out.total} paper(s) that had no count.`
      : `Would count the pages of ${out.counted} of ${out.total} paper(s) that have no count.`,
  ];
  if (out.uncounted > 0) {
    lines.push(
      `${out.uncounted} could not be counted (a PDF that would not open, or a file storage could not ` +
        'hand back). They are left without a count, and the Case history prints none for them.',
    );
  }
  lines.push(confirm ? 'Nothing else was changed.' : 'Nothing was changed. Run again with --confirm to write the counts.');
  return lines;
}

async function main(): Promise<void> {
  const { confirm } = parseArgs(process.argv.slice(2));
  const council = await councilForMailbox(process.env.MAIL_COUNCIL_CODE ?? 'KSDC');
  // As the register's own robot: the audit trail then says the register counted them,
  // which it did, on the officer's command - and not that someone edited a paper.
  const ctx = { councilId: council.id, userId: MAIL_ROBOT_USER_ID, config: council.config };
  const storage = createStorage();
  const out = await withCouncil({ councilId: council.id, userId: MAIL_ROBOT_USER_ID }, (tx) =>
    backfillPageCounts(tx, ctx, storage, { confirm }),
  );
  for (const line of describeOutcome(out, confirm)) console.log(line);
}

if (isMainModule(import.meta.url)) {
  main()
    .then(() => closeDb())
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      await closeDb().catch(() => {});
      process.exit(1);
    });
}
