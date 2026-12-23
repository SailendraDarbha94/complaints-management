import { notFound, redirect } from 'next/navigation';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import {
  fetchEthicsDraft,
  fetchEthicsNotice,
  isNotFound,
  isUnauthorized,
  type EthicsNoticeDraft,
  type EthicsNoticeFile,
} from '@/lib/api';
import { DocumentUpload } from '@/app/cases/[id]/document-upload';
import { documentOpenHref } from '@/lib/document-link';
import { clauseList } from '@/lib/ethics-view';
import { isUuid } from '@/lib/history-copy-request';
import {
  CANCELLED_LABEL,
  ETHICS_DOCUMENT_KINDS,
  ETHICS_DOCUMENT_LABEL,
  ETHICS_EMAIL_SOURCE_LABEL,
  ETHICS_MEDIUM_LABEL,
  ETHICS_SOURCE_LABEL,
  SERVICE_MODE_LABEL,
  formatBytes,
  formatDate,
  label,
} from '@/lib/labels';
import { PUBLIC_API_URL } from '@/lib/public-api';
import { AfterPanel, CancelNotice, EmailPanel, NoticePanel, RestoreNotice } from './ethics-actions';

export const dynamic = 'force-dynamic';

/**
 * One ethics notice.
 *
 * Read top to bottom it is the work in order: what was found, who it is going to and at
 * what address, the notice itself, and - once it has gone - what came back. Before it is
 * sent everything on the page can be changed; afterwards the page shows the notice as it
 * went and takes only a reply and how it ended.
 *
 * Nothing here has a clock. A notice waiting for an address is not late, and a notice
 * nobody answered is not a task, so nothing on this page is red.
 */
