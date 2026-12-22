'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { FrameIdentity } from '@/lib/frame-identity';
import { isBarePath } from '@/lib/nav';
import type { NavCounts } from '@/lib/nav-counts';
import { Sidebar } from './sidebar';
import { useFreshOnReturn } from './use-fresh-on-return';
import { useNavCounts } from './use-nav-counts';

/**
 * Every page, with or without the sidebar (plan 3.1).
 *
 * Framed when the officer is signed in (the layout found an identity) and the address is not
 * one of the bare pages: sign-in and the two printed pages. The tree has the same shape
 * either way, so a page's content never remounts when the sidebar comes or goes.
 *
 * Bare, it is two plain divs with no class rule of their own: every frame rule in
 * globals.css sits under .app-framed, so the printed case history and issued copies print
 * exactly as they did. Framed, the content wrapper is the skip link's target (`#content`,
 * focusable from script only) and the `app` size container the page breakpoints follow.
 *
 * The sidebar's counts are kept here rather than in the sidebar: this frame stays mounted on
 * the bare pages, so leaving for a printed page and coming back neither loses them nor
 * shows the layout's older copy; logging out forgets them. `counts` is the layout's; none
 * means no badges.
 */
export function AppFrame({
  identity,
  counts = null,
  apiUrl,
  children,
}: {
  identity: FrameIdentity | null;
  counts?: NavCounts | null;
  apiUrl: string;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '/';
  const framed = identity !== null && !isBarePath(pathname);
  const shown = useNavCounts({ server: counts, pathname, signedIn: identity !== null, enabled: framed, apiUrl });
  // And the page under it, on the same occasions (use-fresh-on-return.ts).
  useFreshOnReturn(framed);
  return (
    <div className={framed ? 'app app-framed ui' : 'app'}>
      {framed && <Sidebar identity={identity} counts={shown} apiUrl={apiUrl} pathname={pathname} />}
      <div className="app-main" id={framed ? 'content' : undefined} tabIndex={framed ? -1 : undefined}>
        {children}
      </div>
    </div>
  );
}
