import { redirect } from 'next/navigation';
import { fetchEthicsRegister, isUnauthorized, type EthicsNoticeListRow } from '@/lib/api';
import { agoWords, groupNotices, violationSummary } from '@/lib/ethics-view';
import { CANCELLED_LABEL, formatDate } from '@/lib/labels';
import { todayInIndia } from '@/lib/today';
import { officerOnly } from '../components/officer-only';
import { PendingLink } from '../components/pending-link';
import { SentNotices } from './sent-notices';

export const dynamic = 'force-dynamic';

/**
 * The register of ethics notices.
 *
 * A third book, beside the complaints register and RTI. The Council writes to a dentist it
 * has found breaking the Code of Ethics; nobody complains and nothing is chased, so there
 * are no deadlines on this page and nothing on it is ever red.
 *
 * It reads in the order the work goes. First the notices that cannot go yet because there
 * is no address to send them to - finding one is the slow part, so they lead, the longest
 * wait first. Then the ones ready to send. Then everything that has gone, searchable,
 * because "has this dentist had a notice before" is the question asked of this book.
 */
export default async function EthicsNoticesPage() {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;

  let data: { notices: EthicsNoticeListRow[] };
  try {
    data = await fetchEthicsRegister();
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }

  const today = todayInIndia();
  const g = groupNotices(data.notices);
  const unsent = g.emailNeeded.length + g.ready.length;

  return (
    <main className="shell">
      <header className="case-head">
        <div>
          <h1>Ethics notices</h1>
          <p className="case-summary">
            {unsent} not yet sent, {g.sent.length} sent. Notices the Council sends to a dentist
            for breaking the Code of Ethics. Nothing here has a deadline, and nothing is
            chased.
          </p>
        </div>
        <PendingLink className="button-link button-strong" href="/ethics/new">
          New notice
        </PendingLink>
      </header>

      {g.emailNeeded.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              Email address needed <span className="n">{g.emailNeeded.length}</span>
            </h2>
          </div>
          <div className="table-scroll">
            <table className="inner-table">
              <thead>
                <tr>
                  <th>Notice no.</th>
                  <th>Entered</th>
                  <th>Dentist</th>
                  <th>Violation</th>
                  <th>Looked so far</th>
                </tr>
              </thead>
              <tbody>
                {g.emailNeeded.map((n) => (
                  <tr key={n.id}>
                    <NoticeCell n={n} />
                    <EnteredCell n={n} today={today} />
                    <DentistCell n={n} />
                    <td className="grievance">{violationSummary(n.violations)}</td>
                    <td className="grievance">{n.search_notes?.trim() || 'Nothing noted yet.'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {g.ready.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              Ready to send <span className="n">{g.ready.length}</span>
            </h2>
          </div>
          <div className="table-scroll">
            <table className="inner-table">
              <thead>
                <tr>
                  <th>Notice no.</th>
                  <th>Entered</th>
                  <th>Dentist</th>
                  <th>Violation</th>
                  <th>Send to</th>
                </tr>
              </thead>
              <tbody>
                {g.ready.map((n) => (
                  <tr key={n.id}>
                    <NoticeCell n={n} />
                    <EnteredCell n={n} today={today} />
                    <DentistCell n={n} />
                    <td className="grievance">{violationSummary(n.violations)}</td>
                    <td className="wrap">{n.email}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {g.sent.length > 0 && <SentNotices rows={g.sent} />}

      {g.cancelled.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              {CANCELLED_LABEL} <span className="n">{g.cancelled.length}</span>
            </h2>
          </div>
          <div className="table-scroll">
            <table className="inner-table">
              <thead>
                <tr>
                  <th>Notice no.</th>
                  <th>Dentist</th>
                  <th>Why it was cancelled</th>
                </tr>
              </thead>
              <tbody>
                {g.cancelled.map((n) => (
                  <tr key={n.id}>
                    <NoticeCell n={n} />
                    <DentistCell n={n} />
                    <td className="grievance">{n.cancellation_reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {data.notices.length === 0 && (
        <div className="empty">
          <strong>No ethics notices yet.</strong>
          When the Council finds a dentist breaking the Code of Ethics, enter the notice here.
          It can be entered before the dentist&rsquo;s email address is known, and waits on
          this page until it is.
        </div>
      )}
    </main>
  );
}

function NoticeCell({ n }: { n: EthicsNoticeListRow }) {
  return (
    <td className="list-title">
      <PendingLink className="case-link" href={`/ethics/${n.id}`}>
        {n.notice_no}
      </PendingLink>
    </td>
  );
}

function EnteredCell({ n, today }: { n: EthicsNoticeListRow; today: string }) {
  // The day it was entered, in the Council's calendar, and how long it has sat.
  const entered = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(n.created_at));
  // Not .list-aside: on a narrow screen that shares the dentist's line, and a dentist with a
  // registration number, a clinic and a town needs the whole line.
  return (
    <td data-label="Entered">
      <span className="nowrap">{formatDate(n.created_at)}</span>
      <span className="meta">{agoWords(entered, today)}</span>
    </td>
  );
}

function DentistCell({ n }: { n: EthicsNoticeListRow }) {
  const under = [n.registration_no ? `Reg. ${n.registration_no}` : null, n.clinic_name, n.place]
    .filter(Boolean)
    .join(' \u00b7 ');
  return (
    <td className="list-who">
      {n.dentist_name}
      {under && <span className="meta">{under}</span>}
    </td>
  );
}
