import type { Route } from 'next';
import { isUuid } from '@/lib/history-copy-request';
import { notFound, redirect } from 'next/navigation';
import { officerOnly } from '@/app/components/officer-only';
import {
  ApiError,
  fetchCases,
  fetchCouncilCopyPlan,
  fetchTrayMessage,
  isUnauthorized,
  type CouncilCopyPlan,
  type TrayMessage,
} from '@/lib/api';
import {
  CANCELLED_LABEL,
  FORWARD_KIND_LABEL,
  MATCH_RUNG_LABEL,
  UNCONFIRMED_SENDER_LABEL,
  UNCONFIRMED_SENDER_TEXT,
  formatDate,
  label,
} from '@/lib/labels';
import { copyQueryOf, planErrorText } from '@/lib/council-copy';
import { PendingLink } from '@/app/components/pending-link';
import { MessageActions } from './message-actions';
import { NoticeReply } from './notice-reply';

export const dynamic = 'force-dynamic';

/**
 * One message from the tray.
 *
 * The whole thing, in the order somebody reads it: who complained and about what, then
 * their words, then what came attached, then what the register thinks it might belong to.
 *
 * The forwarding officer's own covering note is shown separately and below, because it is
 * not part of the complaint — it is how the complaint got here.
 */
export default async function MessagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /**
   * For a copy of a Council letter: `case`, the case chosen for it when not the suggested
   * one; `kind`, which letter it is, when its subject is two of them and the officer chose.
   */
  searchParams: Promise<{ case?: string; kind?: string }>;
}) {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();
  const { case: chosenCase, kind: chosenKind } = await searchParams;

  let data: TrayMessage;
  let cases: Awaited<ReturnType<typeof fetchCases>>;
  try {
    [data, cases] = await Promise.all([fetchTrayMessage(id), fetchCases()]);
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }
  if (!data.message) notFound();

  const m = data.message;
  // Ethics notices: what it may be a reply to, or the notice it is already filed under.
  const noticeCandidates = data.notices?.candidates ?? [];
  const filedNotice = data.notices?.filedOn ?? null;
  // A copy of a letter the Council itself sent. It is filed from its own panel, against the
  // case it belongs to, and never opened as a complaint (see council-copy.ts in core).
  const copy = m.councilCopy ?? null;
  // A copy only the assistant recognised - the register could not tell from the addresses,
  // so `copy` is null. While its suggestion waits, the same panel is shown: its Accept may
  // be refused with "say which letter it is" or "enter the day it was sent", and those
  // controls, and "record it as sent", are only on this panel. Filed from it as a copy on
  // the officer's word (asCouncilCopy).
  const suggestedCopy =
    !copy && data.suggestion?.status === 'pending' && data.suggestion.decision === 'council_letter_copy'
      ? (data.suggestion.councilCopy ?? null)
      : null;
  const chosen = copyQueryOf({ case: chosenCase, kind: chosenKind });
  const copyCaseId =
    (copy || suggestedCopy) && m.status === 'unfiled'
      ? (chosen.caseId ?? suggestedCopy?.caseFileId ?? data.candidates[0]?.caseFileId ?? null)
      : null;
  let copyPlan: CouncilCopyPlan | null = null;
  let copyPlanError: string | null = null;
  if (copyCaseId) {
    try {
      copyPlan = await fetchCouncilCopyPlan(id, copyCaseId, chosen.kind);
    } catch (err) {
      if (isUnauthorized(err)) redirect('/signin');
      // Said in the panel, not a crash - and said truly: choosing again helps only when the
      // case has gone since, never a committee member, whom the route refuses every time;
      // and never the server's own response, which is JSON (see planErrorText).
      copyPlanError =
        err instanceof ApiError ? planErrorText(err.status, err.message) : planErrorText(null, null);
    }
  }
  // Decided by the server, never the Council's own address. Null means the message does
  // not say, and the officer is asked below rather than the case going to the wrong person.
  const who = m.complainant?.name ?? null;
  const address = m.complainant?.email ?? null;
  const what = m.original_subject ?? m.subject;
  const forwarded = m.forward_kind !== 'none';
  // The case this message is on, or was on, has been cancelled as opened in error.
  // Cancelling sends a case's mail back to the tray - unfiled, with case_file_id still
  // saying where it had been - so it can be added to the right case or marked not a
  // complaint. A green "Filed" over that case, and a promise that its files will reach it
  // "within a few minutes", would both be untrue; this page says what happened instead.
  const voided = Boolean(m.case_file_id && m.case_deleted_at);
  // One of the addresses complaints come from (the council's intakeSenders), but Gmail could
  // not confirm it was sent from there - anybody can type an address onto an email. It did
  // not file itself, and the automatic assistant left it alone; the officer decides.
  const unconfirmed = m.sender_check === 'unverified';

  // `??`: a route that does not send these yet means no suggestion and an assistant that is
  // off - which shows exactly the page there was before the assistant existed.
  const suggestion = data.suggestion ?? null;
  const assistant = data.assistant ?? { enabled: false, reason: null };

  // The open-case form starts from the assistant's reading when it has one waiting: its
  // summary is written in the register's style, and its complainant is read from the letter
  // itself, which matters most for a forward from the Council's own office where the server
  // could not name anybody. Name and email go together - the server's address is borrowed
  // only when the assistant named the same person, so a form can never pair one person's
  // name with another person's email.
  // A proposal with no complainant (the server clears one that was the Council's own
  // address) has nothing to offer the form's name and email; the server's own pair is used,
  // with the proposal's summary still.
  const pending = suggestion?.status === 'pending' ? suggestion.newComplaint : null;
  const proposed = pending?.complainantName.trim() ? pending : null;
  const defaults = proposed
    ? {
        summary: proposed.summary,
        complainantName: proposed.complainantName,
        complainantEmail:
          proposed.complainantEmail ??
          (who && who.trim().toLowerCase() === proposed.complainantName.trim().toLowerCase()
            ? (address ?? '')
            : ''),
      }
    : { summary: pending?.summary ?? what, complainantName: who ?? '', complainantEmail: address ?? '' };

  return (
    <main className="shell shell-wide">
      <nav className="crumbs">
        <PendingLink href="/intake">Inward mail</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">{what}</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>{what}</h1>
          <p className="case-summary">
            {copy ? (
              <>
                A copy of the Council&rsquo;s letter to{' '}
                {copy.recipients.map((r) => r.name ?? r.email).join(', ')}
              </>
            ) : who ? (
              <>
                From {who} {address && address !== who && <span className="mono verbatim">&lt;{address}&gt;</span>}
              </>
            ) : (
              <>Complainant not known, via <span className="mono verbatim">{m.envelope_from}</span></>
            )}{' '}
            &middot;{' '}
            {label(FORWARD_KIND_LABEL, m.forward_kind)} &middot; arrived{' '}
            {formatDate(m.ingested_at)}
            {m.original_date_text && ` · sent ${m.original_date_text}`}
          </p>
        </div>
      </header>

      {voided && (
        <div className="banner banner-void" role="status">
          <span className="tag">{m.status === 'unfiled' ? 'Back in the tray' : CANCELLED_LABEL}</span>
          <div className="void-text">
            <p>
              {m.status === 'filed' ? 'Filed on ' : m.status === 'unfiled' ? 'This was on ' : 'This had been on '}
              <PendingLink href={`/cases/${m.case_file_id}` as Route}>{m.case_number}</PendingLink>, which
              was cancelled as opened in error.
            </p>
            {m.case_deletion_reason && <p className="void-reason">{m.case_deletion_reason}</p>}
            {m.status === 'unfiled' && (
              <p className="meta">
                Its text and files stay on that case as a record. Add it to the right case &mdash;
                its files go with it &mdash; or mark it not a complaint.
              </p>
            )}
          </div>
        </div>
      )}
      {m.status === 'filed' && m.case_file_id && !voided && (
        <div className="banner banner-ok">
          {/* "Already": a green "Filed" alone read like the result of the click that opened
              this page (from the case's "Open the original email"), not a fact about it. */}
          <span className="tag">Already filed</span>
          <span>
            On <PendingLink href={`/cases/${m.case_file_id}` as Route}>{m.case_number}</PendingLink>
            {m.matched_rung && ` — ${label(MATCH_RUNG_LABEL, m.matched_rung)}`}.
          </span>
        </div>
      )}
      {m.status === 'filed' && filedNotice && (
        <div className="banner banner-ok">
          <span className="tag">Already filed</span>
          <span>
            Under ethics notice{' '}
            <PendingLink href={`/ethics/${filedNotice.ethicsNoticeId}` as Route}>{filedNotice.noticeNo}</PendingLink>
            , as the reply from {filedNotice.dentistName}.
          </span>
        </div>
      )}
      {m.status === 'dismissed' && (
        <div className="banner banner-demo">
          <span className="tag">Set aside</span>
          <span>{m.dismissed_reason}</span>
        </div>
      )}
      {!who && !copy && m.status === 'unfiled' && (
        <div className="rti-warn">
          This came from the Council&rsquo;s own address, and the original sender could not be
          read from it. Enter the complainant&rsquo;s name and email before opening a case &mdash;
          their details are usually in the letter below.
        </div>
      )}
      {/* Its own note, written on arrival, begins by saying the same thing and goes on to say
          which case it quoted, if any - so while it waits, the note is the warning. Amber, as
          its chip in the tray is: a caution, not lateness, and red means a party is overdue. */}
      {unconfirmed && (
        <div className="rti-warn" role="status">
          <strong>{UNCONFIRMED_SENDER_LABEL}.</strong>{' '}
          {m.status === 'unfiled' && m.suggestion_note ? m.suggestion_note : UNCONFIRMED_SENDER_TEXT}
        </div>
      )}
      {m.suggestion_note && m.status === 'unfiled' && !unconfirmed && (
        <div className="rti-warn">{m.suggestion_note}</div>
      )}

      <div className="case-grid">
        <div className="case-main">
          {copy && <CouncilCopyFacts copy={copy} message={m} plan={copyPlan} />}
          <section className="panel">
            <div className="panel-head">
              <h2>{forwarded ? 'What was sent to the Council' : 'What they wrote'}</h2>
            </div>
            <div className="panel-body">
              <div className="rti-asked">{m.original_body ?? m.body_text ?? '(no text)'}</div>
            </div>
          </section>

          {forwarded && m.body_text && (
            <section className="panel">
              <div className="panel-head">
                <h2>How it reached us</h2>
                <span className="n">{m.envelope_from}</span>
              </div>
              <div className="panel-body">
                <p className="rti-hint">
                  The message as it arrived at the intake address, covering note and all.
                  The complaint itself is above.
                </p>
                <div className="rti-letter">{m.body_text}</div>
              </div>
            </section>
          )}

          <section className="panel">
            <div className="panel-head">
              <h2>Attached</h2>
              <span className="n">{data.attachments.length}</span>
            </div>
            <div className="panel-body">
              {data.attachments.length === 0 ? (
                <p className="rti-hint">Nothing came attached.</p>
              ) : (
                <div className="table-scroll">
                  <table className="inner-table">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th className="num">Size</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.attachments.map((a) => (
                        <tr key={a.id} className={a.skipped_reason && !a.document_id ? 'withdrawn' : undefined}>
                          <td className="wrap">{a.filename}</td>
                          <td className="num mono">{readableSize(a.size_bytes)}</td>
                          <td>
                            {a.document_id && a.document_status === 'misfiled_withdrawn' ? (
                              // Taken off the case by the officer. Not "on the case file",
                              // and not copied onward if the message is filed elsewhere.
                              'Withdrawn from the case as misfiled'
                            ) : a.document_id && voided ? (
                              <>
                                On {m.case_number}, which was cancelled
                                <span className="meta">
                                  {m.status === 'unfiled'
                                    ? 'A copy goes on the case you add this to.'
                                    : 'It stays there with the rest of that case.'}
                                </span>
                              </>
                            ) : a.document_id && a.skipped_reason ? (
                              <>
                                On the case file
                                <span className="meta">{a.skipped_reason}</span>
                              </>
                            ) : a.document_id ? (
                              filedNotice ? 'On the notice' : 'On the case file'
                            ) : a.skipped_reason ? (
                              <>
                                Not stored
                                <span className="meta">{a.skipped_reason}</span>
                              </>
                            ) : m.status === 'filed' && voided ? (
                              // The reader never puts a file on a cancelled case, so the
                              // "within a few minutes" below would be a promise not kept.
                              'Kept with the message; the case it is on was cancelled'
                            ) : m.status === 'filed' && filedNotice ? (
                              // Nothing retries a file for a notice: said plainly, with the way out.
                              'Kept with the message; it did not reach the notice. Save it and file it on the notice by hand.'
                            ) : m.status === 'filed' ? (
                              // Filed, but the file store did not take it last time. The
                              // reader retries it; saying "when you file this"
                              // about a message already on a case would be untrue.
                              'Kept, not on the case yet — it is added automatically within a few minutes'
                            ) : (
                              'Held, goes on the case when you file this'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="case-side">
          {/* First where it is likely: a message that quotes a notice is not a complaint. */}
          {m.status !== 'filed' && noticeCandidates.length > 0 && (
            <NoticeReply
              messageId={m.id}
              candidates={noticeCandidates}
              sent={data.notices?.sent ?? []}
              setAside={m.status === 'dismissed'}
            />
          )}
          <MessageActions
            // A fresh reading ("Ask the assistant", "Ask again") remounts the forms, so they
            // take up the new suggestion's summary and complainant instead of keeping the
            // values they were first given.
            key={suggestion?.id ?? 'no-suggestion'}
            messageId={m.id}
            status={m.status}
            defaults={defaults}
            candidates={data.candidates}
            cases={cases.cases
              .filter((c) => c.state !== 'closed')
              .map((c) => ({ id: c.id, caseNumber: c.case_number, summary: c.summary }))}
            suggestion={suggestion}
            assistant={assistant}
            isCouncilCopy={Boolean(copy)}
            councilCopy={
              copy || suggestedCopy
                ? {
                    caseFileId: copyCaseId,
                    plan: copyPlan,
                    error: copyPlanError,
                    asCouncilCopy: !copy,
                  }
                : null
            }
          />

          {/* Otherwise last, folded away: for the reply that names no notice. */}
          {m.status !== 'filed' && noticeCandidates.length === 0 && (
            <NoticeReply
              messageId={m.id}
              candidates={[]}
              sent={data.notices?.sent ?? []}
              setAside={m.status === 'dismissed'}
            />
          )}

          <section className="panel">
            <div className="panel-head">
              <h2>Particulars</h2>
            </div>
            <div className="panel-body">
              <dl className="pairs">
                <div>
                  <dt>Complainant</dt>
                  <dd>
                    {who}
                    <span className="meta">{address}</span>
                  </dd>
                </div>
                <div>
                  <dt>Reached us</dt>
                  <dd>
                    {label(FORWARD_KIND_LABEL, m.forward_kind)}
                    <span className="meta">via {m.envelope_from}</span>
                  </dd>
                </div>
                {m.original_date_text && (
                  <div>
                    <dt>Sent</dt>
                    <dd>
                      {m.original_date_text}
                      {/* Kept as text on purpose: an in-body forward header carries no
                          timezone, so turning it into a timestamp would invent one. */}
                      <span className="meta">as written in the forward</span>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Subject line</dt>
                  <dd>{m.subject}</dd>
                </div>
              </dl>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

/**
 * What the copy is, at the top of the page: who the letter went to, when, which of the
 * Council's letters it is, and how the person it went to compares with the case chosen in
 * the panel beside it. The filing itself is in that panel (message-actions.tsx), so that it
 * and every other button on this page are one set of forms that cannot both land.
 */
function CouncilCopyFacts({
  copy,
  message,
  plan,
}: {
  copy: NonNullable<NonNullable<TrayMessage['message']>['councilCopy']>;
  message: NonNullable<TrayMessage['message']>;
  plan: CouncilCopyPlan | null;
}) {
  const when = plan?.copyDate ?? copy.copyDate ?? message.envelope_date;
  const basis = plan?.copyDateBasis ?? copy.copyDateBasis ?? 'exact';
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>A copy of a letter the Council sent</h2>
      </div>
      <div className="panel-body">
        <dl className="pairs">
          <div>
            <dt>To</dt>
            <dd>
              {copy.recipients.map((r) => (
                <span key={r.email} className="wrap">
                  {r.name ? (
                    <>
                      {r.name} <span className="mono verbatim">&lt;{r.email}&gt;</span>
                    </>
                  ) : (
                    <span className="mono verbatim">{r.email}</span>
                  )}
                  <br />
                </span>
              ))}
            </dd>
          </div>
          <div>
            {/* The copy's own account of when the letter went out, from the server. When all
                it knows is when the copy was forwarded, it says that rather than calling
                the forward's arrival the sending. */}
            <dt>{basis === 'forwarded' ? 'Forwarded' : 'Sent'}</dt>
            <dd>
              {formatDate(when)}
              {basis === 'forwarded' && (
                <span className="meta">The letter went out on this day or earlier.</span>
              )}
              {message.original_date_text && (
                <span className="meta">&ldquo;{message.original_date_text}&rdquo; as written in the forward</span>
              )}
            </dd>
          </div>
          {plan && (
            <div>
              <dt>Letter</dt>
              <dd>{plan.kindLabel ?? "Not one of the Council's letter templates"}</dd>
            </div>
          )}
        </dl>
        {plan && (
          <p className={plan.check === 'confirmed' ? 'rti-hint' : 'rti-warn'}>{plan.checkNote}</p>
        )}
        {message.status === 'unfiled' && (
          <p className="rti-hint">
            It is not a complaint and not a reply, so it is never opened as a case and never
            stops a reminder. File it on the case it belongs to with the panel beside this one.
          </p>
        )}
      </div>
    </section>
  );
}

function readableSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
