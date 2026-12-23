import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppFrame } from '@/app/components/app-frame';
import { SidebarContent } from '@/app/components/sidebar';
import { ApiError } from './api';
import { frameNavCounts } from './frame-identity';
import type { NavCounts } from './nav-counts';

/**
 * The counts beside the sidebar's links, as drawn: the digits in a capsule a screen reader
 * does not hear, the same number in words that it does, as part of the link's name -
 * "Cases 4 open" - and red only for lateness, never without the alert icon. The Dashboard
 * and the Register have none, and with no counts there are no badges at all. Also the
 * layout's read of them, which must never throw or redirect.
 */

const pathname = vi.hoisted(() => ({ current: '/' }));
const fetchNavCounts = vi.hoisted(() => vi.fn<() => Promise<unknown>>());

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => pathname.current,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

// next/link needs the app router's context, which a static render has not got.
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  fetchNavCounts,
}));

const COUNTS: NavCounts = {
  cases: 4,
  inwardMail: 2,
  rti: 0,
  rtiLate: 0,
  ethics: 2,
  archive: 31,
  followUps: 13,
  followUpsOverdue: 9,
};

const IDENTITY = { name: 'Dr. Asha Rao' };

function sidebar(counts: NavCounts | null | undefined, path = '/'): string {
  return renderToStaticMarkup(
    createElement(SidebarContent, { identity: IDENTITY, counts, apiUrl: 'http://api.test', pathname: path }),
  );
}

interface Link {
  href: string;
  /** What a screen reader announces: the text, less anything aria-hidden. */
  name: string;
  current: boolean;
  /** The capsule: its digits and its classes, or null. */
  badge: { text: string; className: string } | null;
  /** Whether the capsule leads with the alert icon: lateness told by more than colour. */
  alert: boolean;
}

function links(html: string): Link[] {
  const nav = html.match(/<nav class="app-nav" aria-label="Main">([\s\S]*?)<\/nav>/)?.[1] ?? '';
  return [...nav.matchAll(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => {
    const inner = m[3]!;
    const badge = inner.match(/<span class="(app-nav-badge[^"]*)" aria-hidden="true">([\s\S]*?)<\/span>/);
    const name = inner
      .replace(/<svg[\s\S]*?<\/svg>/g, '')
      .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')
      .replace(/<[^>]+>/g, '');
    return {
      href: m[1]!,
      name,
      current: /aria-current="page"/.test(m[2]!),
      badge: badge ? { text: badge[2]!.replace(/<svg[\s\S]*?<\/svg>/g, ''), className: badge[1]! } : null,
      alert: /<svg class="icon"/.test(badge?.[2] ?? ''),
    };
  });
}

const byLabel = (html: string) => Object.fromEntries(links(html).map((l) => [l.href, l]));

