import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Dashboard route (GET /v1/dashboard): what it hands to @ksdc/core's dashboard(). The
 * handler is called with withAuth() reduced to the handler itself; the sign-in and the
 * officer-only gate are routes.test.ts's and officer-only.test.ts's, and what the numbers
 * are is dashboard.db.test.ts's.
 *
 * What this defends: the day the counts are read for is the day the queue was read for,
 * so the follow-up tiles and the "needs attention" list can never be a day apart from the
 * rest of the page; the queue the dashboard is built from is the one Follow-ups shows; and
 * the reminder job's health ships with the numbers, as it does with the queue.
 */

const TODAY = '2026-12-03';
const QUEUE = { summary: { today: TODAY, overdue: 2 }, byUrgency: [], byWaitingOn: [] };
const TICKER = { lastSuccessAt: '2026-12-03T01:32:00.000Z', stale: false, hoursSince: 3.5 };
const NUMBERS = {
  today: TODAY,
  yearStart: '2026-04-01',
  tiles: { openCases: 4 },
  byStage: [],
  byMonth: [],
  needsAttention: { total: 0, items: [] },
};

const dashboard = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({}) as unknown));

vi.mock('@/lib/route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route')>()),
  withAuth: (handler: unknown) => handler,
}));

vi.mock('@ksdc/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ksdc/core')>()),
  dashboard,
}));

type Handler = (c: Record<string, unknown>) => Promise<unknown>;

const tx = { tag: 'the transaction' };
const ctx = { councilId: 'c', userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } };
const services = {
  followups: { today: vi.fn((..._args: unknown[]) => TODAY) },
  queue: {
    today: vi.fn(async (..._args: unknown[]) => QUEUE),
    tickerHealth: vi.fn(async (..._args: unknown[]) => TICKER),
  },
};

let GET: Handler;

// Loaded once, before the tests and on its own clock: the first import pulls in the route
// and all of @ksdc/core, which on a busy machine took longer than a test's 5 seconds and
// failed the first test for its time, not for anything it checks.
beforeAll(async () => {
  ({ GET } = (await import('../app/v1/dashboard/route')) as unknown as { GET: Handler });
}, 60_000);

async function call(): Promise<unknown> {
  return GET({ tx, ctx, services });
}

beforeEach(() => {
  dashboard.mockReset();
  dashboard.mockResolvedValue(NUMBERS);
  services.followups.today.mockClear();
  services.queue.today.mockClear();
  services.queue.tickerHealth.mockClear();
});

describe('the Dashboard route', () => {
  it('reads the queue and the numbers for the same council day', async () => {
    await call();
    expect(services.followups.today).toHaveBeenCalledWith(ctx.config);
    expect(services.queue.today).toHaveBeenCalledWith(tx, ctx, TODAY);
    expect(dashboard).toHaveBeenCalledTimes(1);
    const [dTx, dCtx, dToday] = dashboard.mock.calls[0]!;
    expect(dTx).toBe(tx);
    expect(dCtx).toBe(ctx);
    expect(dToday).toBe(TODAY);
  });

  it('builds the dashboard from the very queue Follow-ups shows', async () => {
    await call();
    expect(dashboard.mock.calls[0]![3]).toBe(QUEUE);
  });

  it('sends the reminder job’s health with the numbers', async () => {
    const body = await call();
    expect(services.queue.tickerHealth).toHaveBeenCalledWith(tx);
    expect(body).toEqual({ ...NUMBERS, ticker: TICKER });
  });
});
