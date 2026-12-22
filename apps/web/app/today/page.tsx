import { redirect, unstable_rethrow } from 'next/navigation';
import {
  API_URL,
  fetchToday,
  isUnauthorized,
  type QueueGroup,
  type QueueItem,
  type TodayResponse,
} from '@/lib/api';
import { longDate } from '@/lib/dashboard-chart';
import { waitingLine } from '@/lib/reminder-hint';
import { lastRanWords } from '@/lib/ticker-words';
import { AlertIcon } from '../components/icons';
import { officerOnly } from '../components/officer-only';
import { PendingLink } from '../components/pending-link';
import { LogOutButton } from '../components/sign-out';
import { RowActions, RowActionsScope } from './row-actions';

export const dynamic = 'force-dynamic';

/**
 * Follow-ups (this page was called Today; the sidebar names it Follow-ups).
 *
 * One list, grouped by who you are chasing, sorted by how late they are. In Phase 1 this
 * screen IS the product: the officer opens it and knows what to do, which is the thing
 * the paper register could never tell them. The Dashboard shows the most urgent of these
 * rows; the Done, Snooze, Drop and Decide controls are only here.
 */
export default async function TodayPage() {
  let gate: Awaited<ReturnType<typeof officerOnly>>;
  try {
    gate = await officerOnly();
  } catch (err) {
    // Its trip to /signin is passed on. Anything else: the session could not be read, so the
    // layout could not draw the sidebar either, and the card brings its own Log out.
    unstable_rethrow(err);
    return <ErrorState error={err} framed={false} />;
  }
  if (gate.notice) return gate.notice;

  let data: TodayResponse;
  try {
    data = await fetchToday();
  } catch (err) {
    unstable_rethrow(err);
    // An expired session is not an error to show the officer; it is a sign-in page.
    if (isUnauthorized(err)) redirect('/signin');
    return <ErrorState error={err} framed />;
  }

  const { summary, byUrgency, ticker } = data;
  const empty = summary.total === 0;

  return (
    <main className="shell">
      <header className="masthead">
        <h1>Follow-ups</h1>
        <p className="date">{longDate(summary.today)}</p>
      </header>

      <TickerBanner ticker={ticker} today={summary.today} />

      {/* Until the four authorisation artefacts are filed, everything here is demo data. */}
      <div className="banner banner-demo">
        <span className="tag">Demo data</span>
        <span>
          This council is not yet authorised for production records. The paper register remains the
          legal record.
        </span>
      </div>

      {/* Red, amber and blue only when there is something to count: red means a party is
          overdue, and a red 0 would say so falsely. */}
      <div className="summary">
        <div className="cell">
          <span className="k">Needs a decision</span>
          <span className={summary.needsDecision > 0 ? 'v v-decision' : 'v'}>
            {summary.needsDecision}
          </span>
        </div>
        <div className="cell">
          <span className="k">Overdue</span>
          <span className={summary.overdue > 0 ? 'v v-overdue' : 'v'}>{summary.overdue}</span>
        </div>
        <div className="cell">
          <span className="k">Due today</span>
          <span className={summary.dueToday > 0 ? 'v v-today' : 'v'}>{summary.dueToday}</span>
        </div>
        <div className="cell">
          <span className="k">This week</span>
          <span className="v">{summary.thisWeek}</span>
        </div>
        <div className="cell">
          <span className="k">Snoozed</span>
          <span className="v">
            {summary.snoozed}
            {/* Snoozing never moves the due date: these are overdue, so they keep the red. */}
            {summary.snoozedOverdue > 0 && (
              <span className="late-count"> · {summary.snoozedOverdue} late</span>
            )}
          </span>
        </div>
      </div>

      {empty ? (
        <div className="empty">
          <strong>Nothing is waiting on anyone.</strong>
          Nothing is scheduled: no open case or RTI has a follow-up waiting.
        </div>
      ) : (
        // Most reminders appear in both lists; the scope keeps one copy's buttons held
        // while the other copy's action is in flight.
        <RowActionsScope>
          {byUrgency.map((group) => (
            <Group key={group.key} group={group} />
          ))}

          {data.byWaitingOn.length > 0 && (
            <>
              <p className="section-label">By who you are chasing</p>
              {data.byWaitingOn.map((group) => (
                <Group key={`w-${group.key}`} group={group} />
              ))}
            </>
          )}
        </RowActionsScope>
      )}
    </main>
  );
}

