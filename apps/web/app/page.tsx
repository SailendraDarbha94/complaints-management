import { redirect, unstable_rethrow } from 'next/navigation';
import { API_URL, fetchDashboard, isUnauthorized, type Dashboard } from '@/lib/api';
import { casesWord, dayMonthYear, longDate, stageSlices } from '@/lib/dashboard-chart';
import { lastRanWords } from '@/lib/ticker-words';
import { ChartFigure } from './components/dashboard/chart-figure';
import { MonthBars, MonthTable } from './components/dashboard/month-bars';
import { NeedsAttention } from './components/dashboard/needs-attention';
import { StageDonut, StageTable } from './components/dashboard/stage-donut';
import { StatTile } from './components/dashboard/stat-tile';
import { AlertIcon } from './components/icons';
import { officerOnly } from './components/officer-only';
import { PendingLink } from './components/pending-link';
import { LogOutButton } from './components/sign-out';
import './dashboard.css';

export const dynamic = 'force-dynamic';

/**
 * The Dashboard: where the officer lands after signing in (plan 1.2).
 *
 * What needs them first - the overdue, today's and the undecided follow-ups, and the mail
 * waiting to be filed - then the short list of those follow-ups, then the register at a
 * glance: open cases, notices awaiting a reply, RTI applications, cases closed this year, and
 * two charts. Every number links to the page that holds it. The follow-up numbers come from
 * the very queue Follow-ups shows (GET /v1/dashboard), so the two pages never disagree.
 */
