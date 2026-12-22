import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

/**
 * The pages shown when a page fails or a record is not there (app/error.tsx,
 * app/not-found.tsx). Before them, any failure showed Next's bare "Application error" with
 * no way back, and a cut-short link was a server error rather than "not found".
 */

vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _p, ...rest }: Record<string, unknown>) =>
    h('a', { href, ...rest }, children as never),
  useLinkStatus: () => ({ pending: false }),
}));

describe('when a page fails', () => {
  it('says so in words, offers Try again and the Dashboard, and gives the reference for the log', async () => {
    const PageError = (await import('@/app/error')).default;
    const err = Object.assign(new Error('relation "case_file" does not exist'), { digest: '715196402' });
    const html = renderToStaticMarkup(h(PageError, { error: err, reset: () => {} }));
    expect(html).toContain('This page could not be loaded');
    expect(html).toContain('Nothing you had already recorded is lost.');
    expect(html).toContain('Reference: 715196402');
    expect(html).toContain('Try again');
    expect(html).toContain('href="/"');
    // The error's own text is for the log, not the officer.
    expect(html).not.toContain('relation');
  });
});

describe('when a record is not there', () => {
  it('says the link may be cut short, and leads back to the lists', async () => {
    const NotFound = (await import('@/app/not-found')).default;
    const html = renderToStaticMarkup(h(NotFound));
    expect(html).toContain('That page is not in the register');
    for (const href of ['/', '/cases', '/rti']) expect(html).toContain(`href="${href}"`);
  });
});
