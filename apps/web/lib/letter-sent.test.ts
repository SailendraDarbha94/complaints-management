import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { letterSentInput } from './letter-sent';

/**
 * "I have sent this": POST /v1/letters/[id]/sent, from the composer.
 *
 * It now asks "How do you know?" as well as the day, and passes the answer through
 * markSent() to the step the letter moves, so a letter confirmed late from the dispatch
 * book prints † in the case history like any other step typed in from the book. Its body
 * is checked first, with every refusal in words.
 *
 * The route is called through the real withAuth(), with the sign-in and the services
 * replaced, as case-event.test.ts does: markSent records what reached it.
 */

const LETTER_ID = '0b6c3f6e-3333-4333-8333-333333333333';
const RESPONDENT_ID = '0b6c3f6e-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({ sent: [] as unknown[] }));

vi.mock('./auth-adapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./auth-adapter')>()),
  identityFromRequest: async () => ({
    councilId: '0b6c3f6e-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: '0b6c3f6e-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    role: 'officer',
    sessionId: 'session',
    email: 'officer@ksdc.in',
    name: 'The Officer',
  }),
}));

vi.mock('@ksdc/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ksdc/core')>();
  return {
    ...actual,
    getServices: async () => ({
      correspondence: {
        markSent: async (_tx: unknown, _ctx: unknown, args: unknown) => {
          state.sent.push(args);
          return { transitioned: 'ISSUE_RESPONDENT_NOTICE' };
        },
      },
    }),
    inCouncilScope: async (
      _identity: unknown,
      _requestId: unknown,
      fn: (tx: unknown, ctx: unknown) => Promise<unknown>,
    ) =>
      fn(
        {},
        {
          councilId: '0b6c3f6e-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          userId: 'u',
          config: { calendar: { timezone: 'Asia/Kolkata' } },
        },
      ),
  };
});

const { POST } = await import('@/app/v1/letters/[id]/sent/route');

function todayInKolkata(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offsetDays * 86_400_000));
}

async function post(body: unknown) {
  const req = new NextRequest(`http://localhost/v1/letters/${LETTER_ID}/sent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const res = await POST(req, { params: Promise.resolve({ id: LETTER_ID }) });
  return { status: res.status, body: (await res.json()) as { message?: string } };
}

beforeEach(() => {
  state.sent = [];
});

describe('"I have sent this"', () => {
  it('passes how the officer knows the date through to markSent', async () => {
    const { status } = await post({
      sentAt: '2026-03-02',
      serviceMode: 'registered_post_ad',
      dateSource: 'from_physical_register',
      caseRespondentId: RESPONDENT_ID,
    });
    expect(status).toBe(200);
    expect(state.sent).toHaveLength(1);
    const args = state.sent[0] as { sentAt: Date; dateSource: string; serviceMode: string; correspondenceId: string };
    expect(args).toMatchObject({
      correspondenceId: LETTER_ID,
      dateSource: 'from_physical_register',
      serviceMode: 'registered_post_ad',
      caseRespondentId: RESPONDENT_ID,
    });
    // A bare day is midday in Bengaluru, as the notice form reads it.
    expect(args.sentAt.toISOString()).toBe('2026-03-02T06:00:00.000Z');
  });

  it('takes a letter sent today in the Council calendar, with no answer meaning "as it happened"', async () => {
    const { status } = await post({ sentAt: todayInKolkata(), serviceMode: 'email' });
    expect(status).toBe(200);
    expect((state.sent[0] as { dateSource?: string }).dateSource).toBeUndefined();
  });

  it.each([
    ['no date', { serviceMode: 'email' }, /Give the date the letter went out/],
    ['a date that is not one', { sentAt: 'last week', serviceMode: 'email' }, /not a date/],
    ['a date that has not come yet', { sentAt: todayInKolkata(2), serviceMode: 'email' }, /not come yet/],
    ['the empty choice the composer starts on', { sentAt: '2026-03-02', serviceMode: '' }, /Say how the letter went/],
    ['an answer that is not one of the three', { sentAt: '2026-03-02', serviceMode: 'email', dateSource: 'hearsay' }, /Say how you know the date/],
    ['a field the composer does not send', { sentAt: '2026-03-02', serviceMode: 'email', sentOn: '2026-03-02' }, /field this form does not send/],
  ])('refuses %s, in words, before markSent sees it', async (_name, body, message) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(message);
    expect(res.body.message).not.toMatch(/Invalid|Expected|Required|sentAt/);
    expect(state.sent).toHaveLength(0);
  });
});

describe('letterSentInput', () => {
  const now = new Date('2026-10-16T03:30:00Z'); // 9am in Bengaluru

  it('takes today though 06:00 UTC today is still ahead of the clock, and refuses tomorrow', () => {
    expect(letterSentInput({ sentAt: '2026-10-16', serviceMode: 'email' }, '2026-10-16', now).sentAt.toISOString()).toBe(
      '2026-10-16T06:00:00.000Z',
    );
    expect(() => letterSentInput({ sentAt: '2026-10-17', serviceMode: 'email' }, '2026-10-16', now)).toThrow(/not come yet/);
  });
});
