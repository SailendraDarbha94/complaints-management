import { OPEN_STATES, STATE_WORDS } from '@ksdc/contracts';
import { describe, expect, it } from 'vitest';
import {
  BARS,
  arcPath,
  barPath,
  barsName,
  donutArcs,
  donutName,
  longDate,
  monthChart,
  monthLabel,
  niceTicks,
  shares,
  sliceValue,
  stageSlices,
  type StageRow,
} from './dashboard-chart';

/** The API's byStage: every open state in lifecycle order, with the given counts. */
function byStage(counts: Partial<Record<string, number>>): StageRow[] {
  return OPEN_STATES.map((state) => ({ state, label: STATE_WORDS[state], count: counts[state] ?? 0 }));
}

/** Twelve months ending December 2026, with the given counts. */
function months(counts: number[], end = 12, year = 2026): Array<{ month: string; count: number }> {
  return counts.map((count, i) => {
    const m = end - counts.length + 1 + i;
    const y = m <= 0 ? year - 1 : year;
    const mm = m <= 0 ? m + 12 : m;
    return { month: `${y}-${String(mm).padStart(2, '0')}`, count };
  });
}

describe('longDate', () => {
  it('reads the council day in full', () => {
    expect(longDate('2026-12-03')).toBe('Thursday, 3 December 2026');
    expect(longDate('2026-04-01')).toBe('Wednesday, 1 April 2026');
  });
});

describe('stageSlices', () => {
  it('folds seven stages into five slices, in a fixed order and colour', () => {
    const { slices, total } = stageSlices(
      byStage({
        intake_received: 2,
        awaiting_complainant_documents: 3,
        under_scrutiny: 4,
        awaiting_respondent_reply: 1,
        ready_for_committee: 2,
        awaiting_order_despatch: 1,
      }),
    );
    expect(slices.map((s) => [s.index, s.name, s.count])).toEqual([
      [1, 'Received', 2],
      [2, 'Awaiting documents', 3],
      [3, 'Under scrutiny', 4],
      [4, 'Awaiting the dentist', 1],
      [5, 'Committee and after', 3],
    ]);
    expect(total).toBe(13);
  });

  it('gives the folded slice its non-zero parts, and the others none', () => {
    const { slices } = stageSlices(byStage({ intake_received: 1, ready_for_committee: 2, awaiting_order_despatch: 1 }));
    expect(slices[4]!.parts.map((p) => [p.label, p.count])).toEqual([
      ['Ready for the committee', 2],
      ['Order to dispatch', 1],
    ]);
    expect(slices[0]!.parts).toEqual([]);
  });

  it('keeps zero slices, so a colour follows its stage and not its rank', () => {
    const { slices } = stageSlices(byStage({ under_scrutiny: 5 }));
    expect(slices).toHaveLength(5);
    expect(slices[2]).toMatchObject({ index: 3, count: 5, share: 100 });
    // Only the non-zero slice is drawn, still in slot 3.
    const arcs = donutArcs(slices);
    expect(arcs.map((a) => a.slice.index)).toEqual([3]);
  });

  it('folds a stage it does not know into the last slice, so the total is every open case', () => {
    const rows = [...byStage({ intake_received: 1 }), { state: 'some_new_stage', label: 'Something new', count: 2 }];
    const { slices, total } = stageSlices(rows);
    expect(total).toBe(3);
    expect(slices[4]!.count).toBe(2);
  });

  it('has no slices to draw and no shares when nothing is open', () => {
    const { slices, total } = stageSlices(byStage({}));
    expect(total).toBe(0);
    expect(slices.every((s) => s.share === 0)).toBe(true);
    expect(donutArcs(slices)).toEqual([]);
  });

  it('names the donut with every slice and the total', () => {
    const { slices, total } = stageSlices(byStage({ intake_received: 2, under_scrutiny: 1 }));
    expect(donutName(slices, total)).toBe(
      'Open cases by stage: Received 2, Awaiting documents 0, Under scrutiny 1, Awaiting the dentist 0, Committee and after 0, total 3.',
    );
    expect(sliceValue(slices[0]!)).toBe('2 cases · 67%');
    expect(sliceValue(slices[2]!)).toBe('1 case · 33%');
  });
});

