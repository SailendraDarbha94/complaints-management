import { unstable_rethrow } from 'next/navigation';
import { fetchNavCounts, fetchSession } from './api';
import { isNavCounts, type NavCounts } from './nav-counts';
import { accessFor } from './website-access';

/** Who the sidebar's footer names. */
export interface FrameIdentity {
  name: string;
}

/**
 * Whether to draw the sidebar, and whose name goes at its foot.
 *
 * The root layout asks this once per full page load (and on router.refresh(), which signing
 * in and logging out both call). It decides only whether to DRAW the frame, never whether a
 * page may fetch: every page still gates itself first with officerOnly() (website-access.ts
 * says why a layout cannot). So it never redirects and never throws for the API's sake - not
 * signed in, a committee member, or an API that failed all give null, and the page itself
 * then decides what to show.
 */
export async function frameIdentity(): Promise<FrameIdentity | null> {
  try {
    const session = await fetchSession();
    const access = accessFor(session);
    return access.officer ? { name: session.user.name || session.user.email } : null;
  } catch (err) {
    // Next's own signals (the dynamic-rendering bail-out, a redirect) must pass through:
    // fetchSession reads cookies(), and swallowing that during a prerender (the built-in
    // not-found page renders this layout too) breaks the build. today/page.tsx does the same.
    unstable_rethrow(err);
    return null;
  }
}

/**
 * The counts beside the sidebar's links (lib/nav-counts.ts), read with frameIdentity() so a
 * full page load draws them at once.
 *
 * On the same terms: it never redirects and never throws. Not signed in, not the officer,
 * an API that failed or an answer of the wrong shape all give null, and the sidebar is drawn
 * without counts until the page next asks for them itself.
 */
export async function frameNavCounts(): Promise<NavCounts | null> {
  try {
    const counts = await fetchNavCounts();
    return isNavCounts(counts) ? counts : null;
  } catch (err) {
    unstable_rethrow(err);
    return null;
  }
}
