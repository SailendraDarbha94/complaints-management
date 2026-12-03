/**
 * The Dashboard charts' hover and keyboard layer (plan 1.2.1).
 *
 * Plain DOM, no imports, so the static preview can inline these functions as text
 * (`${nextIndex}${tipLines}${liveText}(${attachChartTips})(document.body)`) and check hover
 * without signing in. The client component (app/components/dashboard/chart-figure.tsx)
 * calls attachChartTips in an effect and calls what it returns on the way out.
 *
 * The markup it works on, all server-rendered:
 *
 *   [data-chart-figure]                 one per chart (position: relative)
 *     [data-chart-plot] tabindex=0      the <svg>; arrow keys move between its marks
 *       [data-tip-value]                each mark, in reading order, carrying
 *                                         data-tip-value   "4 cases · 31%"   (strong)
 *                                         data-tip-label   "Under scrutiny"  (secondary)
 *                                         data-tip-detail  extra lines, "\n"-separated
 *                                         data-outline     the path the focus outline traces
 *                                         data-tip-below   open below the anchor, not above
 *         [data-tip-anchor]             optional: what the tooltip sits above
 *       [data-chart-focus]              a <path> that draws the keyboard mark's outline
 *     [data-chart-tip] hidden           the tooltip, with [data-tip-slot=value|label|detail]
 *     [data-chart-live] aria-live       visually hidden; announces keyboard moves only
 *
 * Text goes in with textContent only: the labels are register data, never markup. Tooltips
 * are an extra: every value is also in a direct label, the legend or the table view.
 */

/** Where an arrow key moves from mark `current` (-1 for none yet) of `count`; null if the key is not one of ours. */
export function nextIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return current < 0 ? 0 : Math.min(current + 1, count - 1);
    case 'ArrowLeft':
    case 'ArrowUp':
      return current < 0 ? count - 1 : Math.max(current - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** A mark's tooltip, read from its data- attributes. */
export function tipLines(mark: { getAttribute(name: string): string | null }): {
  value: string;
  label: string;
  detail: string[];
} {
  const detail = mark.getAttribute('data-tip-detail');
  return {
    value: mark.getAttribute('data-tip-value') ?? '',
    label: mark.getAttribute('data-tip-label') ?? '',
    detail: detail ? detail.split('\n').filter(Boolean) : [],
  };
}

/** What the live region says for a mark: the tooltip's words, as one sentence of commas. */
export function liveText(lines: { value: string; label: string; detail: string[] }): string {
  return [lines.value.split(' · ').join(', '), lines.label, ...lines.detail].filter(Boolean).join(', ');
}

/** Wire up every chart figure in `root` (or `root` itself). Returns the undo. */
export function attachChartTips(root: HTMLElement): () => void {
  const figures: HTMLElement[] = root.matches('[data-chart-figure]')
    ? [root]
    : Array.from(root.querySelectorAll<HTMLElement>('[data-chart-figure]'));
  const undo: Array<() => void> = [];

  for (const figure of figures) {
    const plot = figure.querySelector<HTMLElement>('[data-chart-plot]');
    const tip = figure.querySelector<HTMLElement>('[data-chart-tip]');
    if (!plot || !tip) continue;
    const marks = Array.from(plot.querySelectorAll<HTMLElement>('[data-tip-value]'));
    const live = figure.querySelector<HTMLElement>('[data-chart-live]');
    const outline = plot.querySelector<SVGPathElement>('[data-chart-focus]');
    const slot = (name: string) => tip.querySelector<HTMLElement>(`[data-tip-slot="${name}"]`);
    let active = -1;

    const mark = (el: unknown): HTMLElement | null => {
      const t = el as { closest?: (s: string) => HTMLElement | null } | null;
      const found = t && typeof t.closest === 'function' ? t.closest('[data-tip-value]') : null;
      return found && marks.includes(found) ? found : null;
    };

    const show = (m: HTMLElement) => {
      const lines = tipLines(m);
      const v = slot('value');
      const l = slot('label');
      const d = slot('detail');
      if (v) v.textContent = lines.value;
      if (l) l.textContent = lines.label;
      if (d) {
        d.textContent = lines.detail.join('\n');
        d.hidden = lines.detail.length === 0;
      }
      tip.hidden = false;
      // Above the mark (below it, for a mark that asks: the donut's lower half), centred,
      // kept inside the figure.
      const anchor = m.querySelector<HTMLElement>('[data-tip-anchor]') ?? m;
      const below = m.hasAttribute('data-tip-below');
      const f = figure.getBoundingClientRect();
      const a = anchor.getBoundingClientRect();
      const half = tip.offsetWidth / 2;
      const x = a.left + a.width / 2 - f.left;
      const left = Math.max(half, Math.min(f.width - half, x));
      if (below) tip.setAttribute('data-below', '');
      else tip.removeAttribute('data-below');
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round((below ? a.bottom : a.top) - f.top)}px`;
    };

    const hide = () => {
      tip.hidden = true;
    };

    const setFlag = (name: string, m: HTMLElement | null) => {
      for (const each of marks) {
        if (each === m) each.setAttribute(name, '');
        else each.removeAttribute(name);
      }
    };

    const clearKeyboard = () => {
      active = -1;
      setFlag('data-active', null);
      if (outline) outline.removeAttribute('d');
      if (live) live.textContent = '';
    };

    // Hover: the tooltip and a lighter mark. Never the live region: a mouse is not chatter.
    const onOver = (e: Event) => {
      const m = mark(e.target);
      setFlag('data-hover', m);
      if (m) show(m);
      else if (active >= 0) show(marks[active]!);
      else hide();
    };
    const onLeave = () => {
      setFlag('data-hover', null);
      if (active >= 0) show(marks[active]!);
      else hide();
    };

    // Keyboard: arrows move, Escape hides, leaving hides.
    const onKey = (e: Event) => {
      const key = (e as KeyboardEvent).key;
      if (key === 'Escape') {
        if (active >= 0 || !tip.hidden) {
          clearKeyboard();
          hide();
        }
        return;
      }
      const next = nextIndex(active, key, marks.length);
      if (next === null) return;
      e.preventDefault();
      active = next;
      const m = marks[next]!;
      setFlag('data-active', m);
      const d = m.getAttribute('data-outline');
      if (outline) {
        if (d) outline.setAttribute('d', d);
        else outline.removeAttribute('d');
      }
      show(m);
      if (live) live.textContent = liveText(tipLines(m));
    };
    const onBlur = () => {
      clearKeyboard();
      setFlag('data-hover', null);
      hide();
    };

    plot.addEventListener('pointerover', onOver);
    plot.addEventListener('pointerleave', onLeave);
    plot.addEventListener('keydown', onKey);
    plot.addEventListener('blur', onBlur);
    undo.push(() => {
      plot.removeEventListener('pointerover', onOver);
      plot.removeEventListener('pointerleave', onLeave);
      plot.removeEventListener('keydown', onKey);
      plot.removeEventListener('blur', onBlur);
      clearKeyboard();
      setFlag('data-hover', null);
      hide();
    });
  }

  return () => {
    for (const u of undo) u();
  };
}