describe('shares (largest remainder)', () => {
  it.each([
    [[1, 1, 1], [34, 33, 33]],
    [[2, 3, 4, 1, 3], [15, 23, 31, 8, 23]],
    [[1, 0, 0, 0, 0], [100, 0, 0, 0, 0]],
    [[1, 1, 1, 1, 1, 1, 1], [15, 15, 14, 14, 14, 14, 14]],
    [[0, 0], [0, 0]],
  ])('%j gives %j', (counts, expected) => {
    expect(shares(counts)).toEqual(expected);
  });

  it('always adds up to 100 when anything is counted', () => {
    for (let seed = 1; seed < 200; seed++) {
      const counts = [seed % 7, (seed * 3) % 11, (seed * 5) % 13, (seed * 7) % 5, (seed * 11) % 17];
      if (counts.every((c) => c === 0)) continue;
      expect(shares(counts).reduce((n, c) => n + c, 0)).toBe(100);
    }
  });
});

describe('arcPath and donutArcs', () => {
  it('draws a single slice as the full ring', () => {
    const { slices } = stageSlices(byStage({ awaiting_respondent_reply: 6 }));
    const [arc] = donutArcs(slices);
    expect(arc!.d).toBe(arcPath(0, 360));
    // Two closed circles: the outer and the hole.
    expect(arc!.d.match(/Z/g)).toHaveLength(2);
    expect(arc!.label).not.toBeNull();
  });

  it('draws a sector clockwise from 12 o’clock', () => {
    expect(arcPath(0, 90)).toBe('M110 10A100 100 0 0 1 210 110L174 110A64 64 0 0 0 110 46Z');
    // Over half the ring takes the large-arc flag.
    expect(arcPath(0, 270)).toContain('A100 100 0 1 1');
  });

  it('labels a slice inside only from 28 degrees', () => {
    // 7 of 90 is 28 degrees; 6 of 90 is 24.
    const at28 = donutArcs(stageSlices(byStage({ intake_received: 7, under_scrutiny: 83 })).slices);
    expect(at28[0]!.end - at28[0]!.start).toBeCloseTo(28, 5);
    expect(at28[0]!.label).not.toBeNull();
    const at24 = donutArcs(stageSlices(byStage({ intake_received: 6, under_scrutiny: 84 })).slices);
    expect(at24[0]!.label).toBeNull();
    expect(at24[1]!.label).not.toBeNull();
  });

  it('points the tooltip at the middle of the outer edge, below for the lower half', () => {
    const arcs = donutArcs(stageSlices(byStage({ intake_received: 1, under_scrutiny: 1, ready_for_committee: 2 })).slices);
    expect(arcs.map((a) => a.tip)).toEqual([
      { x: 180.71, y: 39.29, below: false }, // 45 degrees
      { x: 180.71, y: 180.71, below: true }, // 135
      { x: 10, y: 110, below: false }, // 270: on the line, above
    ]);
  });

  it('runs the slices round the whole ring, in order', () => {
    const arcs = donutArcs(stageSlices(byStage({ intake_received: 1, under_scrutiny: 1, ready_for_committee: 2 })).slices);
    expect(arcs.map((a) => [a.start, a.end])).toEqual([
      [0, 90],
      [90, 180],
      [180, 360],
    ]);
  });
});

describe('niceTicks', () => {
  it.each([
    [0, [0, 1, 2, 3, 4]],
    [1, [0, 1, 2, 3, 4]],
    [3, [0, 1, 2, 3, 4]],
    [4, [0, 2, 4, 6]],
    [5, [0, 2, 4, 6]],
    [8, [0, 5, 10]],
    [9, [0, 5, 10, 15]],
    [14, [0, 5, 10, 15, 20]],
    [17, [0, 5, 10, 15, 20]],
    [18, [0, 10, 20, 30]],
    [20, [0, 10, 20, 30]],
    [21, [0, 10, 20, 30]],
    [57, [0, 20, 40, 60, 80]],
  ])('niceTicks(%i) is %j', (max, expected) => {
    expect(niceTicks(max)).toEqual(expected);
  });

  it('leaves headroom over the tallest column: at most 85% of the top tick, for 1 to 200', () => {
    for (let max = 1; max <= 200; max++) {
      const top = niceTicks(max).at(-1)!;
      expect(max * 20, `max ${max}, top ${top}`).toBeLessThanOrEqual(top * 17);
    }
  });

  it('is whole steps, at most five ticks, covers the max and tops at 4 or more, for 0 to 57', () => {
    for (let max = 0; max <= 57; max++) {
      const ticks = niceTicks(max);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks[0]).toBe(0);
      const step = ticks[1]! - ticks[0]!;
      expect(Number.isInteger(step)).toBe(true);
      expect(ticks.every((t, i) => t === i * step)).toBe(true);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(4, max));
    }
  });
});

