import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RtiClock, RtiFile, RtiRequest, TrayMessage } from '@/lib/api';

/**
 * Inward mail, a message, the mail assistant, the register and the RTI pages after the
 * restyle (plan 1.4, 2.5, 4.1; build step 8, second half): crumbs that start at the
 * section, never at "Today"; the two segmented controls; the class remaps that keep red for
 * lateness only; and every screens.css breakpoint following the content, not the window.
 */

const st = vi.hoisted(() => ({
  tray: null as unknown,
  message: null as unknown,
  report: null as unknown,
  register: null as unknown,
  rtis: null as unknown,
  rtiFile: null as unknown,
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
  officerOnly: async () => ({ session: {}, notice: null }),
}));
// An async server component, which a static render cannot await: stood in for by a marker.
vi.mock('@/app/rti/officers-panel', () => ({
  OfficersPanel: () => h('section', { className: 'panel' }, 'officers'),
}));
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  fetchTray: async () => st.tray,
  fetchCases: async () => ({ cases: [] }),
  fetchTrayMessage: async () => st.message,
  fetchAssistantReport: async () => st.report,
  fetchRegister: async () => st.register,
  fetchRtiRegister: async () => st.rtis,
  fetchRtiFile: async () => st.rtiFile,
}));

function clock(over: Partial<RtiClock> = {}): RtiClock {
  return {
    dueOn: '2026-12-20',
    daysRemaining: 17,
    excludedDays: 0,
    onFeeHold: false,
    deemedRefusal: false,
    penaltyExposureRupees: 0,
    transferDueOn: '2026-11-25',
    thirdPartyNoticeDueOn: null,
    thirdPartyRepresentationDueOn: null,
    appealRunsFrom: '2026-12-20',
    warnings: [],
    ...over,
  };
}

function rti(over: Partial<RtiRequest> = {}): RtiRequest {
  return {
    id: 'q1',
    rti_no: 'RTI/2026-27/0004',
    fiscal_year: '2026-27',
    register_sl_no: 4,
    received_on: '2026-11-20',
    received_via: 'post',
    date_source: 'recorded',
    applicant_name: 'Test Applicant A',
    applicant_address_lines: [],
    applicant_email: null,
    applicant_phone: null,
    is_bpl: false,
    request_text: 'Copies of the complaints.',
    external_ref_no: null,
    application_fee_received: true,
    further_fee_intimated_on: null,
    further_fee_amount: null,
    further_fee_paid_on: null,
    transferred_to: null,
    transferred_on: null,
    life_or_liberty: false,
    life_or_liberty_reason: null,
    intends_to_disclose_third_party_on: null,
    third_party_name: null,
    third_party_notice_sent_on: null,
    third_party_notice_received_on: null,
    third_party_representation_on: null,
    third_party_objected: null,
    third_party_representation_note: null,
    state: 'received',
    decision: null,
    decided_on: null,
    decision_reasons: null,
    reply_correspondence_id: null,
    reply_despatched_on: null,
    due_on: '2026-12-20',
    closed_at: null,
    closure_note: null,
    ...over,
  };
}

// Well-formed ids for the pages, which answer "not found" to a malformed one before asking.
const Q1 = '00000000-0000-4000-8000-0000000000a1';
const M1 = '00000000-0000-4000-8000-0000000000b1';

function rtiFile(r: RtiRequest, c: RtiClock): RtiFile {
  return {
    request: r,
    clock: c,
    exemptions: [],
    cases: [],
    letters: [],
    documents: [],
    followups: [],
    officers: { pio: null, firstAppellateAuthority: null },
  };
}

function message(over: Partial<NonNullable<TrayMessage['message']>> = {}): TrayMessage {
  return {
    message: {
      id: 'm1',
      subject: 'Fwd: complaint',
      snippet: '',
      envelope_from: 'forwarder@example.gov.in',
      envelope_from_name: null,
      envelope_date: '2026-12-02T05:00:00Z',
      ingested_at: '2026-12-02T05:00:00Z',
      forward_kind: 'gmail',
      original_from: 'test.complainant.c@example.in',
      original_from_name: 'Test Complainant C',
      original_subject: 'Complaint about implant treatment',
      original_date_text: null,
      status: 'unfiled',
      suggestion_note: null,
      suggested_case_file_id: null,
      suggested_case_number: null,
      attachment_count: 1,
      skipped_count: 0,
      complainant: { name: 'Test Complainant C', email: 'test.complainant.c@example.in' },
      councilCopy: null,
      sender_check: 'unverified',
      body_text: 'Forwarding.',
      original_body: 'Respected Sir,',
      original_to: null,
      envelope_to: null,
      message_id: null,
      matched_rung: null,
      case_file_id: null,
      case_number: null,
      case_deleted_at: null,
      case_deletion_reason: null,
      dismissed_reason: null,
      ...over,
    },
    attachments: [
      {
        id: 'a1',
        filename: 'IMG_20261201_093015_scan.jpg',
        declared_type: 'image/jpeg',
        size_bytes: 482_113,
        sha256: '',
        document_id: null,
        document_status: null,
        skipped_reason: null,
      },
    ],
    candidates: [],
    suggestion: null,
    assistant: { enabled: false, reason: 'Off', automatic: false },
  } as TrayMessage;
}

