import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Inward mail and ethics notices, at the routes: a message is offered the notice it looks
 * like a reply to - unless it is a copy of a letter the Council itself sent. The notice
 * forwarded to the intake address, or sent with it in Cc, quotes the notice's number
 * because it IS the notice; filing it as "the reply" would record a reply the dentist
 * never sent. Called through the real withAuth(), with the sign-in, the services and the
 * transaction replaced.
 */

const COUNCIL = '0b6c3f6e-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MESSAGE = '11111111-1111-4111-8111-111111111111';
const NOTICE = '22222222-2222-4222-8222-222222222222';

const state = vi.hoisted(() => ({ role: 'officer' as string | null }));

const candidate = {
  ethicsNoticeId: NOTICE,
  noticeNo: 'KSDC/ETH/2026-27/0007',
  dentistName: 'Dr. Invented Dentist',
  sentOn: '2026-12-20',
  statusWords: 'Sent, no reply recorded',
  because: 'The subject quotes KSDC/ETH/2026-27/0007.',
};
const choice = { ethicsNoticeId: NOTICE, noticeNo: candidate.noticeNo, dentistName: candidate.dentistName, sentOn: candidate.sentOn };

const reply = { id: 'reply', subject: 'Re: [KSDC/ETH/2026-27/0007]', councilCopy: null };
const ownCopy = { id: 'copy', subject: 'Notice [KSDC/ETH/2026-27/0007]', councilCopy: { recipients: [{ email: 'd@example.test', name: null }] } };

const tx = {};
const ctx = { councilId: COUNCIL, userId: 'u', config: { calendar: { timezone: 'Asia/Kolkata' } } };
const services = {
  tokens: {},
  mail: {
    tray: vi.fn(async (..._a: unknown[]) => [reply, ownCopy]),
    get: vi.fn(async (..._a: unknown[]) => ({ message: reply as unknown, attachments: [], candidates: [] })),
    setAsideFromOtherSendersToday: vi.fn(async () => 0),
    isCouncilCopy: vi.fn(async (..._a: unknown[]) => false),
  },
  assistant: {
    status: vi.fn(() => ({ enabled: false, reason: 'Off', automatic: false })),
    latestFor: vi.fn(async () => new Map()),
  },
  ethicsMail: {
    hintsFor: vi.fn(async (_tx: unknown, _ctx: unknown, messages: Array<{ id: string }>) =>
      new Map(messages.map((m) => [m.id, { ethicsNoticeId: NOTICE, noticeNo: candidate.noticeNo, because: candidate.because }])),
    ),
    forMessage: vi.fn(async (..._a: unknown[]) => ({ candidates: [candidate], filedOn: null as unknown, sent: [choice] })),
    fileOnNotice: vi.fn(async (..._a: unknown[]) => ({ noticeNo: candidate.noticeNo, documentsFiled: 0, documentsHeld: 0 })),
  },
};

vi.mock('./auth-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./auth-adapter')>();
  return {
    ...actual,
    identityFromRequest: async (req: NextRequest, s: never) =>
      state.role
        ? { councilId: COUNCIL, userId: 'u', role: state.role, sessionId: 's', email: 'officer@ksdc.in', name: 'Dr. Asha Rao' }
        : actual.identityFromRequest(req, s),
  };
});

vi.mock('@ksdc/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ksdc/core')>()),
  getServices: async () => services,
  inCouncilScope: async (_identity: unknown, _requestId: unknown, fn: (tx: unknown, ctx: unknown) => unknown) => fn(tx, ctx),
}));

let tray: (typeof import('../app/v1/intake/route'))['GET'];
let one: (typeof import('../app/v1/intake/[id]/route'))['GET'];
let file: (typeof import('../app/v1/intake/[id]/file-notice/route'))['POST'];

// Loaded once, on their own clock: see nav-counts-route.test.ts.
beforeAll(async () => {
  ({ GET: tray } = await import('../app/v1/intake/route'));
  ({ GET: one } = await import('../app/v1/intake/[id]/route'));
  ({ POST: file } = await import('../app/v1/intake/[id]/file-notice/route'));
}, 60_000);

