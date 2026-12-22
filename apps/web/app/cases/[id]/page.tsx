import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/history-copy-request';
import {
  DATE_MARK_NOTES,
  ISSUED_COPY_PURPOSE_WORDS,
  formatDay,
  type IssuedCopySummary,
  type TimelineItem,
} from '@ksdc/contracts';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import {
  PUBLIC_API_URL,
  fetchCase,
  fetchHistoryCopies,
  isUnauthorized,
  type CaseDetail,
  type CaseMail,
} from '@/lib/api';
import { documentOpenHref } from '@/lib/document-link';
import {
  CANCELLED_LABEL,
  CLOSURE_REASON_LABEL,
  DOCUMENT_CLASS_LABEL,
  EVENT_LABEL,
  FORWARD_KIND_LABEL,
  NOTICE_STATE_LABEL,
  PARTY_ROLE_LABEL,
  STATE_LABEL,
  WAITING_ON_LABEL,
  formatBytes,
  formatDate,
  formatDateTime,
  label,
} from '@/lib/labels';
import { RespondentsPanel } from './add-respondent';
import { CancelCasePanel, RestoreCase } from './cancel-case';
import { RowActions, RowActionsScope } from '@/app/today/row-actions';
import { isDecisionStage, reminderHint } from '@/lib/reminder-hint';
import { CaseActions } from './case-actions';
import { DocumentUpload } from './document-upload';
import { EditContact } from './edit-contact';
import { LettersTable } from './letters-table';

export const dynamic = 'force-dynamic';

/**
 * The case file.
 *
 * Everything the officer needs to decide what to do next, in the order they need it:
 * where the case stands, who it is waiting on, what is scheduled, then the chronology
 * that explains how it got here.
 */
