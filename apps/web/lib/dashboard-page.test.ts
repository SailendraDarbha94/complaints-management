import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dashboard, QueueItem } from '@/lib/api';

/**
 * The Dashboard page (app/page.tsx; plan 1.2), rendered to markup with invented data: what it
 * shows when the register is busy, when it is empty, when the reminder job is stale, and
 * when something fails. The charts' numbers are dashboard-chart.test.ts's; the hover layer is
 * chart-tips.test.ts's.
 */

const api = vi.hoisted(() => ({
  dashboard: null as unknown,
  dashboardError: null as unknown,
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
    return { session: {}, notice: null };
  },
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  fetchDashboard: async () => {
    if (api.dashboardError) throw api.dashboardError;
    return api.dashboard;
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
    partyName: `Test Respondent ${n}`,
    partyMobile: null,
    isStatutory: false,
    rtiRequestId: null,
    rtiNo: null,
    rtiDueOn: null,
    ...over,
  };
}

const STAGES = [
  ['intake_received', 'Received'],
  ['awaiting_complainant_documents', 'Awaiting documents'],
  ['under_scrutiny', 'Under scrutiny'],
  ['awaiting_respondent_reply', 'Awaiting the dentist'],
  ['ready_for_committee', 'Ready for the committee'],
  ['awaiting_expert_report', 'Awaiting GDCRI'],
  ['awaiting_order_despatch', 'Order to dispatch'],
] as const;

function dashboard(over: Partial<Dashboard> = {}, counts = [2, 3, 4, 1, 2, 0, 1], months = [3, 5, 2, 4, 9, 1, 0, 6, 9, 2, 4, 1]): Dashboard {
  return {
    today: '2026-12-03',
    yearStart: '2026-04-01',
    tiles: {
      openCases: 13,
      onHold: 1,
      casesAwaitingReply: 3,
      respondentsAwaitingReply: 4,
      rtiPending: 5,
      rtiDueWithin7: 2,
      rtiPastDue: 1,
      ethicsUnsent: 3,
      ethicsEmailNeeded: 2,
      closedThisYear: 7,
      mailWaiting: 6,
      mailUnconfirmed: 1,
      overdue: 9,
      dueToday: 2,
      needsDecision: 2,
      snoozedOverdue: 2,
    },
    byStage: STAGES.map(([state, label], i) => ({ state, label, count: counts[i] ?? 0 })),
    byMonth: months.map((count, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, count })),
    needsAttention: {
      total: 13,
      items: [
        item(1, { urgency: 'needs_decision', daysOverdue: 0 }),
        item(2, { daysOverdue: 1 }),
        item(3, { daysOverdue: 12, isStatutory: true, caseFileId: null, caseNumber: null, rtiRequestId: 'r1', rtiNo: 'RTI/2026/0004' }),
        item(4),
        item(5, { caseFileId: 'c5', caseNumber: null, partyName: null }),
        item(6),
        item(7, { urgency: 'due_today', daysOverdue: 0 }),
        item(8, { urgency: 'due_today', daysOverdue: 0 }),
      ],
    },
    ticker: { lastSuccessAt: '2026-12-03T01:32:00Z', stale: false, hoursSince: 3 },
    ...over,
  };
}

async function render(): Promise<string> {
  const Page = (await import('@/app/page')).default;
  return renderToStaticMarkup((await Page()) as ReactElement);
}

beforeEach(() => {
  api.dashboard = dashboard();
  api.dashboardError = null;
  api.gateError = null;
});

