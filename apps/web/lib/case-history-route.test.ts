import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toErrorResponse } from '@ksdc/core';

/**
 * The Case history route (GET /v1/cases/[id]/history): what it reads from the address and
 * hands to @ksdc/core's generateCaseHistory. The handler is called with withAuth() reduced
 * to the handler itself; the sign-in and the officer-only gate are routes.test.ts's and
 * officer-only.test.ts's, and what the generation writes is case-history-print.db.test.ts's.
 */

const generate = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ reference: 7 })));

vi.mock('@/lib/route', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./route')>()),
  withAuth: (handler: unknown) => handler,
}));

vi.mock('@ksdc/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ksdc/core')>()),
  generateCaseHistory: generate,
}));

type Handler = (c: Record<string, unknown>) => Promise<unknown>;
const CASE = '0b6c3f6e-2222-4222-8222-222222222222';

async function handler(): Promise<Handler> {
  return ((await import('../app/v1/cases/[id]/history/route')) as unknown as { GET: Handler }).GET;
}

async function call(query: string, id = CASE): Promise<{ status: number; message?: string }> {
  const GET = await handler();
  try {
    await GET({
      req: new NextRequest(`http://localhost/v1/cases/${id}/history${query}`),
      params: { id },
      tx: {},
      ctx: { councilId: 'c', userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } },
    });
    return { status: 200 };
  } catch (err) {
    const res = toErrorResponse(err);
    return { status: res.status, message: (res.body as { message?: string }).message };
  }
}

beforeEach(() => {
  generate.mockClear();
});

describe('the Case history route', () => {
  it('gives the office copy with nothing ticked when the address says nothing', async () => {
    expect((await call('')).status).toBe(200);
    expect(generate.mock.calls[0]!.slice(2)).toEqual([CASE, { copy: 'office', complaint: false, letters: false }]);
  });

  it('passes the tick boxes through as they are', async () => {
    await call('?copy=office&complaint=1&letters=1');
    expect(generate.mock.calls[0]![3]).toEqual({ copy: 'office', complaint: true, letters: true });
    await call('?copy=office&complaint=0');
    expect(generate.mock.calls[1]![3]).toEqual({ copy: 'office', complaint: false, letters: false });
  });

  it('passes a committee copy\'s ticks on too, so the refusal is the generation\'s, in its words', async () => {
    await call('?copy=committee&complaint=1');
    expect(generate.mock.calls[0]![3]).toEqual({ copy: 'committee', complaint: true, letters: false });
  });

  it('refuses what it does not understand in plain words, before anything is generated', async () => {
    expect(await call('?copy=everyone')).toEqual({ status: 400, message: 'Choose the office copy or the committee copy.' });
    expect((await call('?complaint=yes')).message).toMatch(/^The choice for the complaint was not understood/);
    expect(await call('', 'not-a-case')).toEqual({ status: 400, message: 'That is not a case in this register.' });
    expect(generate).not.toHaveBeenCalled();
  });
});
