import { describe, expect, it, vi } from 'vitest';
import { NAV_ITEMS } from './nav';
import {
  NavCountsTracker,
  REGAINED_GAP_MS,
  badgeText,
  countsForProps,
  isNavCounts,
  loadNavCounts,
  navBadge,
  type NavCounts,
} from './nav-counts';

/**
 * The sidebar's counts without a browser: what each badge shows and says, and when the page
 * asks for new numbers - on a change of address and on coming back to the window, never
 * letting an old answer overwrite a newer one, keeping the last numbers when a request
 * fails, taking the layout's after router.refresh(), and forgetting them on logging out.
 */

const COUNTS: NavCounts = {
  cases: 4,
  inwardMail: 2,
  rti: 3,
  rtiLate: 1,
  ethics: 2,
  archive: 31,
  followUps: 13,
  followUpsOverdue: 9,
};

const item = (label: string) => NAV_ITEMS.find((i) => i.label === label)!;

describe('isNavCounts (an answer is the route’s before anything is drawn from it)', () => {
  it('takes the route’s shape', () => {
    expect(isNavCounts(COUNTS)).toBe(true);
    expect(isNavCounts({ ...COUNTS, extra: 'ignored' })).toBe(true);
  });

  it.each([
    ['nothing', null],
    ['a string', 'Not signed in.'],
    ['an error body', { message: 'Only the Council’s dental officer can use this.' }],
    ['a count missing', { ...COUNTS, archive: undefined }],
    ['a count as text', { ...COUNTS, cases: '4' }],
    ['a negative count', { ...COUNTS, rti: -1 }],
    ['a fraction', { ...COUNTS, followUps: 1.5 }],
  ])('refuses %s', (_name, value) => {
    expect(isNavCounts(value)).toBe(false);
  });
});

describe('badgeText', () => {
  it.each([
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '999+'],
    [12345, '999+'],
  ])('shows %i as %s', (n, text) => {
    expect(badgeText(n)).toBe(text);
  });
});

describe('navBadge', () => {
  it('gives each badged link its page’s number, in digits and in words', () => {
    expect(navBadge(item('Cases'), COUNTS)).toEqual({ text: '4', words: '4 open', late: false, zero: false });
    expect(navBadge(item('Inward mail'), COUNTS)).toEqual({ text: '2', words: '2 waiting', late: false, zero: false });
    expect(navBadge(item('RTI'), COUNTS)).toEqual({
      text: '3',
      words: '3 open, 1 past its due date',
      late: true,
      zero: false,
    });
    expect(navBadge(item('Archive'), COUNTS)).toEqual({ text: '31', words: '31 closed', late: false, zero: false });
    expect(navBadge(item('Follow-ups'), COUNTS)).toEqual({
      text: '13',
      words: '13 need you, 9 overdue',
      late: true,
      zero: false,
    });
  });

  it('gives the Dashboard and the Register none', () => {
    expect(navBadge(item('Dashboard'), COUNTS)).toBeNull();
    expect(navBadge(item('Register'), COUNTS)).toBeNull();
  });

  it('gives no badge at all when there are no counts', () => {
    for (const i of NAV_ITEMS) {
      expect(navBadge(i, null)).toBeNull();
      expect(navBadge(i, undefined)).toBeNull();
    }
  });

  it('shows zero as "0", marked to be drawn quieter, and says it', () => {
    const zero: NavCounts = { cases: 0, inwardMail: 0, rti: 0, rtiLate: 0, ethics: 0, archive: 0, followUps: 0, followUpsOverdue: 0 };
    expect(navBadge(item('RTI'), zero)).toEqual({ text: '0', words: '0 open', late: false, zero: true });
    expect(navBadge(item('Follow-ups'), zero)).toEqual({ text: '0', words: '0 need you', late: false, zero: true });
    expect(navBadge(item('Inward mail'), zero)?.words).toBe('0 waiting');
  });

  it('shows more than 999 as "999+" but says the real number', () => {
    const many = { ...COUNTS, archive: 1204 };
    expect(navBadge(item('Archive'), many)).toMatchObject({ text: '999+', words: '1204 closed' });
  });

  it('is red only when a reminder is overdue or an application is past its date', () => {
    const calm = { ...COUNTS, rtiLate: 0, followUpsOverdue: 0 };
    for (const i of NAV_ITEMS) expect(navBadge(i, calm)?.late ?? false).toBe(false);
    // Many cases, much mail, a long archive: none of it is lateness.
    const busy = { ...calm, cases: 500, inwardMail: 200, archive: 5000 };
    for (const i of NAV_ITEMS) expect(navBadge(i, busy)?.late ?? false).toBe(false);

    const red = NAV_ITEMS.filter((i) => navBadge(i, COUNTS)?.late).map((i) => i.label);
    expect(red).toEqual(['RTI', 'Follow-ups']);
  });

  it('says the late part only when there is one, in the right number', () => {
    expect(navBadge(item('RTI'), { ...COUNTS, rtiLate: 0 })?.words).toBe('3 open');
    expect(navBadge(item('RTI'), { ...COUNTS, rtiLate: 2 })?.words).toBe('3 open, 2 past their due dates');
    expect(navBadge(item('Follow-ups'), { ...COUNTS, followUpsOverdue: 0 })?.words).toBe('13 need you');
    expect(navBadge(item('Follow-ups'), { ...COUNTS, followUps: 1, followUpsOverdue: 1 })?.words).toBe(
      '1 needs you, 1 overdue',
    );
  });
});

