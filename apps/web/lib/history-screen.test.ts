import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Case history on screen, and every framed page's left edge (plan 1.4, 3.8, 4.1 rule 3;
 * build step 9). The history pages never carry .ui and history.css is not edited, so their
 * controls and refusal banners take the site's look from one `@media screen` block at the end
 * of screens.css, scoped to `main.history`. Nothing in it can reach paper.
 */

const read = (f: string) =>
  readFileSync(join(process.cwd(), 'app', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first `@media <query> {` block, braces matched. */
function block(css: string, query: string): string {
  const start = css.indexOf(`@media ${query} {`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', start) + 1, i);
  }
  return '';
}

/** Each rule's selectors, at any depth (an at-rule's head is dropped). */
function selectors(css: string): string[] {
  return [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)]
    .map((m) => (m[1] ?? '').replace(/@media[^{]*$/, '').trim())
    .filter((s) => s && !s.startsWith('@'))
    .flatMap((s) => topLevel(s).map((x) => x.trim()));
}

/** A selector list split at its top-level commas, not those inside :is(...). */
function topLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth--;
    else if (list[i] === ',' && depth === 0) {
      out.push(list.slice(from, i));
      from = i + 1;
    }
  }
  out.push(list.slice(from));
  return out;
}

describe('the Case history on screen', () => {
  const css = read('screens.css');
  const screen = block(css, 'screen');

  it('is one screen-only block, the only one in screens.css', () => {
    expect(screen.length).toBeGreaterThan(0);
    expect(css.match(/@media screen \{/g)).toHaveLength(1);
    expect(css).not.toMatch(/@media print/);
  });

  it('reaches only the history pages: every selector in it starts with main.history', () => {
    const sels = selectors(screen);
    expect(sels.length).toBeGreaterThan(20);
    for (const s of sels) expect(s, s).toMatch(/^main\.history\b/);
    // Outside the block, nothing in screens.css names the history pages.
    const outside = css.replace(screen, '');
    expect(outside).not.toMatch(/\.history\b/);
  });

  it('gives the controls a card, sentence-case labels, 44 px fields and a filled Print', () => {
    expect(screen).toMatch(
      /main\.history \.history-controls \{[^}]*border-radius: var\(--r-lg\);[^}]*background: var\(--surface\);/,
    );
    expect(screen).toMatch(
      /main\.history \.history-choice legend,\s*main\.history \.history-question-box \{[^}]*text-transform: none;/,
    );
    expect(screen).toMatch(
      /main\.history \.history-question-box :is\(textarea, input, select\) \{[^}]*min-height: var\(--hit\);[^}]*border: 1px solid var\(--field-border\);/,
    );
    expect(screen).toMatch(
      /main\.history \.history-print \.action \{[^}]*background: var\(--accent-fill\);[^}]*color: var\(--on-accent\);/,
    );
  });

  it('draws the controls in the system face, not the paper face history.css names', () => {
    expect(screen).toMatch(
      /main\.history > \.crumbs,\s*main\.history \.history-controls \{\s*--f-body: var\(--f-ui\);\s*font-family: var\(--f-ui\);/,
    );
    const globals = read('globals.css');
    expect(globals).toMatch(/--f-ui: -apple-system,[^;]*'Segoe UI Variable Text'[^;]*;/);
    expect(globals).toMatch(/--f-body: var\(--f-ui\);/);
  });

  it('shows a refusal as the banner card in ink, never red, and swaps no side bar back in', () => {
    expect(screen).toMatch(
      /main\.history \.banner \{[^}]*border-radius: var\(--r-lg\);[^}]*color: var\(--ink\);/,
    );
    expect(screen).toMatch(
      /main\.history \.banner \.tag \{[^}]*text-transform: none;[^}]*color: var\(--ink\);/,
    );
    expect(screen).not.toMatch(/--seal/);
    expect(screen).toMatch(
      /main\.history \.history-caution \{[^}]*border-left: 0;[^}]*background: var\(--amber-soft\);/,
    );
    expect(screen).toMatch(/main\.history \.history-issued-now \{[^}]*border-left: 0;/);
  });
});

describe('every framed page', () => {
  it('starts at the Dashboard’s left edge, with its padding', () => {
    const globals = read('globals.css');
    expect(globals).toMatch(
      /\.app-framed \.shell \{\s*margin-left: max\(0px, \(100cqi - var\(--content-max\)\) \/ 2\);\s*margin-right: auto;\s*padding: 32px 32px 80px;\s*\}/,
    );
    expect(globals).toMatch(
      /@container app \(max-width: 599px\) \{\s*\.app-framed \.shell \{\s*padding: 24px 16px 64px;/,
    );
    expect(read('dashboard.css')).toMatch(
      /\.dash \{[^}]*max-width: var\(--content-max\);[^}]*padding: 32px 32px 80px;/,
    );
  });

  it('keeps the frozen .shell rule as it prints', () => {
    expect(read('globals.css')).toMatch(
      /\n\.shell \{\s*max-width: 940px;\s*margin: 0 auto;\s*padding: 28px 20px 80px;\s*\}/,
    );
  });
});
