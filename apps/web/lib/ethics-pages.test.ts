import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  EthicsNotice,
  EthicsNoticeDraft,
  EthicsNoticeFile,
  EthicsNoticeListRow,
  EthicsOptions,
} from '@/lib/api';

/**
 * The Ethics notices pages, drawn without a browser: the register's lists, the form, and
 * a notice's own page before it is sent, after, and cancelled.
 *
 * Every dentist, clinic and address here is invented.
 */

const st = vi.hoisted(() => ({
  register: null as unknown,
  file: null as unknown,
  draft: null as unknown,
  missing: false,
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
vi.mock('@/lib/api', async (orig) => {
  const actual = await orig<typeof import('@/lib/api')>();
  return {
    ...actual,
    fetchEthicsRegister: async () => st.register,
    fetchEthicsNotice: async () => {
      if (st.missing) throw new actual.ApiError(404, 'That notice is not in the register.');
      return st.file;
    },
    fetchEthicsDraft: async () => st.draft,
  };
});
// Fixed, so "3 days ago" does not depend on the day the tests run.
vi.mock('@/lib/today', () => ({ todayInIndia: () => '2026-12-22' }));

const N1 = '11111111-1111-4111-8111-111111111111';

const OPTIONS: EthicsOptions = {
  replyDays: 7,
  violations: [
    { code: 'advert_false_promises', label: 'Advertisement involving false promises', clauses: ['8.1.1'] },
    { code: 'unrecognised_degree', label: 'Displaying an unrecognised degree', clauses: ['3.4.2', '8.9.3'] },
  ],
};

function notice(over: Partial<EthicsNotice> = {}): EthicsNotice {
  return {
    id: N1,
    notice_no: 'KSDC/ETH/2026-27/0007',
    fiscal_year: '2026-27',
    register_sl_no: 7,
    found_on: '2026-12-18',
    source: 'reported_by_dentist',
    source_note: 'Told by Informant Person',
    dentist_name: 'Dr. Invented Dentist',
    registration_no: 'T-1001',
    clinic_name: 'Invented Dental Care',
    place: 'Mysuru',
    address_lines: [],
    email: null,
    mobile: null,
    email_source: null,
    email_source_note: null,
    search_notes: 'Not in the registration file.',
    violations: [{ code: 'advert_false_promises', label: 'Advertisement involving false promises', clauses: ['8.1.1'] }],
    what_was_found: 'An advertisement promising "painless implants, 50% off".',
    medium: 'instagram',
    link: 'https://instagram.example/invented',
    asks_to_stop: true,
    asks_for_explanation: false,
    reply_days: 7,
    sent_on: null,
    sent_by: null,
    reply_received_on: null,
    outcome: null,
    outcome_note: null,
    outcome_on: null,
    cancelled_at: null,
    cancellation_reason: null,
    created_at: '2026-12-19T05:00:00.000Z',
    ...over,
  };
}

const listRow = (over: Partial<EthicsNoticeListRow>): EthicsNoticeListRow => ({
  ...notice(),
  status: 'email_needed',
  status_words: 'Email address needed',
  ...over,
});

function file(n: EthicsNotice, over: Partial<EthicsNoticeFile> = {}): EthicsNoticeFile {
  return {
    notice: n,
    status: 'email_needed',
    statusWords: 'Email address needed',
    letter: null,
    replies: [],
    documents: [],
    earlier: [],
    cases: [],
    known: [],
    options: OPTIONS,
    ...over,
  };
}

const DRAFT: EthicsNoticeDraft = {
  correspondenceId: null,
  subject: 'Notice regarding violation of the Code of Ethics [KSDC/ETH/2026-27/0007]',
  body: 'To,\nDr. Invented Dentist\n\nRespected Doctor,\n\nIt has come to the notice of the Council that:',
  edited: false,
  outOfDate: false,
  composedOn: '2026-12-22',
};

const render = (el: ReactElement) => renderToStaticMarkup(el);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

beforeEach(() => {
  st.register = { notices: [], options: OPTIONS };
  st.file = file(notice());
  st.draft = DRAFT;
  st.missing = false;
});

// Loaded once, on their own clock: see mail-rti-pages.test.ts.
beforeAll(async () => {
  await import('@/app/ethics/page');
  await import('@/app/ethics/new/page');
  await import('@/app/ethics/[id]/page');
  await import('@/app/ethics/[id]/edit/page');
}, 60_000);

describe('the register of ethics notices', () => {
  it('says so when there are none, and offers to enter one', async () => {
    const Page = (await import('@/app/ethics/page')).default;
    const html = render(await Page());
    expect(html).toContain('<h1>Ethics notices</h1>');
    expect(html).toContain('No ethics notices yet.');
    expect(html).toContain('<a href="/ethics/new" class="button-link button-strong">New notice</a>');
    expect(html).not.toContain('<table');
  });

  it('lists what cannot go yet first, then what is ready, then what has gone', async () => {
    st.register = {
      options: OPTIONS,
      notices: [
        listRow({ id: 'a', notice_no: 'KSDC/ETH/2026-27/0001', status: 'finished', status_words: 'Complied', sent_on: '2026-12-10', sent_by: 'email', outcome: 'complied', outcome_on: '2026-12-15', email: 'a@example.test' }),
        listRow({ id: 'b', notice_no: 'KSDC/ETH/2026-27/0002', status: 'ready', status_words: 'Ready to send', email: 'b@example.test' }),
        listRow({ id: 'c', notice_no: 'KSDC/ETH/2026-27/0003' }),
        listRow({ id: 'd', notice_no: 'KSDC/ETH/2026-27/0004', status: 'cancelled', status_words: 'Cancelled', cancelled_at: '2026-12-20T05:00:00.000Z', cancellation_reason: 'Entered twice.' }),
      ],
    };
    const Page = (await import('@/app/ethics/page')).default;
    const html = render(await Page());

    expect(text(html)).toContain('2 not yet sent');
    expect(text(html)).toContain('1 sent');
    const heads = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => text(m[1]!).trim());
    expect(heads).toEqual(['Email address needed 1', 'Ready to send 1', 'Sent 1', 'Cancelled 1']);

    // The one waiting for an address shows where the officer has looked, and how long it has sat.
    expect(html).toContain('Not in the registration file.');
    expect(html).toContain('3 days ago');
    // The one ready shows where it will go; the sent one, how it stands.
    expect(html).toContain('b@example.test');
    expect(html).toContain('Complied');
    expect(html).toContain('Entered twice.');
    // Nothing on this page is late, so nothing is red or marked overdue.
    expect(html).not.toMatch(/overdue|late|chip-urgent/);
  });

  it('gives the sent notices a labelled search box', async () => {
    st.register = {
      options: OPTIONS,
      notices: [listRow({ status: 'sent', status_words: 'Sent, no reply recorded', sent_on: '2026-12-10', sent_by: 'speed_post' })],
    };
    const Page = (await import('@/app/ethics/page')).default;
    const html = render(await Page());
    expect(html).toContain('<label for="eth-search">Find a notice</label>');
    expect(html).toContain('Speed post');
    expect(html).toContain('Sent, no reply recorded');
  });
});

describe('entering a notice', () => {
  it('offers the list to tick from, with each clause, and says the informant is never printed', async () => {
    const Page = (await import('@/app/ethics/new/page')).default;
    const html = render(await Page());
    expect(html).toContain('<h1>New ethics notice</h1>');
    expect(html).toContain('Advertisement involving false promises');
    expect(html).toContain('Clause 8.1.1');
    expect(html).toContain('Clauses 3.4.2, 8.9.3');
    expect(html).toContain('Something else, in your own words');
    expect(text(html)).toContain('It is never printed on the notice');
    // The address is optional: the notice can be entered before it is found.
    expect(text(html)).toContain('Email address, if you already have it');
    // Every field has a label.
    const inputs = [...html.matchAll(/<(?:input|select|textarea)[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
    for (const id of inputs) expect(html).toContain(`for="${id}"`);
    // The days come from the council's setting.
    expect(html).toMatch(/id="replyDays"[^>]*value="7"/);
  });

  it('opens a notice not yet sent for changing, filled in, without the address fields', async () => {
    const Page = (await import('@/app/ethics/[id]/edit/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    expect(html).toContain('Change the details of KSDC/ETH/2026-27/0007');
    expect(html).toMatch(/id="dentistName"[^>]*value="Dr. Invented Dentist"/);
    expect(html).toContain('Save the changes');
    expect(text(html)).not.toContain('Email address, if you already have it');
  });
});

describe('a notice', () => {
  it('before it is sent: what was found, the search for an address, the wording, and the way out', async () => {
    st.file = file(notice(), {
      known: [
        { from: 'notice', ref: 'KSDC/ETH/2025-26/0002', name: 'Dr. Invented Dentist', registrationNo: 'T-1001', clinicName: null, place: null, addressLines: [], email: 'old@invented.example', mobile: null },
      ],
      earlier: [
        { id: '22222222-2222-4222-8222-222222222222', notice_no: 'KSDC/ETH/2025-26/0002', sent_on: '2026-02-03', violations: [{ code: 'x', label: 'Signboard too large', clauses: ['8.1.5'] }], status_words: 'Complied', same_registration: true },
      ],
      cases: [{ id: '33333333-3333-4333-8333-333333333333', case_number: 'KSDC/COMP/2026-27/0003', same_registration: false }],
    });
    const Page = (await import('@/app/ethics/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    const t = text(html);

    expect(html).toContain('<span class="here">KSDC/ETH/2026-27/0007</span>');
    expect(t).toContain('Dr. Invented Dentist \u00b7 Reg. T-1001 \u00b7 Email address needed');
    expect(html).toContain(`href="/ethics/${N1}/edit"`);

    expect(t).toContain('An advertisement promising "painless implants, 50% off".');
    expect(t).toContain('Advertisement involving false promises Clause 8.1.1');
    expect(t).toContain('Instagram: https://instagram.example/invented');
    expect(t).toContain('Kept in the register only; never printed on the notice.');
    expect(t).toContain('To stop, and to remove it, within 7 days');

    // The address the Council used before is one press away.
    expect(t).toContain('Already in the register');
    expect(html).toContain('old@invented.example');
    expect(html).toContain('Use this address');
    expect(html).toContain('Search the web for this clinic (opens in a new tab)');
    expect(html).toMatch(/href="https:\/\/www\.google\.com\/search\?q=[^"]+" target="_blank" rel="noopener noreferrer"/);

    // The wording, with nowhere to send it yet.
    expect(t).toContain('No email address yet');
    expect(html).toContain('It has come to the notice of the Council that:');
    expect(html).toContain('Copy the wording');
    expect(html).toContain('I have sent this');
    expect(html).not.toContain('Copy the address');

    // The same dentist before, and a namesake on a complaint.
    expect(html).toContain('href="/ethics/22222222-2222-4222-8222-222222222222"');
    expect(html).toContain('href="/cases/33333333-3333-4333-8333-333333333333"');
    expect(t).toContain('Same name only: check it is the same dentist.');

    expect(html).toContain('Cancel this notice');
    // Not sent, so there is nothing to record afterwards.
    expect(html).not.toContain('id="afterwards"');
  });

  it('with an address: offers to copy it, and to send by email', async () => {
    st.file = file(notice({ email: 'clinic@invented.example', email_source: 'phone_call' }), {
      status: 'ready',
      statusWords: 'Ready to send',
    });
    st.draft = { ...DRAFT, edited: true, outOfDate: true, correspondenceId: 'c1' };
    const Page = (await import('@/app/ethics/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    const t = text(html);
    expect(html).toContain('Copy the address');
    expect(t).toContain('Found: Phone call to the clinic');
    expect(html).toMatch(/<option value="email" selected="">Email<\/option>/);
    // Their own wording, and the details have moved on since.
    expect(t).toContain('The details of this notice have changed since you edited the wording');
    expect(html).toContain('Start again from the details');
  });

  it('after it is sent: the letter as it went, replies, and how it ended - and nothing to change', async () => {
    st.file = file(
      notice({ email: 'clinic@invented.example', email_source: 'phone_call', sent_on: '2026-12-20', sent_by: 'email', reply_received_on: '2026-12-21' }),
      {
        status: 'replied',
        statusWords: 'Reply received',
        letter: { id: 'c1', subject: DRAFT.subject, body: DRAFT.body, sentAt: '2026-12-20T06:30:00.000Z', despatchNo: 'KSDC/901/2026-27' },
        replies: [{ id: 'r1', receivedAt: '2026-12-21T06:30:00.000Z', fromEmail: 'clinic@invented.example', subject: 'Re', body: 'The page has been taken down.' }],
      },
    );
    const Page = (await import('@/app/ethics/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    const t = text(html);

    expect(t).toContain('Reply received \u00b7 sent 20 Dec 2026');
    expect(t).toContain('20 Dec 2026, email to clinic@invented.example');
    expect(t).toContain('Outward number KSDC/901/2026-27');
    expect(t).toContain('The notice as it went. It can no longer be changed.');
    expect(t).toContain('The page has been taken down.');
    expect(html).toContain('Record the reply');
    expect(html).toContain('Record how it ended');
    // "No reply" is not offered once a reply is recorded.
    expect(html).not.toContain('<option value="no_reply">');
    expect(html).toContain('<option value="complied">Complied</option>');

    // Nothing that changes a sent notice is on the page.
    expect(html).not.toContain(`/ethics/${N1}/edit`);
    expect(html).not.toContain('I have sent this');
    expect(html).not.toContain('Cancel this notice');
    expect(html).not.toContain('id="email"');
  });

  it('lists the evidence filed, each file a link that opens it, and offers to file more', async () => {
    st.file = file(notice(), {
      documents: [
        { id: '44444444-4444-4444-8444-444444444444', title: 'Screenshot of the advertisement', document_class: 'violation_evidence', status: 'stored', original_filename: 'advert.png', mime_type: 'image/png', size_bytes: '204800', created_at: '2026-12-19T05:00:00.000Z' },
        { id: '55555555-5555-4555-8555-555555555555', title: 'Wrong file', document_class: 'other', status: 'misfiled_withdrawn', original_filename: 'x.pdf', mime_type: 'application/pdf', size_bytes: '10', created_at: '2026-12-19T05:00:00.000Z' },
      ],
    });
    const Page = (await import('@/app/ethics/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    const t = text(html);
    expect(t).toContain('Evidence 2 files');
    expect(t).toContain('Screenshot of the advertisement advert.png \u00b7 filed 19 Dec 2026 Evidence of the violation 200 KB Open');
    expect(html).toContain('href="/v1/documents/44444444-4444-4444-8444-444444444444/download?open=1"');
    // A withdrawn file is listed, marked, and cannot be opened.
    expect(html).not.toContain('55555555-5555-4555-8555-555555555555/download');
    expect(t).toContain('withdrawn');
    expect(html).toContain('type="file"');
  });

  it('says why a screenshot matters when none is filed, and takes none on a cancelled notice', async () => {
    const Page = (await import('@/app/ethics/[id]/page')).default;
    let html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    expect(text(html)).toContain('Evidence none filed');
    expect(text(html)).toContain('the copy here is then the only proof it was there');
    expect(html).toContain('type="file"');

    st.file = file(notice({ cancelled_at: '2026-12-20T05:00:00.000Z', cancellation_reason: 'Entered twice.' }), {
      status: 'cancelled',
      statusWords: 'Cancelled',
    });
    html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    expect(text(html)).toContain('Nothing was filed on this notice.');
    expect(html).not.toContain('type="file"');
  });

  it('cancelled: says why, offers to bring it back, and shows no wording', async () => {
    st.file = file(notice({ cancelled_at: '2026-12-20T05:00:00.000Z', cancellation_reason: 'Entered twice.' }), {
      status: 'cancelled',
      statusWords: 'Cancelled',
    });
    const Page = (await import('@/app/ethics/[id]/page')).default;
    const html = render(await Page({ params: Promise.resolve({ id: N1 }) }));
    expect(text(html)).toContain('was cancelled on 20 Dec 2026 and was never sent. Reason: Entered twice.');
    expect(html).toContain('Bring this notice back');
    expect(html).not.toContain('id="notice"');
    expect(html).not.toContain('Copy the wording');
  });

  it('answers "not found" for a cut-short link, and for a notice that is not there', async () => {
    const Page = (await import('@/app/ethics/[id]/page')).default;
    await expect(Page({ params: Promise.resolve({ id: 'abc' }) })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    st.missing = true;
    await expect(Page({ params: Promise.resolve({ id: N1 }) })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });
});