// ─── Keeping them fresh ──────────────────────────────────────────────────────

/** A request the test answers when it chooses, in any order. */
interface Pending {
  answer: (counts: NavCounts | null) => Promise<void>;
  fail: (err: unknown) => Promise<void>;
}

function harness(initial: NavCounts | null = COUNTS) {
  const requests: Pending[] = [];
  const shown: NavCounts[] = [];
  let clock = 10_000;
  const load = vi.fn(
    () =>
      new Promise<NavCounts | null>((resolve, reject) => {
        requests.push({
          answer: async (c) => {
            resolve(c);
            await flush();
          },
          fail: async (e) => {
            reject(e);
            await flush();
          },
        });
      }),
  );
  const tracker = new NavCountsTracker(initial, load, (c) => shown.push(c), () => clock);
  return {
    tracker,
    load,
    requests,
    shown,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

/** Let a settled request's continuation run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

const more = (n: number): NavCounts => ({ ...COUNTS, cases: COUNTS.cases + n });

describe('NavCountsTracker: when it asks', () => {
  it('does not ask for the first page, whose counts came with it from the layout', () => {
    const h = harness();
    void h.tracker.atAddress('/cases');
    expect(h.load).not.toHaveBeenCalled();
  });

  it('asks for the first page when the layout could not read the counts', async () => {
    const h = harness(null);
    void h.tracker.atAddress('/cases');
    expect(h.load).toHaveBeenCalledTimes(1);
    await h.requests[0]!.answer(COUNTS);
    expect(h.tracker.counts).toEqual(COUNTS);
    expect(h.shown).toEqual([COUNTS]);
  });

  it('asks on every change of address, and not again for the same one', () => {
    const h = harness();
    void h.tracker.atAddress('/intake/m-1');
    void h.tracker.atAddress('/cases/c-1'); // filed, and pushed to the case
    void h.tracker.atAddress('/cases/c-1');
    void h.tracker.atAddress('/today');
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing on sign-in or a printed page, and asks on coming back from one', () => {
    const h = harness();
    void h.tracker.atAddress('/cases/c-1');
    void h.tracker.atAddress('/cases/c-1/history', false); // the printed case history
    expect(h.load).not.toHaveBeenCalled();
    void h.tracker.atAddress('/cases/c-1'); // back to the same case
    expect(h.load).toHaveBeenCalledTimes(1);
  });

  it('asks on the first framed page after signing in', () => {
    const h = harness(null);
    void h.tracker.atAddress('/signin', false);
    expect(h.load).not.toHaveBeenCalled();
    h.tracker.fromServer(COUNTS); // signing in refreshes the layout
    void h.tracker.atAddress('/');
    expect(h.load).toHaveBeenCalledTimes(1);
  });

  it('asks on coming back to the window, once for focus and "visible" together', () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.regained(); // visible
    void h.tracker.regained(); // focus, a moment later
    expect(h.load).toHaveBeenCalledTimes(1);
    h.tick(REGAINED_GAP_MS);
    void h.tracker.regained();
    expect(h.load).toHaveBeenCalledTimes(2);
  });

  it('does not ask again on focus straight after an address change asked', () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/rti');
    void h.tracker.regained();
    expect(h.load).toHaveBeenCalledTimes(1);
  });
});

describe('NavCountsTracker: what it shows', () => {
  it('shows a newer answer', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/cases');
    await h.requests[0]!.answer(more(1));
    expect(h.tracker.counts).toEqual(more(1));
    expect(h.shown).toEqual([more(1)]);
  });

  it('never lets a late answer from an older request overwrite a newer one', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/intake'); // request 1
    void h.tracker.atAddress('/cases'); // request 2
    await h.requests[1]!.answer(more(2));
    await h.requests[0]!.answer(more(1)); // arrives last, but is older
    expect(h.tracker.counts).toEqual(more(2));
    expect(h.shown).toEqual([more(2)]);
  });

  it('shows answers that arrive in order, each in turn', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/intake');
    void h.tracker.atAddress('/cases');
    await h.requests[0]!.answer(more(1));
    await h.requests[1]!.answer(more(2));
    expect(h.shown).toEqual([more(1), more(2)]);
  });

  it('keeps the last counts when a request fails or is refused', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/intake');
    void h.tracker.atAddress('/cases');
    await h.requests[0]!.answer(null); // refused, or an answer of the wrong shape
    await h.requests[1]!.fail(new TypeError('fetch failed'));
    expect(h.tracker.counts).toEqual(COUNTS);
    expect(h.shown).toEqual([]);
  });

  it('takes the layout’s counts after router.refresh(), over any answer already on its way', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/cases/c-1'); // asked before the case was closed
    h.tracker.fromServer(more(5)); // closed; the page refreshed, the layout read again
    expect(h.tracker.counts).toEqual(more(5));
    await h.requests[0]!.answer(more(1)); // the older answer arrives after
    expect(h.tracker.counts).toEqual(more(5));
    expect(h.shown).toEqual([more(5)]);
  });

  it('shows an answer asked for after the layout’s counts', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    h.tracker.fromServer(more(5));
    void h.tracker.atAddress('/archive');
    await h.requests[0]!.answer(more(6));
    expect(h.tracker.counts).toEqual(more(6));
  });

  it('keeps what is shown when the layout could not read the counts', () => {
    const h = harness();
    h.tracker.fromServer(null);
    expect(h.tracker.counts).toEqual(COUNTS);
    expect(h.shown).toEqual([]);
  });

  it('redraws nothing for the same numbers again', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.atAddress('/cases');
    await h.requests[0]!.answer({ ...COUNTS });
    h.tracker.fromServer({ ...COUNTS });
    expect(h.shown).toEqual([]);
  });

  it('forgets the counts on logging out, and shows no answer asked for before it', async () => {
    const h = harness();
    void h.tracker.atAddress('/');
    void h.tracker.regained(); // asked just before Log out was pressed
    h.tracker.signedOut();
    void h.tracker.atAddress('/signin', false);
    await h.requests[0]!.answer(more(1)); // the old session's answer arrives after
    expect(h.tracker.counts).toBeNull();
    expect(h.shown).toEqual([]);
  });

  it('starts the next session from its own numbers, even when the layout could not read them', async () => {
    const h = harness();
    void h.tracker.atAddress('/cases');
    h.tracker.signedOut();
    void h.tracker.atAddress('/signin', false);
    h.tracker.fromServer(null); // signed in again; the layout's read failed
    expect(h.tracker.counts).toBeNull();
    void h.tracker.atAddress('/');
    expect(h.load).toHaveBeenCalledTimes(1);
    await h.requests[0]!.answer(more(7));
    expect(h.tracker.counts).toEqual(more(7));
    expect(h.shown).toEqual([more(7)]);
  });
});

describe('countsForProps (what the render that brings new layout props draws)', () => {
  it('takes the layout’s counts at once, not a frame later', () => {
    expect(countsForProps(COUNTS, more(5), true)).toEqual(more(5));
    expect(countsForProps(null, COUNTS, true)).toEqual(COUNTS); // the first sign-in of the tab
  });

  it('keeps what is shown when the layout could not read them, or read the same numbers', () => {
    expect(countsForProps(COUNTS, null, true)).toBe(COUNTS);
    expect(countsForProps(COUNTS, { ...COUNTS }, true)).toBe(COUNTS);
  });

  it('shows none once signed out, so another session never starts from these numbers', () => {
    const out = countsForProps(COUNTS, null, false);
    expect(out).toBeNull();
    // Signed in again - perhaps by another officer - and the layout's read failed: still none,
    // until the page's own request answers, rather than the last session's.
    expect(countsForProps(out, null, true)).toBeNull();
    expect(countsForProps(out, more(2), true)).toEqual(more(2));
  });
});

describe('loadNavCounts (the browser asking the route)', () => {
  const reply = (status: number, body: unknown) =>
    vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify(body), { status }));

  it('asks /v1/nav-counts with the session cookie, never from a cache', async () => {
    const f = reply(200, COUNTS);
    expect(await loadNavCounts('http://api.test', f as unknown as typeof fetch)).toEqual(COUNTS);
    expect(f).toHaveBeenCalledWith('http://api.test/v1/nav-counts', { credentials: 'include', cache: 'no-store' });
  });

  it.each([
    ['not signed in', reply(401, { message: 'Not signed in.' })],
    ['not the officer', reply(403, { message: 'Only the officer.' })],
    ['a failure at our end', reply(500, { message: 'Something went wrong at our end.' })],
    ['an answer of the wrong shape', reply(200, { cases: 'four' })],
  ])('gives null for %s', async (_name, f) => {
    expect(await loadNavCounts('', f as unknown as typeof fetch)).toBeNull();
  });

  it('gives null, and does not throw, when the request never arrives', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await loadNavCounts('', f as unknown as typeof fetch)).toBeNull();
  });
});
