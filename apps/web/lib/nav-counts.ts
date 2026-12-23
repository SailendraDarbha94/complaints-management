import type { NavCountKind, NavItem } from './nav';

/**
 * The numbers beside the sidebar's links: what the route answers (GET /v1/nav-counts,
 * @ksdc/core's navCounts), what each badge shows and says, and how the page keeps them
 * fresh while the officer works.
 *
 * Client-safe - nothing here reads next/headers - so the sidebar and its hook can import
 * it. The shape is written out by hand to mirror core, like lib/api.ts; isNavCounts checks
 * an answer has it before anything is drawn from it, and nav-counts-route.test.ts holds the
 * two together.
 */

export interface NavCounts {
  /** Cases: its "N open". */
  cases: number;
  /** Inward mail: the Waiting tray. */
  inwardMail: number;
  /** RTI: its "N open". */
  rti: number;
  /** Of those, past the statutory date and not transferred: the RTI page's late list. */
  rtiLate: number;
  /** Ethics notices: entered and not yet sent. */
  ethics: number;
  /** Archive: the closed cases. */
  archive: number;
  /** Follow-ups: needs a decision, overdue and due today - the Dashboard's "needs attention". */
  followUps: number;
  /** Of those, overdue. */
  followUpsOverdue: number;
}

const KEYS: ReadonlyArray<keyof NavCounts> = [
  'cases',
  'inwardMail',
  'rti',
  'rtiLate',
  'ethics',
  'archive',
  'followUps',
  'followUpsOverdue',
];

/** Whether an answer is the route's: every count a whole number, none negative. */
export function isNavCounts(value: unknown): value is NavCounts {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return KEYS.every((k) => Number.isInteger(v[k]) && (v[k] as number) >= 0);
}

/** The same numbers, whichever request or render they came from. */
function sameCounts(a: NavCounts, b: NavCounts): boolean {
  return KEYS.every((k) => a[k] === b[k]);
}

// ─── What a badge shows, and what a screen reader hears ──────────────────────

/** The largest number a capsule spells out; anything above it is "999+". */
const MOST = 999;

export function badgeText(n: number): string {
  return n > MOST ? `${MOST}+` : String(n);
}

export interface NavBadge {
  /** The capsule's digits: "0" to "999", then "999+". Hidden from screen readers. */
  text: string;
  /** The same in words, read after the link's name: "4 open" makes "Cases 4 open". */
  words: string;
  /** Red, which on this site means lateness and nothing else. */
  late: boolean;
  /** Zero is shown, in the same capsule, a little quieter. */
  zero: boolean;
}

function badge(n: number, words: string, late = false): NavBadge {
  return { text: badgeText(n), words, late, zero: n === 0 };
}

/** Each badged link's number and words. Exhaustive: a new kind of count must say itself. */
const BADGES: Record<NavCountKind, (c: NavCounts) => NavBadge> = {
  cases: (c) => badge(c.cases, `${c.cases} open`),
  inwardMail: (c) => badge(c.inwardMail, `${c.inwardMail} waiting`),
  // Red when an open application is past its statutory date.
  rti: (c) =>
    badge(
      c.rti,
      c.rtiLate > 0
        ? `${c.rti} open, ${c.rtiLate} past ${c.rtiLate === 1 ? 'its due date' : 'their due dates'}`
        : `${c.rti} open`,
      c.rtiLate > 0,
    ),
  // Never red: a notice has no deadline, so a waiting one is not late.
  ethics: (c) => badge(c.ethics, `${c.ethics} not yet sent`),
  archive: (c) => badge(c.archive, `${c.archive} closed`),
  // Red when a reminder is overdue. Due today and needing a decision are not late.
  followUps: (c) =>
    badge(
      c.followUps,
      `${c.followUps} ${c.followUps === 1 ? 'needs' : 'need'} you` +
        (c.followUpsOverdue > 0 ? `, ${c.followUpsOverdue} overdue` : ''),
      c.followUpsOverdue > 0,
    ),
};

/** A link's badge, or null: no count for that page, or no counts to show at all. */
export function navBadge(item: NavItem, counts: NavCounts | null | undefined): NavBadge | null {
  if (!counts || !item.count) return null;
  return BADGES[item.count](counts);
}

// ─── Keeping them fresh ──────────────────────────────────────────────────────

