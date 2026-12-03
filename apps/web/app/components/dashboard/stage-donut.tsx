import {
  DONUT,
  donutArcs,
  donutName,
  shares,
  sliceValue,
  type SliceIndex,
  type StageRow,
  type StageSlice,
} from '@/lib/dashboard-chart';

/**
 * "Open cases by stage", drawn as a donut (plan 1.2 F), on the server.
 *
 * Five slices of one blue, lightest first, in lifecycle order: the stages are a sequence, so
 * the shades are too, and red and amber stay out of the chart, where they would read as late
 * or due. A 2 px gap in the card's colour separates the slices; the legend names every one,
 * so no slice is told apart by shade alone. Drawn at its natural 220 px so its text is never
 * scaled down.
 */
export function StageDonut({ slices, total }: { slices: StageSlice[]; total: number }) {
  const arcs = donutArcs(slices);
  const c = DONUT.centre;
  return (
    <div className="donut-wrap">
      <svg
        className="donut"
        viewBox={`0 0 ${DONUT.size} ${DONUT.size}`}
        width={DONUT.size}
        height={DONUT.size}
        role="img"
        aria-label={donutName(slices, total)}
        tabIndex={0}
        data-chart-plot=""
      >
        <HatchPatterns />
        {arcs.map((a) => (
          <g
            key={a.slice.index}
            className="slice-mark"
            data-tip-value={sliceValue(a.slice)}
            data-tip-label={a.slice.name}
            data-tip-detail={a.slice.parts.length ? a.slice.parts.map((p) => `${p.label} ${p.count}`).join('\n') : undefined}
            data-tip-below={a.tip.below ? '' : undefined}
            data-outline={a.d}
          >
            <path className={`slice slice-${a.slice.index}`} d={a.d} fillRule="evenodd" />
            {/* The tooltip's point: the middle of the outer edge. Draws nothing. */}
            <rect className="slice-anchor" x={a.tip.x} y={a.tip.y} width={0} height={0} data-tip-anchor="" />
          </g>
        ))}
        {arcs.map((a) =>
          a.label ? (
            <text
              key={`l${a.slice.index}`}
              className={`slice-label slice-label-${a.slice.index}`}
              x={a.label.x}
              y={a.label.y}
            >
              {a.slice.count}
            </text>
          ) : null,
        )}
        <text className="donut-total" x={c} y={c + 4}>
          {total}
        </text>
        <text className="donut-unit" x={c} y={c + 24}>
          open
        </text>
        <path className="chart-focus" data-chart-focus="" />
      </svg>

      <ul className="legend">
        {slices.map((s) => (
          <li key={s.index}>
            <span className="legend-row">
              <Swatch index={s.index} />
              <span className="legend-name">{s.name}</span>
              <span className="legend-count">{s.count}</span>
              <span className="legend-share">{s.share}%</span>
            </span>
            {s.parts.length > 0 && (
              <ul className="legend-parts">
                {s.parts.map((p) => (
                  <li key={p.state} className="legend-row legend-part">
                    <span />
                    <span className="legend-name">{p.label}</span>
                    <span className="legend-count">{p.count}</span>
                    <span />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Swatch({ index }: { index: SliceIndex }) {
  return (
    <svg className="legend-swatch" width={10} height={10} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <rect className={`swatch swatch-${index}`} width={10} height={10} rx={3} />
    </svg>
  );
}

/**
 * The texture for forced colours and print only, never on screen by default: 45 and 135
 * degree lines, alternating by stage, spaced wider for each later stage, so the slices stay
 * apart in grayscale and in a high-contrast theme (dashboard.css switches them on).
 */
function HatchPatterns() {
  const steps: SliceIndex[] = [1, 2, 3, 4, 5];
  return (
    <defs>
      {steps.map((i) => {
        const gap = 3 + i;
        return (
          <pattern
            key={i}
            id={`dash-hatch-${i}`}
            patternUnits="userSpaceOnUse"
            width={gap}
            height={gap}
            patternTransform={`rotate(${i % 2 ? 45 : 135})`}
          >
            <rect className={`hatch-bg hatch-bg-${i}`} width={gap} height={gap} />
            <path className={`hatch-line hatch-line-${i}`} d={`M0 0V${gap}`} />
          </pattern>
        );
      })}
    </defs>
  );
}

/**
 * The donut's table view: every open stage on its own row, not folded, zeros shown, then the
 * total. Shares are of every open case and add up to 100.
 */
export function StageTable({ byStage, total }: { byStage: StageRow[]; total: number }) {
  const pct = shares(byStage.map((r) => r.count));
  return (
    <table className="dash-table">
      <caption className="dash-sr">Open cases by stage</caption>
      <thead>
        <tr>
          <th scope="col">Stage</th>
          <th scope="col" className="num">
            Cases
          </th>
          <th scope="col" className="num">
            Share
          </th>
        </tr>
      </thead>
      <tbody>
        {byStage.map((r, i) => (
          <tr key={r.state}>
            <th scope="row">{r.label}</th>
            <td className="num">{r.count}</td>
            <td className="num">{pct[i]}%</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total open</th>
          <td className="num">{total}</td>
          <td className="num">{total > 0 ? '100%' : '0%'}</td>
        </tr>
      </tfoot>
    </table>
  );
}
