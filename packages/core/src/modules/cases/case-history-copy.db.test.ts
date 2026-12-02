import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { closeDb, createDb, initDb, withCouncil, type Db, type Tx } from '@ksdc/db';
import { KSDC_CONFIG, type CouncilConfig } from '@ksdc/config';
import { CASE_HISTORY_SERIES, HISTORY_FORMAT, caseHistorySchema } from '@ksdc/contracts';
import { FollowupService, type EngineContext } from '../followups/followup.service.js';
import { CaseIntakeService } from './case-intake.service.js';
import { CaseLifecycleService } from './case-lifecycle.service.js';
import { RespondentService } from './respondent.service.js';
import { generateCaseHistory } from './case-history-print.js';
import { dayOf } from './case-history.js';
import {
  CaseHistoryCopyService,
  COPY_MESSAGES,
  HISTORY_ISSUED_ACTION,
  HISTORY_REOPENED_ACTION,
  canonicalJson,
  fingerprintOf,
  fiscalYearOfDay,
  formatCopyNumber,
} from './case-history-copy.service.js';
import { seedCouncilAndOfficer } from '../../test-support/fixtures.js';

/**
 * Numbered, frozen copies of the Case history (step 4 of docs/case-history-plan.md),
 * against a real database: the fingerprint, the table that cannot be changed by anyone,
 * the number series, "changes since this copy", per-member copies and replacements.
 * Invented names throughout.
 */

const councilId = 'c4251111-1111-4111-8111-111111111111';
const otherCouncil = 'c4251999-9999-4999-8999-999999999999';
const officer = 'c4252222-2222-4222-8222-222222222222';
const otherOfficer = 'c4252888-8888-4888-8888-888888888888';

const followups = new FollowupService();
const lifecycle = new CaseLifecycleService(followups);
const intake = new CaseIntakeService(followups);
const respondents = new RespondentService();
const copies = new CaseHistoryCopyService();

const config: CouncilConfig = { ...KSDC_CONFIG, intakeSenders: [] };
const ctx: EngineContext = { councilId, userId: officer, config };
const otherCtx: EngineContext = { councilId: otherCouncil, userId: otherOfficer, config };

let superDb: Db;
let closeSuper: () => Promise<void>;

const today = dayOf(new Date().toISOString(), 'Asia/Kolkata');
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The committee, as the council's memberships say it is today. */
const MEMBERS = {
  current: { id: 'c4253333-3333-4333-8333-333333333301', name: 'Dr. Asha Rao' },
  second: { id: 'c4253333-3333-4333-8333-333333333302', name: 'Dr. Bharat Nayak' },
  ended: { id: 'c4253333-3333-4333-8333-333333333303', name: 'Dr. Term Ended' },
  endsToday: { id: 'c4253333-3333-4333-8333-333333333304', name: 'Dr. Ends Today' },
  notYet: { id: 'c4253333-3333-4333-8333-333333333305', name: 'Dr. Starts Tomorrow' },
  inactive: { id: 'c4253333-3333-4333-8333-333333333306', name: 'Dr. Account Closed' },
} as const;

beforeAll(async () => {
  initDb({ connectionString: process.env.TEST_DATABASE_URL });
  ({ db: superDb, close: closeSuper } = createDb({ connectionString: process.env.TEST_DATABASE_URL_SUPER! }));
  await withCouncil({ councilId }, async (tx) => {
    await seedCouncilAndOfficer(tx, { councilId, officerId: officer, code: 'CHCP' });
    const terms: Array<[keyof typeof MEMBERS, string, string | null, boolean]> = [
      ['current', shift(today, -400), null, true],
      ['second', shift(today, -30), shift(today, 300), true],
      ['ended', shift(today, -400), shift(today, -1), true],
      ['endsToday', shift(today, -400), today, true],
      ['notYet', shift(today, 1), null, true],
      ['inactive', shift(today, -400), null, false],
    ];
    for (const [key, startsOn, endsOn, active] of terms) {
      const m = MEMBERS[key];
      await tx.execute(sql`
        INSERT INTO app_user (id, email, full_name, is_active)
        VALUES (${m.id}::uuid, ${`${key.toLowerCase()}@chcp.test`}, ${m.name}, ${active})
        ON CONFLICT (id) DO NOTHING`);
      await tx.execute(sql`
        INSERT INTO council_membership (council_id, app_user_id, role, starts_on, ends_on)
        VALUES (${councilId}::uuid, ${m.id}::uuid, 'committee_member'::council_role,
                ${startsOn}::date, ${endsOn}::date)
        ON CONFLICT DO NOTHING`);
    }
  });
  await withCouncil({ councilId: otherCouncil }, (tx) =>
    seedCouncilAndOfficer(tx, { councilId: otherCouncil, officerId: otherOfficer, code: 'CHCQ' }),
  );
});

afterAll(async () => {
  await closeSuper();
  await closeDb();
});

const asOfficer = <T>(fn: (tx: Tx) => Promise<T>) => withCouncil({ councilId, userId: officer }, fn);

let n = 0;
async function aCase(tx: Tx): Promise<string> {
  const made = await intake.create(tx, ctx, {
    summary: `Crown came off within a week (${++n})`,
    receivedAt: new Date('2026-10-01T05:30:00Z'),
    complainant: { fullName: 'Smt. Kavitha Devi', mobile: '9845012345' },
  });
  return made.caseFileId;
}

async function copyRow(id: string) {
  const rows = await asOfficer((tx) =>
    tx.execute<{ copy_no: string; content_sha256: string; snapshot: unknown; chain_seq_before: string; recipient: string; recipient_user_id: string | null }>(sql`
      SELECT copy_no, content_sha256, snapshot, chain_seq_before, recipient, recipient_user_id
      FROM case_history_copy WHERE id = ${id}::uuid`),
  );
  return rows.rows[0]!;
}

const serialOf = (copyNo: string) => Number(copyNo.split('/').at(-1));

// ─── The fingerprint ─────────────────────────────────────────────────────────