const REPORT = {
  enabled: true,
  automatic: true,
  reason: null,
  model: 'claude-test',
  month: '2026-11',
  totals: { pending: 0, accepted: 2, edited: 0, rejected: 0, handled: 0, superseded: 0, failed: 0 },
  agreement: {
    overall: { agreed: 2, disagreed: 0 },
    byDecision: {
      new_complaint: { agreed: 2, disagreed: 0 },
      follow_up: { agreed: 0, disagreed: 0 },
      not_a_complaint: { agreed: 0, disagreed: 0 },
      council_letter_copy: { agreed: 0, disagreed: 0 },
      unsure: { agreed: 0, disagreed: 0 },
    },
  },
  costUsd: 0.1,
  recentDisagreements: [],
};

const render = (el: unknown) => renderToStaticMarkup(el as ReactElement);
/** Every crumb bar on the page, as markup. */
const crumbBars = (html: string) =>
  html.match(/<nav class="crumbs[^"]*"[^>]*>[\s\S]*?<\/nav>/g) ?? [];

beforeEach(() => {
  st.tray = { status: 'unfiled', messages: [] };
  st.message = message();
  st.report = REPORT;
  st.register = { rows: [] };
  st.rtis = { requests: [] };
  st.rtiFile = rtiFile(rti(), clock());
});


// Loaded once, before the tests and on their own clock, as dashboard-route.test.ts loads
// its route: the first import of a page pulls in its components and the shared packages,
// which on a busy machine took longer than a test's 5 seconds and failed whichever test
// came first for its time, not for anything it checks.
beforeAll(async () => {
  await import('@/app/intake/[id]/page');
  await import('@/app/intake/assistant/page');
  await import('@/app/intake/page');
  await import('@/app/register/page');
  await import('@/app/rti/[id]/page');
  await import('@/app/rti/new/page');
  await import('@/app/rti/page');
}, 60_000);