beforeEach(() => {
  state.role = 'officer';
  for (const group of [services.mail, services.ethicsMail]) {
    for (const fn of Object.values(group)) fn.mockClear();
  }
  services.mail.get.mockResolvedValue({ message: reply, attachments: [], candidates: [] });
  services.mail.isCouncilCopy.mockResolvedValue(false);
  vi.stubEnv('AUTH_DRIVER', 'council');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const json = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });

describe('GET /v1/intake', () => {
  it('marks a reply with its notice, and never a copy of the Council’s own letter', async () => {
    const { status, body } = await json(await tray(new NextRequest('http://localhost/v1/intake'), { params: Promise.resolve({}) }));
    expect(status).toBe(200);
    // Only the reply was asked about.
    expect(services.ethicsMail.hintsFor.mock.calls[0]![2]).toEqual([reply]);
    const messages = body.messages as Array<{ id: string; ethics_notice: unknown }>;
    expect(messages.find((m) => m.id === 'reply')!.ethics_notice).toMatchObject({ noticeNo: 'KSDC/ETH/2026-27/0007' });
    expect(messages.find((m) => m.id === 'copy')!.ethics_notice).toBeNull();
  });

  it('marks nothing on the filed tray: a filed message is already somewhere', async () => {
    const { body } = await json(await tray(new NextRequest('http://localhost/v1/intake?status=filed'), { params: Promise.resolve({}) }));
    expect(services.ethicsMail.hintsFor).not.toHaveBeenCalled();
    expect((body.messages as Array<{ ethics_notice: unknown }>).every((m) => m.ethics_notice === null)).toBe(true);
  });
});

describe('GET /v1/intake/[id]', () => {
  const get = () => one(new NextRequest(`http://localhost/v1/intake/${MESSAGE}`), { params: Promise.resolve({ id: MESSAGE }) });

  it('offers a reply its notice, and every sent notice to choose from', async () => {
    const { body } = await json(await get());
    expect(body.notices).toEqual({ candidates: [candidate], filedOn: null, sent: [choice] });
  });

  it('offers a copy of the Council’s own letter none', async () => {
    services.mail.get.mockResolvedValue({ message: ownCopy, attachments: [], candidates: [] });
    const { body } = await json(await get());
    expect(body.notices).toEqual({ candidates: [], filedOn: null, sent: [] });
  });
});

describe('POST /v1/intake/[id]/file-notice', () => {
  const post = (body: unknown, id = MESSAGE) =>
    file(new NextRequest(`http://localhost/v1/intake/${id}/file-notice`, { method: 'POST', body: JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    });

  it('files a reply under the notice the officer chose', async () => {
    const { status, body } = await json(await post({ ethicsNoticeId: NOTICE }));
    expect(status).toBe(200);
    expect(body).toMatchObject({ noticeNo: 'KSDC/ETH/2026-27/0007' });
    expect(services.ethicsMail.fileOnNotice.mock.calls[0]![2]).toEqual({ mailMessageId: MESSAGE, ethicsNoticeId: NOTICE });
  });

  it('refuses a copy of the Council’s own letter, in plain words, and files nothing', async () => {
    services.mail.isCouncilCopy.mockResolvedValue(true);
    const { status, body } = await json(await post({ ethicsNoticeId: NOTICE }));
    expect(status).toBe(400);
    expect(body.message).toBe(
      'This is a copy of a letter the Council itself sent, not a reply from the dentist, so it cannot be filed as the reply to a notice.',
    );
    expect(services.ethicsMail.fileOnNotice).not.toHaveBeenCalled();
  });

  it('refuses a cut-short address or a missing notice before anything is read', async () => {
    expect((await json(await post({ ethicsNoticeId: NOTICE }, 'abc'))).status).toBe(400);
    expect((await json(await post({}))).status).toBe(400);
    expect(services.mail.isCouncilCopy).not.toHaveBeenCalled();
  });

  it('is the officer’s alone', async () => {
    state.role = 'committee_member';
    expect((await json(await post({ ethicsNoticeId: NOTICE }))).status).toBe(403);
    expect(services.ethicsMail.fileOnNotice).not.toHaveBeenCalled();
  });
});
