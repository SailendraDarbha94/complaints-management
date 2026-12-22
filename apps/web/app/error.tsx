'use client';

import { AlertIcon } from './components/icons';

/**
 * What any page shows when it fails, inside the site's frame so the sidebar stays.
 *
 * There was no error page at all: a database that did not answer for a moment, or a page
 * that threw, showed Next's bare "Application error: a server-side exception has
 * occurred", with no sidebar and no way back but the browser's own. Follow-ups and the
 * Dashboard catch their own failures; this catches the rest.
 *
 * The reference is Next's digest, which the server log carries beside the real error, so
 * whoever looks after the site can find it. The error's own text is not shown: in
 * production Next withholds it anyway, and it is not written for the officer.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="shell">
      <section className="error">
        <h2>
          <AlertIcon />
          This page could not be loaded
        </h2>
        <p>
          Something went wrong while reading the register. Nothing you had already recorded is
          lost. Try again in a moment; if it keeps happening, tell whoever looks after this
          website{error.digest ? ', and give them the reference below' : ''}.
        </p>
        {error.digest && <p className="muted">Reference: {error.digest}</p>}
        <p className="error-links">
          <button type="button" className="link-button" onClick={() => reset()}>
            Try again
          </button>
          <a href="/">Dashboard</a>
        </p>
      </section>
    </main>
  );
}
