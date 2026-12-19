'use client';

import { useEffect, useRef, useState } from 'react';
import { NAV_ITEMS, activeHref, initials, sectionTitle } from '@/lib/nav';
import { navBadge, type NavBadge, type NavCounts } from '@/lib/nav-counts';
import type { FrameIdentity } from '@/lib/frame-identity';
import { AlertIcon, CloseIcon, MenuIcon, NAV_ICONS } from './icons';
import { PendingLink } from './pending-link';
import { LogOutButton } from './sign-out';

/** The width at which the sidebar column replaces the top bar (plan 1.1). */
const WIDE = '(min-width: 1024px)';

/** Whether a link leads to the page already on screen (usePathname() has no query). */
function samePage(href: string, pathname: string): boolean {
  return href === pathname || `${href}/` === pathname;
}

/**
 * A link's count: the digits in a capsule at the row's right end, hidden from screen
 * readers, and the same number in words, visually hidden, read as part of the link's name -
 * "Cases 4 open". Red only for lateness (globals.css, "App frame"), and never red alone: a
 * late capsule leads with the alert icon the site puts beside anything overdue, so it still
 * stands out to an officer who cannot tell red, and in a high-contrast theme.
 *
 * The words start with a space, not a comma: the label and the words are separate boxes
 * (the link is a flex row), and Chrome already puts a space between them in the link's name,
 * which made ", 4 open" read "Cases , 4 open" on a braille display.
 */
function CountBadge({ badge }: { badge: NavBadge }) {
  const tone = badge.late ? ' app-nav-badge-late' : badge.zero ? ' app-nav-badge-zero' : '';
  return (
    <>
      <span className="app-nav-words">{` ${badge.words}`}</span>
      <span className={`app-nav-badge${tone}`} aria-hidden="true">
        {badge.late && <AlertIcon />}
        {badge.text}
      </span>
    </>
  );
}

/**
 * What the wide column and the narrow menu sheet both hold: the register's name, the seven
 * pages - five with a count beside them - and who is signed in with Log out under them.
 *
 * The two lines at the top are plain text, not a heading: each page's own large title stays
 * its only h1.
 */
export function SidebarContent({
  identity,
  counts = null,
  apiUrl,
  pathname,
  onSamePage,
}: {
  identity: FrameIdentity;
  /** The badges' numbers; none (not yet read, or unreadable) draws no badges. */
  counts?: NavCounts | null;
  apiUrl: string;
  pathname: string;
  /** Called when a link to the page already on screen is followed: nothing will navigate. */
  onSamePage?: () => void;
}) {
  const current = activeHref(pathname);
  return (
    <>
      <div className="app-brand">
        <p className="app-brand-name">Complaints Register</p>
        <p className="app-brand-council">Karnataka State Dental Council</p>
      </div>
      <nav className="app-nav" aria-label="Main">
        <ul>
          {NAV_ITEMS.map((item) => {
            const Icon = NAV_ICONS[item.icon];
            const isCurrent = item.href === current;
            const badge = navBadge(item, counts);
            return (
              <li key={item.href}>
                <PendingLink
                  href={item.href}
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={onSamePage && samePage(item.href, pathname) ? onSamePage : undefined}
                >
                  <Icon />
                  <span className="app-nav-label">{item.label}</span>
                  {badge && <CountBadge badge={badge} />}
                </PendingLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="app-account">
        <div className="app-person">
          <span className="app-avatar" aria-hidden="true">
            {initials(identity.name)}
          </span>
          <span className="app-name" title={identity.name}>
            {identity.name}
          </span>
        </div>
        <LogOutButton apiUrl={apiUrl} />
      </div>
    </>
  );
}

/**
 * The sidebar, on every signed-in page but sign-in and the two printed pages (AppFrame
 * decides where).
 *
 * - First, a "Skip to content" link, hidden until focused, so the keyboard does not walk
 *   eight controls on every page.
 * - Wide screens: a fixed column (the aside).
 * - Narrow screens: a top bar with the section's name and a menu button that opens the same
 *   content in a native modal <dialog> from the left. The dialog traps focus and closes on
 *   Escape itself; it also closes on a tap outside it, on its close button, when the address
 *   changes, and if the window grows wide enough for the column. Its content is rendered
 *   only while it is open, so the page never holds two copies of the navigation or two
 *   Log out buttons.
 *
 * Which of the column and the top bar shows is CSS alone (globals.css, "App frame"), so
 * the server's markup is the same at every width.
 */
export function Sidebar({
  identity,
  counts = null,
  apiUrl,
  pathname,
}: {
  identity: FrameIdentity;
  counts?: NavCounts | null;
  apiUrl: string;
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  // The dialog follows `open`. showModal() runs after the content has rendered, so focus
  // lands inside it (on the close button, the first control).
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Any navigation closes the sheet: the address changed under it.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Grown wide enough for the column: the sheet has no business staying open over it.
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const onChange = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);

  const close = () => setOpen(false);

  return (
    <>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <aside className="app-sidebar">
        <SidebarContent identity={identity} counts={counts} apiUrl={apiUrl} pathname={pathname} />
      </aside>
      <header className="app-topbar">
        <button
          type="button"
          className="app-menu-button"
          aria-label="Open menu"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="app-drawer"
          onClick={() => setOpen(true)}
        >
          <MenuIcon />
        </button>
        <span className="app-topbar-title">{sectionTitle(pathname)}</span>
      </header>
      <dialog
        id="app-drawer"
        ref={dialog}
        className="app-drawer"
        aria-label="Menu"
        // Escape (and anything else that closes it natively) keeps `open` in step.
        onClose={close}
        // A click on the dialog itself, not its content, is a tap on the dimmed page beside
        // it: .app-drawer-body fills the sheet, so a click inside never targets the dialog.
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        {open && (
          <div className="app-drawer-body">
            <button type="button" className="app-drawer-close" aria-label="Close menu" onClick={close}>
              <CloseIcon />
            </button>
            <SidebarContent
              identity={identity}
              counts={counts}
              apiUrl={apiUrl}
              pathname={pathname}
              onSamePage={close}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
