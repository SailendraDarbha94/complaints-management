import type { Route } from 'next';
import type { ReactNode } from 'react';
import { AlertIcon } from '../icons';
import { PendingLink } from '../pending-link';

/** What a tile's number means, when it means anything: red is overdue and nothing else. */
export type TileTone = 'overdue' | 'today' | 'decision';

/**
 * One of the Dashboard's eight numbers (plan 1.2 C and E): a single link, the whole card
 * clickable, with a label, the number and an optional foot. The number uses the font's own
 * proportional figures; equal-width digits look loose at this size.
 *
 * An overdue number carries the alert icon beside its label, so red is never the only sign.
 */
export function StatTile({
  label,
  value,
  tone,
  foot,
  href,
}: {
  label: string;
  value: number;
  tone?: TileTone;
  foot?: ReactNode;
  href: Route;
}) {
  return (
    <PendingLink href={href} className="dash-tile">
      <span className="dash-tile-label">
        {tone === 'overdue' && <AlertIcon />}
        {label}
      </span>
      <span className={tone ? `dash-tile-value tone-${tone}` : 'dash-tile-value'}>{value.toLocaleString('en-IN')}</span>
      {foot ? <span className="dash-tile-foot">{foot}</span> : null}
    </PendingLink>
  );
}