function TickerBanner({ ticker, today }: { ticker: TodayResponse['ticker']; today: string }) {
  // A silently dead ticker recreates the exact pain this product exists to remove, so its
  // status is visible to the person most harmed by it, depending on no alerting at all.
  if (ticker.stale || !ticker.lastSuccessAt) {
    return (
      <div className="banner banner-bad">
        <span className="tag">Reminders</span>
        <span>
          {ticker.lastSuccessAt
            ? `Last ran ${Math.round(ticker.hoursSince ?? 0)} hours ago. This list may be out of date.`
            : 'Have never run. Nothing on this list is being escalated.'}
        </span>
      </div>
    );
  }
  return (
    <div className="banner banner-ok">
      <span className="tag">Reminders</span>
      {/* "today", "yesterday" or the date: the job may last have run before midnight. */}
      <span>Last ran {lastRanWords(ticker.lastSuccessAt, today)}.</span>
    </div>
  );
}

function Group({ group }: { group: QueueGroup }) {
  return (
    <section className="group">
      <div className={`group-head g-${group.key}`}>
        <span>{group.label}</span>
        <span className="n">
          {group.count}
          {group.overdueCount > 0 && group.key !== 'overdue' && ` · ${group.overdueCount} late`}
        </span>
      </div>
      {group.items.map((item) => (
        <Row key={`${group.key}-${item.followUpId}`} item={item} />
      ))}
    </section>
  );
}

function Row({ item }: { item: QueueItem }) {
  const waiting = waitingLine(item);
  return (
    <div className="row">
      <div className="t">
        {item.title}
        {item.isStatutory && <span className="statutory"> · statutory</span>}
        {waiting && <span className="waiting">{waiting}</span>}
        <span className="meta">
          {item.caseFileId && item.caseNumber ? (
            <PendingLink className="case-link" href={`/cases/${item.caseFileId}`}>
              {item.caseNumber}
            </PendingLink>
          ) : item.rtiRequestId && item.rtiNo ? (
            // An RTI timer belongs to an application, not to a case. Follow-ups is still
            // one list: an officer with four complaints and an RTI application does not
            // keep two queues in their head, and a statutory deadline on a separate screen
            // is a statutory deadline nobody looks at.
            <PendingLink className="case-link" href={`/rti/${item.rtiRequestId}`}>
              {item.rtiNo}
            </PendingLink>
          ) : (
            (item.caseNumber ?? 'No case')
          )}
          {item.rtiDueOn &&
            item.rtiDueOn !== item.dueOn &&
            ` · statutory date ${shortDate(item.rtiDueOn)}`}
          {item.caseSummary && ` · ${truncate(item.caseSummary, 60)}`}
          {item.escalationLevel > 0 && ` · reminder ${item.escalationLevel + 1}`}
          {item.caseQuietDays != null &&
            item.caseQuietDays > 0 &&
            ` · quiet ${item.caseQuietDays}d`}
          {item.partyMobile && (
            <>
              {' · '}
              <a href={`tel:${item.partyMobile.replace(/\s/g, '')}`}>{item.partyMobile}</a>
            </>
          )}
        </span>
      </div>
      <span className={`age age-${item.urgency}`}>{ageLabel(item)}</span>
      <RowActions
        followUpId={item.followUpId}
        title={item.title}
        needsDecision={item.urgency === 'needs_decision'}
        caseFileId={item.caseFileId}
        statutory={item.isStatutory}
      />
    </div>
  );
}

function ageLabel(item: QueueItem): string {
  if (item.urgency === 'needs_decision') return 'decide';
  if (item.urgency === 'snoozed')
    return item.snoozedUntil ? `until ${shortDate(item.snoozedUntil)}` : 'snoozed';
  if (item.daysOverdue > 0) return `+${item.daysOverdue}d`;
  if (item.urgency === 'due_today') return 'today';
  return shortDate(item.dueOn);
}

/**
 * Follow-ups could not be loaded (as the Dashboard's card, plan 1.2 G and 3.9). `framed` says
 * whether the layout drew the sidebar: it did when only the queue failed; it could not when
 * the session itself could not be read, and then this card carries Log out, so the officer is
 * never stuck.
 */
function ErrorState({ error, framed }: { error: unknown; framed: boolean }) {
  return (
    <main className={framed ? 'shell' : 'shell ui'}>
      <header className="masthead">
        <h1>Follow-ups</h1>
      </header>
      <section className="error">
        <h2>
          <AlertIcon />
          Follow-ups could not be loaded
        </h2>
        <p>
          Something went wrong while reading the register. Try again in a moment; if it keeps
          happening, tell whoever looks after this website.
        </p>
        <pre>{error instanceof Error ? error.message : String(error)}</pre>
        <p className="error-links">
          <a href="/today">Try again</a>
          <PendingLink href="/">Dashboard</PendingLink>
        </p>
        {!framed && <LogOutButton apiUrl={process.env.NEXT_PUBLIC_API_URL ?? API_URL} />}
      </section>
    </main>
  );
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}