describe('barPath', () => {
  it('rounds the top 4 units and keeps the foot square', () => {
    expect(barPath(13, 24, 100)).toBe('M13 240V144Q13 140 17 140H33Q37 140 37 144V240Z');
  });
  it('shrinks the rounding for a column shorter than the cap', () => {
    expect(barPath(13, 24, 2)).toBe('M13 240V240Q13 238 15 238H35Q37 238 37 240V240Z');
  });
});

describe('monthLabel', () => {
  it('puts the year on the first bar and on every January', () => {
    expect(monthLabel('2025-12', 0, false)).toMatchObject({ short: 'Dec', year: '2025' });
    expect(monthLabel('2026-01', 1, false)).toMatchObject({ short: 'Jan', year: '2026' });
    expect(monthLabel('2026-02', 2, false)).toMatchObject({ short: 'Feb', year: null });
  });

  it('says "so far" on the current month', () => {
    expect(monthLabel('2026-12', 11, true)).toMatchObject({
      long: 'December 2026',
      tip: 'December 2026, so far',
      table: 'December 2026 (so far)',
    });
    expect(monthLabel('2026-11', 10, false)).toMatchObject({ tip: 'November 2026', table: 'November 2026' });
  });
});

describe('monthChart', () => {
  const counts = [3, 5, 2, 4, 9, 1, 0, 6, 9, 2, 4, 1];
  const chart = monthChart(months(counts));

  it('scales to the top tick, centres each column in its band, and draws no zero month', () => {
    // The tallest month is 9: a top of 10 would put it at 90%, with no room for its value.
    expect(chart.top).toBe(15);
    expect(chart.bars[4]!.topPct).toBe(60);
    expect(chart.bars[0]!.leftPct).toBe(4.17);
    expect(chart.bars[11]!.leftPct).toBe(95.83);
    expect(chart.bars[6]!.d).toBeNull();
    expect(chart.bars[0]!.d).toBe(barPath(13, BARS.bar, 48));
    expect(chart.ticks.map((t) => [t.value, t.y, t.bottomPct])).toEqual([
      [0, 240, 0],
      [5, 160, 33.33],
      [10, 80, 66.67],
      [15, 0, 100],
    ]);
  });

  it('labels the tallest month (the first, on a tie) and the current month directly', () => {
    expect(chart.bars.filter((b) => b.direct).map((b) => b.month)).toEqual(['2026-05', '2026-12']);
  });

  it('on a narrow card hides every other label, keeping the first, January and the current month', () => {
    const shown = chart.bars.filter((b) => !b.narrowHidden).map((b) => b.label.short);
    // Jan (first and January), then every other month back from Dec; Feb would touch Jan.
    expect(shown).toEqual(['Jan', 'Apr', 'Jun', 'Aug', 'Oct', 'Dec']);
    expect(chart.bars[11]!.narrowHidden).toBe(false);
  });

  it('keeps a January mid-run, and hides the labels that would touch it', () => {
    // April 2026 back to May 2025: the January is the ninth bar.
    const c = monthChart(months([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 4));
    expect(c.bars[0]!.month).toBe('2025-05');
    const jan = c.bars.findIndex((b) => b.month === '2026-01');
    expect(c.bars[jan]!.narrowHidden).toBe(false);
    expect(c.bars[jan]!.label.year).toBe('2026');
    expect(c.bars[jan - 1]!.narrowHidden).toBe(true);
    expect(c.bars[jan + 1]!.narrowHidden).toBe(true);
    expect(c.bars[0]!.narrowHidden).toBe(false);
    expect(c.bars[1]!.narrowHidden).toBe(true);
  });

  it('lets the January carry the year when it is the second bar', () => {
    // December 2025 to November 2026.
    const c = monthChart(months([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 11));
    expect(c.bars[0]!.label.year).toBe('2025');
    expect(c.bars[1]!.label.year).toBe('2026');
    expect(c.bars[0]!.narrowHidden).toBe(true);
    expect(c.bars[1]!.narrowHidden).toBe(false);
  });

  it('with nothing received, has the minimum scale and labels only the current month', () => {
    const c = monthChart(months(new Array(12).fill(0)));
    expect(c.top).toBe(4);
    expect(c.bars.every((b) => b.d === null)).toBe(true);
    expect(c.bars.filter((b) => b.direct).map((b) => b.month)).toEqual(['2026-12']);
  });

  it('names the chart with the range and every month', () => {
    expect(barsName(chart.bars)).toBe(
      'Cases received each month, January 2026 to December 2026: January 3, February 5, March 2, April 4, May 9, June 1, July 0, August 6, September 9, October 2, November 4, December 1 so far.',
    );
  });
});
