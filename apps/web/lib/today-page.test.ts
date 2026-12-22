import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueGroup, QueueItem, TodayResponse } from '@/lib/api';

/**
 * Follow-ups (app/today/page.tsx; plan 1.4 and 3.9), rendered to markup with invented data:
 * the new title and header, the reminder line, the colours of the counts, the empty state,
 * and both error cards.
 */

const api = vi.hoisted(() => ({
  today: null as unknown,
  todayError: null as unknown,
  gateError: null as unknown,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _p, ...rest }: Record<string, unknown>) =>
    h('a', { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  useRouter: () => ({ replace() {}, push() {}, refresh() {} }),
}));
vi.mock('@/app/components/officer-only', () => ({
  officerOnly: async () => {
    if (api.gateError) throw api.gateError;
    return {
      session: { user: { name: 'Dr. Asha Rao', email: 'officer@ksdc.example' } },
      notice: null,
    };
  },
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  fetchToday: async () => {
    if (api.todayError) throw api.todayError;
    return api.today;
  },
}));

function item(n: number, over: Partial<QueueItem> = {}): QueueItem {
  return {
    followUpId: `f${n}`,
    stage: 'chase_respondent_reply',
    urgency: 'overdue',
    title: `Chase the reply ${n}`,
    detail: null,
    dueOn: '2026-11-30',
    daysOverdue: 3,
    snoozedUntil: null,
    escalationLevel: 0,
    waitingOnKind: 'respondent',
    caseFileId: `c${n}`,
    caseNumber: `KSDC/2026/00${10 + n}`,
    caseSummary: null,
    caseState: null,
    caseKind: null,
    caseHasEmail: false,
    emailSinceWaiting: null,
    caseQuietDays: null,
    partyName: null,
    partyMobile: null,
    isStatutory: false,
    rtiRequestId: null,
    rtiNo: null,
    rtiDueOn: null,
    ...over,
  };
}

const group = (key: string, label: string, items: QueueItem[], overdueCount = 0): QueueGroup => ({
  key,
  label,
  count: items.length,
  overdueCount,
  items,
});

function busy(over: Partial<TodayResponse> = {}): TodayResponse {
  const a = item(1);
  const b = item(2, { urgency: 'snoozed', snoozedUntil: '2026-12-10', isStatutory: true });
  return {
    summary: {
      today: '2026-12-03',
      total: 2,
      needsDecision: 0,
      overdue: 1,
      dueToday: 0,
      thisWeek: 0,
      snoozed: 1,
      snoozedOverdue: 1,
    },
    byUrgency: [group('overdue', 'Overdue', [a], 1), group('snoozed', 'Snoozed', [b], 1)],
    byWaitingOn: [group('respondent', 'Waiting on a dentist', [a], 1)],
    // 22:30 IST on 1 December
    ticker: { lastSuccessAt: '2026-12-01T17:00:00Z', stale: false, hoursSince: 25.5 },
    ...over,
  };
}

async function render(): Promise<string> {
  const Page = (await import('@/app/today/page')).default;
  return renderToStaticMarkup((await Page()) as ReactElement);
}

beforeEach(() => {
  api.today = busy();
  api.todayError = null;
  api.gateError = null;
});

