import type { QueueItem } from '@/lib/api';
import { waitingLine } from '@/lib/reminder-hint';
import { AlertIcon, ChevronIcon } from '../icons';
import { PendingLink } from '../pending-link';

/**
 * "Needs attention": the follow-ups that need a decision, are overdue or are due today, in
 * Follow-ups' own order, at most eight (plan 1.2 D). Each row opens its case or its RTI
 * application. There are no Done, Snooze or Drop buttons here: those stay on Follow-ups, so
 * the Dashboard never offers half of a page's actions.
 */
export function NeedsAttention({ total, items }: { total: number; items: QueueItem[] }) {
  const more = total - items.length;
  return (
    <section className="dash-card dash-attention" aria-labelledby="dash-attention-title">
      <header className="dash-card-head">
        <h2 id="dash-attention-title">
          Needs attention <span className="dash-count">{total}</span>
        </h2>
        <PendingLink href="/today" className="dash-head-link">
          All follow-ups
        </PendingLink>
      </header>
      {items.length === 0 ? (
        <p className="dash-empty">Nothing is overdue or due today.</p>
      ) : (
        <ul className="dash-rows">
          {items.map((item) => (
            <li key={item.followUpId}>
              <Row item={item} />
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <PendingLink href="/today" className="dash-more">
          and {more} more on Follow-ups
        </PendingLink>
      )}
    </section>
  );
}

/** The pill's words. Always words, never colour alone. */
export function pillWords(item: Pick<QueueItem, 'urgency' | 'daysOverdue'>): string {
  if (item.urgency === 'needs_decision') return 'Needs a decision';
  if (item.urgency === 'due_today') return 'Due today';
  const n = Math.max(1, item.daysOverdue);
  return `${n} ${n === 1 ? 'day' : 'days'} overdue`;
}

function Row({ item }: { item: QueueItem }) {
  const overdue = item.urgency !== 'needs_decision' && item.urgency !== 'due_today';
  // A link only with the number that names it, exactly as Follow-ups decides
  // (today/page.tsx): a case with its case number, else an RTI application with its number.
  const toCase = Boolean(item.caseFileId && item.caseNumber);
  const toRti = !toCase && Boolean(item.rtiRequestId && item.rtiNo);
  const waiting = waitingLine(item);
  const number = toCase ? item.caseNumber : toRti ? item.rtiNo : (item.caseNumber ?? 'No case');

  const body = (
    <>
      <span className={`dash-pill pill-${overdue ? 'overdue' : item.urgency}`}>
        {overdue && <AlertIcon />}
        {pillWords(item)}
      </span>
      <span className="dash-row-text">
        <span className="dash-row-title">{item.title}</span>
        {waiting && <span className="dash-row-waiting">{waiting}</span>}
        <span className="dash-row-meta">
          {number}
          {item.partyName && ` · ${item.partyName}`}
          {item.isStatutory && <span className="dash-statutory"> · statutory</span>}
        </span>
      </span>
      {(toCase || toRti) && <ChevronIcon />}
    </>
  );

  if (toCase) {
    return (
      <PendingLink href={`/cases/${item.caseFileId}`} className="dash-row">
        {body}
      </PendingLink>
    );
  }
  if (toRti) {
    return (
      <PendingLink href={`/rti/${item.rtiRequestId}`} className="dash-row">
        {body}
      </PendingLink>
    );
  }
  return <div className="dash-row">{body}</div>;
}
