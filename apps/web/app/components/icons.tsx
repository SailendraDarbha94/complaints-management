import type { ReactNode } from 'react';
import type { NavIcon } from '@/lib/nav';

/**
 * The website's icons: line drawings in the spirit of SF Symbols, drawn for this site.
 *
 * Each is a 24-unit inline SVG drawn at 20 px in the current text colour, so it takes the
 * colour of the link or button it sits in (accent when current, grey otherwise). They are
 * decoration beside words that already say the same thing, so they are hidden from screen
 * readers and never take focus.
 */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Four rounded squares. */
export function DashboardIcon() {
  return (
    <Icon>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.75" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.75" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.75" />
    </Icon>
  );
}

/** A folder. */
export function CasesIcon() {
  return (
    <Icon>
      <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
    </Icon>
  );
}

/** An in-tray. */
export function InwardIcon() {
  return (
    <Icon>
      <path d="M3.5 13.5 6 5.5h12l2.5 8v4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M3.5 13.5h5l1 2h5l1-2h5" />
    </Icon>
  );
}

/** A document with lines. */
export function RtiIcon() {
  return (
    <Icon>
      <path d="M7 3.5h7l4.5 4.5v10.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
      <path d="M14 3.5V8h4.5M8.5 12.5h7M8.5 16h5" />
    </Icon>
  );
}

/** A pair of scales. */
export function EthicsIcon() {
  return (
    <Icon>
      <path d="M12 4v16M8 20h8M5 7.5h14" />
      <path d="M5 7.5 2.5 13.5a2.7 2.7 0 0 0 5 0zM19 7.5l-2.5 6a2.7 2.7 0 0 0 5 0z" />
    </Icon>
  );
}

/** A closed book. */
export function RegisterIcon() {
  return (
    <Icon>
      <path d="M6 19.5V4.5A1.5 1.5 0 0 1 7.5 3H19v15H7.5A1.5 1.5 0 0 0 6 19.5zm0 0A1.5 1.5 0 0 0 7.5 21H19v-3" />
    </Icon>
  );
}

/** An archive box. */
export function ArchiveIcon() {
  return (
    <Icon>
      <rect x="3" y="4" width="18" height="4.5" rx="1.25" />
      <path d="M4.5 8.5v9.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5M10 12.5h4" />
    </Icon>
  );
}

/** A calendar with a tick. */
export function FollowUpsIcon() {
  return (
    <Icon>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4M9 14.5l2 2 4-4" />
    </Icon>
  );
}

/** A door and an arrow leaving it. */
export function LogOutIcon() {
  return (
    <Icon>
      <path d="M14 4.5H7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7" />
      <path d="M11 12h9.5M17.5 8.5 21 12l-3.5 3.5" />
    </Icon>
  );
}

/** Three lines: opens the menu on narrow screens. */
export function MenuIcon() {
  return (
    <Icon>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Icon>
  );
}

/** An X: closes the menu. */
export function CloseIcon() {
  return (
    <Icon>
      <path d="M6 6l12 12M18 6 6 18" />
    </Icon>
  );
}

/** A right-pointing chevron, at the end of a row that opens something. */
export function ChevronIcon() {
  return (
    <Icon>
      <path d="m9.5 6 6 6-6 6" />
    </Icon>
  );
}

/** A circled exclamation mark, beside anything overdue or anything that failed. */
export function AlertIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5M12 16.4v.1" />
    </Icon>
  );
}

/** Each sidebar item's icon, by the key in NAV_ITEMS. */
export const NAV_ICONS: Record<NavIcon, () => ReactNode> = {
  dashboard: DashboardIcon,
  cases: CasesIcon,
  inward: InwardIcon,
  rti: RtiIcon,
  ethics: EthicsIcon,
  register: RegisterIcon,
  archive: ArchiveIcon,
  followups: FollowUpsIcon,
};
