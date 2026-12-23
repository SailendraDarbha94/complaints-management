import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { closeDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG } from '@ksdc/config';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { CaseIntakeService } from '../cases/case-intake.service.js';
import { DocumentsService } from './documents.service.js';
import { EthicsService } from '../ethics/ethics.service.js';
import { LocalStorage, UnsupportedFileError, sniff, verifyStorageToken } from './storage.js';
import { backfillPageCounts, countPages, tiffPages } from './page-count.js';
import { describeOutcome, parseArgs } from '../../../scripts/count-pages.js';
import { PDFDocument } from 'pdf-lib';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * Documents. Stored verbatim, identified by their bytes rather than by what the uploader
 * claimed, and keyed by UUIDs that carry no patient's name.
 */

let db: Db;
const councilId = '70707070-7070-4707-8707-707070707070';
const officerId = '80808080-8080-4808-8808-808080808080';

const followups = new FollowupService();
const intake = new CaseIntakeService(followups);
const ctx: EngineContext = { councilId, userId: officerId, config: KSDC_CONFIG };

let storage: LocalStorage;
let documents: DocumentsService;

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 0x20)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x11)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x22),
]);
const HEIC = Buffer.concat([
  Buffer.alloc(4, 0),
  Buffer.from('ftypheic'),
  Buffer.alloc(64, 0x33),
]);

beforeAll(async () => {
  db = initDb({ connectionString: process.env.TEST_DATABASE_URL });
  process.env.STORAGE_ROOT = `${process.cwd()}/var/test-documents`;
  storage = new LocalStorage();
  documents = new DocumentsService(storage);
  await withCouncil({ councilId }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId, officerId, code: 'DOCS' }),
  );
});

afterAll(async () => {
  await closeDb();
});

let serial = 0;
async function newCase(tx: Tx) {
  serial++;
  return intake.create(tx, ctx, {
    summary: `Document probe ${serial}`,
    receivedAt: new Date('2026-09-01T05:30:00Z'),
    complainant: { fullName: 'Smt. Test Complainant' },
  });
}

/** The whole round trip: ask for a URL, PUT the bytes, commit. */
async function upload(
  tx: Tx,
  caseFileId: string,
  bytes: Buffer,
  filename: string,
  claimedType = 'application/octet-stream',
) {
  const ticket = await documents.requestUpload(claimedType);
  await storage.write(ticket.storageKey, bytes);
  return documents.commit(tx, ctx, {
    caseFileId,
    storageKey: ticket.storageKey,
    title: filename,
    originalFilename: filename,
  });
}

describe('identifying a file', () => {
  it('recognises what the council actually receives', () => {
    expect(sniff(PDF)?.mimeType).toBe('application/pdf');
    expect(sniff(JPEG)?.mimeType).toBe('image/jpeg');
    expect(sniff(PNG)?.mimeType).toBe('image/png');
    // A patient photographing a bill on an iPhone is the common case, not an exotic one.
    expect(sniff(HEIC)?.mimeType).toBe('image/heic');
  });

  it('does not believe the content type the browser sent', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      // Claims to be a PDF; the bytes are a JPEG. The register records what it is.
      const result = await upload(tx, c.caseFileId, JPEG, 'scan.pdf', 'application/pdf');
      expect(result.mimeType).toBe('image/jpeg');
    });
  });

  it('refuses something that is neither a PDF nor an image', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const notADocument = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00');
      await expect(upload(tx, c.caseFileId, notADocument, 'bill.pdf')).rejects.toThrow(
        UnsupportedFileError,
      );
    });
  });

  it('refuses an empty file', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      await expect(upload(tx, c.caseFileId, Buffer.alloc(0), 'empty.pdf')).rejects.toThrow(
        /empty/i,
      );
    });
  });
});

