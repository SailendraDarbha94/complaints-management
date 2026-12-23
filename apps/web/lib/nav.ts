import type { Route } from 'next';

/**
 * The sidebar's items, and which one an address belongs to.
 *
 * Pure, so it is tested without a browser (nav.test.ts). The sidebar draws NAV_ITEMS in
 * this order, six of them with a count (nav-counts.ts); the narrow top bar shows
 * sectionTitle(); the frame is left off wherever isBarePath() says, which is sign-in and
 * the two printed pages.
 */

export type NavIcon =
  | 'dashboard'
  | 'cases'
  | 'inward'
  | 'rti'
  | 'ethics'
  | 'register'
  | 'archive'
  | 'followups';

/**
 * Which number a link's badge shows (nav-counts.ts): always exactly what that page lists.
 * The Dashboard has none, being the summary of the others, and nor has the Register, the
 * whole book, whose size is nothing to act on.
 */
export type NavCountKind = 'cases' | 'inwardMail' | 'rti' | 'ethics' | 'archive' | 'followUps';

export interface NavItem {
  label: string;
  href: Route;
  icon: NavIcon;
  count?: NavCountKind;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', href: '/', icon: 'dashboard' },
  { label: 'Cases', href: '/cases', icon: 'cases', count: 'cases' },
  { label: 'Inward mail', href: '/intake', icon: 'inward', count: 'inwardMail' },
  { label: 'RTI', href: '/rti', icon: 'rti', count: 'rti' },
  { label: 'Ethics notices', href: '/ethics', icon: 'ethics', count: 'ethics' },
  { label: 'Register', href: '/register', icon: 'register' },
  { label: 'Archive', href: '/archive', icon: 'archive', count: 'archive' },
  { label: 'Follow-ups', href: '/today', icon: 'followups', count: 'followUps' },
];

/** The address without its query or fragment, and without a trailing slash. */
function pathOnly(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

/**
 * The item to show as current for an address, or null when none is.
 *
 * Dashboard only for `/` itself (every address starts with `/`); every other item for its
 * own address and anything under it. So a case's page, `/cases/<id>`, is under Cases - even
 * a closed one, since the address cannot say; that page's own crumbs lead to the Archive.
 */
export function activeHref(pathname: string): Route | null {
  const path = pathOnly(pathname);
  for (const item of NAV_ITEMS) {
    if (item.href === '/') {
      if (path === '/') return item.href;
    } else if (path === item.href || path.startsWith(`${item.href}/`)) {
      return item.href;
    }
  }
  return null;
}

/**
 * Pages drawn without the sidebar: signing in, and the two printed pages (the case history
 * and an issued copy), which must print exactly as they always have.
 */
export function isBarePath(pathname: string): boolean {
  const path = pathOnly(pathname);
  return path === '/signin' || /^\/cases\/[^/]+\/history(\/|$)/.test(path);
}

/** What the narrow top bar says: the current section's name, or the register's. */
export function sectionTitle(pathname: string): string {
  const href = activeHref(pathname);
  return NAV_ITEMS.find((item) => item.href === href)?.label ?? 'Complaints Register';
}

/** Honorifics left out of the footer's initials, so "Dr. Asha Rao" is AR, not DR. */
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'prof', 'smt', 'sri', 'shri', 'kum']);

/**
 * The letters in the footer's circle: the first and last words of the name, ignoring titles
 * such as "Dr.", or one letter for a single word or an email address (the footer's fallback
 * when the name is empty). Never empty: a name with no letters at all gives "?".
 */
export function initials(name: string): string {
  const local = name.includes('@') ? (name.split('@', 1)[0] ?? '') : name;
  const words = local
    .split(/[\s._-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((w) => w.length > 0);
  const named = words.filter((w) => !TITLES.has(w.toLowerCase()));
  const use = named.length > 0 ? named : words;
  if (use.length === 0) return '?';
  const first = use[0]!;
  const last = use[use.length - 1]!;
  const letters = name.includes('@') || use.length === 1 ? first.charAt(0) : first.charAt(0) + last.charAt(0);
  return letters.toUpperCase();
}
