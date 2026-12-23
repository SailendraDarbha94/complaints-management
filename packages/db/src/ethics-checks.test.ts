import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { ETHICS_EMAIL_SOURCES, ETHICS_MEDIA, ETHICS_OUTCOMES, ETHICS_SOURCES } from '@ksdc/contracts';
import { createDb, type Db } from './client.js';

/**
 * The ethics register's lists are text columns with CHECK constraints (migration 0027),
 * not enum types, so nothing but this test holds each CHECK to the list the application
 * offers. A value the form offers and the database refuses is a 500 on the officer's
 * screen; a value the database allows and nothing offers is a row no screen can describe.
 */

let db: Db;
let close: () => Promise<void>;

beforeAll(() => {
  ({ db, close } = createDb({ connectionString: process.env.TEST_DATABASE_URL!, max: 1 }));
});

afterAll(async () => {
  await close();
});

async function allowed(constraint: string): Promise<string[]> {
  const r = await db.execute<{ def: string }>(sql`
    SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${constraint}
  `);
  const def = r.rows[0]?.def;
  if (!def) throw new Error(`constraint ${constraint} not found`);
  return [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!).sort();
}

describe('the ethics register CHECK lists', () => {
  it.each([
    ['ethics_notice_source_ck', ETHICS_SOURCES],
    ['ethics_notice_email_source_ck', ETHICS_EMAIL_SOURCES],
    ['ethics_notice_medium_ck', ETHICS_MEDIA],
    ['ethics_notice_outcome_ck', ETHICS_OUTCOMES],
  ] as const)('%s allows exactly what the application offers', async (constraint, tuple) => {
    expect(await allowed(constraint)).toEqual([...tuple].sort());
  });

  it('keeps the register away from the phone app and from deletion', async () => {
    const grants = await db.execute<{ grantee: string; privilege_type: string }>(sql`
      SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND table_name = 'ethics_notice'
        AND grantee IN ('app_rw', 'anon', 'authenticated')
    `);
    const byRole = (role: string) =>
      grants.rows.filter((g) => g.grantee === role).map((g) => g.privilege_type).sort();
    expect(byRole('app_rw')).toEqual(['INSERT', 'SELECT', 'UPDATE']);
    expect(byRole('anon')).toEqual([]);
    expect(byRole('authenticated')).toEqual([]);
  });

  it('lets a filed email belong to a case or to a notice, and to nothing else', async () => {
    const r = await db.execute<{ def: string }>(sql`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'mail_filed_needs_case'
    `);
    expect(r.rows[0]!.def).toContain('case_file_id IS NOT NULL');
    expect(r.rows[0]!.def).toContain('ethics_notice_id IS NOT NULL');
  });
});
