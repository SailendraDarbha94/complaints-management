'use client';

import { useState } from 'react';
import { DATE_SOURCES, NOTICE_LETTER_KINDS, SERVICE_MODES, type DateSource } from '@ksdc/contracts';
import { BusyButton } from '@/app/components/busy-button';
import { PendingLink } from '@/app/components/pending-link';
import { useAction } from '@/app/components/use-action';
import { documentOpenHref } from '@/lib/document-link';
import { DATE_SOURCE_LABEL, SERVICE_MODE_LABEL } from '@/lib/labels';

/**
 * The draft composer.
 *
 * Pick a letter, read it, copy it, send it from council webmail, then say so. The last
 * step is the one that matters: it records the despatch AND applies what sending that
 * letter means for the case, in one transaction.
 */

interface TemplateOption {
  kind: string;
  name: string;
  requiresRegistrarSignature: boolean;
}

interface Draft {
  correspondenceId: string;
  kind: string;
  subject: string;
  body: string;
  to: { name: string | null; email: string | null };
  attachments: Array<{ documentId: string; title: string; filename: string }>;
  requiresRegistrarSignature: boolean;
}

const RESPONDENT_KINDS = new Set([
  'respondent_explanation_sought',
  'respondent_reminder',
  'respondent_final_notice',
  'ethics_explanation',
  'ethics_cease_desist',
  // Written to a dentist too, so drafted to the one picked: without the pick the letter had
  // no addressee, and a case with two dentists got one draft for both.
  'summons_respondent',
  'order_to_respondent',
]);

