import { BARS, barsName, casesWord, monthChart } from '@/lib/dashboard-chart';

type Month = { month: string; count: number };

/**
 * "Cases received each month" (plan 1.2 F), on the server.
 *
 * The plot scales with the card, so the SVG holds only marks: gridlines, the baseline, the
 * columns and their transparent hit bands. Every word and number is HTML, placed by
 * percentages from the same scale, so it stays beside its mark at any width while keeping
 * its real size: an SVG scaled to a phone's card would shrink 12 px text to 6.
 *
 * One series, so no legend: the title says what is plotted. Two months are labelled
 * directly, the tallest and the current one; the axis, the tooltip and the table carry the
 * rest.
 */
export function MonthBars({ byMonth }: { byMonth: Month[] }) {
  const { bars, ticks } = monthChart(byMonth);
  const pad = (BARS.band - BARS.bar) / 2;
  return (
    <div className="bars">
      <div className="bars-y" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t.value} style={{ bottom: `${t.bottomPct}%` }}>
            {t.value}
          </span>
        ))}
      </div>

      <div className="bars-plot">
        <svg
          viewBox={`0 0 ${BARS.width} ${BARS.height}`}
          role="img"
          aria-label={barsName(bars)}
          tabIndex={0}
          data-chart-plot=""
        >
          {ticks
            .filter((t) => t.value > 0)
            .map((t) => (
              <line
                key={t.value}
                className="grid-line"
                x1={0}
                x2={BARS.width}
                y1={t.y}
                y2={t.y}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          {bars.map((b) => (
            <g
              key={b.month}
              className="bar-col"
              data-tip-value={casesWord(b.count)}
              data-tip-label={b.label.tip}
              data-outline={b.d ?? undefined}
            >
              <rect className="bar-hit" x={b.bandX} y={0} width={BARS.band} height={BARS.height} />
              {b.d ? (
                <path className="bar" d={b.d} data-tip-anchor="" />
              ) : (
                // Nothing to draw; the tooltip sits on the baseline instead.
                <rect
                  className="bar-anchor"
                  x={b.bandX + pad}
                  y={BARS.height - 1}
                  width={BARS.bar}
                  height={1}
                  data-tip-anchor=""
                />
              )}
            </g>
          ))}
          <line
            className="baseline"
            x1={0}
            x2={BARS.width}
            y1={BARS.height}
            y2={BARS.height}
            vectorEffect="non-scaling-stroke"
          />
          <path className="chart-focus" data-chart-focus="" vectorEffect="non-scaling-stroke" />
        </svg>
        {bars
          .filter((b) => b.direct)
          .map((b) => (
            <span
              key={b.month}
              className="bar-value"
              style={{ left: `${b.leftPct}%`, bottom: `${b.topPct}%` }}
              aria-hidden="true"
            >
              {b.count}
            </span>
          ))}
      </div>

      <div className="bars-x" aria-hidden="true">
        {bars.map((b) => (
          <span key={b.month} className={b.narrowHidden ? 'is-alt' : undefined} style={{ left: `${b.leftPct}%` }}>
            {b.label.short}
            {b.label.year && (
              <>
                <br />
                {b.label.year}
              </>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The bar chart's table view: the twelve months, then the total. */
export function MonthTable({ byMonth }: { byMonth: Month[] }) {
  const { bars } = monthChart(byMonth);
  const total = bars.reduce((n, b) => n + b.count, 0);
  return (
    <table className="dash-table">
      <caption className="dash-sr">Cases received each month</caption>
      <thead>
        <tr>
          <th scope="col">Month</th>
          <th scope="col" className="num">
            Cases received
          </th>
        </tr>
      </thead>
      <tbody>
        {bars.map((b) => (
          <tr key={b.month}>
            <th scope="row">{b.label.table}</th>
            <td className="num">{b.count}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td className="num">{total}</td>
        </tr>
      </tfoot>
    </table>
  );
}