describe('committing', () => {
  it('stores the file verbatim and records its hash', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const result = await upload(tx, c.caseFileId, PDF, 'treatment-bill.pdf');

      // Verbatim: what the complainant sent is what the register holds, byte for byte,
      // and the hash lets that be demonstrated rather than asserted.
      expect(result.sha256).toBe(createHash('sha256').update(PDF).digest('hex'));
      expect(result.sizeBytes).toBe(PDF.length);

      const stored = await tx.execute<{ storage_key: string; original_filename: string }>(sql`
        SELECT storage_key, original_filename FROM document_version WHERE id = ${result.versionId}::uuid
      `);
      const bytes = await storage.read(stored.rows[0]!.storage_key);
      expect(bytes.equals(PDF)).toBe(true);
      expect(stored.rows[0]!.original_filename).toBe('treatment-bill.pdf');
    });
  });

  it('keys the object by a UUID that carries no patient name or filename', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const result = await upload(tx, c.caseFileId, PDF, 'Kavitha Devi - bill.pdf');
      const stored = await tx.execute<{ storage_key: string }>(
        sql`SELECT storage_key FROM document_version WHERE id = ${result.versionId}::uuid`,
      );
      const key = stored.rows[0]!.storage_key;

      // Keys reach logs, browser history and support tickets.
      expect(key).not.toMatch(/Kavitha/i);
      expect(key).not.toMatch(/bill/i);
      expect(key).toMatch(/^documents\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    });
  });

  it('moves the object out of staging', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const ticket = await documents.requestUpload('application/pdf');
      await storage.write(ticket.storageKey, PDF);
      await documents.commit(tx, ctx, {
        caseFileId: c.caseFileId,
        storageKey: ticket.storageKey,
        title: 'Bill',
        originalFilename: 'bill.pdf',
      });
      await expect(storage.read(ticket.storageKey)).rejects.toThrow();
    });
  });

  it('refuses to commit anything that did not come through staging', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      await expect(
        documents.commit(tx, ctx, {
          caseFileId: c.caseFileId,
          storageKey: 'documents/somewhere-else',
          title: 'x',
          originalFilename: 'x.pdf',
        }),
      ).rejects.toThrow(/freshly uploaded/i);
    });
  });

  it('adds a version rather than replacing the file', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const first = await upload(tx, c.caseFileId, PDF, 'bill.pdf');

      const ticket = await documents.requestUpload('image/jpeg');
      await storage.write(ticket.storageKey, JPEG);
      const second = await documents.commit(tx, ctx, {
        caseFileId: c.caseFileId,
        storageKey: ticket.storageKey,
        title: 'Bill',
        originalFilename: 'bill-rescanned.jpg',
        documentId: first.documentId,
      });

      expect(second.documentId).toBe(first.documentId);
      const versions = await tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM document_version WHERE document_id = ${first.documentId}::uuid`,
      );
      // Versions are immutable; the earlier scan is still there.
      expect(versions.rows[0]!.n).toBe(2);
      const original = await storage.read(
        (
          await tx.execute<{ storage_key: string }>(
            sql`SELECT storage_key FROM document_version WHERE id = ${first.versionId}::uuid`,
          )
        ).rows[0]!.storage_key,
      );
      expect(original.equals(PDF)).toBe(true);
    });
  });

  it('refuses to attach a version to a document on another case', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const a = await newCase(tx);
      const b = await newCase(tx);
      const onA = await upload(tx, a.caseFileId, PDF, 'a.pdf');

      const ticket = await documents.requestUpload('application/pdf');
      await storage.write(ticket.storageKey, PDF);
      await expect(
        documents.commit(tx, ctx, {
          caseFileId: b.caseFileId,
          storageKey: ticket.storageKey,
          title: 'x',
          originalFilename: 'x.pdf',
          documentId: onA.documentId,
        }),
      ).rejects.toThrow(/not on this case/i);
    });
  });
});

describe('downloading', () => {
  it('issues a five-minute link and logs it the moment it is issued', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const doc = await upload(tx, c.caseFileId, PDF, 'bill.pdf');

      const link = await documents.downloadUrl(tx, ctx, {
        documentId: doc.documentId,
        ip: '10.0.0.1',
      });

      const minutes = (link.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(4);
      expect(minutes).toBeLessThanOrEqual(5);
      // The filename is attached to the link, since the key itself carries none.
      expect(link.filename).toBe('bill.pdf');

      const log = await tx.execute<{ action: string; app_user_id: string; ip: string }>(sql`
        SELECT action, app_user_id, ip FROM document_access_log
        WHERE document_version_id = ${doc.versionId}::uuid
      `);
      // Logged on issue, not on download: the link is what leaves our control.
      expect(log.rows[0]!.action).toBe('signed_url_issued');
      expect(log.rows[0]!.app_user_id).toBe(officerId);
      expect(log.rows[0]!.ip).toBe('10.0.0.1');
    });
  });

  it('signs the link so it cannot be edited into another key', async () => {
    const signed = await storage.signedDownload({
      storageKey: 'documents/x/y',
      filename: 'b.pdf',
      contentType: 'application/pdf',
    });
    const url = new URL(signed.url);
    const exp = Number(url.searchParams.get('exp'));
    const sig = url.searchParams.get('sig')!;

    expect(verifyStorageToken('documents/x/y', 'get', exp, sig)).toBe(true);
    // Point it at another case's document and the signature no longer matches.
    expect(verifyStorageToken('documents/x/other', 'get', exp, sig)).toBe(false);
    expect(verifyStorageToken('documents/x/y', 'get', Date.now() - 1000, sig)).toBe(false);
  });
});

describe('a misfiled document', () => {
  it('is withdrawn and quarantined, never deleted', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const doc = await upload(tx, c.caseFileId, PDF, 'wrong-patient.pdf');
      const before = await tx.execute<{ storage_key: string }>(
        sql`SELECT storage_key FROM document_version WHERE id = ${doc.versionId}::uuid`,
      );

      await documents.markMisfiled(tx, ctx, {
        documentId: doc.documentId,
        reason: "Patient A's OPG was attached to patient B's case",
      });

      const after = await tx.execute<{ status: string; misfiled_reason: string }>(
        sql`SELECT status, misfiled_reason FROM document WHERE id = ${doc.documentId}::uuid`,
      );
      expect(after.rows[0]!.status).toBe('misfiled_withdrawn');
      expect(after.rows[0]!.misfiled_reason).toMatch(/patient A/i);

      const moved = await tx.execute<{ storage_key: string }>(
        sql`SELECT storage_key FROM document_version WHERE id = ${doc.versionId}::uuid`,
      );
      expect(moved.rows[0]!.storage_key).toMatch(/^quarantine-misfiled\//);
      // Nothing is destroyed - the bytes are still there, just where nothing reads.
      expect((await storage.read(moved.rows[0]!.storage_key)).equals(PDF)).toBe(true);
      await expect(storage.read(before.rows[0]!.storage_key)).rejects.toThrow();
    });
  });

  it('requires a reason', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const doc = await upload(tx, c.caseFileId, PDF, 'x.pdf');
      await expect(
        documents.markMisfiled(tx, ctx, { documentId: doc.documentId, reason: '  ' }),
      ).rejects.toThrow(/requires a reason/i);
    });
  });

  it('cannot be downloaded afterwards', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const doc = await upload(tx, c.caseFileId, PDF, 'x.pdf');
      await documents.markMisfiled(tx, ctx, { documentId: doc.documentId, reason: 'wrong case' });
      await expect(
        documents.downloadUrl(tx, ctx, { documentId: doc.documentId }),
      ).rejects.toThrow(/withdrawn as misfiled/i);
    });
  });

  it('disappears from the case list', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const keep = await upload(tx, c.caseFileId, PDF, 'keep.pdf');
      const drop = await upload(tx, c.caseFileId, JPEG, 'drop.jpg');
      await documents.markMisfiled(tx, ctx, { documentId: drop.documentId, reason: 'wrong case' });

      const listed = await documents.listForCase(tx, ctx, c.caseFileId);
      const stored = listed.filter((d) => d.status === 'stored');
      expect(stored.map((d) => d.id)).toEqual([keep.documentId]);
    });
  });
});

describe('the case document list', () => {
  it('flags what may never be summarised', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const ticket = await documents.requestUpload('application/pdf');
      await storage.write(ticket.storageKey, PDF);
      await documents.commit(tx, ctx, {
        caseFileId: c.caseFileId,
        storageKey: ticket.storageKey,
        title: 'GDCRI expert report',
        originalFilename: 'report.pdf',
        documentClass: 'expert_report',
      });

      const listed = await documents.listForCase(tx, ctx, c.caseFileId);
      const report = listed.find((d) => d.documentClass === 'expert_report')!;
      // It carries the negligence finding. No AI path ever reaches it, and no status
      // field ever paraphrases it.
      expect(report.mayBeSummarised).toBe(false);
    });
  });

  it('tracks a physical original the council is holding', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const ticket = await documents.requestUpload('application/pdf');
      await storage.write(ticket.storageKey, PDF);
      const doc = await documents.commit(tx, ctx, {
        caseFileId: c.caseFileId,
        storageKey: ticket.storageKey,
        title: 'Original OPG film',
        originalFilename: 'opg.pdf',
        physicalOriginalHeld: true,
      });

      let listed = await documents.listForCase(tx, ctx, c.caseFileId);
      expect(listed.find((d) => d.id === doc.documentId)!.physicalOriginalHeld).toBe(true);

      await documents.recordOriginalReturned(tx, ctx, {
        documentId: doc.documentId,
        returnedAt: new Date('2026-09-20T00:00:00Z'),
      });
      listed = await documents.listForCase(tx, ctx, c.caseFileId);
      expect(listed.find((d) => d.id === doc.documentId)!.physicalReturnedAt).toBeTruthy();
    });
  });
});

describe('the local storage adapter', () => {
  it('refuses a key that climbs out of the storage root', async () => {
    // Keys are server-generated UUIDs, so this should be impossible - but commit takes a
    // key from the client, and "should be impossible" is not a check.
    await expect(storage.read('../../../etc/passwd')).rejects.toThrow(/escapes the root/i);
  });
});

// ─── Pages ───────────────────────────────────────────────────────────────────

/** A real PDF of `pages` blank pages, as pdf-lib writes one. */
async function pdfOf(pages: number): Promise<Buffer> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  for (let i = 0; i < pages; i++) pdf.addPage();
  return Buffer.from(await pdf.save());
}

/**
 * A TIFF of `pages` pages, built by hand: the header, then one directory per page with one
 * entry each, every directory pointing at the next and the last at 0. No pixels: the count
 * reads only the chain.
 */
function tiffOf(pages: number, order: 'II' | 'MM' = 'II'): Buffer {
  const IFD = 2 + 12 + 4;
  const bytes = Buffer.alloc(8 + IFD * pages);
  const little = order === 'II';
  const u16 = (v: number, at: number) => (little ? bytes.writeUInt16LE(v, at) : bytes.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (little ? bytes.writeUInt32LE(v, at) : bytes.writeUInt32BE(v, at));
  bytes.write(order, 0, 'latin1');
  u16(42, 2);
  u32(8, 4);
  for (let i = 0; i < pages; i++) {
    const at = 8 + IFD * i;
    u16(1, at);
    u16(256, at + 2); // ImageWidth, a placeholder entry
    u32(i + 1 < pages ? at + IFD : 0, at + 2 + 12);
  }
  return bytes;
}

async function pageCountOf(tx: Tx, versionId: string): Promise<number | null> {
  const r = await tx.execute<{ page_count: number | null }>(
    sql`SELECT page_count FROM document_version WHERE id = ${versionId}::uuid`,
  );
  return r.rows[0]!.page_count;
}

describe('counting pages, for the Case history', () => {
  it("counts a PDF's pages on filing, and stores the file unchanged", async () => {
    const bytes = await pdfOf(4);
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const result = await upload(tx, c.caseFileId, bytes, 'explanation.pdf');
      expect(result.pageCount).toBe(4);
      expect(await pageCountOf(tx, result.versionId)).toBe(4);
      expect(result.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      const listed = await documents.listForCase(tx, ctx, c.caseFileId);
      expect(listed.find((d) => d.id === result.documentId)!.pageCount).toBe(4);
    });
  });

  it('counts a picture as one page', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      for (const [bytes, name] of [[PNG, 'bill.png'], [JPEG, 'bill.jpg'], [HEIC, 'bill.heic']] as const) {
        const result = await upload(tx, c.caseFileId, bytes, name);
        expect(await pageCountOf(tx, result.versionId), name).toBe(1);
      }
    });
  });

  it('files a PDF that will not open all the same, with no count rather than a guess', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const result = await upload(tx, c.caseFileId, PDF, 'damaged.pdf');
      expect(result.pageCount).toBeNull();
      expect(await pageCountOf(tx, result.versionId)).toBeNull();
    });
  });

  it('counts each version on its own', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const first = await upload(tx, c.caseFileId, await pdfOf(2), 'report.pdf');
      const ticket = await documents.requestUpload('application/pdf');
      await storage.write(ticket.storageKey, await pdfOf(5));
      const second = await documents.commit(tx, ctx, {
        caseFileId: c.caseFileId,
        storageKey: ticket.storageKey,
        title: 'report.pdf',
        originalFilename: 'report-corrected.pdf',
        documentId: first.documentId,
      });
      expect([await pageCountOf(tx, first.versionId), await pageCountOf(tx, second.versionId)]).toEqual([2, 5]);
    });
  });

  it('counts every page of a multi-page TIFF, as a scanner or a fax sends one', async () => {
    expect(tiffPages(tiffOf(2))).toBe(2);
    expect(tiffPages(tiffOf(1, 'MM'))).toBe(1);
    expect(tiffPages(tiffOf(6, 'MM'))).toBe(6);
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const result = await upload(tx, c.caseFileId, tiffOf(3), 'explanation.tif');
      expect(result.pageCount).toBe(3);
      expect(await pageCountOf(tx, result.versionId)).toBe(3);
    });
  });

  it('gives a damaged TIFF no count, rather than a wrong "1 page"', async () => {
    const two = tiffOf(2);
    // Cut off in the middle of its second page's directory.
    expect(await countPages(two.subarray(0, two.length - 6), 'image/tiff')).toBeNull();
    // A directory that points back at itself.
    const looping = tiffOf(1);
    looping.writeUInt32LE(8, 8 + 2 + 12);
    expect(await countPages(looping, 'image/tiff')).toBeNull();
    // A first directory past the end of the file, and a header that is not a TIFF's.
    const outside = tiffOf(1);
    outside.writeUInt32LE(9999, 4);
    expect(await countPages(outside, 'image/tiff')).toBeNull();
    expect(await countPages(Buffer.from('II*'), 'image/tiff')).toBeNull();
    expect(await countPages(Buffer.concat([Buffer.from('XX'), tiffOf(1).subarray(2)]), 'image/tiff')).toBeNull();
  });

  it('knows nothing of a type it was not built for', async () => {
    expect(await countPages(Buffer.from('plain text'), 'text/plain')).toBeNull();
    expect(await countPages(await pdfOf(1), 'application/pdf')).toBe(1);
  });
});

describe('the one-off count of papers filed before pages were counted (documents:count-pages)', () => {
  it('counts nothing on a dry run, then counts what it can with --confirm, and leaves the rest', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const c = await newCase(tx);
      const pdf = await upload(tx, c.caseFileId, await pdfOf(3), 'old-explanation.pdf');
      const photo = await upload(tx, c.caseFileId, PNG, 'old-photo.png');
      const damaged = await upload(tx, c.caseFileId, PDF, 'old-damaged.pdf');
      // As they were before migration 0023.
      await tx.execute(sql`
        UPDATE document_version SET page_count = NULL
        WHERE id IN (${pdf.versionId}::uuid, ${photo.versionId}::uuid)`);

      const dry = await backfillPageCounts(tx, ctx, storage, { confirm: false });
      expect(dry.applied).toBe(false);
      expect(dry.counted).toBeGreaterThanOrEqual(2);
      expect(dry.uncounted).toBeGreaterThanOrEqual(1);
      expect(await pageCountOf(tx, pdf.versionId)).toBeNull();
      expect(await pageCountOf(tx, photo.versionId)).toBeNull();

      const done = await backfillPageCounts(tx, ctx, storage, { confirm: true });
      expect(done).toMatchObject({ applied: true, counted: dry.counted, uncounted: dry.uncounted });
      expect(await pageCountOf(tx, pdf.versionId)).toBe(3);
      expect(await pageCountOf(tx, photo.versionId)).toBe(1);
      expect(await pageCountOf(tx, damaged.versionId)).toBeNull();

      // Run again: only the ones it could not count are looked at, and nothing changes.
      const again = await backfillPageCounts(tx, ctx, storage, { confirm: true });
      expect(again.counted).toBe(0);
      expect(again.total).toBe(again.uncounted);
    });
  });

  it('says what it did, or would, in counts only', () => {
    expect(parseArgs([])).toEqual({ confirm: false });
    expect(parseArgs(['--', '--confirm'])).toEqual({ confirm: true });
    expect(() => parseArgs(['--confrim'])).toThrow(/Unknown option --confrim/);
    const out = { total: 5, counted: 4, uncounted: 1, applied: false };
    expect(describeOutcome(out, false).join(' ')).toMatch(/^Would count the pages of 4 of 5 paper\(s\)[\s\S]*Nothing was changed\. Run again with --confirm/);
    expect(describeOutcome({ ...out, applied: true }, true)[0]).toBe('Counted the pages of 4 of 5 paper(s) that had no count.');
    expect(describeOutcome({ total: 0, counted: 0, uncounted: 0, applied: false }, false)).toEqual([
      'Every paper on file already has its pages counted. Nothing to do.',
    ]);
  });
});

describe('a paper on an ethics notice', () => {
  // The register of ethics notices has no cases. Its proof - a screenshot of the
  // advertisement - hangs off the notice itself.
  const ethics = new EthicsService();

  async function newNotice(tx: Tx, dentistName: string) {
    return ethics.open(
      tx,
      ctx,
      {
        foundOn: '2026-12-01',
        source: 'council_noticed',
        dentistName,
        violations: [{ code: 'advert_rebates' }],
        whatWasFound: 'An invented advertisement.',
        asksToStop: true,
        asksForExplanation: false,
      },
      new Date('2026-12-03T06:00:00Z'),
    );
  }

  async function stage(bytes: Buffer) {
    const ticket = await documents.requestUpload('image/png');
    await storage.write(ticket.storageKey, bytes);
    return ticket.storageKey;
  }

  it('is filed on the notice as evidence, and listed on its page', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const { ethicsNoticeId } = await newNotice(tx, 'Dr. Evidence Dentist');
      const done = await documents.commit(tx, ctx, {
        ethicsNoticeId,
        storageKey: await stage(PNG),
        title: 'Screenshot of the advertisement',
        originalFilename: 'advert.png',
      });

      const row = await tx.execute<{ case_file_id: string | null; ethics_notice_id: string; document_class: string }>(sql`
        SELECT case_file_id, ethics_notice_id, document_class::text FROM document WHERE id = ${done.documentId}::uuid
      `);
      expect(row.rows[0]).toEqual({
        case_file_id: null,
        ethics_notice_id: ethicsNoticeId,
        document_class: 'violation_evidence',
      });

      const file = await ethics.get(tx, ctx, ethicsNoticeId);
      expect(file!.documents).toHaveLength(1);
      expect(file!.documents[0]).toMatchObject({
        id: done.documentId,
        title: 'Screenshot of the advertisement',
        document_class: 'violation_evidence',
        original_filename: 'advert.png',
        mime_type: 'image/png',
        status: 'stored',
      });

      // And it opens like any other document, with the link logged.
      const link = await documents.downloadUrl(tx, ctx, { documentId: done.documentId });
      expect(link.filename).toBe('advert.png');
    });
  });

  it('can still be added after the notice has gone: a reply, a postal receipt', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const { ethicsNoticeId } = await newNotice(tx, 'Dr. Receipt Dentist');
      await ethics.recordSent(
        tx,
        ctx,
        { ethicsNoticeId, sentOn: '2026-12-02', sentBy: 'registered_post_ad' },
        new Date('2026-12-03T06:00:00Z'),
      );
      const done = await documents.commit(tx, ctx, {
        ethicsNoticeId,
        storageKey: await stage(PDF),
        title: 'Postal receipt',
        originalFilename: 'receipt.pdf',
        documentClass: 'service_proof',
      });
      expect((await ethics.get(tx, ctx, ethicsNoticeId))!.documents.map((d) => d.id)).toEqual([done.documentId]);
    });
  });

  it('is refused on a cancelled notice, on no notice, and on a case and a notice at once', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const { ethicsNoticeId } = await newNotice(tx, 'Dr. Cancelled Dentist');
      await ethics.cancel(tx, ctx, { ethicsNoticeId, reason: 'Entered twice' });
      const args = { title: 'x', originalFilename: 'x.png' };

      await expect(
        documents.commit(tx, ctx, { ethicsNoticeId, storageKey: await stage(PNG), ...args }),
      ).rejects.toThrow(/was cancelled/);
      await expect(
        documents.commit(tx, ctx, { ethicsNoticeId: crypto.randomUUID(), storageKey: await stage(PNG), ...args }),
      ).rejects.toThrow(/not in the register/);

      const { caseFileId } = await newCase(tx);
      await expect(
        documents.commit(tx, ctx, { caseFileId, ethicsNoticeId, storageKey: await stage(PNG), ...args }),
      ).rejects.toThrow(/exactly one/);
      await expect(documents.commit(tx, ctx, { storageKey: await stage(PNG), ...args })).rejects.toThrow(/exactly one/);
    });
  });

  it('keeps a new version of a paper on the notice it belongs to', async () => {
    await withCouncil({ councilId, userId: officerId }, async (tx) => {
      const a = await newNotice(tx, 'Dr. Version Dentist A');
      const b = await newNotice(tx, 'Dr. Version Dentist B');
      const first = await documents.commit(tx, ctx, {
        ethicsNoticeId: a.ethicsNoticeId,
        storageKey: await stage(PNG),
        title: 'Screenshot',
        originalFilename: 'one.png',
      });
      // A second version, on the right notice.
      await documents.commit(tx, ctx, {
        ethicsNoticeId: a.ethicsNoticeId,
        documentId: first.documentId,
        storageKey: await stage(JPEG),
        title: 'Screenshot',
        originalFilename: 'two.jpg',
      });
      expect((await ethics.get(tx, ctx, a.ethicsNoticeId))!.documents[0]!.original_filename).toBe('two.jpg');
      // Not on another notice's document.
      await expect(
        documents.commit(tx, ctx, {
          ethicsNoticeId: b.ethicsNoticeId,
          documentId: first.documentId,
          storageKey: await stage(PNG),
          title: 'Screenshot',
          originalFilename: 'three.png',
        }),
      ).rejects.toThrow(/not on this notice/);
    });
  });
});