describe('the sidebar’s badges', () => {
  it('puts each page’s number on its link, and none on the Dashboard or the Register', () => {
    expect(links(sidebar(COUNTS)).map((l) => [l.href, l.badge?.text ?? null])).toEqual([
      ['/', null],
      ['/cases', '4'],
      ['/intake', '2'],
      ['/rti', '0'],
      ['/ethics', '2'],
      ['/register', null],
      ['/archive', '31'],
      ['/today', '13'],
    ]);
  });

  it('names each link with its number in words, and hides the digits from screen readers', () => {
    expect(links(sidebar({ ...COUNTS, rti: 3, rtiLate: 1 })).map((l) => l.name)).toEqual([
      'Dashboard',
      'Cases 4 open',
      'Inward mail 2 waiting',
      'RTI 3 open, 1 past its due date',
      'Ethics notices 2 not yet sent',
      'Register',
      'Archive 31 closed',
      'Follow-ups 13 need you, 9 overdue',
    ]);
    const html = sidebar(COUNTS);
    // The words are in the link, visually hidden; the capsule is aria-hidden. They start
    // with a space, not a comma: the label and the words are separate boxes in the link's
    // flex row, and Chrome puts a space between them in the name ("Cases , 4 open").
    expect(html).toContain(
      '<span class="app-nav-label">Cases</span><span class="app-nav-words"> 4 open</span>' +
        '<span class="app-nav-badge" aria-hidden="true">4</span>',
    );
  });

  it('shows zero as "0", in the same capsule, marked quieter, and says so', () => {
    const rti = byLabel(sidebar(COUNTS))['/rti']!;
    expect(rti.badge).toEqual({ text: '0', className: 'app-nav-badge app-nav-badge-zero' });
    expect(rti.name).toBe('RTI 0 open');
  });

  it('shows more than 999 as "999+", and says the real number', () => {
    const archive = byLabel(sidebar({ ...COUNTS, archive: 1204 }))['/archive']!;
    expect(archive.badge?.text).toBe('999+');
    expect(archive.name).toBe('Archive 1204 closed');
  });

  it('is red only on Follow-ups with a reminder overdue and on RTI with an application past its date', () => {
    const red = (counts: NavCounts) =>
      links(sidebar(counts))
        .filter((l) => l.badge?.className.includes('app-nav-badge-late'))
        .map((l) => l.href);

    expect(red(COUNTS)).toEqual(['/today']);
    expect(red({ ...COUNTS, rti: 3, rtiLate: 1 })).toEqual(['/rti', '/today']);
    expect(red({ ...COUNTS, followUpsOverdue: 0 })).toEqual([]);
    // Lots of everything else is still not late.
    expect(red({ ...COUNTS, cases: 900, inwardMail: 150, archive: 4000, followUpsOverdue: 0 })).toEqual([]);
  });

  it('never tells lateness by colour alone: a late capsule leads with the alert icon, and only a late one', () => {
    for (const path of ['/', '/rti', '/today']) {
      const all = links(sidebar({ ...COUNTS, rti: 3, rtiLate: 1, archive: 1204 }, path));
      expect(all.filter((l) => l.alert).map((l) => l.href)).toEqual(['/rti', '/today']);
      // The digits are still the count, and the icon is hidden with them.
      expect(all.filter((l) => l.alert).map((l) => l.badge?.text)).toEqual(['3', '13']);
      expect(all.find((l) => l.href === '/today')?.name).toBe('Follow-ups 13 need you, 9 overdue');
    }
    const html = sidebar(COUNTS);
    expect(html).toMatch(
      /<span class="app-nav-badge app-nav-badge-late" aria-hidden="true"><svg class="icon"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>13<\/span>/,
    );
    // Calm counts carry no icon, however large.
    const calm = links(sidebar({ ...COUNTS, followUpsOverdue: 0, cases: 900, archive: 4000 }));
    expect(calm.some((l) => l.alert)).toBe(false);
  });

  it('keeps the current page marked as it was, its badge with it', () => {
    const cases = byLabel(sidebar(COUNTS, '/cases/abc'))['/cases']!;
    expect(cases.current).toBe(true);
    expect(cases.badge).toEqual({ text: '4', className: 'app-nav-badge' });
    expect(links(sidebar(COUNTS, '/cases/abc')).filter((l) => l.current)).toHaveLength(1);
  });

  it.each([
    ['no counts yet', null],
    ['counts left out', undefined],
  ])('draws no badges, and no words, with %s', (_name, counts) => {
    const html = sidebar(counts);
    expect(html).not.toContain('app-nav-badge');
    expect(html).not.toContain('app-nav-words');
    expect(links(html).map((l) => l.name)).toEqual([
      'Dashboard',
      'Cases',
      'Inward mail',
      'RTI',
      'Ethics notices',
      'Register',
      'Archive',
      'Follow-ups',
    ]);
  });
});

describe('AppFrame, with the layout’s counts', () => {
  const frame = (path: string, counts: NavCounts | null, identity: { name: string } | null = IDENTITY) => {
    pathname.current = path;
    return renderToStaticMarkup(
      createElement(AppFrame, {
        identity,
        counts,
        apiUrl: 'http://api.test',
        children: createElement('main', { className: 'shell' }, 'the page'),
      }),
    );
  };

  it('draws them in the sidebar on the first render, before anything is fetched', () => {
    const html = frame('/today', COUNTS);
    expect(links(html).find((l) => l.href === '/today')?.name).toBe('Follow-ups 13 need you, 9 overdue');
  });

  it('gives the narrow top bar’s menu button no badge', () => {
    const html = frame('/today', COUNTS);
    const topbar = html.match(/<header class="app-topbar">[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(topbar).toContain('aria-label="Open menu"');
    expect(topbar).not.toContain('app-nav-badge');
  });

  it('leaves the bare pages exactly as they were', () => {
    const bare = '<div class="app"><div class="app-main"><main class="shell">the page</main></div></div>';
    expect(frame('/cases/abc/history', COUNTS)).toBe(bare);
    expect(frame('/signin', COUNTS)).toBe(bare);
    expect(frame('/cases', COUNTS, null)).toBe(bare);
  });
});

describe('frameNavCounts (the layout reading the counts)', () => {
  beforeEach(() => {
    fetchNavCounts.mockReset();
  });

  it('gives the route’s counts', async () => {
    fetchNavCounts.mockResolvedValue(COUNTS);
    expect(await frameNavCounts()).toEqual(COUNTS);
  });

  it.each([
    ['not signed in', new ApiError(401, 'Not signed in.')],
    ['not the officer', new ApiError(403, 'Only the officer.')],
    ['a failure at our end', new ApiError(500, 'Something went wrong at our end.')],
    ['an API that cannot be reached', new TypeError('fetch failed')],
  ])('gives null, and does not throw, for %s', async (_name, err) => {
    fetchNavCounts.mockRejectedValue(err);
    expect(await frameNavCounts()).toBeNull();
  });

  it('gives null for an answer of the wrong shape', async () => {
    fetchNavCounts.mockResolvedValue({ cases: 'four' });
    expect(await frameNavCounts()).toBeNull();
  });

  it("lets Next's own signals through (a redirect thrown under it)", async () => {
    const { redirect } = await import('next/navigation');
    fetchNavCounts.mockImplementation(async () => redirect('/signin'));
    await expect(frameNavCounts()).rejects.toThrow('NEXT_REDIRECT');
  });
});
