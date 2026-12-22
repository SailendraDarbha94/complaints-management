'use client';

/**
 * The last resort: an error in the site's frame itself, where app/error.tsx cannot help
 * because the layout it sits in is what failed. It replaces the whole document, so it
 * carries its own html and body and no styles but the browser's.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '48px auto', padding: '0 16px' }}>
        <h1>The register could not be loaded</h1>
        <p>
          Something went wrong before any page could be drawn. Nothing you had already recorded is
          lost. Try again in a moment; if it keeps happening, tell whoever looks after this website
          {error.digest ? `, with the reference ${error.digest}` : ''}.
        </p>
        <p>
          <button type="button" onClick={() => reset()}>
            Try again
          </button>{' '}
          <a href="/">Dashboard</a>
        </p>
      </body>
    </html>
  );
}