function todayInKolkata(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function Composer({
  caseId,
  apiUrl,
  templates,
  respondents,
}: {
  caseId: string;
  apiUrl: string;
  templates: TemplateOption[];
  respondents: Array<{ id: string; name: string; noticeCount: number }>;
}) {
  const [kind, setKind] = useState<string>(templates[0]?.kind ?? '');
  const [respondentId, setRespondentId] = useState<string>(respondents[0]?.id ?? '');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sentOn, setSentOn] = useState(todayInKolkata());
  // Asked only for a notice to a respondent, the one letter that records how it went: the
  // notice prints in the case history as served that way, and proof of service is checked
  // against it. No default, as on "Issue a notice": speed post or email used to be filled
  // in for the officer, and a notice left at the default was recorded as sent that way.
  const [serviceMode, setServiceMode] = useState<string>('');
  // How the officer knows the day it went: a letter confirmed late from the dispatch book is
  // a date from the paper register, and the history marks it so.
  const [dateSource, setDateSource] = useState<DateSource>('recorded');
  const [attached, setAttached] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // One per write, so the button that was pressed is the one that spins; `busy` holds
  // everything else still meanwhile. Each clears the other's error when it starts, so the
  // screen shows one error at a time, as it did when there was a single error slot.
  const drafting = useAction();
  const recording = useAction();
  const busy = drafting.pending || recording.pending;

  const needsRespondent = RESPONDENT_KINDS.has(kind);
  const isNotice = Boolean(draft && (NOTICE_LETTER_KINDS as readonly string[]).includes(draft.kind));

  function compose(e: React.FormEvent) {
    e.preventDefault();
    recording.setError(null);
    drafting.run(
      async () => {
        const res = await fetch(`${apiUrl}/v1/cases/${caseId}/letters`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            kind,
            caseRespondentId: needsRespondent ? respondentId : null,
          }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message ?? 'Could not draft that letter.');
        }
        return (await res.json()) as Draft;
      },
      (d) => {
        setDraft(d);
        setAttached(new Set());
        setServiceMode('');
        setDateSource('recorded');
      },
    );
  }

  async function copy(what: 'subject' | 'body' | 'both') {
    if (!draft) return;
    const text =
      what === 'subject' ? draft.subject : what === 'body' ? draft.body : `${draft.subject}\n\n${draft.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Shown under the confirm button, where it has always appeared.
      recording.setError('Could not reach the clipboard. Select the text and copy it by hand.');
    }
  }

  function confirmSent(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    drafting.setError(null);
    recording.run(
      async () => {
        const res = await fetch(`${apiUrl}/v1/letters/${draft.correspondenceId}/sent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            sentAt: sentOn,
            ...(isNotice ? { serviceMode } : {}),
            dateSource,
            caseRespondentId: needsRespondent ? respondentId : null,
          }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message ?? 'Could not record that.');
        }
      },
      (_result, router) => {
        setDone(true);
        router.refresh();
      },
    );
  }

  if (done) {
    return (
      <section className="panel">
        <div className="panel-body">
          <p className="done-message">
            <strong>Recorded as sent on {sentOn}.</strong> The clock has started, and the
            case has moved on.
          </p>
          <div className="action-buttons">
            <PendingLink className="button-link" href={`/cases/${caseId}`}>
              Back to the case
            </PendingLink>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setDone(false);
                setDraft(null);
              }}
            >
              Draft another
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>1. Which letter</h2>
        </div>
        <div className="panel-body">
          {templates.length === 0 ? (
            <p className="muted">No letters apply to this kind of case.</p>
          ) : (
            <form className="compose-pick" onSubmit={compose}>
              <label>
                Letter
                <select
                  value={kind}
                  disabled={busy}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setDraft(null);
                  }}
                >
                  {templates.map((t) => (
                    <option key={t.kind} value={t.kind}>
                      {t.name}
                      {t.requiresRegistrarSignature ? ' (Registrar signs)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              {needsRespondent &&
                (respondents.length === 0 ? (
                  <p className="form-error">No dentist has been named on this case yet.</p>
                ) : (
                  <label>
                    To which dentist
                    <select
                      value={respondentId}
                      disabled={busy}
                      onChange={(e) => {
                        setRespondentId(e.target.value);
                        setDraft(null);
                      }}
                    >
                      {respondents.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} — {r.noticeCount === 0 ? 'no notice yet' : `${r.noticeCount} sent`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}

              <BusyButton
                type="submit"
                busy={drafting.pending}
                busyLabel="Drafting…"
                disabled={recording.pending || (needsRespondent && respondents.length === 0)}
              >
                Draft it
              </BusyButton>
            </form>
          )}
          {drafting.error && <p className="form-error">{drafting.error}</p>}
        </div>
      </section>

      {draft && (
        <>
          <section className="panel">
            <div className="panel-head">
              <h2>2. Copy it into the council mailbox</h2>
              <button type="button" className="button-link" onClick={() => copy('both')}>
                {copied === 'both' ? 'Copied' : 'Copy subject and body'}
              </button>
            </div>
            <div className="panel-body">
              {draft.requiresRegistrarSignature && (
                <div className="banner banner-demo">
                  <span className="tag">Wet signature</span>
                  <span>
                    This letter is printed on the letterhead, signed and sealed by the
                    Registrar, then scanned back. The scan — not this draft — is the record
                    copy. Printing is Phase 3; for now, print this text.
                  </span>
                </div>
              )}

              <dl className="pairs">
                <div>
                  <dt>To</dt>
                  <dd>
                    {draft.to.name ?? '-'}
                    {draft.to.email && <span className="meta wrap">{draft.to.email}</span>}
                  </dd>
                </div>
              </dl>

              <div className="copy-block">
                <div className="copy-head">
                  <span className="copy-label">Subject</span>
                  <button type="button" className="link-button" onClick={() => copy('subject')}>
                    {copied === 'subject' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="copy-text subject">{draft.subject}</pre>
              </div>

              <div className="copy-block">
                <div className="copy-head">
                  <span className="copy-label">Body</span>
                  <button type="button" className="link-button" onClick={() => copy('body')}>
                    {copied === 'body' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="copy-text">{draft.body}</pre>
              </div>

              {draft.body.includes('__________') && (
                <p className="form-note warn">
                  This draft has blanks in it. Each one is a fact the register does not
                  hold — fill them in before sending, or add the missing detail to the case
                  and draft again.
                </p>
              )}

              {draft.attachments.length > 0 && (
                <div className="attachments">
                  <p className="copy-label">Attach these before you send</p>
                  <ul className="plain">
                    {draft.attachments.map((a) => (
                      <li key={a.documentId}>
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={attached.has(a.documentId)}
                            onChange={(e) => {
                              const next = new Set(attached);
                              if (e.target.checked) next.add(a.documentId);
                              else next.delete(a.documentId);
                              setAttached(next);
                            }}
                          />
                          {a.title}
                          <span className="meta mono verbatim">{a.filename}</span>
                        </label>
                        <a
                          className="link-like"
                          href={documentOpenHref(apiUrl, a.documentId)}
                          // Its own tab: the draft on this screen is not saved anywhere,
                          // and following the link here would leave it behind.
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          <section className="panel panel-consequential">
            <div className="panel-head">
              <h2>3. Say that you sent it</h2>
            </div>
            <div className="panel-body">
              <p className="form-note">
                This is what starts the clock. Nothing is counted as sent until you
                confirm it here, and the date you give is the date the deadline runs from.
              </p>

              <form className="compose-sent" onSubmit={confirmSent}>
                <label>
                  Sent on
                  <input
                    type="date"
                    value={sentOn}
                    max={todayInKolkata()}
                    disabled={busy}
                    onChange={(e) => setSentOn(e.target.value)}
                    required
                  />
                </label>

                <label>
                  How do you know?
                  <select
                    value={dateSource}
                    disabled={busy}
                    onChange={(e) => setDateSource(e.target.value as DateSource)}
                  >
                    {DATE_SOURCES.map((value) => (
                      <option key={value} value={value}>
                        {DATE_SOURCE_LABEL[value]}
                      </option>
                    ))}
                  </select>
                </label>

                {isNotice && (
                  <label>
                    How it went
                    <select
                      value={serviceMode}
                      required
                      disabled={busy}
                      onChange={(e) => setServiceMode(e.target.value)}
                    >
                      <option value="" disabled>
                        Choose how it went
                      </option>
                      {SERVICE_MODES.map((value) => (
                        <option key={value} value={value}>
                          {SERVICE_MODE_LABEL[value]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {needsRespondent && (
                  <p className="form-note">
                    Recording this will move {respondents.find((r) => r.id === respondentId)?.name}
                    &rsquo;s notice count. That count is what an ex parte finding rests on,
                    so only confirm a letter that has actually gone.
                  </p>
                )}

                {recording.error && <p className="form-error">{recording.error}</p>}

                <BusyButton
                  type="submit"
                  busy={recording.pending}
                  busyLabel="Recording…"
                  disabled={drafting.pending}
                >
                  I have sent this
                </BusyButton>
              </form>
            </div>
          </section>
        </>
      )}
    </>
  );
}
