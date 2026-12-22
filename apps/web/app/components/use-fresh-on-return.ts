'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Away at least this long, and the page is read again on return. */
export const STALE_AFTER_MS = 60_000;

/**
 * Whether a page last drawn at `lastDrawn` should be read again at `now`: after a minute away,
 * or on a new day in India (a tab left open overnight shows yesterday's "due today").
 */
export function staleOnReturn(lastDrawn: number, now: number): boolean {
  if (now - lastDrawn >= STALE_AFTER_MS) return true;
  const day = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
  return day(lastDrawn) !== day(now);
}

/**
 * Keep the page under the sidebar as fresh as the sidebar.
 *
 * The sidebar's counts were asked again whenever the officer came back to the window
 * (useNavCounts), but the page itself was not: Follow-ups left open overnight still showed
 * yesterday's date and rows the morning job had replaced, under a badge showing today's;
 * the mail tray kept a card for a reply that had filed itself meanwhile. And Back, after
 * "Open the case" on a message, showed the message and the tray as they were before -
 * Next restores a page from its cache on Back and does not ask again.
 *
 * So: back to the window after a minute away (or on a new day), and after Back or Forward,
 * the page is read again with router.refresh(), which keeps what is typed in a form and
 * redraws only what changed.
 */
export function useFreshOnReturn(enabled: boolean): void {
  const router = useRouter();

  useEffect(() => {
    if (!enabled) return;
    let away: number | null = null;

    const leave = () => {
      if (away === null) away = Date.now();
    };
    const back = () => {
      if (away !== null && staleOnReturn(away, Date.now())) router.refresh();
      away = null;
    };
    const onVisible = () => (document.visibilityState === 'hidden' ? leave() : back());
    // After Next has drawn the restored page from its cache, read it again.
    const onHistory = () => window.setTimeout(() => router.refresh(), 0);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    window.addEventListener('popstate', onHistory);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
      window.removeEventListener('popstate', onHistory);
    };
  }, [enabled, router]);
}
