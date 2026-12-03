import { PendingLink } from '@/app/components/pending-link';
import type { CaseListRow } from '@/lib/api';
import {
  CLOSURE_REASON_LABEL,
  STATE_LABEL,
  WAITING_ON_LABEL,
  formatDate,
  label,
} from '@/lib/labels';

/**
 * The working list's table, shared by Cases (open cases) and the Archive (closed ones).
 *
 * Open: who the case is waiting on, at what stage, and for how many days. Archive: when it
 * was closed and why. The columns that recognise a case - Sl., number, complainant,
 * grievance - are the same on both, so a case looks the same on either list.
 *
 * On a phone the table becomes stacked rows (screens.css): the cell classes say where each
 * cell goes - the number as the title, the deciding column at its right - and data-label
 * carries a heading the cell's own words do not make plain.
 */
export function CaseTable({
  title,
  rows,
  archive,
}: {
  title: string;
  rows: CaseListRow[];
  /** The Archive's columns: Closed and Why closed, instead of Waiting on and Days. */
  archive?: boolean;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          {title} <span className="n">{rows.length}</span>
        </h2>
      </div>
      <div className="table-scroll">
        <table className="inner-table">
          <thead>
            <tr>
              <th className="num">Sl.</th>
              <th>Case no.</th>
              <th>Complainant</th>
              <th>Grievance</th>
              {archive ? (
                <>
                  <th>Closed</th>
                  <th>Why closed</th>
                </>
              ) : (
                <>
                  <th>Waiting on</th>
                  <th className="num">Days</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="num mono list-aside" data-label="Sl.">
                  {c.register_sl_no}
                </td>
                <td className="list-title">
                  <PendingLink className="case-link" href={`/cases/${c.id}`}>
                    {c.case_number}
                  </PendingLink>
                  {c.on_hold && <span className="chip chip-hold">on hold</span>}
                  {c.is_backfilled && <span className="chip chip-reconstructed">from the book</span>}
                </td>
                <td className="list-who">{c.complainant_name ?? <span className="muted">suo motu</span>}</td>
                <td className="grievance">{c.summary}</td>
                {archive ? (
                  <>
                    <td className="nowrap list-end" data-label="Closed">
                      {formatDate(c.closed_at)}
                    </td>
                    <td data-label="Why closed">{label(CLOSURE_REASON_LABEL, c.closure_reason)}</td>
                  </>
                ) : (
                  <>
                    <td>
                      {label(WAITING_ON_LABEL, c.waiting_on)}
                      <span className="meta">{label(STATE_LABEL, c.state)}</span>
                    </td>
                    <td className="num mono list-end" data-label="Days">
                      {c.days_waiting != null ? Number(c.days_waiting) : '-'}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
