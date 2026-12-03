import { describe, expect, it } from 'vitest';
import { attachChartTips, liveText, nextIndex, tipLines } from './chart-tips';

/**
 * The charts' hover and keyboard layer (plan 1.2.1). Web tests run in Node with no DOM, so
 * the behaviour is checked on a small hand-made element tree that supports exactly what
 * chart-tips.ts uses: attribute selectors, closest(), events, textContent and a box.
 */

type Listener = (e: { target: unknown; key?: string; preventDefault(): void }) => void;

class FakeEl {
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  listeners = new Map<string, Listener[]>();
  hidden = false;
  style: Record<string, string> = {};
  offsetWidth = 80;
  box = { left: 0, top: 0, width: 0, height: 0 };
  /** Set by textContent; never parsed. */
  text = '';
  set textContent(v: string) {
    this.text = v;
  }
  get textContent(): string {
    return this.text;
  }

  constructor(attrs: Record<string, string> = {}, children: FakeEl[] = []) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    for (const c of children) {
      c.parent = this;
      this.children.push(c);
    }
  }
  getAttribute(n: string) {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  removeAttribute(n: string) {
    this.attrs.delete(n);
  }
  hasAttribute(n: string) {
    return this.attrs.has(n);
  }
  matches(sel: string): boolean {
    const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (!m) throw new Error(`unsupported selector ${sel}`);
    return m[2] === undefined ? this.attrs.has(m[1]!) : this.attrs.get(m[1]!) === m[2];
  }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (el: FakeEl) => {
      for (const c of el.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  closest(sel: string): FakeEl | null {
    for (let el: FakeEl | null = this; el; el = el.parent) if (el.matches(sel)) return el;
    return null;
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  fire(type: string, target: unknown = this, key?: string): boolean {
    let prevented = false;
    for (const fn of this.listeners.get(type) ?? []) fn({ target, key, preventDefault: () => (prevented = true) });
    return prevented;
  }
  getBoundingClientRect() {
    return { ...this.box, right: this.box.left + this.box.width, bottom: this.box.top + this.box.height };
  }
}

function chart() {
  const shape = (left: number) => {
    const s = new FakeEl({ 'data-tip-anchor': '' });
    s.box = { left, top: 50, width: 20, height: 100 };
    return s;
  };
  const marks = [
    new FakeEl(
      { 'data-tip-value': '2 cases · 15%', 'data-tip-label': 'Received', 'data-outline': 'M0 0Z' },
      [shape(10)],
    ),
    new FakeEl(
      { 'data-tip-value': '4 cases · 31%', 'data-tip-label': 'Under scrutiny', 'data-outline': 'M1 1Z' },
      [shape(100)],
    ),
    new FakeEl(
      {
        'data-tip-value': '3 cases · 23%',
        'data-tip-label': 'Committee and after',
        'data-tip-detail': 'Ready for the committee 2\nOrder to dispatch 1',
        'data-outline': 'M2 2Z',
      },
      [shape(290)],
    ),
  ];
  const focus = new FakeEl({ 'data-chart-focus': '' });
  const plot = new FakeEl({ 'data-chart-plot': '' }, [...marks, focus]);
  const value = new FakeEl({ 'data-tip-slot': 'value' });
  const label = new FakeEl({ 'data-tip-slot': 'label' });
  const detail = new FakeEl({ 'data-tip-slot': 'detail' });
  const tip = new FakeEl({ 'data-chart-tip': '' }, [value, label, detail]);
  tip.hidden = true;
  const live = new FakeEl({ 'data-chart-live': '' });
  const figure = new FakeEl({ 'data-chart-figure': '' }, [plot, tip, live]);
  figure.box = { left: 0, top: 0, width: 300, height: 300 };
  const root = new FakeEl({ 'data-root': '' }, [figure]);
  return { root, figure, plot, marks, focus, tip, value, label, detail, live };
}

describe('nextIndex', () => {
  it('starts at the first mark going forward and the last going back', () => {
    expect(nextIndex(-1, 'ArrowRight', 5)).toBe(0);
    expect(nextIndex(-1, 'ArrowDown', 5)).toBe(0);
    expect(nextIndex(-1, 'ArrowLeft', 5)).toBe(4);
    expect(nextIndex(-1, 'ArrowUp', 5)).toBe(4);
  });
  it('steps one at a time and stops at the ends (no wrap)', () => {
    expect(nextIndex(2, 'ArrowRight', 5)).toBe(3);
    expect(nextIndex(4, 'ArrowRight', 5)).toBe(4);
    expect(nextIndex(0, 'ArrowLeft', 5)).toBe(0);
    expect(nextIndex(3, 'Home', 5)).toBe(0);
    expect(nextIndex(1, 'End', 5)).toBe(4);
  });
  it('ignores other keys, and a chart with no marks', () => {
    expect(nextIndex(1, 'a', 5)).toBeNull();
    expect(nextIndex(1, 'Tab', 5)).toBeNull();
    expect(nextIndex(-1, 'ArrowRight', 0)).toBeNull();
  });
});

describe('tipLines and liveText', () => {
  it('reads the words from the data- attributes', () => {
    const { marks } = chart();
    expect(tipLines(marks[2]!)).toEqual({
      value: '3 cases · 23%',
      label: 'Committee and after',
      detail: ['Ready for the committee 2', 'Order to dispatch 1'],
    });
  });
  it('announces the tooltip’s words as one sentence', () => {
    expect(liveText({ value: '4 cases · 31%', label: 'Under scrutiny', detail: [] })).toBe('4 cases, 31%, Under scrutiny');
    expect(liveText({ value: '4 cases', label: 'November 2026', detail: [] })).toBe('4 cases, November 2026');
  });
});

describe('attachChartTips', () => {
  it('shows the tooltip on hover, with textContent only, and keeps the live region quiet', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('pointerover', c.marks[1]!.children[0]);
    expect(c.tip.hidden).toBe(false);
    expect(c.value.text).toBe('4 cases · 31%');
    expect(c.label.text).toBe('Under scrutiny');
    expect(c.detail.hidden).toBe(true);
    expect(c.marks[1]!.hasAttribute('data-hover')).toBe(true);
    expect(c.live.text).toBe('');
    // Above the mark's centre: 100 + 20 / 2.
    expect(c.tip.style).toEqual({ left: '110px', top: '50px' });
    c.plot.fire('pointerleave');
    expect(c.tip.hidden).toBe(true);
    expect(c.marks[1]!.hasAttribute('data-hover')).toBe(false);
  });

  it('opens below the anchor for a mark that asks (the donut’s lower half)', () => {
    const c = chart();
    c.marks[1]!.setAttribute('data-tip-below', '');
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('pointerover', c.marks[1]);
    expect(c.tip.style.top).toBe('150px'); // the anchor's bottom: 50 + 100
    expect(c.tip.hasAttribute('data-below')).toBe(true);
    c.plot.fire('pointerover', c.marks[0]);
    expect(c.tip.style.top).toBe('50px');
    expect(c.tip.hasAttribute('data-below')).toBe(false);
  });

  it('treats markup in a label as text', () => {
    const c = chart();
    c.marks[0]!.setAttribute('data-tip-label', '<img src=x onerror=alert(1)>');
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('pointerover', c.marks[0]);
    expect(c.label.text).toBe('<img src=x onerror=alert(1)>');
    expect(c.label.children).toHaveLength(0);
  });

  it('keeps the tooltip inside the figure', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('pointerover', c.marks[0]);
    expect(c.tip.style.left).toBe('40px'); // half the 80 px tooltip, not 20
    c.plot.fire('pointerover', c.marks[2]);
    expect(c.tip.style.left).toBe('260px'); // 300 - 40, not 300
    expect(c.detail.text).toBe('Ready for the committee 2\nOrder to dispatch 1');
    expect(c.detail.hidden).toBe(false);
  });

  it('moves with the arrow keys, outlines the mark and announces it', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    expect(c.plot.fire('keydown', c.plot, 'ArrowRight')).toBe(true);
    expect(c.marks[0]!.hasAttribute('data-active')).toBe(true);
    expect(c.focus.getAttribute('d')).toBe('M0 0Z');
    expect(c.live.text).toBe('2 cases, 15%, Received');
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    c.plot.fire('keydown', c.plot, 'ArrowRight'); // stays on the last
    expect(c.marks[2]!.hasAttribute('data-active')).toBe(true);
    expect(c.marks[0]!.hasAttribute('data-active')).toBe(false);
    expect(c.live.text).toBe('3 cases, 23%, Committee and after, Ready for the committee 2, Order to dispatch 1');
    expect(c.value.text).toBe('3 cases · 23%');
    // Tab is not ours: no preventDefault, nothing moves.
    expect(c.plot.fire('keydown', c.plot, 'Tab')).toBe(false);
    expect(c.marks[2]!.hasAttribute('data-active')).toBe(true);
  });

  it('clears on Escape', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('keydown', c.plot, 'ArrowLeft');
    expect(c.live.text).toBe('3 cases, 23%, Committee and after, Ready for the committee 2, Order to dispatch 1');
    c.plot.fire('keydown', c.plot, 'Escape');
    expect(c.tip.hidden).toBe(true);
    expect(c.live.text).toBe('');
    expect(c.focus.hasAttribute('d')).toBe(false);
    expect(c.marks.some((m) => m.hasAttribute('data-active'))).toBe(false);
    // The next arrow starts again from the end.
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    expect(c.marks[0]!.hasAttribute('data-active')).toBe(true);
  });

  it('clears when focus leaves the plot', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    c.plot.fire('blur');
    expect(c.tip.hidden).toBe(true);
    expect(c.live.text).toBe('');
  });

  it('returns to the keyboard mark when the pointer leaves', () => {
    const c = chart();
    attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    c.plot.fire('pointerover', c.marks[2]);
    expect(c.value.text).toBe('3 cases · 23%');
    // Hover does not change what was announced.
    expect(c.live.text).toBe('2 cases, 15%, Received');
    c.plot.fire('pointerleave');
    expect(c.tip.hidden).toBe(false);
    expect(c.value.text).toBe('2 cases · 15%');
  });

  it('undoes itself', () => {
    const c = chart();
    const undo = attachChartTips(c.root as unknown as HTMLElement);
    c.plot.fire('keydown', c.plot, 'ArrowRight');
    undo();
    expect(c.tip.hidden).toBe(true);
    expect(c.live.text).toBe('');
    c.plot.fire('pointerover', c.marks[1]);
    expect(c.tip.hidden).toBe(true);
  });
});