describe('the fingerprint', () => {
  it('is the same for the same contents, whatever order their keys came in', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 'x', c: null }], e: undefined })).toBe('{"a":[{"c":null,"d":"x"}],"b":1}');
    expect(fingerprintOf({ a: 1, b: 'ಕ' })).toBe(fingerprintOf({ b: 'ಕ', a: 1 }));
    expect(fingerprintOf({ a: 1 })).not.toBe(fingerprintOf({ a: 2 }));
    expect(fingerprintOf({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is the same for two copies of the same record, and is what the stored copy gives', async () => {
    const caseFileId = await asOfficer(aCase);
    const first = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'The Registrar, RGUHS' }));
    // A print in between changes nothing the copy says.
    await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'committee' }));
    const second = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'office_record', recipient: 'The office file' }));
    const [a, b] = [await copyRow(first.id), await copyRow(second.id)];
    expect(a.content_sha256).toBe(b.content_sha256);
    // Read back from the database (jsonb reorders keys), it still gives its fingerprint.
    expect(fingerprintOf(a.snapshot)).toBe(a.content_sha256);
    expect(a.copy_no).not.toBe(b.copy_no);

    // And a change to the record gives a different one.
    await asOfficer((tx) => respondents.add(tx, ctx, { caseFileId, fullName: 'Dr. P. Shetty', registrationNo: `KA-CH-${randomUUID().slice(0, 6)}` }));
    const third = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'office_record', recipient: 'The office file' }));
    expect((await copyRow(third.id)).content_sha256).not.toBe(a.content_sha256);
  });

  it('keeps the projected copy, wording and all, in the current format', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    const opened = await asOfficer((tx) => copies.open(tx, ctx, issued.id));
    expect(opened.formatVersion).toBe(HISTORY_FORMAT);
    // Read back, it is still a history this version can lay out (the copy page checks so).
    expect(caseHistorySchema.safeParse(opened.snapshot).success).toBe(true);
    expect(opened.snapshot.copy).toBe('committee');
    expect(opened.snapshot.summary.length).toBeGreaterThan(0);
    // The committee copy's allow-list was applied before freezing: no phone number in it.
    expect(JSON.stringify(opened.snapshot)).not.toContain('9845012345');
    const office = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    expect(JSON.stringify((await copyRow(office.id)).snapshot)).toContain('9845012345');
  });
});

// ─── Never changed, never removed ────────────────────────────────────────────