export default async function DashboardPage() {
  let gate: Awaited<ReturnType<typeof officerOnly>>;
  try {
    gate = await officerOnly();
  } catch (err) {
    // Its trip to /signin is passed on. Anything else: the session could not be read, so the
    // layout could not draw the sidebar either, and the card brings its own Log out.
    unstable_rethrow(err);
    return <DashboardError error={err} framed={false} />;
  }
  if (gate.notice) return gate.notice;

  let data: Dashboard;
  try {
    data = await fetchDashboard();
  } catch (err) {
    unstable_rethrow(err);
    // An expired session is not an error to show the officer; it is a sign-in page.
    if (isUnauthorized(err)) redirect('/signin');
    return <DashboardError error={err} framed />;
  }

  const { tiles: t, ticker } = data;
  const { slices, total } = stageSlices(data.byStage);
  const received = data.byMonth.reduce((n, m) => n + m.count, 0);

  return (
    <main className="dash">
      <header className="dash-head">
        <h1>Dashboard</h1>
        <p className="dash-date">{longDate(data.today)}</p>
        {!ticker.stale && ticker.lastSuccessAt && (
          <p className="dash-ticker">Reminders last ran {lastRanWords(ticker.lastSuccessAt, data.today)}.</p>
        )}
      </header>

      {/* A silently dead reminder job is the very pain this register exists to remove. */}
      {ticker.stale && (
        <div className="banner banner-bad">
          <span className="tag">Reminders</span>
          <span>
            {ticker.lastSuccessAt
              ? `Last ran ${Math.round(ticker.hoursSince ?? 0)} hours ago. This list may be out of date.`
              : 'Have never run. Nothing on this list is being escalated.'}
          </span>
        </div>
      )}

      {/* Until the four authorisation artefacts are filed, everything here is demo data. */}
      <div className="banner banner-demo">
        <span className="tag">Demo data</span>
        <span>
          This council is not yet authorised for production records. The paper register remains the
          legal record.
        </span>
      </div>

      <section aria-labelledby="dash-needs-you">
        <h2 id="dash-needs-you" className="dash-label">
          Needs you
        </h2>
        <div className="dash-tiles">
          <StatTile
            label="Follow-ups overdue"
            value={t.overdue}
            tone={t.overdue > 0 ? 'overdue' : undefined}
            foot={t.snoozedOverdue > 0 ? `${t.snoozedOverdue} more snoozed past their date` : null}
            href="/today"
          />
          <StatTile label="Due today" value={t.dueToday} tone={t.dueToday > 0 ? 'today' : undefined} href="/today" />
          <StatTile
            label="Needs a decision"
            value={t.needsDecision}
            tone={t.needsDecision > 0 ? 'decision' : undefined}
            href="/today"
          />
          <StatTile
            label="Inward mail waiting"
            value={t.mailWaiting}
            foot={t.mailUnconfirmed > 0 ? `${t.mailUnconfirmed} from an unconfirmed sender` : null}
            href="/intake"
          />
        </div>
      </section>

      <NeedsAttention total={data.needsAttention.total} items={data.needsAttention.items} />

      <section aria-labelledby="dash-at-a-glance">
        <h2 id="dash-at-a-glance" className="dash-label">
          At a glance
        </h2>
        <div className="dash-tiles dash-tiles-5">
          <StatTile
            label="Open cases"
            value={t.openCases}
            foot={t.onHold > 0 ? `${t.onHold} on hold` : null}
            href="/cases"
          />
          <StatTile
            label="Notices awaiting a reply"
            value={t.respondentsAwaitingReply}
            foot={t.casesAwaitingReply !== t.respondentsAwaitingReply ? `on ${casesWord(t.casesAwaitingReply)}` : null}
            href="/cases"
          />
          <StatTile
            label="RTI applications pending"
            value={t.rtiPending}
            foot={
              t.rtiDueWithin7 > 0 || t.rtiPastDue > 0 ? (
                <>
                  {t.rtiDueWithin7 > 0 && <span className="dash-foot-line">{t.rtiDueWithin7} due within 7 days</span>}
                  {t.rtiPastDue > 0 && (
                    <span className="dash-foot-line dash-foot-late">
                      <AlertIcon />
                      {t.rtiPastDue} past the due date
                    </span>
                  )}
                </>
              ) : null
            }
            href="/rti"
          />
          <StatTile
            label="Ethics notices to send"
            value={t.ethicsUnsent}
            foot={
              t.ethicsEmailNeeded > 0
                ? `${t.ethicsEmailNeeded} ${t.ethicsEmailNeeded === 1 ? 'needs' : 'need'} an email address`
                : null
            }
            href="/ethics"
          />
          <StatTile
            label="Closed this year"
            value={t.closedThisYear}
            foot={`since ${dayMonthYear(data.yearStart)}`}
            href="/archive"
          />
        </div>

        <div className="dash-charts">
          <ChartFigure
            id="dash-stages"
            title="Open cases by stage"
            subtitle="Every open case, by where it stands. Cancelled cases are not counted."
            chart={<StageDonut slices={slices} total={total} />}
            table={<StageTable byStage={data.byStage} total={total} />}
            empty={
              total === 0 ? (
                <div className="chart-empty">
                  <p>No open cases.</p>
                  <PendingLink href="/archive">See the Archive</PendingLink>
                </div>
              ) : undefined
            }
          />
          <ChartFigure
            id="dash-months"
            title="Cases received each month"
            subtitle="The last 12 months, by the date each case reached the Council."
            chart={<MonthBars byMonth={data.byMonth} />}
            table={<MonthTable byMonth={data.byMonth} />}
            empty={
              received === 0 ? (
                <div className="chart-empty">
                  <p>No cases received in the last 12 months.</p>
                </div>
              ) : undefined
            }
          />
        </div>
      </section>
    </main>
  );
}

/**
 * The Dashboard could not be loaded (plan 1.2 G). `framed` says whether the layout drew the
 * sidebar: it did when only the Dashboard's own numbers failed; it could not when the session
 * itself could not be read, and then this card carries Log out, so the officer is never stuck.
 */
function DashboardError({ error, framed }: { error: unknown; framed: boolean }) {
  return (
    <main className={framed ? 'dash' : 'dash ui'}>
      <header className="dash-head">
        <h1>Dashboard</h1>
      </header>
      <section className="dash-card dash-error">
        <h2>
          <AlertIcon />
          The dashboard could not be loaded
        </h2>
        <p>
          Something went wrong while reading the register. Try again in a moment; if it keeps happening,
          tell whoever looks after this website.
        </p>
        <pre>{error instanceof Error ? error.message : String(error)}</pre>
        <p className="dash-error-links">
          <a href="/">Try again</a>
          <PendingLink href="/today">Follow-ups</PendingLink>
        </p>
        {!framed && <LogOutButton apiUrl={process.env.NEXT_PUBLIC_API_URL ?? API_URL} />}
      </section>
    </main>
  );
}