describe('the Dashboard, busy', () => {
  it('has the large title, the council date and the quiet reminder line', async () => {
    const html = await render();
    expect(html).toMatch(/^<main class="dash">/);
    expect(html).toContain('<h1>Dashboard</h1>');
    expect(html).toContain('Thursday, 3 December 2026');
    expect(html).toContain('Reminders last ran at 07:02 today.');
    expect(html).not.toContain('banner-bad');
    expect(html).toContain('Demo data');
  });

  it('shows the nine numbers, each a link to its page', async () => {
    const html = await render();
    const tiles = [...html.matchAll(/<a href="([^"]+)" class="dash-tile">(.*?)<\/a>/g)].map((m) => [
      m[1],
      m[2]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    ]);
    expect(tiles).toEqual([
      ['/today', 'Follow-ups overdue 9 2 more snoozed past their date'],
      ['/today', 'Due today 2'],
      ['/today', 'Needs a decision 2'],
      ['/intake', 'Inward mail waiting 6 1 from an unconfirmed sender'],
      ['/cases', 'Open cases 13 1 on hold'],
      ['/cases', 'Notices awaiting a reply 4 on 3 cases'],
      ['/rti', 'RTI applications pending 5 2 due within 7 days 1 past the due date'],
      ['/ethics', 'Ethics notices to send 3 2 need an email address'],
      ['/archive', 'Closed this year 7 since 1 April 2026'],
    ]);
    // Red only for overdue, and never without the alert icon.
    expect(html).toContain('dash-tile-value tone-overdue');
    expect(html).toContain('dash-tile-value tone-today');
    expect(html).toContain('dash-tile-value tone-decision');
    expect(html).toMatch(/dash-foot-late"><svg class="icon"/);
  });

  it('leaves a tile number uncoloured at zero, and a foot out when there is nothing to say', async () => {
    const d = dashboard();
    d.tiles = { ...d.tiles, overdue: 0, dueToday: 0, needsDecision: 0, snoozedOverdue: 0, onHold: 0, casesAwaitingReply: 4, rtiDueWithin7: 0, rtiPastDue: 0, ethicsEmailNeeded: 0, mailUnconfirmed: 0 };
    api.dashboard = d;
    const html = await render();
    expect(html).not.toContain('tone-');
    expect(html).not.toContain('snoozed past');
    expect(html).not.toContain('on hold');
    expect(html).not.toContain('on 4 cases');
    expect(html).not.toContain('due within');
    expect(html).not.toContain('an email address');
    expect(html.match(/dash-tile-foot/g)).toHaveLength(1); // "since 1 April 2026"
  });

  it('lists eight follow-ups with words on every pill, then "and N more"', async () => {
    const html = await render();
    expect(html).toContain('Needs attention <span class="dash-count">13</span>');
    expect(html.match(/class="dash-pill/g)).toHaveLength(8);
    expect(html).toContain('>Needs a decision</span>');
    expect(html).toMatch(/pill-overdue"><svg[^]*?<\/svg>1 day overdue/);
    expect(html).toMatch(/<\/svg>12 days overdue/);
    expect(html).toContain('>Due today</span>');
    expect(html).toContain('<a href="/today" class="dash-more">and 5 more on Follow-ups</a>');
    // No Done, Snooze or Drop here.
    expect(html).not.toMatch(/<button[^>]*>(Done|Snooze|Drop)/);
  });

  it('says on the card that the email is filed and what is still to do', async () => {
    const d = dashboard();
    api.dashboard = {
      ...d,
      needsAttention: {
        total: 1,
        items: [
          item(1, {
            stage: 'ad_hoc',
            title: 'Acknowledge and request documents',
            caseState: 'intake_received',
            caseKind: 'patient_complaint',
            caseHasEmail: true,
          }),
        ],
      },
    };
    const html = await render();
    expect(html).toContain(
      '<span class="dash-row-title">Acknowledge and request documents</span>' +
        '<span class="dash-row-waiting">Email filed. Next: ask the complainant for documents, or mark them ' +
        'complete if everything came.</span><span class="dash-row-meta">',
    );
  });

  it('links a row only with the number that names it', async () => {
    const html = await render();
    expect(html).toContain('<a href="/cases/c1" class="dash-row">');
    // An RTI row goes to the application, with its number and a neutral statutory tag.
    expect(html).toMatch(/<a href="\/rti\/r1" class="dash-row">[^]*?RTI\/2026\/0004 · Test Respondent 3<span class="dash-statutory"> · statutory<\/span>/);
    // A case id with no number is not a link, and says "No case".
    expect(html).toMatch(/<div class="dash-row">[^]*?Chase the reply 5[^]*?No case<\/span><\/span><\/div>/);
    expect(html).not.toContain('href="/cases/c5"');
  });

  it('draws both charts with their names, the Chart | Table switch and a live region', async () => {
    const html = await render();
    expect(html).toContain(
      'aria-label="Open cases by stage: Received 2, Awaiting documents 3, Under scrutiny 4, Awaiting the dentist 1, Committee and after 3, total 13."',
    );
    expect(html).toContain('aria-label="Cases received each month, January 2026 to December 2026:');
    expect(html.match(/<button type="button" aria-pressed="true">Chart<\/button>/g)).toHaveLength(2);
    expect(html.match(/<button type="button" aria-pressed="false">Table<\/button>/g)).toHaveLength(2);
    expect(html.match(/data-chart-live="" aria-live="polite"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0" data-chart-plot=""/g)).toHaveLength(2);
    // Five slices' worth of legend, the folded one with its parts.
    expect(html).toContain('Committee and after');
    expect(html).toMatch(/legend-part"><span><\/span><span class="legend-name">Ready for the committee<\/span><span class="legend-count">2<\/span>/);
    expect(html).not.toContain('Awaiting GDCRI</span>'); // zero parts are not listed
    expect(html).toContain('data-tip-detail="Ready for the committee 2\nOrder to dispatch 1"');
  });
});

describe('the Dashboard, empty', () => {
  beforeEach(() => {
    const d = dashboard({}, [0, 0, 0, 0, 0, 0, 0], new Array(12).fill(0));
    d.needsAttention = { total: 0, items: [] };
    api.dashboard = d;
  });

  it('says so in each place, with no chart and no switch', async () => {
    const html = await render();
    expect(html).toContain('Nothing is overdue or due today.');
    expect(html).toContain('<p>No open cases.</p><a href="/archive">See the Archive</a>');
    expect(html).toContain('No cases received in the last 12 months.');
    expect(html).not.toContain('data-chart-plot');
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('dash-more');
  });
});

describe('the reminder job', () => {
  it('shows the red banner, and no footnote, when it is stale', async () => {
    api.dashboard = dashboard({ ticker: { lastSuccessAt: '2026-12-01T01:32:00Z', stale: true, hoursSince: 51.6 } });
    const html = await render();
    expect(html).toContain('<div class="banner banner-bad"><span class="tag">Reminders</span><span>Last ran 52 hours ago. This list may be out of date.</span></div>');
    expect(html).not.toContain('dash-ticker');
  });

  it('says it has never run', async () => {
    api.dashboard = dashboard({ ticker: { lastSuccessAt: null, stale: true, hoursSince: null } });
    expect(await render()).toContain('Have never run. Nothing on this list is being escalated.');
  });
});

describe('when something fails', () => {
  it('shows the error card inside the frame when only the numbers failed', async () => {
    api.dashboardError = new Error('connect ECONNREFUSED');
    const html = await render();
    expect(html).toMatch(/^<main class="dash">/);
    expect(html).toContain('The dashboard could not be loaded');
    expect(html).toContain('<pre>connect ECONNREFUSED</pre>');
    expect(html).toContain('<a href="/">Try again</a><a href="/today">Follow-ups</a>');
    expect(html).not.toContain('Log out');
  });

  it('carries its own Log out when the session could not be read (no frame then)', async () => {
    api.gateError = new Error('API down');
    const html = await render();
    expect(html).toMatch(/^<main class="dash ui">/);
    expect(html).toContain('The dashboard could not be loaded');
    expect(html).toContain('Log out');
  });

  it('sends an expired session to sign in', async () => {
    const { ApiError } = await import('@/lib/api');
    api.dashboardError = new ApiError(401, 'Not signed in');
    await expect(render()).rejects.toMatchObject({ digest: expect.stringContaining('/signin') });
  });
});

describe('dashboard.css', () => {
  const css = readFileSync(join(process.cwd(), 'app', 'dashboard.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  const body = (sel: string) =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((m) => (m[1] ?? '').trim() === sel)?.[2] ?? '';

  it('lines a folded slice’s part counts up with the counts above them', () => {
    // The share column in px from the body size: 3.25em would be narrower at the parts' 13 px.
    expect(body('.dash .legend-row')).toMatch(
      /grid-template-columns: 10px minmax\(0, 1fr\) auto calc\(var\(--fs-body\) \* 3\.25\);/,
    );
    expect(body('.dash .legend-part')).not.toMatch(/grid-template-columns/);
  });

  it('sets a bar’s value on the card’s colour, so a gridline passes under it', () => {
    expect(body('.dash .bar-value')).toMatch(/background: var\(--surface\);/);
  });

  it('lets an empty chart fill its card, so two empty cards stand level', () => {
    expect(body('.dash .chart-card')).toMatch(/display: flex;\s*flex-direction: column;/);
    expect(body('.dash .chart-empty')).toMatch(/flex: 1;\s*min-height: 128px;/);
  });
});
