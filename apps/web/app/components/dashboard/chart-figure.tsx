'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { attachChartTips } from '@/lib/chart-tips';

type View = 'chart' | 'table';

/**
 * A chart card: title, subtitle, a Chart | Table switch, and the hover and keyboard layer
 * (plan 1.2 F and 1.2.1). The chart and its table are drawn on the server and handed in.
 *
 * The server always renders the chart. The officer's last choice for this card is read from
 * localStorage after hydration, never during render, so the server's and the browser's
 * markup agree; storage can be missing or refuse (a private window), and then the chart
 * simply stays.
 *
 * With nothing to plot, the card shows `empty` and no switch: a table of zeros says no more.
 */
export function ChartFigure({
  id,
  title,
  subtitle,
  chart,
  table,
  empty,
}: {
  id: string;
  title: string;
  subtitle: string;
  chart: ReactNode;
  table: ReactNode;
  empty?: ReactNode;
}) {
  const [view, setView] = useState<View>('chart');
  const figure = useRef<HTMLDivElement>(null);
  const key = `dashboard-view:${id}`;

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored === 'chart' || stored === 'table') setView(stored);
    } catch {
      // No storage here; the chart stays.
    }
  }, [key]);

  useEffect(() => {
    if (view !== 'chart' || !figure.current) return;
    return attachChartTips(figure.current);
  }, [view]);

  function choose(next: View) {
    setView(next);
    try {
      window.localStorage.setItem(key, next);
    } catch {
      // Not remembered; it still switches.
    }
  }

  return (
    <section className="dash-card chart-card" aria-labelledby={`${id}-title`}>
      <header className="chart-head">
        <div className="chart-titles">
          <h3 id={`${id}-title`}>{title}</h3>
          <p className="chart-sub">{subtitle}</p>
        </div>
        {!empty && (
          <div className="seg" role="group" aria-label={`${title}: show as`}>
            <button type="button" aria-pressed={view === 'chart'} onClick={() => choose('chart')}>
              Chart
            </button>
            <button type="button" aria-pressed={view === 'table'} onClick={() => choose('table')}>
              Table
            </button>
          </div>
        )}
      </header>
      {empty ?? (
        <div className="chart-figure" data-chart-figure="" ref={figure}>
          {view === 'chart' ? chart : table}
          <div className="chart-tip" data-chart-tip="" hidden aria-hidden="true">
            <span className="chart-tip-value" data-tip-slot="value" />
            <span className="chart-tip-label" data-tip-slot="label" />
            <span className="chart-tip-detail" data-tip-slot="detail" hidden />
          </div>
          {/* Announces the mark the arrow keys reach; hover never writes here. */}
          <p className="dash-sr" data-chart-live="" aria-live="polite" />
        </div>
      )}
    </section>
  );
}