export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  // Before the case is asked for: this page shows the parties' phone numbers and emails.
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();

  let data: CaseDetail;
  let issuedCopies: Awaited<ReturnType<typeof fetchHistoryCopies>>['copies'];
  try {
    data = await fetchCase(id);
    if (!data.case) notFound();
    // The numbered copies issued of its history: who each went to, and why. Contents stay
    // in the register until a copy is opened. Inside the try, so a session that expires
    // between the two requests goes to sign-in rather than to an error.
    ({ copies: issuedCopies } = await fetchHistoryCopies(id));
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }

  const c = data.case;
  const complainant = data.parties.find((p) => p.role === 'complainant');
  const patient = data.parties.find((p) => p.role === 'patient');
  const daysWaiting = Math.floor(
    (Date.now() - new Date(c.waiting_since).getTime()) / 86_400_000,
  );

  // Cancelled as opened in error. The page still opens - by direct link, from the register,
  // from an old bookmark - because the record is still the record. But every control that
  // writes to the case is hidden below, not merely left to be refused: a button that looks
  // available and then says no is worse than no button. The API refuses those writes too;
  // this is so the officer is never offered them.
  const cancelled = Boolean(c.deleted_at);
  // Nobody is waiting on a cancelled case, and it is on nobody's clock.
  const stopped = cancelled || c.state === 'closed';
  // Closed as the services read it: the state, or a closing date that REOPEN has not cleared.
  const closed = c.state === 'closed' || Boolean(c.closed_at);
  // A respondent's contact details are corrected from an open case only (the officer's
  // decision, 2026-12-03); RespondentService.updateContact refuses the rest.
  const contactEditable = !cancelled && !closed;
  // The steps "Record what happened" offers: a reminder's hint names only these.
  const availableEvents: ReadonlySet<string> = new Set(data.availableEvents.map((e) => e.event));
  // The complaint as it was received: the first mail on the case that is not a copy of one
  // of the Council's own letters. A case opened by hand from a paper letter may have a copy
  // of the Council's reply as its only mail, and that is not the complaint.
  const complaint = data.mail.find((m) => !(m.council_copy ?? false)) ?? null;

  return (
    // Wide, as the inward-mail message page is: at the narrow width the Letters table had
    // about 575px beside the side column, and its dates broke over three lines.
    <main className="shell shell-wide">
      <nav className="crumbs">
        {/* A closed case is listed in the Archive, not on Cases, so its crumbs lead there.
            A cancelled one is on neither list and keeps Cases, as before. */}
        {!cancelled && c.state === 'closed' ? (
          <PendingLink href="/archive">Archive</PendingLink>
        ) : (
          <PendingLink href="/cases">Cases</PendingLink>
        )}
        <span aria-hidden="true">/</span>
        <span className="here">{c.case_number}</span>
      </nav>

      <header className="case-head">
        <div>
          {/* Struck through, as the register strikes the row: the number stays in the book,
              visibly not a live case. */}
          <h1 className={cancelled ? 'is-cancelled' : undefined}>{c.case_number}</h1>
          <p className="case-summary">{c.summary}</p>
          {/* prefetch off: opening the history logs a generation on the audit chain (its
              printed reference), so it must happen only when the officer opens it. */}
          <p className="case-head-links">
            <PendingLink className="button-link" href={`/cases/${c.id}/history`} prefetch={false}>
              Case history
            </PendingLink>
          </p>
        </div>
        <dl className="case-status">
          <div>
            <dt>Status</dt>
            {cancelled ? (
              <dd>
                {CANCELLED_LABEL}
                {/* The state is kept, not overwritten, and Restore returns the case to it -
                    so it is worth saying where that is. */}
                <span className="meta">{label(STATE_LABEL, c.state)} when cancelled</span>
              </dd>
            ) : (
              <dd>{label(STATE_LABEL, c.state)}</dd>
            )}
          </div>
          <div>
            <dt>Waiting on</dt>
            <dd>{cancelled ? '-' : label(WAITING_ON_LABEL, c.waiting_on)}</dd>
          </div>
          <div>
            <dt>Days waiting</dt>
            <dd className="mono">{stopped ? '-' : daysWaiting}</dd>
          </div>
          <div>
            <dt>Sl. No.</dt>
            <dd className="mono">{c.register_sl_no}</dd>
          </div>
        </dl>
      </header>

      {cancelled && (
        // First, above every other banner: it changes what everything else on the page
        // means. Says what, when, who and why, and offers the way back beside it.
        <div className="banner banner-void" role="status">
          <span className="tag">{CANCELLED_LABEL}</span>
          <div className="void-text">
            <p>
              Cancelled as opened in error on {formatDateTime(c.deleted_at)}
              {c.deleted_by_name ? ` by ${c.deleted_by_name}` : ''}.
            </p>
            {c.deletion_reason && <p className="void-reason">{c.deletion_reason}</p>}
            <p className="meta">
              It is off every list and nothing more can be recorded on it. It keeps its
              number, and the register shows it as cancelled with this reason.
              {/* Cancelling sent its mail back to the tray (see mail/cancelled-case in
                  @ksdc/core). Said here, or the officer meets a message they had dealt
                  with back in Inward mail and cannot tell why. */}
              {data.mail.length > 0 &&
                ' The email filed on it went back to Inward mail, to be added to the right case or marked not a complaint.'}
            </p>
          </div>
          <RestoreCase caseId={c.id} apiUrl={PUBLIC_API_URL} />
        </div>
      )}

      {/* On hold and From the book are neutral: nothing on them is late, and amber is kept
          for a caution (plan 1.4, 2.5). */}
      {c.on_hold && (
        <div className="banner banner-void">
          <span className="tag">On hold</span>
          <span>{c.hold_reason} — deadlines are suspended and this case is off the queue.</span>
        </div>
      )}

      {c.closed_at && (
        <div className="banner banner-ok">
          <span className="tag">Closed</span>
          <span>
            {formatDate(c.closed_at)} — {label(CLOSURE_REASON_LABEL, c.closure_reason)}
          </span>
        </div>
      )}

      {c.is_backfilled && (
        <div className="banner banner-void">
          <span className="tag">From the book</span>
          <span>
            Entered from the physical register
            {c.legacy_register_ref ? ` (${c.legacy_register_ref})` : ''}. In the chronology,
            dates marked † are taken from the register and dates marked ‡ are your estimate;
            neither was recorded as it happened.
          </span>
        </div>
      )}

      <div className="case-grid">
        <div className="case-main">
          <Section title="What happens next">
            {data.followups.length === 0 ? (
              <p className="muted">
                {/* Cancelling and closing both stop every follow-up, and the sweep passes
                    cancelled and closed cases by - so for either, "the sweep will flag it"
                    would be untrue. Cancelled first: a closed case can be cancelled too. */}
                {cancelled
                  ? 'Nothing is scheduled. A cancelled case is not followed up.'
                  : closed
                    ? 'Nothing is scheduled. A closed case is not followed up.'
                    : 'Nothing is scheduled against this case. The nightly sweep will flag it.'}
              </p>
            ) : (
              // The Dashboard and Follow-ups lead here, so each reminder can be dealt with
              // here: how it normally ends, in the words of the button that ends it, and the
              // same Done, Snooze and Drop as on Follow-ups. No "Decide" link on a decision -
              // it would lead to this very page; the decision is in "Record what happened".
              <RowActionsScope>
                <ul className="plain">
                  {data.followups.map((f) => {
                    const hint = cancelled ? null : reminderHint(f.stage, c.state, availableEvents, c.case_kind);
                    return (
                      <li key={f.id} className="followup-row">
                        <span>{f.title}</span>
                        <span className="mono muted">
                          due {formatDate(f.dueOn)}
                          {f.escalationLevel > 0 && ` · reminder ${f.escalationLevel + 1}`}
                          {f.snoozedUntil && ` · snoozed to ${formatDate(f.snoozedUntil)}`}
                        </span>
                        {hint && <p className="followup-hint">{hint}</p>}
                        <RowActions
                          followUpId={f.id}
                          title={f.title}
                          needsDecision={isDecisionStage(f.stage)}
                          caseFileId={null}
                        />
                      </li>
                    );
                  })}
                </ul>
              </RowActionsScope>
            )}
          </Section>

          {/* The first mail that is not a copy of the Council's own letter. `?? false`: a
              route not yet rebuilt sends no council_copy, and every row is then mail received. */}
          {complaint && <Complaint mail={complaint} />}

          {data.rtiRequests.length > 0 && (
            <Section title="Asked about under the RTI Act">
              {/*
                An RTI application on a case is not a note. It is the reason somebody
                outside the Council is entitled to see part of this file, and it runs on a
                statutory clock with a penalty attached to a named officer, so it belongs
                where the officer is already looking rather than only in its own book.
              */}
              <ul className="plain">
                {data.rtiRequests.map((r) => (
                  <li key={r.id} className="followup-row">
                    <PendingLink className="case-link" href={`/rti/${r.id}`}>
                      {r.rti_no}
                    </PendingLink>
                    <span className="mono muted">
                      received {formatDate(r.received_on)} · reply due {formatDate(r.due_on)}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* availableEvents is derived from the state alone, and a cancelled case keeps
              its state - so the list would still offer "Close the case" and the rest.
              Hidden here rather than trusting that list for this. */}
          {!cancelled && (
            <CaseActions
              caseId={c.id}
              apiUrl={PUBLIC_API_URL}
              events={data.availableEvents.map((e) => ({ ...e, label: label(EVENT_LABEL, e.event) }))}
              respondents={data.respondents.map((r) => ({ id: r.id, name: r.full_name, noticeState: r.notice_state }))}
            />
          )}

          <Section
            title="Letters"
            action={
              stopped ? undefined : (
                <PendingLink className="button-link" href={`/cases/${c.id}/compose`}>
                  Draft a letter
                </PendingLink>
              )
            }
          >
            {data.letters.length === 0 ? (
              <p className="muted">Nothing sent or received yet.</p>
            ) : (
              // Every letter readable where it is listed, rather than a subject line and
              // nothing behind it - opened in a full-width row of its own (letters-table.tsx).
              <LettersTable letters={data.letters} />
            )}
          </Section>

          <Section title="Documents">
            {!cancelled && <DocumentUpload caseId={c.id} apiUrl={PUBLIC_API_URL} />}
            {data.heldAttachments > 0 && (
              <p className="rti-hint">
                {data.heldAttachments === 1
                  ? 'One file from the email is kept but not on the case yet'
                  : `${data.heldAttachments} files from the email are kept but not on the case yet`}
                {/* Kept either way - nothing is lost - but a cancelled case takes nothing
                    new, so promising they will arrive would be a promise not kept. */}
                {cancelled
                  ? '. They stay with the message, and go with it to whichever case it is added to.'
                  : ' — they are added automatically within a few minutes.'}
              </p>
            )}
            {data.documents.length === 0 ? (
              <p className="muted">No documents filed.</p>
            ) : (
              // Scrolls inside the panel on a phone rather than widening the page; a long
              // filename with no spaces in it breaks rather than stretching the first column.
              <div className="table-scroll">
                <table className="inner-table papers-table">
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th>Kind</th>
                      <th>Size</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.documents.map((d) => (
                      <tr key={d.id} className={d.status === 'stored' ? '' : 'withdrawn'}>
                        <td className="wrap">
                          {d.title}
                          <span className="meta">
                            {d.filename}
                            {d.versionNo > 1 && ` · v${d.versionNo}`}
                            {d.physicalOriginalHeld && !d.physicalReturnedAt && ' · original held'}
                          </span>
                        </td>
                        <td>
                          {label(DOCUMENT_CLASS_LABEL, d.documentClass)}
                          {!d.mayBeSummarised && (
                            <span
                              className="chip chip-verbatim"
                              title="Never summarised or extracted"
                            >
                              verbatim
                            </span>
                          )}
                        </td>
                        <td className="mono">{formatBytes(d.sizeBytes)}</td>
                        <td>
                          {d.status === 'stored' ? (
                            // The file itself, not the JSON an API caller gets: see
                            // documentOpenHref and the download route.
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
          </Section>

          <Section title="Issued copies">
            <IssuedCopies caseId={c.id} copies={issuedCopies} />
          </Section>

          <Section title="Chronology">
            <Chronology items={data.chronology} />
          </Section>
        </div>

        <aside className="case-side">
          <Section title="Complainant">
            {complainant ? (
              <dl className="pairs">
                <div>
                  <dt>Name</dt>
                  <dd>{complainant.full_name}</dd>
                </div>
                {complainant.mobile && (
                  <div>
                    <dt>Phone</dt>
                    <dd>
                      <a href={`tel:${complainant.mobile.replace(/\s/g, '')}`}>
                        {complainant.mobile}
                      </a>
                    </dd>
                  </div>
                )}
                {complainant.email && (
                  <div>
                    <dt>Email</dt>
                    <dd className="wrap">{complainant.email}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className="muted">
                {c.case_kind === 'ethics_notice' ? 'Suo motu — no complainant.' : 'Not recorded.'}
              </p>
            )}
          </Section>

          {patient && patient.full_name !== complainant?.full_name && (
            <Section title="Patient">
              <dl className="pairs">
                <div>
                  <dt>Name</dt>
                  <dd>{patient.full_name}</dd>
                </div>
                {(patient.age_years || patient.sex) && (
                  <div>
                    <dt>Age / sex</dt>
                    <dd className="mono">
                      {[patient.age_years, patient.sex].filter(Boolean).join(' / ')}
                    </dd>
                  </div>
                )}
              </dl>
            </Section>
          )}

          {/* Its own panel rather than a Section: the add form opens in the body, and the
              client component holding it has to own the header button as well. */}
          <RespondentsPanel
            caseId={c.id}
            title={`Respondents (${data.respondents.length})`}
            disabled={stopped}
          >
            {data.respondents.length === 0 ? (
              <p className="muted">
                None named yet. A notice cannot be issued until one is — the ladder, ex
                parte eligibility and every respondent letter all hang off this.
              </p>
            ) : (
              <ul className="plain">
                {data.respondents.map((r) => (
                  <li key={r.id} className="respondent">
                    <strong>{r.full_name}</strong>
                    {r.registration_no && <span className="meta">Reg. {r.registration_no}</span>}
                    {r.clinic_name && <span className="meta">{r.clinic_name}</span>}
                    {r.mobile && (
                      <span className="meta">
                        <a href={`tel:${r.mobile.replace(/\s/g, '')}`}>{r.mobile}</a>
                        {!r.own_mobile && <RegisterMark />}
                      </span>
                    )}
                    {r.email && (
                      <span className="meta wrap">
                        {r.email}
                        {!r.own_email && <RegisterMark />}
                      </span>
                    )}
                    {r.address_lines && r.address_lines.length > 0 && (
                      <span className="meta">
                        {r.address_lines.join(', ')}
                        {!(r.own_address_lines && r.own_address_lines.length > 0) && <RegisterMark />}
                      </span>
                    )}
                    {!r.mobile && !r.email && !(r.address_lines && r.address_lines.length > 0) && (
                      <span className="meta muted">No phone, email or address recorded.</span>
                    )}
                    {/* Notices and letters are addressed from the person's own record only
                        (merge-context), and a reply is recognised by that email - never by
                        the register's. Said here, where the register's value is on show -
                        and only where the Edit it points to is offered: nothing is sent
                        from a closed or cancelled case. */}
                    {contactEditable &&
                      ((r.mobile && !r.own_mobile) ||
                        (r.email && !r.own_email) ||
                        (r.address_lines &&
                          r.address_lines.length > 0 &&
                          !(r.own_address_lines && r.own_address_lines.length > 0))) && (
                      <span className="meta warn">
                        Notices and letters use only details saved on this person&apos;s record. To use
                        the register&apos;s, open Edit contact details and save.
                      </span>
                    )}
                    <span className={`chip chip-${r.notice_state}`}>
                      {label(NOTICE_STATE_LABEL, r.notice_state)}
                    </span>
                    <span className="meta">
                      {r.notice_count === 0
                        ? 'no notice sent'
                        : `${r.notice_count} notice${r.notice_count === 1 ? '' : 's'}` +
                          (r.last_notice_at ? `, last ${formatDate(r.last_notice_at)}` : '')}
                    </span>
                    {/* A warning, never a block: the three-notice rule came from one
                        sentence of discussion, not from a statute anyone has checked. */}
                    {r.ex_parte_eligible && r.notice_state === 'awaiting_reply' && (
                      <span className="meta warn">
                        Notice ladder exhausted — ex parte is available.
                      </span>
                    )}
                    {/* Hidden on a cancelled case, as every write is, and on a closed one:
                        the officer corrects a person from an open case that names them. */}
                    {contactEditable && <EditContact caseId={c.id} respondent={r} />}
                  </li>
                ))}
              </ul>
            )}
          </RespondentsPanel>

          <Section title="Intake">
            <dl className="pairs">
              <div>
                <dt>Source</dt>
                <dd>{c.intake_source.replace(/_/g, ' ')}</dd>
              </div>
              {c.external_authority_name && (
                <div>
                  <dt>Forwarded by</dt>
                  <dd>
                    {c.external_authority_name}
                    {c.external_ref_no && <span className="meta mono">{c.external_ref_no}</span>}
                  </dd>
                </div>
              )}
              <div>
                <dt>Documents complete</dt>
                <dd>{formatDate(c.documents_complete_at)}</dd>
              </div>
            </dl>
          </Section>
        </aside>
      </div>

      {/* Below both columns, not at the foot of the main one: on a phone the side column
          stacks under the main, and this has to stay the last thing on the page there too -
          the officer asked that it be nowhere near the routine buttons. */}
      {!cancelled && (
        <CancelCasePanel caseId={c.id} caseNumber={c.case_number} apiUrl={PUBLIC_API_URL} />
      )}
    </main>
  );
}

/** Beside a respondent's phone, email or address taken from the dentists' register. */
function RegisterMark() {
  return <span className="muted"> · from the dentists&apos; register</span>;
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}

/**
 * The complaint, as the complainant wrote it.
 *
 * The first mail filed on the case - the one it was opened from. Shown whole, because this
 * is the text every later decision on the case answers to, and the officer should not have
 * to go back to the tray (or the mailbox) to read it.
 */
function Complaint({ mail }: { mail: CaseMail }) {
  const who = mail.original_from_name ?? mail.original_from ?? mail.envelope_from_name ?? mail.envelope_from;
  const address = mail.original_from ?? mail.envelope_from;
  return (
    <Section
      title="The complaint"
      action={
        // "Open", not "The message as received": that read like a button that acknowledges
        // the email, and an officer pressed it to do so. It only shows the email.
        <PendingLink className="button-link" href={`/intake/${mail.id}`}>
          Open the original email
        </PendingLink>
      }
    >
      <p className="rti-hint">
        {mail.original_subject ?? mail.subject}
        <br />
        From {who}
        {address !== who && <span className="mono verbatim"> &lt;{address}&gt;</span>}
        {mail.original_date_text && ` \u00b7 sent ${mail.original_date_text}`}
        {' \u00b7 '}
        {label(FORWARD_KIND_LABEL, mail.forward_kind)}
        {mail.forward_kind !== 'none' && ` by ${mail.envelope_from}`}
        {' \u00b7 arrived '}
        {formatDateTime(mail.envelope_date)}
      </p>
      <div className="rti-asked complaint-text">{mail.body?.trim() || '(the message had no text)'}</div>
    </Section>
  );
}

/**
 * What happened, date by date: the case history's timeline (@ksdc/core builds it, and the
 * printed Case history is the same build), so the screen and the printout cannot disagree.
 * Nothing is merged or sorted here.
 *
 * A date not recorded as it happened carries its mark - † from the physical register, ‡ the
 * officer's estimate - footnoted below. A reconstructed date must never read as a recorded
 * fact, not on screen and not in the RTI reply assembled from it. Days only: many stored
 * times are artificial (a typed date is kept as midday), and a time would be a claim
 * nobody made.
 */
function Chronology({ items }: { items: TimelineItem[] }) {
  if (items.length === 0) return <p className="muted">Nothing recorded yet.</p>;
  const marks = [...new Set(items.flatMap((i) => (i.type === 'entry' && i.mark ? [i.mark] : [])))].sort();

  return (
    <>
      <ol className="timeline">
        {items.map((item) =>
          item.type === 'gap' ? (
            <li key={`gap-${item.from}-${item.to}-${item.held}`} className="gap">
              <span className="gap-text">&middot; {item.text} &middot;</span>
            </li>
          ) : (
            <li key={item.id} className={item.kind === 'system' ? 'system' : item.kind === 'reminder' ? 'reminder' : ''}>
              <span className="when mono">
                {formatDay(item.day)}
                {item.mark && <span className="date-mark">{item.mark}</span>}
              </span>
              <span className="what">
                {item.text}
                {item.details.map((d, i) => (
                  <span key={i} className="meta">
                    {d.text}
                  </span>
                ))}
                {item.note && <span className="meta">{item.note}</span>}
                {(item.by || item.enteredOn) && (
                  <span className="meta">
                    {[item.by && `by ${item.by}`, item.enteredOn && `entered ${formatDay(item.enteredOn)}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </span>
            </li>
          ),
        )}
      </ol>
      {marks.length > 0 && (
        <p className="meta timeline-notes">
          {marks.map((m) => DATE_MARK_NOTES[m as keyof typeof DATE_MARK_NOTES]).join(' ')}
        </p>
      )}
    </>
  );
}

/**
 * The numbered copies issued of the case's history (step 4), oldest first: each one's
 * number, who it went to and why, and what it replaced or was replaced by. A number opens
 * the copy exactly as it was issued, to print again; opening one is logged, so the links
 * are not prefetched.
 */
function IssuedCopies({ caseId, copies }: { caseId: string; copies: IssuedCopySummary[] }) {
  if (copies.length === 0) {
    return (
      <p className="muted">
        None yet. Anything that leaves your desk goes as a numbered copy: open the Case history and issue one there.
      </p>
    );
  }
  return (
    <ul className="plain">
      {copies.map((h) => (
        <li key={h.id} className="followup-row">
          <span>
            <PendingLink className="case-link mono" prefetch={false} href={`/cases/${caseId}/history/copies/${h.id}`}>
              {h.copyNo}
            </PendingLink>{' '}
            for {h.recipient}
            <span className="meta">
              {ISSUED_COPY_PURPOSE_WORDS[h.purpose]} · {h.copy === 'committee' ? 'committee copy' : 'office copy'}
              {h.replacesCopyNo && ` · replaces ${h.replacesCopyNo}${h.replacementReason ? `: ${h.replacementReason}` : ''}`}
              {h.replacedByCopyNo && ` · replaced by ${h.replacedByCopyNo}`}
            </span>
          </span>
          <span className="mono muted">
            issued {formatDay(h.issuedOn)}
            {h.issuedBy ? ` by ${h.issuedBy}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}