describe('an issued copy cannot be changed or removed', () => {
  it('by the application, which has no grant to', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    await expect(
      asOfficer((tx) => tx.execute(sql`UPDATE case_history_copy SET recipient = 'Someone else' WHERE id = ${issued.id}::uuid`)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asOfficer((tx) => tx.execute(sql`DELETE FROM case_history_copy WHERE id = ${issued.id}::uuid`)),
    ).rejects.toThrow(/permission denied/);
    const grants = await asOfficer((tx) =>
      tx.execute<{ sel: boolean; ins: boolean; upd: boolean; del: boolean; trunc: boolean }>(sql`
        SELECT has_table_privilege('app_rw', 'public.case_history_copy', 'SELECT') AS sel,
               has_table_privilege('app_rw', 'public.case_history_copy', 'INSERT') AS ins,
               has_table_privilege('app_rw', 'public.case_history_copy', 'UPDATE') AS upd,
               has_table_privilege('app_rw', 'public.case_history_copy', 'DELETE') AS del,
               has_table_privilege('app_rw', 'public.case_history_copy', 'TRUNCATE') AS trunc`),
    );
    expect(grants.rows[0]).toEqual({ sel: true, ins: true, upd: false, del: false, trunc: false });
  });

  it('by the owner or a superuser either: the trigger refuses everyone', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    await expect(superDb.execute(sql`UPDATE case_history_copy SET recipient = 'Someone else' WHERE id = ${issued.id}::uuid`)).rejects.toThrow(
      /append-only \(attempted UPDATE\)/,
    );
    await expect(superDb.execute(sql`DELETE FROM case_history_copy WHERE id = ${issued.id}::uuid`)).rejects.toThrow(
      /append-only \(attempted DELETE\)/,
    );
    await expect(superDb.execute(sql`TRUNCATE case_history_copy`)).rejects.toThrow(/append-only \(attempted TRUNCATE\)/);
    expect((await copyRow(issued.id)).recipient).toBe('The office file');
  });

  it('is kept from the phone app, and from another council', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    const phone = await superDb.execute<{ anon: boolean; member: boolean }>(sql`
      SELECT has_table_privilege('anon', 'public.case_history_copy', 'SELECT') AS anon,
             has_table_privilege('authenticated', 'public.case_history_copy', 'SELECT') AS member`);
    expect(phone.rows[0]).toEqual({ anon: false, member: false });
    // Row-level security: the other council sees no such copy, and cannot open it.
    await withCouncil({ councilId: otherCouncil, userId: otherOfficer }, async (tx) => {
      const seen = await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM case_history_copy`);
      expect(seen.rows[0]!.n).toBe(0);
      await expect(copies.open(tx, otherCtx, issued.id)).rejects.toThrow(COPY_MESSAGES.notFound);
    });
    // And the row trigger audits it: the issued copy is in the trail, whole.
    const audited = await asOfficer((tx) =>
      tx.execute<{ after: { content_sha256: string } }>(sql`
        SELECT after FROM audit.events WHERE council_id = ${councilId}::uuid
          AND action = 'case_history_copy.insert' AND entity_id = ${issued.id}::uuid`),
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0]!.after.content_sha256).toBe((await copyRow(issued.id)).content_sha256);
  });

  it('says what it replaces and why, both or neither, in the table itself', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    const row = await copyRow(issued.id);
    const insert = (replaces: string | null, reason: string | null) =>
      asOfficer((tx) =>
        tx.execute(sql`
          INSERT INTO case_history_copy (council_id, case_file_id, copy_no, copy, purpose, recipient,
            snapshot, content_sha256, format_version, chain_seq_before, replaces_copy_id, replacement_reason)
          VALUES (${councilId}::uuid, ${caseFileId}::uuid, ${`HAND/${randomUUID()}`}, 'office', 'office_record', 'x',
            '{}'::jsonb, ${row.content_sha256}, 1, 0, ${replaces}::uuid, ${reason})`),
      );
    await expect(insert(issued.id, null)).rejects.toThrow(/case_history_copy_replacement_ck/);
    await expect(insert(null, 'A reason with no copy')).rejects.toThrow(/case_history_copy_replacement_ck/);
  });
});

// ─── The number series ───────────────────────────────────────────────────────

describe('the number series', () => {
  it('runs without gaps, KSDC/CH/2026-27/0001 style, each number recorded in number_allocation', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = [];
    for (let i = 0; i < 3; i++) {
      issued.push(await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: `File ${i}` })));
    }
    const fy = fiscalYearOfDay(today);
    for (const c of issued) expect(c.copyNo).toMatch(new RegExp(`^CHCP/CH/${fy}/\\d{4}$`));
    const serials = issued.map((c) => serialOf(c.copyNo));
    expect(serials).toEqual([serials[0], serials[0]! + 1, serials[0]! + 2]);

    // A refused copy takes no number: the next one follows on.
    await asOfficer((tx) => lifecycle.cancel(tx, ctx, { caseFileId, reason: 'Opened twice by mistake' }));
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipient: 'Dr. Asha Rao' })),
    ).rejects.toThrow('A committee copy cannot be made of a cancelled case');
    const after = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'File after' }));
    expect(serialOf(after.copyNo)).toBe(serials[2]! + 1);

    const allocations = await asOfficer((tx) =>
      tx.execute<{ value: number; formatted: string; case_file_id: string | null; allocated_by: string | null; fiscal_year: string }>(sql`
        SELECT value, formatted, case_file_id, allocated_by, fiscal_year FROM number_allocation
        WHERE council_id = ${councilId}::uuid AND series = ${CASE_HISTORY_SERIES}
        ORDER BY value`),
    );
    // Every number this council ever issued is there, with none missing.
    const values = allocations.rows.map((r) => r.value);
    expect(values).toEqual(values.map((_, i) => values[0]! + i));
    for (const c of [...issued, after]) {
      const a = allocations.rows.find((r) => r.formatted === c.copyNo);
      expect(a, c.copyNo).toBeDefined();
      expect(a).toMatchObject({ case_file_id: null, allocated_by: officer, fiscal_year: fy });
    }
    expect(formatCopyNumber('ksdc', '2026-27', 1)).toBe('KSDC/CH/2026-27/0001');
    expect(fiscalYearOfDay('2027-03-31')).toBe('2026-27');
    expect(fiscalYearOfDay('2027-04-01')).toBe('2027-28');
  });
});

// ─── Opening a copy again ────────────────────────────────────────────────────

describe('opening a copy again', () => {
  it('says it is intact, and logs the opening, attributed', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'The Registrar, RGUHS', question: '  Whether the crown was fitted with due care.  ' }));
    const opened = await asOfficer((tx) => copies.open(tx, ctx, issued.id));
    expect(opened).toMatchObject({ intact: true, changesSince: 0, copyNo: issued.copyNo, recipient: 'The Registrar, RGUHS', purpose: 'outside', copy: 'committee', issuedOn: today, issuedBy: 'Test Officer', reference: issued.reference });
    expect(opened.question).toBe('Whether the crown was fitted with due care.');

    const events = await asOfficer((tx) =>
      tx.execute<{ action: string; actor_user_id: string; case_file_id: string; after: Record<string, unknown>; metadata: { unattributed: boolean } }>(sql`
        SELECT action, actor_user_id, case_file_id, after, metadata FROM audit.events
        WHERE council_id = ${councilId}::uuid AND entity_id = ${issued.id}::uuid
          AND action IN (${HISTORY_ISSUED_ACTION}, ${HISTORY_REOPENED_ACTION})
        ORDER BY seq`),
    );
    expect(events.rows.map((e) => e.action)).toEqual([HISTORY_ISSUED_ACTION, HISTORY_REOPENED_ACTION]);
    for (const e of events.rows) {
      expect(e.actor_user_id).toBe(officer);
      expect(e.metadata.unattributed).toBe(false);
      expect(e.case_file_id).toBe(caseFileId);
      // Who it went to and why, and which state of the record, in the hashed part.
      expect(e.after).toMatchObject({ copyNo: issued.copyNo, purpose: 'outside', recipient: 'The Registrar, RGUHS', sha256: opened.contentSha256 });
    }
    expect(events.rows[1]!.after).toMatchObject({ intact: true, changesSince: 0 });
  });

  it('says it is not intact when what is stored has been altered behind the register\'s back', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    // Only a superuser switching triggers off can do this; the register cannot stop it, but
    // it can see it.
    await superDb.transaction(async (t) => {
      await t.execute(sql`SET LOCAL session_replication_role = replica`);
      await t.execute(sql`
        UPDATE case_history_copy
        SET snapshot = jsonb_set(snapshot, '{header,summary}', '"Something else entirely"')
        WHERE id = ${issued.id}::uuid`);
    });
    const opened = await asOfficer((tx) => copies.open(tx, ctx, issued.id));
    expect(opened.intact).toBe(false);
    expect(opened.snapshot.header.summary).toBe('Something else entirely');
  });

  it('says it is not intact when the contents and the stored fingerprint were rewritten to agree', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    const original = (await copyRow(issued.id)).content_sha256;
    const altered = { ...((await copyRow(issued.id)).snapshot as Record<string, unknown>) };
    altered.header = { ...(altered.header as Record<string, unknown>), summary: 'Something else entirely' };
    // The row now agrees with itself: its contents give its stored fingerprint.
    await superDb.transaction(async (t) => {
      await t.execute(sql`SET LOCAL session_replication_role = replica`);
      await t.execute(sql`
        UPDATE case_history_copy
        SET snapshot = ${canonicalJson(altered)}::jsonb, content_sha256 = ${fingerprintOf(altered)}
        WHERE id = ${issued.id}::uuid`);
    });
    const row = await copyRow(issued.id);
    expect(fingerprintOf(row.snapshot)).toBe(row.content_sha256);
    expect(row.content_sha256).not.toBe(original);
    // But not with what the chain recorded when it was issued.
    expect((await asOfficer((tx) => copies.open(tx, ctx, issued.id))).intact).toBe(false);
  });

  it('says it is not intact when what prints beside the contents, or decides where it is listed, was altered', async () => {
    const caseFileId = await asOfficer(aCase);
    const otherCase = await asOfficer(aCase);
    const reason = 'The first went to the wrong address';
    const withQuestion = { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI', question: 'Whether the crown was fitted with due care.' } as const;
    /** Issue a copy (a replacement, if asked), alter its row with triggers off, reopen it. */
    const alter = async (set: (ids: { other: string }) => ReturnType<typeof sql>, opts: { replacement?: boolean; question?: boolean } = {}) => {
      const base = opts.question === false ? { ...withQuestion, question: null } : withQuestion;
      const first = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, base));
      const issued = opts.replacement
        ? await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { ...base, replacesCopyId: first.id, replacementReason: reason }))
        : first;
      const other = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, base));
      expect((await asOfficer((tx) => copies.open(tx, ctx, issued.id))).intact).toBe(true);
      await superDb.transaction(async (t) => {
        await t.execute(sql`SET LOCAL session_replication_role = replica`);
        await t.execute(sql`UPDATE case_history_copy SET ${set({ other: other.id })} WHERE id = ${issued.id}::uuid`);
      });
      return (await asOfficer((tx) => copies.open(tx, ctx, issued.id))).intact;
    };
    expect(await alter(() => sql`question = 'Whether the dentist should be struck off.'`)).toBe(false);
    expect(await alter(() => sql`recipient = 'Someone else'`)).toBe(false);
    expect(await alter(() => sql`issued_by_name = 'Someone else'`)).toBe(false);
    expect(await alter(() => sql`purpose = 'office_record'`)).toBe(false);
    // "Replaces copy ...: <reason>" in the heading, and which copy it points to.
    expect(await alter(() => sql`replacement_reason = 'Something else entirely'`, { replacement: true })).toBe(false);
    expect(await alter(({ other }) => sql`replaces_copy_id = ${other}::uuid`, { replacement: true })).toBe(false);
    // "Issued on <date>" in the heading.
    expect(await alter(() => sql`issued_at = issued_at - interval '30 days'`)).toBe(false);
    // Whether the appendices' headings print, and which copy it says it is.
    expect(await alter(() => sql`options = '{"complaint": true, "letters": true}'::jsonb`)).toBe(false);
    expect(await alter(() => sql`copy = 'office'`, { question: false })).toBe(false);
    // Which case lists it (and accepts it under ?case=), "changes since", and its layout.
    expect(await alter(() => sql`case_file_id = ${otherCase}::uuid`)).toBe(false);
    expect(await alter(() => sql`chain_seq_before = 0`)).toBe(false);
    expect(await alter(() => sql`format_version = format_version + 1`)).toBe(false);
  });

  it("keeps the issuer's name as it was issued, whatever the account is called later", async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    const named = await superDb.execute<{ full_name: string }>(sql`SELECT full_name FROM app_user WHERE id = ${officer}::uuid`);
    const was = named.rows[0]!.full_name;
    await superDb.execute(sql`UPDATE app_user SET full_name = 'Dr. Renamed Officer' WHERE id = ${officer}::uuid`);
    try {
      const opened = await asOfficer((tx) => copies.open(tx, ctx, issued.id));
      expect(opened.issuedBy).toBe(was);
      expect(opened.intact).toBe(true);
      expect((await asOfficer((tx) => copies.list(tx, ctx, caseFileId)))[0]!.issuedBy).toBe(was);
    } finally {
      await superDb.execute(sql`UPDATE app_user SET full_name = ${was} WHERE id = ${officer}::uuid`);
    }
  });

  it('refuses, before logging anything, a copy opened under another case', async () => {
    const caseFileId = await asOfficer(aCase);
    const otherCase = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    await expect(asOfficer((tx) => copies.open(tx, ctx, issued.id, otherCase))).rejects.toThrow(COPY_MESSAGES.notInCase);
    const reopened = () =>
      asOfficer((tx) =>
        tx.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM audit.events
          WHERE council_id = ${councilId}::uuid AND action = ${HISTORY_REOPENED_ACTION} AND entity_id = ${issued.id}::uuid`),
      );
    expect((await reopened()).rows[0]!.n).toBe(0);
    // Under its own case it opens, and that opening is logged.
    expect((await asOfficer((tx) => copies.open(tx, ctx, issued.id, caseFileId))).copyNo).toBe(issued.copyNo);
    expect((await reopened()).rows[0]!.n).toBe(1);
  });

  it('counts no change for a write that lands while the copy is being issued: it waits, and is in the copy', async () => {
    const caseFileId = await asOfficer(aCase);
    // Another writer on the council - one that does not lock the case row, as a reminder's
    // snooze or a respondent added does not - is part-way through when the copy is asked for.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let appended!: (seq: number) => void;
    const appendedSeq = new Promise<number>((r) => (appended = r));
    const writer = asOfficer(async (tx) => {
      const r = await tx.execute<{ seq: string }>(sql`
        SELECT audit.append(${councilId}::uuid, 'CONCURRENT_WRITE', 'case_file', ${caseFileId}::uuid,
                            ${caseFileId}::uuid, NULL, '{}'::jsonb, NULL) AS seq`);
      appended(Number(r.rows[0]!.seq));
      await held;
    });
    const seq = await appendedSeq;
    const issuing = asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    await new Promise((r) => setTimeout(r, 300));
    release();
    await writer;
    const issued = await issuing;
    // The copy's place in the chain is after the write, so the write is not "since" it.
    expect(Number((await copyRow(issued.id)).chain_seq_before)).toBeGreaterThanOrEqual(seq);
    expect((await asOfficer((tx) => copies.open(tx, ctx, issued.id))).changesSince).toBe(0);
  });

  it('counts a later step on the case, but not a later print or another issued copy', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'office', complaint: true }));
    await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    await asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id] }));
    await asOfficer((tx) => copies.open(tx, ctx, issued.id));
    expect((await asOfficer((tx) => copies.open(tx, ctx, issued.id))).changesSince).toBe(0);

    await asOfficer((tx) => respondents.add(tx, ctx, { caseFileId, fullName: 'Dr. Later Named', registrationNo: `KA-L-${randomUUID().slice(0, 6)}` }));
    const later = await asOfficer((tx) => copies.open(tx, ctx, issued.id));
    expect(later.changesSince).toBeGreaterThan(0);
    // Still intact: the copy is what it was, and the record has moved on from it.
    expect(later.intact).toBe(true);
  });

  it('on a committee copy, leaves out the reminders\' own comings and goings; the office copy counts them', async () => {
    const caseFileId = await asOfficer(aCase);
    const committee = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    const office = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));

    // A snooze, and the nightly run escalating what is overdue a month from now.
    await asOfficer(async (tx) => {
      const live = await followups.liveForCase(tx, ctx, caseFileId);
      expect(live.length).toBeGreaterThan(0);
      await followups.snooze(tx, ctx, { followUpId: live[0]!.id, until: live[0]!.dueOn });
    });
    await asOfficer((tx) => followups.tick(tx, ctx, new Date(Date.now() + 120 * 86_400_000)));
    const reminderEvents = await asOfficer((tx) =>
      tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM audit.events
        WHERE council_id = ${councilId}::uuid AND case_file_id = ${caseFileId}::uuid AND entity_table = 'follow_up'
          AND seq > (SELECT chain_seq_before FROM case_history_copy WHERE id = ${office.id}::uuid)`),
    );
    expect(reminderEvents.rows[0]!.n).toBeGreaterThan(0);

    expect((await asOfficer((tx) => copies.open(tx, ctx, committee.id))).changesSince).toBe(0);
    expect((await asOfficer((tx) => copies.open(tx, ctx, office.id))).changesSince).toBe(reminderEvents.rows[0]!.n);
  });

  it('counts a change to a person’s contact details on the copies that print them, whichever case it was made from', async () => {
    // One person, the complainant on case B and named as a respondent on case A. The office
    // copy of B prints their phone; no copy prints a respondent's contact details, and a
    // committee copy prints nobody's.
    const caseB = await asOfficer(aCase);
    const caseA = await asOfficer(aCase);
    const { caseRespondentId } = await asOfficer(async (tx) => {
      const p = await tx.execute<{ party_id: string }>(sql`
        SELECT party_id FROM case_party WHERE case_file_id = ${caseB}::uuid AND role = 'complainant'`);
      return respondents.add(tx, ctx, { caseFileId: caseA, partyId: p.rows[0]!.party_id });
    });
    const issue = (caseFileId: string, copy: 'office' | 'committee', drawnAt?: number) =>
      asOfficer((tx) =>
        copies.issue(tx, ctx, caseFileId, {
          copy,
          purpose: copy === 'office' ? 'office_record' : 'outside',
          recipient: copy === 'office' ? 'The office file' : 'Expert, GDCRI',
          drawnAt,
        }),
      );
    const officeB = await issue(caseB, 'office');
    const committeeB = await issue(caseB, 'committee');
    const officeA = await issue(caseA, 'office');
    const committeeA = await issue(caseA, 'committee');
    const drawnOfficeB = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseB, { copy: 'office' }));
    const drawnCommitteeA = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseA, { copy: 'committee' }));

    // The phone is corrected from case A.
    await asOfficer((tx) =>
      respondents.updateContact(tx, ctx, { caseFileId: caseA, caseRespondentId, mobile: '98450 22222', email: null, addressLines: [] }),
    );
    const printed = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseB, { copy: 'office' }));
    expect(printed.history.parties.find((p) => p.role === 'complainant')?.mobile).toBe('98450 22222');

    // B's office copy printed the old number: the record has moved on from it.
    expect((await asOfficer((tx) => copies.open(tx, ctx, officeB.id))).changesSince).toBe(1);
    // Nothing the other copies print has changed.
    expect((await asOfficer((tx) => copies.open(tx, ctx, committeeB.id))).changesSince).toBe(0);
    expect((await asOfficer((tx) => copies.open(tx, ctx, officeA.id))).changesSince).toBe(0);
    expect((await asOfficer((tx) => copies.open(tx, ctx, committeeA.id))).changesSince).toBe(0);

    // A page of B's office copy drawn before the change is no longer the record; a
    // committee copy of A drawn before it still is.
    await expect(issue(caseB, 'office', drawnOfficeB.reference)).rejects.toThrow(COPY_MESSAGES.changedSinceDrawn);
    await expect(issue(caseA, 'committee', drawnCommitteeA.reference)).resolves.toMatchObject({ recipient: 'Expert, GDCRI' });
  });

  it('answers in plain words for a copy that is not there', async () => {
    await expect(asOfficer((tx) => copies.open(tx, ctx, randomUUID()))).rejects.toThrow('That issued copy is not in this register.');
  });
});

// ─── One copy per committee member ───────────────────────────────────────────

describe('one numbered copy per committee member', () => {
  it('offers only current members with active accounts', async () => {
    const offered = await asOfficer((tx) => copies.members(tx, ctx));
    expect(offered).toEqual([
      { userId: MEMBERS.current.id, name: MEMBERS.current.name },
      { userId: MEMBERS.second.id, name: MEMBERS.second.name },
    ]);
    // Not the officer, and nobody from another council.
    const elsewhere = await withCouncil({ councilId: otherCouncil, userId: otherOfficer }, (tx) => copies.members(tx, otherCtx));
    expect(elsewhere).toEqual([]);
  });

  it('gives each member ticked a number of their own and their name on it, from one record', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) =>
      copies.issueForMembers(tx, ctx, caseFileId, {
        memberIds: [MEMBERS.second.id, MEMBERS.current.id, MEMBERS.second.id],
        question: 'Whether the crown was fitted with due care.',
      }),
    );
    // One each, in the order the form lists them, numbers running down the list.
    expect(issued.map((c) => c.recipient)).toEqual([MEMBERS.current.name, MEMBERS.second.name]);
    expect(serialOf(issued[1]!.copyNo)).toBe(serialOf(issued[0]!.copyNo) + 1);
    const rows = await Promise.all(issued.map((c) => copyRow(c.id)));
    expect(rows.map((r) => r.recipient_user_id)).toEqual([MEMBERS.current.id, MEMBERS.second.id]);
    expect(rows[0]!.content_sha256).toBe(rows[1]!.content_sha256);
    expect(rows[0]!.chain_seq_before).toBe(rows[1]!.chain_seq_before);

    const listed = await asOfficer((tx) => copies.list(tx, ctx, caseFileId));
    expect(listed.map((c) => [c.copyNo, c.copy, c.purpose, c.recipient])).toEqual(
      issued.map((c) => [c.copyNo, 'committee', 'committee', c.recipient]),
    );
  });

  it('refuses a member whose term has ended or not begun, or whose account is closed', async () => {
    const caseFileId = await asOfficer(aCase);
    for (const m of [MEMBERS.ended, MEMBERS.endsToday, MEMBERS.notYet, MEMBERS.inactive]) {
      await expect(
        asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id, m.id] })),
        m.name,
      ).rejects.toThrow(COPY_MESSAGES.memberNotCurrent);
      await expect(
        asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: m.id })),
        m.name,
      ).rejects.toThrow(COPY_MESSAGES.memberNotCurrent);
    }
    await expect(asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [] }))).rejects.toThrow(COPY_MESSAGES.noMembers);
    // Nothing was issued by any of the refusals.
    expect(await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).toEqual([]);
  });

  it('issues an ordinary copy, with the name typed, to a member who has no account', async () => {
    const caseFileId = await asOfficer(aCase);
    const issued = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipient: 'Dr. No Account' }));
    expect((await copyRow(issued.id))).toMatchObject({ recipient: 'Dr. No Account', recipient_user_id: null });
  });

  it('refuses a committee copy of a cancelled case, and writes nothing', async () => {
    const caseFileId = await asOfficer(aCase);
    await asOfficer((tx) => lifecycle.cancel(tx, ctx, { caseFileId, reason: 'Opened twice by mistake' }));
    const head = () => asOfficer((tx) => tx.execute<{ seq: string }>(sql`SELECT max(seq) AS seq FROM audit.events WHERE council_id = ${councilId}::uuid`));
    const before = (await head()).rows[0]!.seq;
    await expect(asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id] }))).rejects.toThrow(
      'A committee copy cannot be made of a cancelled case: it was opened in error and was never before the committee.',
    );
    expect((await head()).rows[0]!.seq).toBe(before);
  });
});

// ─── The copy the officer read ───────────────────────────────────────────────

describe('a copy issued from the page is the copy the officer read', () => {
  it('is refused when something has been recorded on the case since the page was drawn', async () => {
    const caseFileId = await asOfficer(aCase);
    const drawn = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'committee' }));
    // Another print, or another issued copy, changes nothing the copy says.
    await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'office' }));
    await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI', drawnAt: drawn.reference }));
    await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI', drawnAt: drawn.reference }));

    // A step is recorded in another tab; the page still shows the copy from before it.
    await asOfficer((tx) => respondents.add(tx, ctx, { caseFileId, fullName: 'Dr. Later Named', registrationNo: `KA-D-${randomUUID().slice(0, 6)}` }));
    const listedBefore = (await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).length;
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI', drawnAt: drawn.reference })),
    ).rejects.toThrow(COPY_MESSAGES.changedSinceDrawn);
    await expect(
      asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id], drawnAt: drawn.reference })),
    ).rejects.toThrow(COPY_MESSAGES.changedSinceDrawn);
    expect(COPY_MESSAGES.changedSinceDrawn).toBe('The case has changed since this page was opened. Reload it and read the copy again before issuing.');
    expect((await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).length).toBe(listedBefore);

    // Reloaded and read again, it goes.
    const again = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'committee' }));
    const issued = await asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id], drawnAt: again.reference }));
    expect(issued).toHaveLength(1);
  });

  it('is refused when the page drew another copy, other ticks, or another case', async () => {
    const caseFileId = await asOfficer(aCase);
    const otherCase = await asOfficer(aCase);
    const committee = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'committee' }));
    const office = await asOfficer((tx) => generateCaseHistory(tx, ctx, caseFileId, { copy: 'office' }));
    const elsewhere = await asOfficer((tx) => generateCaseHistory(tx, ctx, otherCase, { copy: 'office' }));
    const issueOffice = (drawnAt: number, complaint = false) =>
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The case file', complaint, drawnAt }));
    await expect(issueOffice(committee.reference)).rejects.toThrow(COPY_MESSAGES.drawnElsewhere);
    await expect(issueOffice(office.reference, true)).rejects.toThrow(COPY_MESSAGES.drawnElsewhere);
    await expect(issueOffice(elsewhere.reference)).rejects.toThrow(COPY_MESSAGES.drawnElsewhere);
    await expect(issueOffice(10_000_000_000)).rejects.toThrow(COPY_MESSAGES.drawnElsewhere);
    await expect(issueOffice(office.reference)).resolves.toMatchObject({ recipient: 'The case file' });
  });
});

// ─── Who, why and what it replaces ───────────────────────────────────────────

describe('a copy is issued to someone, for something', () => {
  it('refuses, in plain words, a copy for nobody, a member\'s copy of the office copy, and a question on the office copy', async () => {
    const caseFileId = await asOfficer(aCase);
    const refusals: Array<[Parameters<CaseHistoryCopyService['issue']>[3], string]> = [
      [{ copy: 'office', purpose: 'office_record', recipient: '   ' }, COPY_MESSAGES.recipient],
      [{ copy: 'office', purpose: 'office_record', recipient: 'x'.repeat(201) }, COPY_MESSAGES.recipientTooLong],
      [{ copy: 'office', purpose: 'committee', recipient: 'Dr. Asha Rao' }, COPY_MESSAGES.memberCopyIsCommittee],
      [{ copy: 'office', purpose: 'committee', recipientUserId: MEMBERS.current.id }, COPY_MESSAGES.memberCopyIsCommittee],
      [{ copy: 'committee', purpose: 'outside', recipientUserId: MEMBERS.current.id }, COPY_MESSAGES.memberCopyIsCommittee],
      [{ copy: 'office', purpose: 'office_record', recipient: 'File', question: 'Whether...' }, COPY_MESSAGES.questionOfficeCopy],
      [{ copy: 'committee', purpose: 'outside', recipient: 'File', question: 'q'.repeat(601) }, COPY_MESSAGES.questionTooLong],
      [{ copy: 'committee', purpose: 'outside', recipient: 'File', complaint: true }, 'The complaint and the letters can be printed on the office copy only'],
    ];
    for (const [input, message] of refusals) {
      await expect(asOfficer((tx) => copies.issue(tx, ctx, caseFileId, input)), message).rejects.toThrow(message);
    }
    expect(await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).toEqual([]);
  });

  it('replaces an earlier copy only with a reason, once, and only a copy of the same case', async () => {
    const caseFileId = await asOfficer(aCase);
    const otherCase = await asOfficer(aCase);
    const first = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id }));
    const elsewhere = await asOfficer((tx) => copies.issue(tx, ctx, otherCase, { copy: 'office', purpose: 'office_record', recipient: 'File' }));

    const replace = (replacesCopyId: string | null, replacementReason: string | null) =>
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id, replacesCopyId, replacementReason }));
    await expect(replace(first.id, '  ')).rejects.toThrow(COPY_MESSAGES.copyWithoutReason);
    await expect(replace(null, 'The first had the wrong question')).rejects.toThrow(COPY_MESSAGES.reasonWithoutCopy);
    await expect(replace(elsewhere.id, 'Wrong case')).rejects.toThrow(COPY_MESSAGES.replacesOtherCase);
    await expect(replace(first.id, 'r'.repeat(1001))).rejects.toThrow(COPY_MESSAGES.reasonTooLong);

    const second = await replace(first.id, 'The first had the wrong question');
    await expect(replace(first.id, 'Again')).rejects.toThrow(`Copy ${first.copyNo} has already been replaced by copy ${second.copyNo}. Replace ${second.copyNo} instead.`);

    const listed = await asOfficer((tx) => copies.list(tx, ctx, caseFileId));
    expect(listed.find((c) => c.id === first.id)).toMatchObject({ replacedByCopyNo: second.copyNo, replacesCopyNo: null });
    expect(listed.find((c) => c.id === second.id)).toMatchObject({
      replacesCopyNo: first.copyNo,
      replacementReason: 'The first had the wrong question',
      replacedByCopyNo: null,
      recipient: MEMBERS.current.name,
    });
  });

  it('sends the office copy outside only when the officer has ticked that it should', async () => {
    const caseFileId = await asOfficer(aCase);
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'outside', recipient: 'Dr. S. Kumar, expert' })),
    ).rejects.toThrow(COPY_MESSAGES.outsideOfficeCopy);
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'outside', recipient: 'Dr. S. Kumar, expert', outsideOfficeCopyConfirmed: false })),
    ).rejects.toThrow(COPY_MESSAGES.outsideOfficeCopy);
    expect(await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).toEqual([]);

    // The committee copy needs no tick; the office copy, ticked, goes, and the chain says so.
    const committee = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Dr. S. Kumar, expert' }));
    const office = await asOfficer((tx) =>
      copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'outside', recipient: 'Dr. S. Kumar, expert', outsideOfficeCopyConfirmed: true }),
    );
    const recorded = await asOfficer((tx) =>
      tx.execute<{ entity_id: string; confirmed: boolean }>(sql`
        SELECT entity_id, (after ->> 'outsideOfficeCopyConfirmed')::boolean AS confirmed FROM audit.events
        WHERE council_id = ${councilId}::uuid AND action = ${HISTORY_ISSUED_ACTION}
          AND entity_id IN (${committee.id}::uuid, ${office.id}::uuid)`),
    );
    expect(Object.fromEntries(recorded.rows.map((r) => [r.entity_id, r.confirmed]))).toEqual({ [committee.id]: false, [office.id]: true });
  });

  it('never replaces a copy with one for another purpose, with more in it, or to another name', async () => {
    const caseFileId = await asOfficer(aCase);
    const reason = 'The first had the wrong question';
    const file = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The case file' }));
    const expert = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    const noAccount = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipient: 'Dr. No Account' }));
    const replace = (old: { id: string }, input: Omit<Parameters<CaseHistoryCopyService['issue']>[3], 'replacesCopyId' | 'replacementReason'>) =>
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { ...input, replacesCopyId: old.id, replacementReason: reason }));
    const asNew = 'A copy for someone else, or for anything else, is issued as a new copy, not as a replacement.';

    // (a) The office file's copy, with no appendix, is not replaced by the office copy with
    // the complaint and the letters, sent outside to someone else...
    await expect(
      replace(file, { copy: 'office', purpose: 'outside', recipient: 'Advocate R. Rao', complaint: true, letters: true, outsideOfficeCopyConfirmed: true }),
    ).rejects.toThrow(`Copy ${file.copyNo} was issued "For the office's own file", so its replacement must be issued for that too. ${asNew}`);
    // ...nor, for the same file, by one with an appendix it did not have...
    await expect(replace(file, { copy: 'office', purpose: 'office_record', recipient: 'The case file', complaint: true, letters: true })).rejects.toThrow(
      `Copy ${file.copyNo} did not carry the complaint and the letters in full, so its replacement may not carry them either.`,
    );
    await expect(replace(file, { copy: 'office', purpose: 'office_record', recipient: 'The case file', letters: true })).rejects.toThrow(
      `Copy ${file.copyNo} did not carry the letters in full`,
    );
    // ...nor by a copy to another name.
    await expect(replace(file, { copy: 'office', purpose: 'office_record', recipient: 'Advocate R. Rao' })).rejects.toThrow(
      `Copy ${file.copyNo} was issued to The case file, so its replacement must be issued to The case file too, with the name typed as before. ${asNew}`,
    );
    // (b) A copy to a typed name is not replaced by a copy to someone else.
    await expect(replace(expert, { copy: 'committee', purpose: 'outside', recipient: 'Dr. Somebody Else' })).rejects.toThrow(
      `Copy ${expert.copyNo} was issued to Expert, GDCRI, so its replacement must be issued to Expert, GDCRI too`,
    );
    // (c) Nor by a member's own copy: of the office file's copy, or of a member who had no account.
    await expect(replace(file, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id })).rejects.toThrow(
      `Copy ${file.copyNo} was issued "For the office's own file"`,
    );
    await expect(replace(noAccount, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id })).rejects.toThrow(
      `Copy ${noAccount.copyNo} was issued to Dr. No Account, so its replacement must be issued to Dr. No Account too`,
    );
    expect((await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).every((c) => c.replacedByCopyNo === null)).toBe(true);

    // The same name typed a little differently is the same person: a corrected copy goes.
    const corrected = await replace(expert, { copy: 'committee', purpose: 'outside', recipient: '  expert  GDCRI. ' });
    const sameFile = await replace(file, { copy: 'office', purpose: 'office_record', recipient: 'The Case File' });
    const listed = await asOfficer((tx) => copies.list(tx, ctx, caseFileId));
    expect(listed.find((c) => c.id === expert.id)!.replacedByCopyNo).toBe(corrected.copyNo);
    expect(listed.find((c) => c.id === file.id)!.replacedByCopyNo).toBe(sameFile.copyNo);
    // And an office copy with the complaint is replaced by one that keeps it, and says so.
    const withComplaint = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The case file', complaint: true }));
    const kept = await replace(withComplaint, { copy: 'office', purpose: 'office_record', recipient: 'The case file', complaint: true });
    expect((await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).find((c) => c.id === kept.id)).toMatchObject({ complaint: true, letters: false });
  });

  it("replaces a member's own copy after their term has ended, to them, under the name it was issued to", async () => {
    const caseFileId = await asOfficer(aCase);
    const leaving = { id: 'c4253333-3333-4333-8333-333333333307', name: 'Dr. Leaving Soon' };
    await asOfficer(async (tx) => {
      await tx.execute(sql`
        INSERT INTO app_user (id, email, full_name, is_active)
        VALUES (${leaving.id}::uuid, 'leaving@chcp.test', ${leaving.name}, true)
        ON CONFLICT (id) DO NOTHING`);
      await tx.execute(sql`
        INSERT INTO council_membership (council_id, app_user_id, role, starts_on, ends_on)
        VALUES (${councilId}::uuid, ${leaving.id}::uuid, 'committee_member'::council_role, ${shift(today, -400)}::date, NULL)
        ON CONFLICT DO NOTHING`);
    });
    const [issued] = await asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [leaving.id] }));
    // The term ends, and the account is renamed.
    await superDb.execute(sql`
      UPDATE council_membership SET ends_on = ${today}::date
      WHERE council_id = ${councilId}::uuid AND app_user_id = ${leaving.id}::uuid`);
    await superDb.execute(sql`UPDATE app_user SET full_name = 'Dr. Renamed Since' WHERE id = ${leaving.id}::uuid`);
    expect((await asOfficer((tx) => copies.members(tx, ctx))).some((m) => m.userId === leaving.id)).toBe(false);

    // A fresh copy for them is refused: they are no longer a member.
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: leaving.id })),
    ).rejects.toThrow(COPY_MESSAGES.memberNotCurrent);
    // The replacement of the copy they were issued goes, to them, under the name it carried.
    const replacement = await asOfficer((tx) =>
      copies.issue(tx, ctx, caseFileId, {
        copy: 'committee',
        purpose: 'committee',
        recipientUserId: leaving.id,
        replacesCopyId: issued!.id,
        replacementReason: 'The first had the wrong question',
      }),
    );
    expect(replacement.recipient).toBe(leaving.name);
    expect(await copyRow(replacement.id)).toMatchObject({ recipient: leaving.name, recipient_user_id: leaving.id });
    expect((await asOfficer((tx) => copies.list(tx, ctx, caseFileId))).find((c) => c.id === issued!.id)!.replacedByCopyNo).toBe(replacement.copyNo);
    expect((await asOfficer((tx) => copies.open(tx, ctx, replacement.id))).intact).toBe(true);
    // Still only to them.
    await expect(
      asOfficer((tx) =>
        copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id, replacesCopyId: replacement.id, replacementReason: 'Again' }),
      ),
    ).rejects.toThrow(`Copy ${replacement.copyNo} was ${leaving.name}'s own copy`);
  });

  it('never replaces a copy with one that carries more, or goes to someone else', async () => {
    const caseFileId = await asOfficer(aCase);
    const committee = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'outside', recipient: 'Expert, GDCRI' }));
    const asha = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.current.id }));
    const office = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file' }));
    const reason = 'The first had the wrong question';

    // A committee copy is not replaced by the office copy, with every phone number in it.
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'The office file', replacesCopyId: committee.id, replacementReason: reason })),
    ).rejects.toThrow(`Copy ${committee.copyNo} was a committee copy, so its replacement must be a committee copy too.`);
    // A member's own copy is replaced only by a copy to the same member.
    const toAsha = `Copy ${asha.copyNo} was ${MEMBERS.current.name}'s own copy, so its replacement must be issued to ${MEMBERS.current.name}.`;
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipientUserId: MEMBERS.second.id, replacesCopyId: asha.id, replacementReason: reason })),
    ).rejects.toThrow(toAsha);
    await expect(
      asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'committee', recipient: 'Dr. Typed Name', replacesCopyId: asha.id, replacementReason: reason })),
    ).rejects.toThrow(toAsha);

    // An office copy may be replaced by the committee copy, which carries less.
    const replaced = await asOfficer((tx) =>
      copies.issue(tx, ctx, caseFileId, { copy: 'committee', purpose: 'office_record', recipient: 'The office file', replacesCopyId: office.id, replacementReason: reason }),
    );
    const listed = await asOfficer((tx) => copies.list(tx, ctx, caseFileId));
    expect(listed.find((c) => c.id === office.id)!.replacedByCopyNo).toBe(replaced.copyNo);
    expect(listed.find((c) => c.id === committee.id)!.replacedByCopyNo).toBeNull();
    expect(listed.find((c) => c.id === asha.id)!.replacedByCopyNo).toBeNull();
  });

  it('leaves the audit chain whole', async () => {
    const caseFileId = await asOfficer(aCase);
    const one = await asOfficer((tx) => copies.issue(tx, ctx, caseFileId, { copy: 'office', purpose: 'office_record', recipient: 'File', complaint: true, letters: true }));
    await asOfficer((tx) => copies.issueForMembers(tx, ctx, caseFileId, { memberIds: [MEMBERS.current.id, MEMBERS.second.id] }));
    await asOfficer((tx) => copies.open(tx, ctx, one.id));
    const broken = await asOfficer((tx) =>
      tx.execute<{ broken_seq: string; reason: string }>(sql`SELECT * FROM audit.verify_chain(${councilId}::uuid)`),
    );
    expect(broken.rows).toEqual([]);
  });
});
