import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseDetail, CaseListRow } from '@/lib/api';

/**
 * The case page, the composer, Cases and the Archive after the restyle (plan 1.4, 4.1;
 * build step 8): crumbs that start at the section, never at "Today"; a closed case's crumbs
 * leading to the Archive; the neutral On hold and From the book banners; monospace kept
 * only for what is verbatim; and the breakpoints following the content, not the window.
 */

const st = vi.hoisted(() => ({ detail: null as unknown, cases: [] as unknown[] }));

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
  officerOnly: async () => ({ session: {}, notice: null }),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  fetchCase: async () => st.detail,
  fetchHistoryCopies: async () => ({ copies: [] }),
  fetchTemplates: async () => ({ templates: [] }),
  fetchCases: async () => ({ cases: st.cases }),
}));

function detail(over: Partial<NonNullable<CaseDetail['case']>> = {}): CaseDetail {
  return {
    case: {
      id: 'c1',
      case_number: 'KSDC/COMP/2026-27/0042',
      case_kind: 'patient_complaint',
      state: 'awaiting_respondent_reply',
      waiting_on: 'respondent',
      waiting_since: '2026-11-10T06:00:00Z',
      on_hold: false,
      hold_reason: null,
      summary: 'Root canal left unfinished',
      remarks: null,
      intake_source: 'email_forward',
      external_ref_no: null,
      external_authority_name: null,
      documents_complete_at: null,
      closed_at: null,
      closure_reason: null,
      is_backfilled: false,
      legacy_register_ref: null,
      register_sl_no: 42,
      fiscal_year: '2026-27',
      deleted_at: null,
      deletion_reason: null,
      deleted_by: null,
      ...over,
    },
    parties: [],
    respondents: [],
    milestones: [],
    history: [],
    letters: [],
    mail: [
      {
        id: 'm1',
        subject: 'Fwd: complaint',
        original_subject: 'Complaint',
        original_from: 'test.complainant.a@example.in',
        original_from_name: 'Test Complainant A',
        envelope_from: 'forwarder@example.gov.in',
        envelope_from_name: null,
        envelope_date: '2026-09-01T05:00:00Z',
        original_date_text: null,
        body: 'Respected Sir,',
        forward_kind: 'forwarded',
        matched_rung: null,
        council_copy: false,
      },
    ],
    heldAttachments: 0,
    documents: [],
    followups: [],
    rtiRequests: [],
    availableEvents: [],
    chronology: [],
  } as CaseDetail;
}

const row = (n: number, over: Partial<CaseListRow> = {}): CaseListRow => ({
  id: `c${n}`,
  register_sl_no: n,
  case_number: `KSDC/COMP/2026-27/000${n}`,
  case_kind: 'patient_complaint',
  state: 'under_scrutiny',
  waiting_on: 'council_officer',
  on_hold: false,
  summary: 'Crown came loose',
  intake_source: 'email_forward',
  days_waiting: 3,
  closed_at: null,
  closure_reason: null,
  is_backfilled: false,
  complainant_name: 'Test Complainant A',
  ...over,
});

// A well-formed id: the pages answer "not found" to a malformed one before asking for it.
const params = Promise.resolve({ id: '00000000-0000-4000-8000-0000000000c1' });

async function casePage(): Promise<string> {
  const Page = (await import('@/app/cases/[id]/page')).default;
  return renderToStaticMarkup((await Page({ params })) as ReactElement);
}
async function composePage(): Promise<string> {
  const Page = (await import('@/app/cases/[id]/compose/page')).default;
  return renderToStaticMarkup((await Page({ params })) as ReactElement);
}
const crumbs = (html: string) => html.match(/<nav class="crumbs">([\s\S]*?)<\/nav>/)?.[1] ?? null;

beforeEach(() => {
  st.detail = detail();
  st.cases = [
    row(1),
    row(2, { state: 'closed', closed_at: '2026-11-30T06:00:00Z', closure_reason: 'withdrawn' }),
  ];
});


// Loaded once, before the tests and on their own clock, as dashboard-route.test.ts loads
// its route: the first import of a page pulls in its components and the shared packages,
// which on a busy machine took longer than a test's 5 seconds and failed whichever test
// came first for its time, not for anything it checks.
beforeAll(async () => {
  await import('@/app/archive/page');
  await import('@/app/cases/[id]/compose/page');
  await import('@/app/cases/[id]/page');
  await import('@/app/cases/page');
}, 60_000);

