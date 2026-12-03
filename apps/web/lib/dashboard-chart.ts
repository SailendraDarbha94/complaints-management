import { STATE_WORDS } from '@ksdc/contracts';

/**
 * The Dashboard's two charts, as numbers and SVG paths (plan 1.2 F).
 *
 * Pure: the server components draw what these return, and dashboard-chart.test.ts holds the
 * rules - the fold into five slices, shares that add up to 100, the 28-degree label rule,
 * whole-number ticks, and which month labels carry a year.
 */

// ── Words ────────────────────────────────────────────────────────────────────────────────

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** 'YYYY-MM-DD' as "Thursday, 3 December 2026". The council's day, from the API. */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday}, ${d} ${MONTHS[m - 1]} ${y}`;
}

/** 'YYYY-MM-DD' as "1 April 2026". */
export function dayMonthYear(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "1 case", "4 cases". */
export function casesWord(n: number): string {
  return `${n} ${n === 1 ? 'case' : 'cases'}`;
}

// ── The donut: open cases by stage ───────────────────────────────────────────────────────

export interface StageRow {
  state: string;
  label: string;
  count: number;
}

/**
 * The five slices, in lifecycle order, each with its fixed colour (--stage-1 to --stage-5).
 *
 * Five, not seven: the chart guidelines' documented blue ramp gives at most five validated
 * ordinal steps on a white card (plan 2.4), so the three stages from the committee on share
 * the last slice. The first four names are the register's own stage words.
 */
const SLICE_DEFS: ReadonlyArray<{ name: string; states: readonly string[] }> = [
  { name: STATE_WORDS.intake_received, states: ['intake_received'] },
  { name: STATE_WORDS.awaiting_complainant_documents, states: ['awaiting_complainant_documents'] },
  { name: STATE_WORDS.under_scrutiny, states: ['under_scrutiny'] },
  { name: STATE_WORDS.awaiting_respondent_reply, states: ['awaiting_respondent_reply'] },
  {
    name: 'Committee and after',
    states: ['ready_for_committee', 'awaiting_expert_report', 'awaiting_order_despatch'],
  },
];

export type SliceIndex = 1 | 2 | 3 | 4 | 5;

export interface StageSlice {
  /** The colour slot, --stage-<index>. Follows the stage, never the slice's rank. */
  index: SliceIndex;
  name: string;
  count: number;
  /** Whole per cent; the five add up to 100 (0 when there are no open cases). */
  share: number;
  /** The folded slice's non-zero stages, for the legend's sub-lines and the tooltip. */
  parts: StageRow[];
}

/**
 * Every open stage folded into the five slices. All five come back, zeros included, so a
 * slice keeps its colour whatever the others hold; the drawing skips the zero ones. A stage
 * this list does not know (one added later) is folded into the last slice, so the total is
 * always every open case.
 */
export function stageSlices(byStage: readonly StageRow[]): { slices: StageSlice[]; total: number } {
  const known = new Set(SLICE_DEFS.flatMap((d) => d.states));
  const counts = SLICE_DEFS.map((def, i) => {
    const rows = byStage.filter(
      (r) => def.states.includes(r.state) || (i === SLICE_DEFS.length - 1 && !known.has(r.state)),
    );
    return { def, rows, count: rows.reduce((n, r) => n + r.count, 0) };
  });
  const pct = shares(counts.map((c) => c.count));
  const slices = counts.map(({ def, rows, count }, i) => ({
    index: (i + 1) as SliceIndex,
    name: def.name,
    count,
    share: pct[i] ?? 0,
    parts: rows.length > 1 || def.states.length > 1 ? rows.filter((r) => r.count > 0) : [],
  }));
  return { slices, total: counts.reduce((n, c) => n + c.count, 0) };
}

/**
 * Whole per cents that add up to exactly 100, by largest remainder: each value gets its
 * rounded-down share, then the points left over go to the largest remainders (the earlier
 * one first on a tie). All zeros give all zeros.
 */
export function shares(counts: readonly number[]): number[] {
  const total = counts.reduce((n, c) => n + c, 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((c) => (c * 100) / total);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((n, c) => n + c, 0);
  const order = exact
    .map((e, i) => ({ i, rem: e - Math.floor(e) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] = (out[i] ?? 0) + 1;
    left--;
  }
  return out;
}

/** The donut's geometry, in SVG units (drawn at exactly 220 x 220 CSS px). */
export const DONUT = { size: 220, centre: 110, outer: 100, inner: 64, labelMinDegrees: 28 } as const;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A point on a circle round the centre, `deg` clockwise from 12 o'clock. */
function polar(deg: number, radius: number, c: number = DONUT.centre): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [r2(c + radius * Math.sin(rad)), r2(c - radius * Math.cos(rad))];
}

/**
 * One ring sector, clockwise from `start` to `end` degrees (0 = 12 o'clock). A sector of 360
 * degrees or more is the full ring: two circles, drawn with fill-rule evenodd.
 */
export function arcPath(
  start: number,
  end: number,
  outer: number = DONUT.outer,
  inner: number = DONUT.inner,
  c: number = DONUT.centre,
): string {
  if (end - start >= 360) {
    return (
      `M${c} ${r2(c - outer)}A${outer} ${outer} 0 1 1 ${c} ${r2(c + outer)}A${outer} ${outer} 0 1 1 ${c} ${r2(c - outer)}Z` +
      `M${c} ${r2(c - inner)}A${inner} ${inner} 0 1 0 ${c} ${r2(c + inner)}A${inner} ${inner} 0 1 0 ${c} ${r2(c - inner)}Z`
    );
  }
  const large = end - start > 180 ? 1 : 0;
  const [ox1, oy1] = polar(start, outer, c);
  const [ox2, oy2] = polar(end, outer, c);
  const [ix2, iy2] = polar(end, inner, c);
  const [ix1, iy1] = polar(start, inner, c);
  return `M${ox1} ${oy1}A${outer} ${outer} 0 ${large} 1 ${ox2} ${oy2}L${ix2} ${iy2}A${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1}Z`;
}

export interface DonutArc {
  slice: StageSlice;
  start: number;
  end: number;
  d: string;
  /** Where the in-slice count goes, or null when the slice spans under 28 degrees. */
  label: { x: number; y: number } | null;
  /**
   * Where the tooltip points: the middle of the slice's outer edge. It opens below that point
   * for a slice in the lower half, so it never covers the ring's centre or its neighbours.
   */
  tip: { x: number; y: number; below: boolean };
}

/** The non-zero slices as arcs, clockwise from 12 o'clock in slice order. */
export function donutArcs(slices: readonly StageSlice[]): DonutArc[] {
  const total = slices.reduce((n, s) => n + s.count, 0);
  if (total <= 0) return [];
  let at = 0;
  return slices
    .filter((s) => s.count > 0)
    .map((slice) => {
      const span = (slice.count / total) * 360;
      const start = at;
      const end = at + span;
      at = end;
      const mid = span >= 360 ? 0 : start + span / 2;
      const [x, y] = polar(mid, (DONUT.outer + DONUT.inner) / 2);
      const [tx, ty] = polar(mid, DONUT.outer);
      return {
        slice,
        start: r2(start),
        end: r2(end),
        d: arcPath(start, end),
        // A hair of tolerance: 7 of 90 is 28 degrees, whatever the floating point says.
        label: span >= DONUT.labelMinDegrees - 1e-9 ? { x, y } : null,
        tip: { x: tx, y: ty, below: mid > 90 && mid < 270 },
      };
    });
}

/** The donut's accessible name: every slice, then the total. */
export function donutName(slices: readonly StageSlice[], total: number): string {
  return `Open cases by stage: ${slices.map((s) => `${s.name} ${s.count}`).join(', ')}, total ${total}.`;
}

/** The tooltip's value line for a slice: "4 cases · 31%". */
export function sliceValue(slice: StageSlice): string {
  return `${casesWord(slice.count)} · ${slice.share}%`;
}

// ── The bars: cases received each month ──────────────────────────────────────────────────

/** The plot's geometry, in SVG units; it is scaled to the card's width, so it holds no text. */
export const BARS = { width: 600, height: 240, band: 50, bar: 24, cap: 4 } as const;

const STEPS = [1, 2, 5];

/**
 * Whole-number y ticks from 0: the smallest step from 1, 2, 5, 10, 20, 50, ... that covers
 * `max` in at most four steps (five ticks), with the top tick at least 4.
 *
 * The tallest column reaches at most 85% of the top tick (17/20, in whole numbers so no
 * rounding slips in), leaving room inside the plot for its value above it: at 14 under a
 * top of 15 the "14" sat on the top gridline, worst on a phone, where the plot is about
 * 105 px tall.
 */
export function niceTicks(max: number): number[] {
  const need = Math.max(4, Math.ceil((Math.ceil(max) * 20) / 17));
  for (let mag = 1; ; mag *= 10) {
    for (const s of STEPS) {
      const step = s * mag;
      const n = Math.ceil(need / step);
      if (n <= 4) return Array.from({ length: n + 1 }, (_, i) => i * step);
    }
  }
}

/**
 * A column with a 4-unit rounded top and a square foot. `x`, `w` across; the foot is at
 * `baseline` and the top `h` above it. The radius shrinks for a column shorter than 4.
 */
export function barPath(x: number, w: number, h: number, baseline: number = BARS.height, cap: number = BARS.cap): string {
  const r = r2(Math.min(cap, h, w / 2));
  const top = r2(baseline - h);
  const x1 = r2(x);
  const x2 = r2(x + w);
  return `M${x1} ${baseline}V${r2(top + r)}Q${x1} ${top} ${r2(x1 + r)} ${top}H${r2(x2 - r)}Q${x2} ${top} ${x2} ${r2(top + r)}V${baseline}Z`;
}

export interface MonthLabel {
  /** "Jan". */
  short: string;
  /** "2025" on the first bar and on every January, else null. */
  year: string | null;
  /** "November 2026". */
  long: string;
  /** The tooltip's line: "November 2026", or "December 2026, so far" for the current month. */
  tip: string;
  /** The table's cell: "November 2026", or "December 2026 (so far)". */
  table: string;
}

/** The words for month `i` (0 = oldest) of the twelve; `current` is the last, unfinished one. */
export function monthLabel(month: string, i: number, current: boolean): MonthLabel {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const name = MONTHS[m - 1] ?? month;
  const long = `${name} ${y}`;
  return {
    short: name.slice(0, 3),
    year: i === 0 || m === 1 ? String(y) : null,
    long,
    tip: current ? `${long}, so far` : long,
    table: current ? `${long} (so far)` : long,
  };
}

export interface MonthBar {
  month: string;
  count: number;
  label: MonthLabel;
  /** The transparent hit band, one twelfth of the plot. */
  bandX: number;
  /** The column, or null for a month with none. */
  d: string | null;
  /** The x label's and direct label's centre, as a percentage of the plot's width. */
  leftPct: number;
  /** The column's top, as a percentage of the plot's height from the baseline. */
  topPct: number;
  /** Printed above the column: the tallest month (the first, on a tie) and the current one. */
  direct: boolean;
  /** Hidden on a narrow card, where only every other month is labelled. */
  narrowHidden: boolean;
}

export interface MonthChart {
  bars: MonthBar[];
  ticks: Array<{ value: number; y: number; bottomPct: number }>;
  top: number;
}

/**
 * The twelve months as columns. On a narrow card every other label is hidden, counted back
 * from the current month; the first month, every January and the current month always show,
 * and a label beside one of those is hidden so the two never touch.
 */
export function monthChart(byMonth: ReadonlyArray<{ month: string; count: number }>): MonthChart {
  const max = byMonth.reduce((n, m) => Math.max(n, m.count), 0);
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] ?? 4;
  const last = byMonth.length - 1;
  const tallest = byMonth.findIndex((m) => m.count === max);
  const labels = byMonth.map((m, i) => monthLabel(m.month, i, i === last));
  // The first month always shows, unless the second is a January, which carries the year
  // itself: two year lines side by side do not fit a phone's band.
  const forced = labels.map((l, i) => (i === 0 ? labels[1]?.year === null || last < 1 : l.year !== null || i === last));
  const bars = byMonth.map((m, i) => {
    const h = (m.count / top) * BARS.height;
    const shown = forced[i] || ((last - i) % 2 === 0 && !forced[i - 1] && !forced[i + 1]);
    return {
      month: m.month,
      count: m.count,
      label: labels[i]!,
      bandX: i * BARS.band,
      d: m.count > 0 ? barPath(i * BARS.band + (BARS.band - BARS.bar) / 2, BARS.bar, h) : null,
      leftPct: r2(((i + 0.5) / byMonth.length) * 100),
      topPct: r2((m.count / top) * 100),
      direct: i === last || (max > 0 && i === tallest),
      narrowHidden: !shown,
    };
  });
  return {
    bars,
    ticks: ticks.map((value) => ({
      value,
      y: r2(BARS.height - (value / top) * BARS.height),
      bottomPct: r2((value / top) * 100),
    })),
    top,
  };
}

/** The bar chart's accessible name: the range, then every month's count. */
export function barsName(bars: readonly MonthBar[]): string {
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (!first || !last) return 'Cases received each month.';
  const each = bars.map((b, i) => `${MONTHS[Number(b.month.slice(5)) - 1]} ${b.count}${i === bars.length - 1 ? ' so far' : ''}`);
  return `Cases received each month, ${first.label.long} to ${last.label.long}: ${each.join(', ')}.`;
}
