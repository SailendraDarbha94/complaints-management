import { PDFDocument } from 'pdf-lib';
import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import type { EngineContext } from '../followups/followup.service.js';
import type { StoragePort } from './storage.js';

/**
 * How many pages a paper has, counted once, when it is filed.
 *
 * The committee copy of the Case history lists the dentist's explanation and the expert
 * report rather than reproducing them, so the officer still photocopies them for each
 * member - and "Explanation of Dr X, 14 pages" is what tells them how much paper that is,
 * and tells a member that the bundle in front of them is whole.
 *
 * A PDF is opened with pdf-lib, as the mail assistant opens one (attachment-prep.ts), and
 * only asked how many pages it has: nothing is changed, extracted or saved, and the file
 * stays exactly as received. An encrypted PDF still has a readable page tree, so it is
 * counted too (ignoreEncryption). A picture is one page - except a TIFF, which scanners and
 * fax-to-email often send as one file of many pages, so its pages are counted (tiffPages).
 * A file that cannot be read is not refused - the register stores what it was sent - it
 * simply has no count, and the history prints none rather than a guess: a wrong "1 page"
 * would tell a member a short bundle is whole.
 */
export async function countPages(bytes: Buffer, mimeType: string): Promise<number | null> {
  if (mimeType === 'image/tiff') return tiffPages(bytes);
  if (mimeType.startsWith('image/')) return 1;
  if (mimeType !== 'application/pdf') return null;
  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const pages = pdf.getPageCount();
    return pages > 0 ? pages : null;
  } catch {
    return null;
  }
}

/** More pages than any paper on a case has: a chain this long is a damaged file, not a fax. */
const TIFF_PAGE_CAP = 10_000;

/**
 * The pages of a TIFF: one image directory (IFD) per page, each pointing at the next.
 *
 * Header: "II" (little-endian) or "MM" (big-endian), the number 42, then the offset of the
 * first directory. Each directory is a 2-byte entry count, 12 bytes per entry, then the
 * 4-byte offset of the next directory, 0 after the last. Only those offsets are read.
 * Null - no count - when the chain runs off the end of the file, comes back on itself, or
 * runs past the cap: a damaged file gets no number rather than a wrong one.
 */
export function tiffPages(bytes: Buffer): number | null {
  if (bytes.length < 8) return null;
  const order = bytes.subarray(0, 2).toString('latin1');
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  const u16 = (at: number) => (little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const u32 = (at: number) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  if (u16(2) !== 42) return null;

  const seen = new Set<number>();
  let offset = u32(4);
  while (offset !== 0) {
    if (seen.has(offset) || seen.size >= TIFF_PAGE_CAP) return null;
    if (offset + 2 > bytes.length) return null;
    seen.add(offset);
    const next = offset + 2 + 12 * u16(offset);
    if (next + 4 > bytes.length) return null;
    offset = u32(next);
  }
  return seen.size > 0 ? seen.size : null;
}

export interface PageCountBackfill {
  /** Versions on file with no count yet, for this council. */
  total: number;
  /** Counted (or, on a dry run, that would be). */
  counted: number;
  /** Could not be counted: a damaged PDF, or a file storage could not hand back. Left as they are. */
  uncounted: number;
  /** True when the counts were written; false on a dry run. */
  applied: boolean;
}

/**
 * Count the pages of the papers filed before migration 0023, which have none.
 *
 * Reads each file from storage and counts it as commit() now does. Dry run unless
 * `confirm`: the same files are read and counted, and nothing is written. Only versions
 * with no count are touched, so running it again does nothing to a paper already counted,
 * and one that could not be counted is simply tried again. Counts only, never a title or a
 * filename: what a command prints ends up in terminals, logs and chat windows.
 */
export async function backfillPageCounts(
  tx: Tx,
  ctx: EngineContext,
  storage: StoragePort,
  opts: { confirm: boolean },
): Promise<PageCountBackfill> {
  const versions = await tx.execute<{ id: string; storage_key: string; mime_type: string }>(sql`
    SELECT id, storage_key, mime_type FROM document_version
    WHERE council_id = ${ctx.councilId}::uuid AND page_count IS NULL
    ORDER BY uploaded_at, id
  `);
  let counted = 0;
  let uncounted = 0;
  for (const v of versions.rows) {
    let pages: number | null = null;
    try {
      pages = await countPages(await storage.read(v.storage_key), v.mime_type);
    } catch {
      pages = null;
    }
    if (pages === null) {
      uncounted++;
      continue;
    }
    counted++;
    if (opts.confirm) {
      await tx.execute(sql`
        UPDATE document_version SET page_count = ${pages}
        WHERE id = ${v.id}::uuid AND page_count IS NULL
      `);
    }
  }
  return { total: versions.rows.length, counted, uncounted, applied: opts.confirm && counted > 0 };
}