/** Asks the route. Null when it failed or was refused: the counts on screen then stay. */
export type LoadNavCounts = () => Promise<NavCounts | null>;

/** Focus and "visible" usually arrive together on returning to the window: one request. */
export const REGAINED_GAP_MS = 1000;

/**
 * The counts on screen, and when to ask for new ones.
 *
 * The layout reads them as the page is drawn, so a full load shows them at once. It does
 * not run again on a soft navigation (a link, or router.push after filing mail), so the
 * page asks the route itself: on every change of address, and on coming back to the window,
 * where another tab may have changed the register. router.refresh() does run the layout
 * again, and its counts replace whatever is on screen. There is no timer.
 *
 * Answers can arrive out of order. Each request is numbered, and an answer is shown only if
 * nothing newer is on screen: neither a later request's answer nor the layout's counts
 * taken after it was sent. A failed or refused request changes nothing - the last counts
 * stay, rather than the badges vanishing. Logging out forgets them.
 *
 * Framework-free, so it is tested without a browser (nav-counts.test.ts); the hook that
 * wires it to React and the window is app/components/use-nav-counts.ts.
 */
export class NavCountsTracker {
  /** What is on screen. */
  counts: NavCounts | null;
  /** The number of the newest request sent. */
  private sent = 0;
  /** Answers to requests up to this number are older than what is on screen. */
  private shownSince = 0;
  /** The last address seen; null before the first. */
  private path: string | null = null;
  private lastAskedAt = Number.NEGATIVE_INFINITY;

  constructor(
    initial: NavCounts | null,
    private readonly load: LoadNavCounts,
    private readonly show: (counts: NavCounts) => void,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.counts = initial;
  }

  /**
   * The layout's counts, on a full load or after router.refresh(): newer than any answer
   * still on its way. Null (the layout could not read them) keeps what is shown.
   */
  fromServer(counts: NavCounts | null): void {
    if (!counts) return;
    this.shownSince = this.sent;
    this.put(counts);
  }

  /**
   * The address on screen, on every page: `framed` is false on sign-in and the printed
   * pages, which have no sidebar and ask for nothing. A framed page asks whenever the
   * address has changed - coming back from a printed page included - except the first
   * page, whose counts came with it from the layout, unless the layout could not read them.
   */
  atAddress(pathname: string, framed = true): Promise<void> {
    const before = this.path;
    this.path = pathname;
    if (!framed || before === pathname) return Promise.resolve();
    if (before === null && this.counts !== null) return Promise.resolve();
    return this.ask();
  }

  /** The window regained focus or became visible. */
  regained(): Promise<void> {
    if (this.now() - this.lastAskedAt < REGAINED_GAP_MS) return Promise.resolve();
    return this.ask();
  }

  async ask(): Promise<void> {
    const n = ++this.sent;
    this.lastAskedAt = this.now();
    let answer: NavCounts | null;
    try {
      answer = await this.load();
    } catch {
      answer = null;
    }
    if (!answer || n <= this.shownSince) return;
    this.shownSince = n;
    this.put(answer);
  }

  /**
   * Logged out: forget the counts, and ignore any answer still on its way, so the next
   * session - perhaps another officer's - never starts from this one's numbers. The frame
   * stays mounted across logging out and back in, so nothing else would clear them.
   */
  signedOut(): void {
    this.shownSince = this.sent;
    this.counts = null;
  }

  private put(counts: NavCounts): void {
    // The same numbers again redraw nothing.
    if (this.counts && sameCounts(this.counts, counts)) return;
    this.counts = counts;
    this.show(counts);
  }
}

/**
 * What the sidebar holds once the layout's props change - signing in, logging out, or
 * router.refresh() - decided in the render that brings them, not in an effect after it, so
 * no frame draws older numbers: none once signed out; the layout's counts when it read
 * them; and what is already shown when it could not (or read the same numbers again).
 */
export function countsForProps(
  shown: NavCounts | null,
  server: NavCounts | null,
  signedIn: boolean,
): NavCounts | null {
  if (!signedIn) return null;
  if (!server || (shown && sameCounts(shown, server))) return shown;
  return server;
}

/** The browser asking the route, with the session cookie. Never throws. */
export async function loadNavCounts(
  apiUrl: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<NavCounts | null> {
  try {
    const res = await fetchImpl(`${apiUrl}/v1/nav-counts`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isNavCounts(body) ? body : null;
  } catch {
    return null;
  }
}