describe('crumbs and segmented controls', () => {
  it('gives Inward mail no crumb bar, only its Waiting / Filed / Set aside control', async () => {
    const TrayPage = (await import('@/app/intake/page')).default;
    const html = render(await TrayPage({ searchParams: Promise.resolve({ status: 'filed' }) }));
    const bars = crumbBars(html);
    expect(bars).toHaveLength(1);
    // A named control, and the tray on screen is said, not only drawn raised.
    expect(bars[0]).toMatch(/^<nav class="crumbs tabs" aria-label="Which mail">/);
    expect(bars[0]).toContain('<a href="/intake">Waiting</a>');
    expect(bars[0]).toContain(
      '<a href="/intake?status=filed" class="here" aria-current="page">Filed</a>',
    );
    expect(bars[0]).toContain('<a href="/intake?status=dismissed">Set aside</a>');
    expect(bars[0]!.match(/aria-current/g)).toHaveLength(1);
    expect(html).not.toContain('/today');
  });

  it('starts a message, the assistant, a new RTI and an RTI file at their section', async () => {
    const MessagePage = (await import('@/app/intake/[id]/page')).default;
    const ReportPage = (await import('@/app/intake/assistant/page')).default;
    const NewRtiPage = (await import('@/app/rti/new/page')).default;
    const RtiFilePage = (await import('@/app/rti/[id]/page')).default;

    const msg = render(
      await MessagePage({
        params: Promise.resolve({ id: M1 }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(crumbBars(msg)[0]).toMatch(/^<nav class="crumbs"><a href="\/intake">Inward mail<\/a>/);

    const report = render(
      await ReportPage({ searchParams: Promise.resolve({ month: '2026-11' }) }),
    );
    const [first, months] = crumbBars(report);
    expect(first).toMatch(/^<nav class="crumbs"><a href="\/intake">Inward mail<\/a>/);
    expect(first).toContain('<span class="here">The mail assistant</span>');
    expect(months).toMatch(/^<nav class="crumbs tabs" aria-label="Other months">/);
    expect(months).toContain('href="/intake/assistant?month=2026-10"');

    const created = render(await NewRtiPage());
    expect(crumbBars(created)[0]).toMatch(/^<nav class="crumbs"><a href="\/rti">RTI<\/a>/);
    expect(crumbBars(created)[0]).toContain('<span class="here">New</span>');

    const file = render(await RtiFilePage({ params: Promise.resolve({ id: Q1 }) }));
    expect(crumbBars(file)[0]).toMatch(/^<nav class="crumbs"><a href="\/rti">RTI<\/a>/);

    for (const html of [msg, report, created, file]) expect(html).not.toContain('/today');
  });

  it('gives the register and the RTI list no crumb bar at all', async () => {
    const RegisterPage = (await import('@/app/register/page')).default;
    const RtiPage = (await import('@/app/rti/page')).default;
    for (const html of [
      render(await RegisterPage({ searchParams: Promise.resolve({}) })),
      render(await RtiPage()),
    ]) {
      expect(crumbBars(html)).toHaveLength(0);
      expect(html).not.toContain('/today');
    }
  });
});

describe('red means a party is overdue, nothing else', () => {
  it('makes the register Provenance banner amber, The book neutral, and Export a secondary button', async () => {
    st.register = {
      rows: [
        {
          case_file_id: 'c1',
          'Sl. No.': 1,
          'Case No.': 'KSDC/COMP/2026-27/0001',
          Status: 'Awaiting the dentist',
          'Dates reconstructed': true,
        },
      ],
    };
    const RegisterPage = (await import('@/app/register/page')).default;
    const html = render(await RegisterPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('<div class="banner banner-demo"><span class="tag">Provenance</span>');
    expect(html).toContain('<div class="banner banner-void"><span class="tag">The book</span>');
    expect(html).not.toContain('banner-bad');
    expect(html).toMatch(
      /<a class="button-link" href="[^"]*export\.csv" download="">Export to CSV<\/a>/,
    );
  });

  it('marks "48 hours" urgent rather than red, keeps red for a late application, and makes Log an application primary', async () => {
    st.rtis = {
      requests: [
        { ...rti({ id: 'q1', rti_no: 'RTI/2026-27/0001' }), clock: clock({ daysRemaining: -3 }) },
        {
          ...rti({ id: 'q2', rti_no: 'RTI/2026-27/0002', life_or_liberty: true }),
          clock: clock({ daysRemaining: 1 }),
        },
      ],
    };
    const RtiPage = (await import('@/app/rti/page')).default;
    const html = render(await RtiPage());
    expect(html).toContain('<span class="chip chip-urgent">48 hours</span>');
    expect(html).not.toContain('chip-hold');
    expect(html).toContain('<span class="rti-days late">3d over</span>');
    expect(html).toContain('<div class="banner banner-bad"><span class="tag">Deadlines</span>');
    expect(html).toContain(
      '<a href="/rti/new" class="button-link button-strong">Log an application</a>',
    );
  });

  it('never marks a transferred application late or due soon: the transfer answered it', async () => {
    const moved = { transferred_to: 'Dental Council of India', transferred_on: '2026-11-04', state: 'transferred' };
    st.rtis = {
      requests: [
        { ...rti({ id: 'q1', rti_no: 'RTI/2026-27/0001', ...moved }), clock: clock({ daysRemaining: -3 }) },
        { ...rti({ id: 'q2', rti_no: 'RTI/2026-27/0002', ...moved }), clock: clock({ daysRemaining: 2 }) },
      ],
    };
    const RtiPage = (await import('@/app/rti/page')).default;
    const html = render(await RtiPage());
    // Still listed as open, with its days, but no colour and no Deadlines banner.
    expect(html).toContain('2 open, 0 answered.');
    expect(html).toContain('<span class="rti-days ">3d over</span>');
    expect(html).toContain('<span class="rti-days ">2d</span>');
    expect(html).not.toMatch(/rti-days (late|soon)/);
    expect(html).not.toContain('Deadlines');
  });

  it('keeps a grave warning for a deemed refusal only, not for a life-or-liberty request', async () => {
    st.rtiFile = rtiFile(
      rti({ life_or_liberty: true, life_or_liberty_reason: 'An emergency hearing.' }),
      clock({
        daysRemaining: -2,
        deemedRefusal: true,
        warnings: ['Sent AFTER the statutory period.'],
      }),
    );
    const RtiFilePage = (await import('@/app/rti/[id]/page')).default;
    const html = render(await RtiFilePage({ params: Promise.resolve({ id: Q1 }) }));
    expect(html).toContain('<div class="rti-clock is-late">');
    expect(html).toContain('<div class="rti-warn grave">Sent AFTER the statutory period.</div>');
    expect(html).toMatch(/<div class="rti-warn">Accepted as a life-or-liberty request/);
  });

  it('says the clock is stopped while a further fee is awaited, never "days over"', async () => {
    // The date shown is earlier than the true deadline, which is not known until they pay.
    st.rtiFile = rtiFile(
      rti({ further_fee_intimated_on: '2026-11-05', further_fee_amount: '40' }),
      clock({ daysRemaining: -3, onFeeHold: true }),
    );
    const RtiFilePage = (await import('@/app/rti/[id]/page')).default;
    const html = render(await RtiFilePage({ params: Promise.resolve({ id: Q1 }) }));
    expect(html).toContain('<strong>Clock stopped</strong> until the further fee of Rs 40 is');
    expect(html).not.toContain('days over');
    expect(html).not.toContain('is-late');
  });

  it('lets each reminder on the file be dealt with there, with no Done or Drop on the legal deadline', async () => {
    st.rtiFile = {
      ...rtiFile(rti(), clock()),
      followups: [
        { id: 'f1', stage: 'rti_reply_due', status: 'open', due_on: '2026-12-20', title: 'RTI/1 deadline', is_statutory: true },
        { id: 'f2', stage: 'rti_prepare_reply', status: 'open', due_on: '2026-12-10', title: 'RTI/1 prepare', is_statutory: false },
      ],
    };
    const RtiFilePage = (await import('@/app/rti/[id]/page')).default;
    const html = render(await RtiFilePage({ params: Promise.resolve({ id: Q1 }) }));
    expect(html).toContain('aria-label="Mark done: RTI/1 prepare"');
    expect(html).toContain('aria-label="Drop: RTI/1 prepare"');
    expect(html).toContain('aria-label="Snooze: RTI/1 deadline"');
    expect(html).not.toContain('aria-label="Mark done: RTI/1 deadline"');
    expect(html).not.toContain('aria-label="Drop: RTI/1 deadline"');
    expect(html).toContain('<p class="followup-hint">The legal deadline. It ends when');
    // And the file can be closed from here.
    expect(html).toContain('Close this file');
  });

  it('shows an unconfirmed sender as an amber caution, not a grave warning', async () => {
    const MessagePage = (await import('@/app/intake/[id]/page')).default;
    const html = render(
      await MessagePage({
        params: Promise.resolve({ id: M1 }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toMatch(/<div class="rti-warn" role="status"><strong>/);
    expect(html).not.toContain('grave');
    // A long file name breaks rather than pushing the attachment table off a phone.
    expect(html).toContain('<td class="wrap">IMG_20261201_093015_scan.jpg</td>');
  });
});

describe('review fixes: phones, screen readers and small targets', () => {
  it('marks each RTI cell for the phone rows: the number, the date received, the applicant, the Due', async () => {
    st.rtis = {
      requests: [
        { ...rti({ id: 'q1', rti_no: 'RTI/2026-27/0001' }), clock: clock({ daysRemaining: -14 }) },
      ],
    };
    const RtiPage = (await import('@/app/rti/page')).default;
    const html = render(await RtiPage());
    expect(html).toContain(
      '<td class="list-title"><a href="/rti/q1" class="case-link">RTI/2026-27/0001</a>',
    );
    expect(html).toContain('<td class="mono list-aside" data-label="Received">20 Nov 26</td>');
    expect(html).toContain('<td class="list-who">Test Applicant A</td>');
    expect(html).toContain(
      '<td class="num list-end" data-label="Due"><span class="rti-days late">14d over</span>',
    );
  });

  it('never cuts the register case number, so a cancelled row keeps its chip', async () => {
    st.register = {
      rows: [
        {
          case_file_id: 'c1',
          'Sl. No.': 44,
          'Case No.': 'KSDC/COMP/2026-27/0044',
          Status: 'Cancelled',
        },
      ],
    };
    const RegisterPage = (await import('@/app/register/page')).default;
    const html = render(await RegisterPage({ searchParams: Promise.resolve({}) }));
    expect(html).toMatch(
      /<td class="case-no"><a href="\/cases\/c1" class="case-link"><s>KSDC\/COMP\/2026-27\/0044<\/s><\/a><span class="chip chip-cancelled"/,
    );
  });

  it('puts each mail assistant tile’s label before its number, as the Dashboard does', async () => {
    const ReportPage = (await import('@/app/intake/assistant/page')).default;
    const html = render(await ReportPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('<span class="k">Suggestions</span><span class="v">2</span>');
    expect(html).toContain('<span class="k">You agreed</span><span class="v v-decision">');
    expect(html).not.toMatch(/<span class="v[^"]*">[^<]*<\/span><span class="k">/);
  });
});

describe('screens.css, second half', () => {
  const css = readFileSync(join(process.cwd(), 'app', 'screens.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
    sel: (m[1] ?? '').trim(),
    body: m[2] ?? '',
  }));
  const own = (sel: string) => rules.filter((r) => r.sel.split(',').some((x) => x.trim() === sel));

  it('has no viewport breakpoint left: every one is a container query on the content area', () => {
    const media = [...css.matchAll(/@media\s*([^{]+)\{/g)].map((m) => (m[1] ?? '').trim());
    // `screen` is the Case history's on-screen block (step 9), not a breakpoint.
    for (const q of media) expect(['(forced-colors: active)', 'screen']).toContain(q);
    // Left-aligned once the header has wrapped (under 900 px of content area), not at 760.
    expect(css).toMatch(
      /@container app \(max-width: 899px\) \{\s*\.intake-head-actions \{\s*align-items: flex-start;/,
    );
  });

  it('draws the segmented control and hides the slashes between its segments', () => {
    expect(own('.crumbs.tabs').length).toBeGreaterThan(0);
    expect(css).toMatch(/\.crumbs\.tabs > \[aria-hidden='true'\] \{\s*display: none;\s*\}/);
    expect(own('.crumbs.tabs a.here')[0]?.body).toMatch(/background: var\(--field\)/);
  });

  it('uses red only where a period has run out', () => {
    const red = rules.filter((r) => /--seal\b/.test(r.body)).map((r) => r.sel);
    expect(red.sort()).toEqual(
      ['.rti-clock .penalty', '.rti-clock.is-late', '.rti-days.late', '.rti-warn.grave'].sort(),
    );
    for (const sel of [
      '.chip-urgent',
      '.rti-defects',
      '.rti-defects h3',
      '.suggest-note',
      '.chip-cancelled',
    ]) {
      expect(own(sel).length, sel).toBeGreaterThan(0);
      for (const { body } of own(sel)) expect(body, sel).not.toMatch(/--seal/);
    }
    expect(own('.rti-defects')[0]?.body).toMatch(/var\(--amber-soft\)/);
  });

  it('gives the tray card’s disclosures a 44 px target and its quoted words the body weight', () => {
    expect(own('.suggest-why summary')[0]?.body).toMatch(/padding: 7px 0;/);
    expect(own('.suggest-why summary')[0]?.body).toMatch(/line-height: var\(--lh-subhead\);/);
    expect(own('.suggest-why summary::after')[0]?.body).toMatch(/inset: -6px -4px;/);
    expect(own('.row .t .action-why')[0]?.body).toMatch(/font-weight: 400;/);
  });

  it('exempts the register’s case-number cell from the ellipsis', () => {
    expect(own('.register-table td.case-no')[0]?.body).toMatch(
      /max-width: none;\s*overflow: visible;/,
    );
  });

  it('gives the notice page’s inline Log out a 44 px target', () => {
    const globals = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
    expect(globals).toMatch(/\.whoami \.link-button\.inline::after \{\s*inset: -13px -6px;\s*\}/);
  });

  it('keeps no uppercase micro-labels, dotted rules, coloured side bars or monospace numbers', () => {
    expect(css).not.toMatch(/text-transform: uppercase/);
    expect(css).not.toMatch(/\bdotted\b|\bdashed\b/);
    expect(css).not.toMatch(/border-left:\s*\d+px solid/);
    const mono = rules.filter((r) => /var\(--f-mono\)/.test(r.body)).map((r) => r.sel);
    expect(mono).toEqual(['.mono']);
  });
});

describe('a reply to an ethics notice, in Inward mail', () => {
  const NOTICE = '77777777-7777-4777-8777-777777777777';
  const candidate = {
    ethicsNoticeId: NOTICE,
    noticeNo: 'KSDC/ETH/2026-27/0007',
    dentistName: 'Dr. Invented Dentist',
    sentOn: '2026-12-20',
    statusWords: 'Sent, no reply recorded',
    because: 'The subject quotes KSDC/ETH/2026-27/0007.',
  };
  const choice = { ethicsNoticeId: NOTICE, noticeNo: candidate.noticeNo, dentistName: candidate.dentistName, sentOn: candidate.sentOn };
  const other = { ethicsNoticeId: '88888888-8888-4888-8888-888888888888', noticeNo: 'KSDC/ETH/2026-27/0003', dentistName: 'Dr. Another Dentist', sentOn: '2026-12-01' };

  it('marks the tray card, with why, and sends the officer to the message to file it', async () => {
    const card = { ...message().message!, id: M1, ethics_notice: { ethicsNoticeId: NOTICE, noticeNo: candidate.noticeNo, because: candidate.because } };
    st.tray = { status: 'unfiled', messages: [card] };
    const TrayPage = (await import('@/app/intake/page')).default;
    const html = render(await TrayPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('<span class="chip">Reply to an ethics notice?</span>');
    expect(html).toContain('The subject quotes KSDC/ETH/2026-27/0007.');
    expect(html).toContain(`href="/intake/${M1}#notice-reply"`);
    expect(html).toContain('Open it to file it under KSDC/ETH/2026-27/0007');
  });

  it('offers the notice first on the message page, and a different one folded away', async () => {
    st.message = { ...message({ id: M1 }), notices: { candidates: [candidate], filedOn: null, sent: [choice, other] } };
    const Page = (await import('@/app/intake/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: M1 }), searchParams: Promise.resolve({}) }));
    expect(html).toContain('A reply to an ethics notice?');
    expect(html).toContain(`href="/ethics/${NOTICE}"`);
    expect(html).toContain('File as the reply to this notice');
    expect(html).toContain('It is a reply to a different notice');
    // The one already offered is not repeated in the list of others.
    expect(html).toContain(`<option value="${other.ethicsNoticeId}">`);
    expect(html).not.toContain(`<option value="${NOTICE}">`);
    // It comes before the complaint buttons: this message is probably not a complaint.
    expect(html.indexOf('id="notice-reply"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="notice-reply"')).toBeLessThan(html.indexOf('Open a case'));
  });

  it('keeps it folded away at the end when the message names no notice, and shows nothing with no notices sent', async () => {
    const Page = (await import('@/app/intake/[id]/page')).default;
    st.message = { ...message({ id: M1 }), notices: { candidates: [], filedOn: null, sent: [choice] } };
    let html = render(await Page({ params: Promise.resolve({ id: M1 }), searchParams: Promise.resolve({}) }));
    expect(html).not.toContain('A reply to an ethics notice?');
    expect(html).toContain('This is a reply to an ethics notice');
    expect(html.indexOf('id="notice-reply"')).toBeGreaterThan(html.indexOf('Open a case'));

    st.message = { ...message({ id: M1 }), notices: { candidates: [], filedOn: null, sent: [] } };
    html = render(await Page({ params: Promise.resolve({ id: M1 }), searchParams: Promise.resolve({}) }));
    expect(html).not.toContain('id="notice-reply"');
    // And a route that does not send the field yet draws the page as before.
    st.message = message({ id: M1 });
    html = render(await Page({ params: Promise.resolve({ id: M1 }), searchParams: Promise.resolve({}) }));
    expect(html).not.toContain('id="notice-reply"');
  });

  it('says where a message filed under a notice went, and offers nothing more', async () => {
    const filed = message({ id: M1, status: 'filed', matched_rung: 'officer' });
    filed.attachments[0]!.document_id = 'd1';
    filed.attachments[0]!.document_status = 'stored';
    st.message = {
      ...filed,
      notices: { candidates: [], filedOn: { ethicsNoticeId: NOTICE, noticeNo: candidate.noticeNo, dentistName: candidate.dentistName }, sent: [] },
    };
    const Page = (await import('@/app/intake/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: M1 }), searchParams: Promise.resolve({}) }));
    const flat = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(flat).toContain('Already filed Under ethics notice KSDC/ETH/2026-27/0007 , as the reply from Dr. Invented Dentist.');
    expect(html).toContain(`href="/ethics/${NOTICE}"`);
    expect(flat).toContain('On the notice');
    expect(flat).not.toContain('On the case file');
    expect(html).not.toContain('id="notice-reply"');
  });
});
