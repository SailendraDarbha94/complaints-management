import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNavCounts } from './nav-counts';
import { OFFICER_ONLY_MESSAGE } from './route';

/**
 * The sidebar's counts route (GET /v1/nav-counts), called through the real withAuth() with
 * only the sign-in, the services and the transaction replaced, and @ksdc/core's navCounts
 * itself left real. What the numbers are is nav-counts.db.test.ts's; this holds the route:
 * signed in or 401, the officer's alone, the queue and the counts read for the same council
 * day, and an answer in the shape the website draws from (lib/nav-counts.ts).
 */

const TODAY = '2026-12-03';
const COUNCIL = '0b6c3f6e-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const state = vi.hoisted(() => ({ role: null as string | null, scopes: 0 }));

const QUEUE = {
  summary: {
    today: '2026-12-03',
    total: 20,
    needsDecision: 3,
    overdue: 9,
    dueToday: 1,
    thisWeek: 4,
    snoozed: 3,
    snoozedOverdue: 1,
  },
  byUrgency: [],
  byWaitingOn: [],
};

const tx = {
  execute: vi.fn(async (..._args: unknown[]) => ({
    rows: [{ cases: 4, archive: 31, inward_mail: 2, rti: 3, rti_late: 1, ethics: 2 }],
  })),
};
const ctx = { councilId: COUNCIL, userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } };
const services = {
  tokens: {},
  followups: { today: vi.fn((..._args: unknown[]) => TODAY) },
  queue: { today: vi.fn(async (..._args: unknown[]) => QUEUE) },
};

// Signed in as `state.role`, or, with none, the real sign-in check on a request carrying
// no session at all.
vi.mock('./auth-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./auth-adapter')>();
  return {
    ...actual,
    identityFromRequest: async (req: NextRequest, s: never) =>
      state.role
        ? {
            councilId: '0b6c3f6e-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            userId: '0b6c3f6e-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            role: state.role,
            sessionId: 'session',
            email: 'officer@ksdc.in',
            name: 'Dr. Asha Rao',
          }
        : actual.identityFromRequest(req, s),
  };
});

vi.mock('@ksdc/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ksdc/core')>()),
  getServices: async () => services,
  inCouncilScope: async (_identity: unknown, _requestId: unknown, fn: (tx: unknown, ctx: unknown) => unknown) => {
    state.scopes++;
    return fn(tx, ctx);
  },
}));

let GET: (typeof import('../app/v1/nav-counts/route'))['GET'];

// Loaded once, before the tests and on its own clock: the first import pulls in the route
// and all of @ksdc/core, which on a busy machine can take longer than a test's 5 seconds.
beforeAll(async () => {
  ({ GET } = await import('../app/v1/nav-counts/route'));
}, 60_000);

async function call(): Promise<{ status: number; body: unknown }> {
  const res = await GET(new NextRequest('http://localhost/v1/nav-counts'), { params: Promise.resolve({}) });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  state.role = null;
  state.scopes = 0;
  tx.execute.mockClear();
  services.followups.today.mockClear();
  services.queue.today.mockClear();
  vi.stubEnv('AUTH_DRIVER', 'council');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /v1/nav-counts', () => {
  it('answers 401 to a request with no session, before anything is read', async () => {
    const { status, body } = await call();
    expect(status).toBe(401);
    expect(body).toMatchObject({ message: 'Not signed in.' });
    expect(state.scopes).toBe(0);
    expect(services.queue.today).not.toHaveBeenCalled();
    expect(tx.execute).not.toHaveBeenCalled();
  });

  it.each(['committee_member', 'auditor'])('refuses a %s with 403, before anything is read', async (role) => {
    state.role = role;
    const { status, body } = await call();
    expect(status).toBe(403);
    expect(body).toMatchObject({ message: OFFICER_ONLY_MESSAGE });
    expect(state.scopes).toBe(0);
    expect(tx.execute).not.toHaveBeenCalled();
  });

  it('gives the officer the counts, in the shape the sidebar draws from', async () => {
    state.role = 'officer';
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toEqual({
      cases: 4,
      inwardMail: 2,
      rti: 3,
      rtiLate: 1,
      ethics: 2,
      archive: 31,
      followUps: 13, // needs a decision 3 + overdue 9 + due today 1
      followUpsOverdue: 9,
    });
    expect(isNavCounts(body)).toBe(true);
    // One query, in the one council scope.
    expect(state.scopes).toBe(1);
    expect(tx.execute).toHaveBeenCalledTimes(1);
  });

  it('reads the queue for the council’s own day, the day the counts are read for', async () => {
    state.role = 'officer';
    await call();
    expect(services.followups.today).toHaveBeenCalledWith(ctx.config);
    expect(services.queue.today).toHaveBeenCalledWith(tx, ctx, TODAY);
  });
});
