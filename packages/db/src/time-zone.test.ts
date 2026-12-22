import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { COUNCIL_TIME_ZONE, createDb, withCouncil, type Db } from './client.js';

/**
 * Days are read in India's time zone, whatever zone the database itself runs in.
 *
 * Supabase runs in UTC; the test database takes this machine's zone, which is India's. So
 * this connects with its session set to UTC on purpose - the production case - and checks
 * that a council-scoped query still turns a late-night moment into India's day.
 */

const councilId = '33333333-3333-4333-8333-333333333333';
let db: Db;
let close: () => Promise<void>;

beforeAll(() => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set('options', '-c TimeZone=UTC');
  ({ db, close } = createDb({ connectionString: url.toString(), max: 1 }));
});

afterAll(async () => {
  await close();
});

describe('the time zone a council-scoped query reads days in', () => {
  it('is UTC on this connection outside a council scope, as on Supabase', async () => {
    const r = await db.execute<{ tz: string }>(sql`select current_setting('TimeZone') as tz`);
    expect(r.rows[0]!.tz).toBe('UTC');
  });

  it("is India's inside one, so an email at 01:30 in Bengaluru is received that day", async () => {
    // 20:00 UTC on 4 December is 01:30 on 5 December in India.
    const r = await withCouncil(
      { councilId },
      (tx) =>
        tx.execute<{ tz: string; day: string; as_date: string }>(sql`
          select current_setting('TimeZone') as tz,
                 to_char('2026-12-04T20:00:00Z'::timestamptz, 'YYYY-MM-DD') as day,
                 ('2026-12-04T20:00:00Z'::timestamptz)::date::text as as_date
        `),
      db,
    );
    expect(r.rows[0]).toEqual({ tz: COUNCIL_TIME_ZONE, day: '2026-12-05', as_date: '2026-12-05' });
  });

  it('does not leak past the transaction into the pooled connection', async () => {
    await withCouncil({ councilId }, (tx) => tx.execute(sql`select 1`), db);
    const r = await db.execute<{ tz: string }>(sql`select current_setting('TimeZone') as tz`);
    expect(r.rows[0]!.tz).toBe('UTC');
  });
});