describe('crumbs', () => {
  it('start at Cases on an open case, with no Today crumb', async () => {
    const html = await casePage();
    expect(crumbs(html)).toBe(
      '<a href="/cases">Cases</a><span aria-hidden="true">/</span><span class="here">KSDC/COMP/2026-27/0042</span>',
    );
    expect(html).not.toContain('href="/today"');
  });

  it('start at the Archive on a closed case, and at Cases on a cancelled one', async () => {
    st.detail = detail({
      state: 'closed',
      closed_at: '2026-11-30T06:00:00Z',
      closure_reason: 'withdrawn',
    });
    expect(crumbs(await casePage())).toMatch(/^<a href="\/archive">Archive<\/a>/);
    st.detail = detail({
      state: 'closed',
      closed_at: '2026-11-30T06:00:00Z',
      deleted_at: '2026-12-01T06:00:00Z',
      deletion_reason: 'A test',
    });
    expect(crumbs(await casePage())).toMatch(/^<a href="\/cases">Cases<\/a>/);
  });

  it('on the composer: Cases (or the Archive), the case, Draft a letter', async () => {
    expect(crumbs(await composePage())).toBe(
      '<a href="/cases">Cases</a><span aria-hidden="true">/</span><a href="/cases/c1">KSDC/COMP/2026-27/0042</a><span aria-hidden="true">/</span><span class="here">Draft a letter</span>',
    );
    st.detail = detail({
      state: 'closed',
      closed_at: '2026-11-30T06:00:00Z',
      closure_reason: 'withdrawn',
    });
    expect(crumbs(await composePage())).toMatch(/^<a href="\/archive">Archive<\/a>/);
  });

  it('are gone from Cases and the Archive, which are sections of their own', async () => {
    const Cases = (await import('@/app/cases/page')).default;
    const Archive = (await import('@/app/archive/page')).default;
    for (const Page of [Cases, Archive]) {
      const html = renderToStaticMarkup((await Page()) as ReactElement);
      expect(html).not.toContain('class="crumbs"');
      expect(html).not.toContain('href="/today"');
      expect(html).toMatch(/^<main class="shell"><header class="case-head"><div><h1>/);
    }
  });
});