export default async function EthicsNoticePage({ params }: { params: Promise<{ id: string }> }) {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();

  let file: EthicsNoticeFile;
  let draft: EthicsNoticeDraft | null = null;
  try {
    file = await fetchEthicsNotice(id);
    // A cancelled notice has no wording to read until it is brought back.
    if (!file.notice.cancelled_at) draft = await fetchEthicsDraft(id);
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    if (isNotFound(err)) notFound();
    throw err;
  }

  const n = file.notice;
  const sent = Boolean(n.sent_on);
  const cancelled = Boolean(n.cancelled_at);
  const open = !sent && !cancelled;
  const linkIsWeb = Boolean(n.link && /^https?:\/\//i.test(n.link));

  return (
    <main className="shell shell-wide">
      <nav className="crumbs">
        <PendingLink href="/ethics">Ethics notices</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">{n.notice_no}</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>
            {n.notice_no}
            {cancelled && <span className="chip chip-cancelled">{CANCELLED_LABEL}</span>}
          </h1>
          <p className="case-summary">
            {n.dentist_name}
            {n.registration_no ? ` \u00b7 Reg. ${n.registration_no}` : ''} &middot; {file.statusWords}
            {sent && ` \u00b7 sent ${formatDate(n.sent_on)}`}
          </p>
        </div>
        {open && (
          <PendingLink className="button-link" href={`/ethics/${n.id}/edit`}>
            Change the details
          </PendingLink>
        )}
      </header>

      {cancelled && (
        <div className="banner banner-demo">
          <span className="tag">{CANCELLED_LABEL}</span>
          <span>
            This notice was cancelled on {formatDate(n.cancelled_at)} and was never sent. Reason:{' '}
            {n.cancellation_reason}
          </span>
        </div>
      )}

      <div className="case-grid">
        <div className="case-main">
          <section className="panel">
            <div className="panel-head">
              <h2>What was found</h2>
              <span className="n">came to notice {formatDate(n.found_on)}</span>
            </div>
            <div className="panel-body">
              <div className="rti-asked">{n.what_was_found}</div>
              <ol className="eth-cited">
                {n.violations.map((v) => (
                  <li key={v.code}>
                    {v.label}
                    {v.clauses.length > 0 && <span className="meta">{clauseList(v.clauses)}</span>}
                  </li>
                ))}
              </ol>
              <dl className="pairs">
                {(n.medium || n.link) && (
                  <div>
                    <dt>Where it was seen</dt>
                    <dd className="wrap">
                      {n.medium ? label(ETHICS_MEDIUM_LABEL, n.medium) : ''}
                      {n.medium && n.link ? ': ' : ''}
                      {n.link &&
                        (linkIsWeb ? (
                          <a href={n.link} target="_blank" rel="noopener noreferrer">
                            {n.link}
                          </a>
                        ) : (
                          n.link
                        ))}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>How the Council came to know</dt>
                  <dd>
                    {label(ETHICS_SOURCE_LABEL, n.source)}
                    {n.source_note && <span className="meta">{n.source_note}</span>}
                    <span className="meta">Kept in the register only; never printed on the notice.</span>
                  </dd>
                </div>
                <div>
                  <dt>What the notice asks</dt>
                  <dd>
                    {n.asks_to_stop && n.asks_for_explanation
                      ? 'To stop and remove it, and to give a written explanation'
                      : n.asks_to_stop
                        ? 'To stop, and to remove it'
                        : 'To give a written explanation'}
                    , within {n.reply_days} {n.reply_days === 1 ? 'day' : 'days'}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="panel" id="evidence">
            <div className="panel-head">
              <h2>Evidence</h2>
              <span className="n">
                {file.documents.length === 0
                  ? 'none filed'
                  : `${file.documents.length} ${file.documents.length === 1 ? 'file' : 'files'}`}
              </span>
            </div>
            <div className="panel-body">
              {file.documents.length === 0 ? (
                <p className="rti-hint">
                  {cancelled
                    ? 'Nothing was filed on this notice.'
                    : 'File a screenshot or photograph of what was found. An advertisement can be taken down the day the notice arrives; the copy here is then the only proof it was there.'}
                </p>
              ) : (
                <div className="table-scroll">
                  <table className="inner-table">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Kind</th>
                        <th className="num">Size</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {file.documents.map((d) => (
                        <tr key={d.id} className={d.status === 'stored' ? '' : 'withdrawn'}>
                          <td className="wrap">
                            {d.title}
                            <span className="meta">
                              {d.original_filename} &middot; filed {formatDate(d.created_at)}
                            </span>
                          </td>
                          <td>{label(ETHICS_DOCUMENT_LABEL, d.document_class)}</td>
                          <td className="num mono">{formatBytes(Number(d.size_bytes))}</td>
                          <td>
                            {d.status === 'stored' ? (
                              // The file itself, not the JSON an API caller gets: see documentOpenHref.
                              <a className="link-like" href={documentOpenHref(PUBLIC_API_URL, d.id)}>
                                Open
                              </a>
                            ) : (
                              <span className="muted">withdrawn</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!cancelled && (
                <DocumentUpload
                  apiUrl={PUBLIC_API_URL}
                  filedOn={`/v1/ethics/${n.id}`}
                  classes={ETHICS_DOCUMENT_KINDS}
                  askOriginalHeld={false}
                />
              )}
            </div>
          </section>

          {open && <EmailPanel notice={n} known={file.known} />}

          {draft &&
            (sent ? (
              <section className="panel" id="notice">
                <div className="panel-head">
                  <h2>The notice</h2>
                  <span className="n">sent {formatDate(n.sent_on)}</span>
                </div>
                <div className="panel-body">
                  <dl className="pairs">
                    <div>
                      <dt>Sent</dt>
                      <dd className="wrap">
                        {formatDate(n.sent_on)}
                        {n.sent_by ? `, ${SERVICE_MODE_LABEL[n.sent_by].toLowerCase()}` : ''}
                        {n.sent_by === 'email' && n.email ? ` to ${n.email}` : ''}
                        {file.letter?.despatchNo && (
                          <span className="meta">Outward number {file.letter.despatchNo}</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Subject</dt>
                      <dd className="wrap">{draft.subject}</dd>
                    </div>
                  </dl>
                  <div className="rti-letter eth-letter">{draft.body}</div>
                  <p className="rti-hint">The notice as it went. It can no longer be changed.</p>
                </div>
              </section>
            ) : (
              // Remounted when the address changes, so "How it went" offers email once there is one.
              <NoticePanel key={n.email ?? 'no-address'} notice={n} draft={draft} />
            ))}

          {sent && <AfterPanel notice={n} replies={file.replies} />}
        </div>

        <aside className="case-side">
          <section className="panel">
            <div className="panel-head">
              <h2>The dentist</h2>
            </div>
            <div className="panel-body">
              <dl className="pairs">
                <div>
                  <dt>Name</dt>
                  <dd>{n.dentist_name}</dd>
                </div>
                <div>
                  <dt>Registration number</dt>
                  <dd>{n.registration_no ?? 'Not recorded'}</dd>
                </div>
                {(n.clinic_name || n.place || n.address_lines.length > 0) && (
                  <div>
                    <dt>Clinic</dt>
                    <dd>
                      {[n.clinic_name, ...n.address_lines, n.address_lines.length === 0 ? n.place : null]
                        .filter(Boolean)
                        .map((line, i) => (
                          <span key={i} className="eth-line">
                            {line}
                          </span>
                        ))}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Email</dt>
                  <dd className="wrap">
                    {n.email ?? 'Not found yet'}
                    {n.email && n.email_source && (
                      <span className="meta">
                        Found: {label(ETHICS_EMAIL_SOURCE_LABEL, n.email_source)}
                        {n.email_source_note ? `. ${n.email_source_note}` : ''}
                      </span>
                    )}
                  </dd>
                </div>
                {n.mobile && (
                  <div>
                    <dt>Phone</dt>
                    <dd>{n.mobile}</dd>
                  </div>
                )}
              </dl>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Earlier notices and cases</h2>
              <span className="n">{file.earlier.length + file.cases.length}</span>
            </div>
            <div className="panel-body">
              {file.earlier.length === 0 && file.cases.length === 0 ? (
                <p className="rti-hint">
                  Nothing else in the register for this dentist, by registration number or by
                  name.
                </p>
              ) : (
                <ul className="plain">
                  {file.earlier.map((e) => (
                    <li key={e.id}>
                      <PendingLink className="case-link" href={`/ethics/${e.id}`}>
                        {e.notice_no}
                      </PendingLink>
                      <span className="meta">
                        {e.sent_on ? `Sent ${formatDate(e.sent_on)}` : 'Not sent yet'} &middot; {e.status_words}
                      </span>
                      <span className="meta">{e.violations[0]?.label}</span>
                      {!e.same_registration && (
                        <span className="meta">Same name only: check it is the same dentist.</span>
                      )}
                    </li>
                  ))}
                  {file.cases.map((c) => (
                    <li key={c.id}>
                      <PendingLink className="case-link" href={`/cases/${c.id}`}>
                        {c.case_number}
                      </PendingLink>
                      <span className="meta">Complaint case naming this dentist</span>
                      {!c.same_registration && (
                        <span className="meta">Same name only: check it is the same dentist.</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {open && (
            <section className="panel">
              <div className="panel-head">
                <h2>Opened by mistake?</h2>
              </div>
              <div className="panel-body">
                <CancelNotice noticeId={n.id} />
              </div>
            </section>
          )}
          {cancelled && (
            <section className="panel">
              <div className="panel-head">
                <h2>Cancelled</h2>
              </div>
              <div className="panel-body">
                <p className="rti-hint">
                  Bringing it back puts it on the register&rsquo;s working lists again, with the
                  same number.
                </p>
                <RestoreNotice noticeId={n.id} />
              </div>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
