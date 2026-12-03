import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LogOutButton, SignOutButton } from '@/app/components/sign-out';

/**
 * Log out: one action with one name, the officer's own word, on the notice page's link and
 * on the sidebar's button. What the action does (POST, then the sign-in page) is unchanged
 * and lives in useSignOut; this holds the words and the markup.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe('SignOutButton (the notice page)', () => {
  it('shows the name, then a Log out link-button', () => {
    const html = renderToStaticMarkup(
      createElement(SignOutButton, { apiUrl: 'http://api.test', name: 'Dr. A. Member' }),
    );
    expect(html).toBe(
      '<span class="whoami">Dr. A. Member · <button type="button" class="link-button inline">Log out</button></span>',
    );
  });
});

describe('LogOutButton (the sidebar)', () => {
  it('is a button reading Log out, with the door icon hidden from screen readers', () => {
    const html = renderToStaticMarkup(createElement(LogOutButton, { apiUrl: 'http://api.test' }));
    expect(html).toMatch(/^<div class="logout"><button type="button" class="logout-button">/);
    expect(html).toMatch(/<svg class="icon"[^>]*aria-hidden="true"[^>]*focusable="false"/);
    expect(html).toMatch(/<\/svg>Log out<\/button><\/div>$/);
  });

  it('never says Sign out', () => {
    const html = renderToStaticMarkup(createElement(LogOutButton, { apiUrl: 'http://api.test' }));
    expect(html).not.toMatch(/sign.?out/i);
  });
});