describe('the case page', () => {
  it('shows On hold and From the book as neutral banners, not amber ones', async () => {
    st.detail = detail({ on_hold: true, hold_reason: 'Asked for time', is_backfilled: true });
    const html = await casePage();
    expect(html).toContain('<div class="banner banner-void"><span class="tag">On hold</span>');
    expect(html).toContain(
      '<div class="banner banner-void"><span class="tag">From the book</span>',
    );
    expect(html).not.toContain('banner-demo');
  });

  it('keeps the closed banner green', async () => {
    st.detail = detail({
      state: 'closed',
      closed_at: '2026-11-30T06:00:00Z',
      closure_reason: 'withdrawn',
    });
    expect(await casePage()).toContain(
      '<div class="banner banner-ok"><span class="tag">Closed</span>',
    );
  });

  it('says why nothing is scheduled: the sweep on an open case, not followed up on a closed or cancelled one', async () => {
    const nextStep = (html: string) =>
      html.match(/<h2>What happens next<\/h2><\/div><div class="panel-body"><p class="muted">([^<]*)<\/p>/)?.[1] ?? null;

    expect(nextStep(await casePage())).toBe(
      'Nothing is scheduled against this case. The nightly sweep will flag it.',
    );
    // The sweep passes a closed case by, so promising it would flag one is untrue.
    st.detail = detail({ state: 'closed', closed_at: '2026-11-30T06:00:00Z', closure_reason: 'withdrawn' });
    expect(nextStep(await casePage())).toBe('Nothing is scheduled. A closed case is not followed up.');
    // Closed is the state or a closing date, as the services read it.
    st.detail = detail({ closed_at: '2026-11-30T06:00:00Z' });
    expect(nextStep(await casePage())).toBe('Nothing is scheduled. A closed case is not followed up.');
    // A closed case that was then cancelled says what matters more: it was cancelled.
    st.detail = detail({
      state: 'closed',
      closed_at: '2026-11-30T06:00:00Z',
      closure_reason: 'withdrawn',
      deleted_at: '2026-12-01T06:00:00Z',
      deletion_reason: 'A test',
    });
    expect(nextStep(await casePage())).toBe('Nothing is scheduled. A cancelled case is not followed up.');
  });

  it('lets the officer deal with a reminder where the Dashboard sends them: how it ends, and Done, Snooze, Drop', async () => {
    // The officer's own report (2026-12-19): from the Dashboard's first card they reached this
    // page, found "Acknowledge and request documents" as bare text, and pressed the link to
    // the original email to acknowledge it - which only shows the email.
    const ev = (event: string) => ({ event, to: 'x', scope: 'case' as const, requiresReason: false, description: '' });
    st.detail = {
      ...detail({ state: 'intake_received', waiting_on: 'council_officer' }),
      followups: [
        {
          id: 'f1',
          stage: 'ad_hoc',
          status: 'open',
          dueOn: '2026-09-26',
          escalationLevel: 0,
          snoozedUntil: null,
          title: 'Acknowledge and request documents',
        },
      ],
      availableEvents: [ev('REQUEST_DOCUMENTS'), ev('MARK_COMPLETE_ON_ARRIVAL'), ev('CLOSE')],
    } as CaseDetail;
    const html = await casePage();
    const next = html.match(/<h2>What happens next<\/h2>([\s\S]*?)<\/section>/)?.[1] ?? '';

    expect(next).toContain('<p class="followup-hint">Draft a letter below, choose “Request for documents”');
    expect(next).toContain('press “Mark documents complete” below. Either ends this reminder.');
    expect(next).toContain('aria-label="Mark done: Acknowledge and request documents"');
    expect(next).toContain('aria-label="Snooze: Acknowledge and request documents"');
    expect(next).toContain('aria-label="Drop: Acknowledge and request documents"');
    // The buttons it names are on the page.
    expect(html).toContain('>Request documents</button>');
    expect(html).toContain('>Mark documents complete</button>');
  });

  it('offers only Drop on a decision, and no "Decide" link back to the same page', async () => {
    const ev = (event: string) => ({ event, to: 'x', scope: 'respondent' as const, requiresReason: true, description: '' });
    st.detail = {
      ...detail(),
      followups: [
        {
          id: 'f2',
          stage: 'propose_ex_parte',
          status: 'open',
          dueOn: '2026-12-01',
          escalationLevel: 0,
          snoozedUntil: null,
          title: 'Propose ex parte',
        },
      ],
      availableEvents: [ev('DECLARE_RESPONDENT_EX_PARTE')],
    } as CaseDetail;
    const next = (await casePage()).match(/<h2>What happens next<\/h2>([\s\S]*?)<\/section>/)?.[1] ?? '';

    expect(next).toContain('Your decision: press “Declare ex parte” below');
    expect(next).toContain('aria-label="Drop: Propose ex parte"');
    expect(next).not.toContain('Mark done:');
    expect(next).not.toContain('Snooze:');
    expect(next).not.toContain('row-decide');
  });

  it('calls the link to the email "Open the original email", not a button-like "The message as received"', async () => {
    const html = await casePage();
    expect(html).toContain('<a href="/intake/m1" class="button-link">Open the original email</a>');
    expect(html).not.toContain('The message as received');
  });

  it('sets the complainant address in monospace, as verbatim, and the Sl. No. in the body font', async () => {
    const html = await casePage();
    expect(html).toContain(
      '<span class="mono verbatim"> &lt;test.complainant.a@example.in&gt;</span>',
    );
    expect(html).toContain('<dd class="mono">42</dd>');
  });
});

describe('verbatim monospace', () => {
  const app = join(process.cwd(), 'app');
  const read = (...p: string[]) => readFileSync(join(app, ...p), 'utf8');

  it('marks every email address, file name and key name shown in monospace', () => {
    const expected: Array<[string[], number]> = [
      [['cases', '[id]', 'page.tsx'], 1],
      [['cases', '[id]', 'compose', 'composer.tsx'], 1],
      [['intake', '[id]', 'page.tsx'], 4],
      [['intake', 'tray-actions.tsx'], 1],
      [['intake', 'tray-suggestion.tsx'], 1],
      [['intake', 'assistant', 'page.tsx'], 4],
    ];
    for (const [path, n] of expected) {
      expect(
        read(...path).match(/className="[^"]*\bmono verbatim\b/g)?.length ?? 0,
        path.join('/'),
      ).toBe(n);
    }
  });

  it('switches every other .mono to the body font on .ui pages only, leaving .mono itself as it prints', () => {
    const css = read('screens.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(
      /\.mono \{\s*font-family: var\(--f-mono\);\s*font-variant-numeric: tabular-nums;\s*\}/,
    );
    expect(css).toMatch(/\.ui \.mono:not\(\.verbatim\) \{\s*font-family: var\(--f-body\);\s*\}/);
  });
});

