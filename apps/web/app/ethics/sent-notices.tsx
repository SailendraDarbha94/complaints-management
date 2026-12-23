'use client';

import { useState } from 'react';
import type { EthicsNoticeListRow } from '@/lib/api';
import { matchesNotice, violationSummary } from '@/lib/ethics-view';
import { SERVICE_MODE_LABEL, formatDate } from '@/lib/labels';
import { PendingLink } from '../components/pending-link';

/**
 * Every notice that has gone, with a search box over it.
 *
 * The box is the point of the table: "has this dentist had a notice before" is asked of
 * this book more often than anything else, and by name far more often than by number. It
 * filters as it is typed, on what is already on the page - there are a few hundred rows
 * here in ten years, not enough to send a request for.
 */
export function SentNotices({ rows }: { rows: EthicsNoticeListRow[] }) {
  const [query, setQuery] = useState('');
  const shown = rows.filter((r) => matchesNotice(r, query));

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          Sent <span className="n">{rows.length}</span>
        </h2>
      </div>
      <div className="panel-body">
        <div className="rti-form eth-search">
          <label htmlFor="eth-search">Find a notice</label>
          <input
            id="eth-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Dentist, clinic, place, registration number or notice number"
          />
        </div>
        {/* Said aloud as the list narrows: the table changing is silent to a screen reader. */}
        <p className="rti-hint" role="status">
          {query.trim()
            ? `${shown.length} of ${rows.length} ${rows.length === 1 ? 'notice' : 'notices'} match.`
            : ''}
        </p>
      </div>
      {shown.length > 0 && (
        <div className="table-scroll">
          <table className="inner-table">
            <thead>
              <tr>
                <th>Notice no.</th>
                <th>Sent</th>
                <th>Dentist</th>
                <th>Violation</th>
                <th>How it stands</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((n) => {
                const under = [n.registration_no ? `Reg. ${n.registration_no}` : null, n.clinic_name, n.place]
                  .filter(Boolean)
                  .join(' \u00b7 ');
                return (
                  <tr key={n.id}>
                    <td className="list-title">
                      <PendingLink className="case-link" href={`/ethics/${n.id}`}>
                        {n.notice_no}
                      </PendingLink>
                    </td>
                    <td data-label="Sent">
                      <span className="nowrap">{formatDate(n.sent_on)}</span>
                      {n.sent_by && <span className="meta">{SERVICE_MODE_LABEL[n.sent_by]}</span>}
                    </td>
                    <td className="list-who">
                      {n.dentist_name}
                      {under && <span className="meta">{under}</span>}
                    </td>
                    <td className="grievance">{violationSummary(n.violations)}</td>
                    <td data-label="How it stands">
                      {n.status_words}
                      {n.status === 'finished' && n.outcome_on && (
                        <span className="meta">{formatDate(n.outcome_on)}</span>
                      )}
                      {n.status === 'replied' && n.reply_received_on && (
                        <span className="meta">{formatDate(n.reply_received_on)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
