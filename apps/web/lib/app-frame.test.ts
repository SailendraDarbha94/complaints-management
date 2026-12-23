import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppFrame } from '@/app/components/app-frame';
import { ApiError, type Session } from './api';
import { frameIdentity } from './frame-identity';

/**
 * The frame around every page (plan 3.1, 5.1): the sidebar on the officer's pages, nothing
 * at all on sign-in, the two printed pages, or for anyone who is not the officer.
 *
 * Bare must be exactly two plain divs: the printed case history and the issued copies print
 * inside them, and the print check (plan 5.4) holds them to the page as it always printed.
 */

const pathname = vi.hoisted(() => ({ current: '/' }));
const fetchSession = vi.hoisted(() => vi.fn<() => Promise<Session>>());

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => pathname.current,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

// next/link needs the app router's context, which a static render has not got; the sidebar's
// links are PendingLinks, and what matters here is their address and attributes.
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  fetchSession,
}));

const PAGE = createElement('main', { className: 'shell' }, 'the page');
const BARE = '<div class="app"><div class="app-main"><main class="shell">the page</main></div></div>';

function render(path: string, identity: { name: string } | null = { name: 'Dr. Asha Rao' }): string {
  pathname.current = path;
  return renderToStaticMarkup(createElement(AppFrame, { identity, apiUrl: 'http://api.test', children: PAGE }));
}

/** The sidebar's links, in order: [address, label, current?]. */
function navLinks(html: string): Array<[string, string, boolean]> {
  const nav = html.match(/<nav class="app-nav" aria-label="Main">([\s\S]*?)<\/nav>/)?.[1] ?? '';
  return [...nav.matchAll(/<a href="([^"]*)"([^>]*)>[\s\S]*?<span class="app-nav-label">([^<]*)<\/span>/g)].map(
    (m) => [m[1]!, m[3]!, /aria-current="page"/.test(m[2]!)],
  );
}

describe('AppFrame, framed (the officer, on an ordinary page)', () => {
  it('puts the skip link first, pointing at the content', () => {
    const html = render('/');
    expect(html).toMatch(/^<div class="app app-framed ui"><a class="skip-link" href="#content">Skip to content<\/a>/);
    expect(html).toContain('<div class="app-main" id="content" tabindex="-1"><main class="shell">the page</main></div>');
  });

  it('has one Main navigation, with the eight pages in order', () => {
    const html = render('/');
    expect(html.match(/<nav /g)).toHaveLength(1);
    expect(html).toContain('<nav class="app-nav" aria-label="Main">');
    expect(navLinks(html).map(([href, label]) => [href, label])).toEqual([
      ['/', 'Dashboard'],
      ['/cases', 'Cases'],
      ['/intake', 'Inward mail'],
      ['/rti', 'RTI'],
      ['/ethics', 'Ethics notices'],
      ['/register', 'Register'],
      ['/archive', 'Archive'],
      ['/today', 'Follow-ups'],
    ]);
  });

  it.each([
    ['/', 'Dashboard'],
    ['/cases', 'Cases'],
    ['/cases/abc/compose', 'Cases'],
    ['/intake/m1', 'Inward mail'],
    ['/rti/new', 'RTI'],
    ['/register', 'Register'],
    ['/archive', 'Archive'],
    ['/today', 'Follow-ups'],
  ])('on %s marks only %s as the current page', (path, label) => {
    const current = navLinks(render(path)).filter(([, , isCurrent]) => isCurrent);
    expect(current.map(([, l]) => l)).toEqual([label]);
  });

  it('names the section in the narrow top bar, beside an "Open menu" button', () => {
    const html = render('/rti/r1');
    expect(html).toMatch(/<header class="app-topbar"><button type="button" class="app-menu-button" aria-label="Open menu"/);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('<span class="app-topbar-title">RTI</span>');
  });

  it('holds a closed menu sheet with nothing in it until it is opened', () => {
    const html = render('/');
    expect(html).toContain('<dialog id="app-drawer" class="app-drawer" aria-label="Menu"></dialog>');
  });

  it('adds no heading: the page’s own title stays its only h1', () => {
    const html = render('/');
    const frame = html.replace('<main class="shell">the page</main>', '');
    expect(frame).not.toMatch(/<h[1-6]/);
    expect(html).toContain('<p class="app-brand-name">Complaints Register</p>');
    expect(html).toContain('<p class="app-brand-council">Karnataka State Dental Council</p>');
  });

  it('shows who is signed in, with their initials, and Log out', () => {
    const html = render('/cases');
    expect(html).toContain('<span class="app-avatar" aria-hidden="true">AR</span>');
    expect(html).toContain('<span class="app-name" title="Dr. Asha Rao">Dr. Asha Rao</span>');
    expect(html).toMatch(/<button type="button" class="logout-button">[\s\S]*Log out<\/button>/);
    expect(html).not.toMatch(/sign.?out/i);
  });

  it('shows an email in the footer when that is the name it is given', () => {
    const html = render('/', { name: 'officer@ksdc.in' });
    expect(html).toContain('<span class="app-avatar" aria-hidden="true">O</span>');
    expect(html).toContain('>officer@ksdc.in</span>');
  });
});

describe('AppFrame, bare', () => {
  it.each([
    ['sign-in', '/signin'],
    ['the case history', '/cases/abc/history'],
    ['an issued copy', '/cases/abc/history/copies/xyz'],
  ])('on %s is exactly two plain divs, with no sidebar and no ui', (_name, path) => {
    expect(render(path)).toBe(BARE);
  });

  it('is exactly two plain divs for anyone the layout did not find to be the officer', () => {
    expect(render('/', null)).toBe(BARE);
    expect(render('/cases', null)).toBe(BARE);
  });
});

describe('frameIdentity (the layout asking whose sidebar to draw)', () => {
  function session(role: string, name: string, email = 'officer@ksdc.in'): Session {
    return { user: { id: 'u', email, name }, council: { councilId: 'c', role } };
  }

  beforeEach(() => {
    fetchSession.mockReset();
  });

  it('names the officer', async () => {
    fetchSession.mockResolvedValue(session('officer', 'Dr. Asha Rao'));
    expect(await frameIdentity()).toEqual({ name: 'Dr. Asha Rao' });
  });

  it('falls back to the email when the name is empty', async () => {
    fetchSession.mockResolvedValue(session('officer', ''));
    expect(await frameIdentity()).toEqual({ name: 'officer@ksdc.in' });
  });

  it.each(['committee_member', 'auditor'])('draws no sidebar for a %s', async (role) => {
    fetchSession.mockResolvedValue(session(role, 'Dr. A. Member'));
    expect(await frameIdentity()).toBeNull();
  });

  it('draws no sidebar, and does not redirect, for someone not signed in', async () => {
    fetchSession.mockRejectedValue(new ApiError(401, 'Not signed in.'));
    expect(await frameIdentity()).toBeNull();
  });

  it('draws no sidebar, and does not throw, when the API fails', async () => {
    fetchSession.mockRejectedValue(new ApiError(500, 'Something went wrong at our end.'));
    expect(await frameIdentity()).toBeNull();
    fetchSession.mockRejectedValue(new TypeError('fetch failed'));
    expect(await frameIdentity()).toBeNull();
  });

  it("lets Next's own signals through (a redirect thrown under it)", async () => {
    const { redirect } = await import('next/navigation');
    fetchSession.mockImplementation(async () => redirect('/signin'));
    await expect(frameIdentity()).rejects.toThrow('NEXT_REDIRECT');
  });
});
