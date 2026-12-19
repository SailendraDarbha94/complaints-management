'use client';

import { useEffect, useRef, useState } from 'react';
import { NavCountsTracker, loadNavCounts, type NavCounts } from '@/lib/nav-counts';

/**
 * The sidebar's counts, kept fresh as the officer works (lib/nav-counts.ts says how).
 *
 * `server` is what the layout read for this page; it changes only on a full load or
 * router.refresh(). While `enabled` (a framed page), every change of address and every
 * return to the window asks the route again. Used by AppFrame, which stays mounted on the
 * printed pages, where the sidebar does not - so the counts are not lost, or left stale,
 * by visiting one.
 */
export function useNavCounts({
  server,
  pathname,
  enabled,
  apiUrl,
}: {
  server: NavCounts | null;
  pathname: string;
  enabled: boolean;
  apiUrl: string;
}): NavCounts | null {
  const [counts, setCounts] = useState<NavCounts | null>(server);
  const ref = useRef<NavCountsTracker | null>(null);
  if (ref.current === null) {
    ref.current = new NavCountsTracker(server, () => loadNavCounts(apiUrl), setCounts);
  }
  const tracker = ref.current;

  // The layout's counts, whenever it sends new ones. First, so that an address change in
  // the same render asks after taking them.
  useEffect(() => {
    tracker.fromServer(server);
  }, [tracker, server]);

  // Every address, framed or not, so that coming back from a printed page counts as a change.
  useEffect(() => {
    void tracker.atAddress(pathname, enabled);
  }, [tracker, enabled, pathname]);

  // Back to the window: another tab, or the phone, may have changed the register meanwhile.
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void tracker.regained();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tracker.regained();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tracker, enabled]);

  return counts;
}