describe('screens.css', () => {
  const css = readFileSync(join(process.cwd(), 'app', 'screens.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  /** Each rule's selector and declarations (an at-rule's head is folded into its first rule's). */
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
    sel: (m[1] ?? '').trim(),
    body: m[2] ?? '',
  }));

  it('lays the case grid, the timeline and the letters out by the content width, not the window', () => {
    expect(css).toMatch(/@container app \(min-width: 900px\) \{\s*\.case-grid/);
    expect(css).toMatch(/@container app \(max-width: 620px\) \{\s*\.timeline li/);
    expect(css).toMatch(
      /@container app \(max-width: 899px\) \{\s*\.letters-table \.letter-text-row \.rti-letter/,
    );
    expect(css).not.toMatch(/100vw/);
    expect(css).not.toMatch(/@media \((min|max)-width: 9[34]9?px\)/);
  });

  it('turns a whole-card list into stacked rows on a phone, not a table scrolling sideways', () => {
    const narrow = /@container app \(max-width: 599px\) \{([\s\S]*?)\n\}/g;
    const blocks = [...css.matchAll(narrow)].map((m) => m[1] ?? '').join('\n');
    /** The declarations of `.panel > .table-scroll > .inner-table<rest>` in those blocks. */
    const rule = (rest: string) =>
      [...blocks.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .find((m) => (m[1] ?? '').trim() === `.panel > .table-scroll > .inner-table${rest}`)?.[2]
        ?.replace(/\s+/g, ' ')
        .trim();
    expect(rule(' tr')).toMatch(/^display: flex;/);
    expect(rule(' > thead')).toMatch(/^position: absolute;/);
    expect(rule(' td.list-title')).toMatch(/^order: -5;/);
    expect(rule(' td.list-end')).toMatch(/^order: -4;.*text-align: right;/);
    // The title's line ends there: the rest start lines of their own.
    expect(rule(' tr::before')).toMatch(/order: -3; flex: 0 0 100%;/);
    expect(rule(' td[data-label]::before')).toMatch(/^content: attr\(data-label\) ' ';/);
    // No cell is held to one line, and the grievance wraps at the card's width.
    expect(rule(' .grievance')).toBeUndefined();
    expect(rule(' :is(th, td)')).toBeUndefined();
    expect(rule(' td')).toMatch(/white-space: normal;/);
  });

  it('keeps the case page’s four facts in columns: four across, two by two on a phone', () => {
    const own = rules.filter((r) => r.sel === '.case-status');
    expect(own[0]?.body).toMatch(/display: grid;\s*grid-template-columns: repeat\(4, auto\);/);
    expect(css).toMatch(
      /@container app \(max-width: 599px\) \{\s*\.case-status \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
  });

  it('holds an opened letter to the width of its own scroll box', () => {
    expect(css).toMatch(
      /\.table-scroll:has\(> \.letters-table\) \{\s*container-type: inline-size;\s*\}/,
    );
    expect(css).toMatch(/max-width: calc\(100cqi - 24px\);/);
  });

  it('gives every text field, select and textarea the 3:1 field border', () => {
    const bordered = rules.filter(
      ({ sel, body }) =>
        /\b(input|select|textarea)\b/.test(sel) &&
        !/::file-selector-button|\.check input/.test(sel) &&
        /border:/.test(body),
    );
    expect(bordered.length).toBeGreaterThan(3);
    for (const { sel, body } of bordered) {
      expect(body, sel).toMatch(/border: 1px solid var\(--field-border\)/);
    }
  });

  it('keeps red for lateness only on the case page: no red on chips, actions, warnings or errors', () => {
    for (const sel of [
      '.chip-hold',
      '.chip-ex_parte',
      '.chip-unconfirmed',
      '.action-grave',
      '.meta.warn',
      '.form-note.warn',
      '.rti-error',
    ]) {
      const own = rules.filter((r) => r.sel.split(',').some((x) => x.trim() === sel));
      expect(own.length, sel).toBeGreaterThan(0);
      for (const { body } of own) expect(body, sel).not.toMatch(/--seal/);
    }
  });
});
