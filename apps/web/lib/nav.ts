import type { Route } from 'next';

/**
 * The sidebar's items, and which one an address belongs to.
 *
 * Pure, so it is tested without a browser (nav.test.ts). The sidebar draws NAV_ITEMS in
 * this order; the narrow top bar shows sectionTitle(); the frame is left off wherever
 * isBarePath() says, which is sign-in and the two printed pages.
 */

export type NavIcon =
  | 'dashboard'
  | 'cases'
  | 'inward'
  | 'rti'
  | 'register'
  | 'archive'
  | 'followups';

export interface NavItem {
  label: string;
  href: Route;
  icon: NavIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Dashboard', href: '/', icon: 'dashboard' },
  { label: 'Cases', href: '/cases', icon: 'cases' },
  { label: 'Inward mail', href: '/intake', icon: 'inward' },
  { label: 'RTI', href: '/rti', icon: 'rti' },
  { label: 'Register', href: '/register', icon: 'register' },
  { label: 'Archive', href: '/archive', icon: 'archive' },
  { label: 'Follow-ups', href: '/today', icon: 'followups' },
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