describe('Follow-ups', () => {
  it('is titled Follow-ups, with the long date, and no masthead links or Log out of its own', async () => {
    const html = await render();
    expect(html).toContain('<h1>Follow-ups</h1>');
    expect(html).toContain('<p class="date">Thursday, 3 December 2026</p>');
    expect(html).not.toContain('<h1>Today</h1>');
    expect(html).not.toContain('Karnataka State Dental Council');
    expect(html).not.toContain('href="/intake"');
    expect(html).not.toContain('href="/register"');
    expect(html).not.toContain('Log out');
    expect(html).not.toContain('whoami');
  });

  it('says when the reminders last ran by the IST calendar day, not "today" regardless (3.9 item 1)', async () => {
    expect(await render()).toContain('<span>Last ran at 22:30 on 1 December.</span>');
    api.today = busy({
      ticker: { lastSuccessAt: '2026-12-03T01:32:00Z', stale: false, hoursSince: 3 },
    });
    expect(await render()).toContain('<span>Last ran at 07:02 today.</span>');
    api.today = busy({
      ticker: { lastSuccessAt: '2026-12-02T16:00:00Z', stale: false, hoursSince: 9 },
    });
    expect(await render()).toContain('<span>Last ran at 21:30 yesterday.</span>');
  });

  it('keeps the stale and never-run warnings in the red banner', async () => {
    api.today = busy({
      ticker: { lastSuccessAt: '2026-12-01T17:00:00Z', stale: true, hoursSince: 30.2 },
    });
    let html = await render();
    expect(html).toContain('banner banner-bad');
    expect(html).toContain('Last ran 30 hours ago. This list may be out of date.');
    api.today = busy({ ticker: { lastSuccessAt: null, stale: true, hoursSince: null } });
    html = await render();
    expect(html).toContain('Have never run. Nothing on this list is being escalated.');
  });

  it('colours a count only when there is something to count, and marks the snoozed late count red', async () => {
    const html = await render();
    // Label first, then the count, as on the Dashboard's tiles.
    expect(html).toContain('<span class="k">Overdue</span><span class="v v-overdue">1</span>');
    expect(html).toContain('<span class="k">Needs a decision</span><span class="v">0</span>');
    expect(html).toContain('<span class="k">Due today</span><span class="v">0</span>');
    expect(html).toMatch(/<span class="k">Snoozed<\/span><span class="v">/);
    // " · 1 late" is an overdue count: its own class, no inline style; statutory is not it.
    expect(html).toContain('<span class="late-count"> · 1 late</span>');
    expect(html).not.toContain('style=');
    expect(html).toContain('<span class="statutory"> · statutory</span>');
    expect(html.match(/class="statutory"/g)).toHaveLength(1);
  });

  it('keeps each row’s chip and controls, and lists the groups by who is being chased', async () => {
    const html = await render();
    expect(html).toContain('class="group-head g-overdue"');
    expect(html).toContain('<span class="age age-overdue">+3d</span>');
    expect(html).toContain('<span class="age age-snoozed">until 10 Dec</span>');
    expect(html).toContain('aria-label="Mark done: Chase the reply 1"');
    expect(html).toContain('<p class="section-label">By who you are chasing</p>');
    expect(html).toContain('class="group-head g-respondent"');
  });

  it('says under a reminder what it is still waiting for', async () => {
    const row = item(1, { stage: 'await_respondent_explanation', caseState: 'awaiting_respondent_reply' });
    api.today = busy({ byUrgency: [group('overdue', 'Overdue', [row], 1)], byWaitingOn: [] });
    expect(await render()).toContain(
      '<span class="waiting">Waiting for the dentist’s reply. Clears when you press “Record a reply” on the case.</span>' +
        '<span class="meta">',
    );
  });

  it('leaves out "By who you are chasing" when no group is waiting on anyone (3.9 item 3)', async () => {
    api.today = busy({ byWaitingOn: [] });
    expect(await render()).not.toContain('By who you are chasing');
  });

  it('says nothing is scheduled when the queue is empty (3.9 item 2)', async () => {
    api.today = busy({
      summary: {
        today: '2026-12-03',
        total: 0,
        needsDecision: 0,
        overdue: 0,
        dueToday: 0,
        thisWeek: 0,
        snoozed: 0,
        snoozedOverdue: 0,
      },
      byUrgency: [],
      byWaitingOn: [],
    });
    const html = await render();
    expect(html).toContain('Nothing is scheduled: no open case or RTI has a follow-up waiting.');
    expect(html).not.toContain('Every open case has a next step scheduled');
  });
});

describe('Follow-ups, failing (3.9 item 5)', () => {
  it('shows the card inside the frame, without its own Log out, when only the queue failed', async () => {
    api.todayError = new Error('GET /v1/today failed: 500');
    const html = await render();
    expect(html).toMatch(/^<main class="shell">/);
    expect(html).toContain('Follow-ups could not be loaded');
    expect(html).toContain('Something went wrong while reading the register.');
    expect(html).toContain('GET /v1/today failed: 500');
    expect(html).toContain('<a href="/today">Try again</a>');
    expect(html).toContain('href="/">Dashboard</a>');
    expect(html).not.toContain('Log out');
    expect(html).not.toContain('The API did not answer');
  });

  it('carries its own Log out when the session could not be read (no frame then)', async () => {
    api.gateError = new Error('API down');
    const html = await render();
    expect(html).toMatch(/^<main class="shell ui">/);
    expect(html).toContain('Follow-ups could not be loaded');
    expect(html).toContain('Log out');
  });

  it('sends an expired session to sign-in', async () => {
    const { ApiError } = await import('@/lib/api');
    api.todayError = new ApiError(401, 'Not signed in');
    await expect(render()).rejects.toMatchObject({ digest: expect.stringContaining('/signin') });
  });
});
