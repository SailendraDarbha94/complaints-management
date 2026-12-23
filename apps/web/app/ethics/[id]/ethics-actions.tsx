'use client';

import { useState } from 'react';
import {
  ETHICS_EMAIL_SOURCES,
  ETHICS_OUTCOMES,
  ETHICS_OUTCOMES_NEEDING_NOTE,
  SERVICE_MODES,
  type EthicsEmailSource,
  type EthicsOutcome,
  type ServiceMode,
} from '@ksdc/contracts';
import { BusyButton } from '@/app/components/busy-button';
import { useAction } from '@/app/components/use-action';
import type { EthicsNotice, EthicsNoticeDraft, EthicsNoticeFile, KnownDentist } from '@/lib/api';
import { webSearchUrl } from '@/lib/ethics-view';
import {
  ETHICS_EMAIL_SOURCE_LABEL,
  ETHICS_OUTCOME_LABEL,
  SERVICE_MODE_LABEL,
  formatDate,
} from '@/lib/labels';
import { PUBLIC_API_URL } from '@/lib/public-api';
import { todayInIndia } from '@/lib/today';

/**
 * Everything on a notice's page that writes.
 *
 * One client module, as on an RTI file: the forms share their posting and their error
 * line. Each panel has one useNoticeAction(), so while one of its buttons is working the
 * others in that panel are disabled and only the pressed one spins.
 */

async function send(
  method: 'POST' | 'PUT',
  path: string,
  body: unknown = {},
): Promise<Record<string, unknown>> {
  const res = await fetch(`${PUBLIC_API_URL}/v1/ethics${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(payload.message ?? 'That did not go through.');
  return payload as Record<string, unknown>;
}

/** useAction(), plus which of a panel's buttons is the one in flight. */
function useNoticeAction() {
  const action = useAction();
  const [doing, setDoing] = useState<string | null>(null);

  function run(
    which: string,
    work: () => Promise<Record<string, unknown>>,
    then?: (out: Record<string, unknown>) => void,
  ) {
    setDoing(which);
    action.run(work, (out, router) => {
      then?.(out);
      // Always: the page is drawn from the register, and the register has just changed.
      router.refresh();
    });
  }

  return {
    pending: action.pending,
    busy: (which: string) => action.pending && doing === which,
    error: action.error,
    setError: action.setError,
    run,
  };
}

const FROM_WORDS: Record<KnownDentist['from'], string> = {
  notice: 'Earlier notice',
  register: 'Register of dentists',
  case: 'Complaint case',
};

// ─── Finding the address ─────────────────────────────────────────────────────

/**
 * The slow part of this work, given its own panel.
 *
 * What the register already holds comes first - an address the Council used last year is
 * one press away. Below it, the address once found, where it was found, and a running note
 * of where the officer has looked, so that a search picked up again next week does not
 * start from the beginning.
 */
export function EmailPanel({ notice, known }: { notice: EthicsNotice; known: KnownDentist[] }) {
  const { pending, busy, error, run } = useNoticeAction();
  const [email, setEmail] = useState(notice.email ?? '');
  const [source, setSource] = useState<EthicsEmailSource | ''>(notice.email_source ?? '');
  const [sourceNote, setSourceNote] = useState(notice.email_source_note ?? '');
  const [mobile, setMobile] = useState(notice.mobile ?? '');
  const [searchNotes, setSearchNotes] = useState(notice.search_notes ?? '');
  const [saved, setSaved] = useState(false);

  const offered = known.filter((k) => k.email && k.email !== notice.email);
  const needsSource = email.trim() !== '' && source === '';

  return (
    <section className="panel" id="email">
      <div className="panel-head">
        <h2>Email address</h2>
        <span className="n">{notice.email ? 'found' : 'still needed'}</span>
      </div>
      <div className="panel-body">
        {offered.length > 0 && (
          <div className="eth-known">
            <p className="eth-known-head">Already in the register</p>
            <ul className="plain">
              {offered.map((k, i) => (
                <li key={`${k.from}-${k.ref ?? i}`}>
                  <div className="eth-known-row">
                    <div>
                      <strong className="wrap">{k.email}</strong>
                      <span className="meta">
                        {FROM_WORDS[k.from]}
                        {k.ref ? ` ${k.ref}` : ''} &middot; {k.name}
                      </span>
                    </div>
                    <BusyButton
                      type="button"
                      className="action"
                      disabled={pending}
                      busy={busy(`use-${i}`)}
                      busyLabel={'Saving\u2026'}
                      onClick={() => {
                        const from: EthicsEmailSource =
                          k.from === 'register' ? 'registration_records' : 'earlier_record';
                        const note = k.ref ? `From ${k.ref}` : '';
                        run(
                          `use-${i}`,
                          () =>
                            send('POST', `/${notice.id}/email`, {
                              email: k.email,
                              emailSource: from,
                              emailSourceNote: note || null,
                            }),
                          () => {
                            setEmail(k.email ?? '');
                            setSource(from);
                            setSourceNote(note);
                          },
                        );
                      }}
                    >
                      Use this address
                    </BusyButton>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="rti-form"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            run(
              'save',
              () =>
                send('POST', `/${notice.id}/email`, {
                  email,
                  emailSource: email.trim() ? source || null : null,
                  emailSourceNote: email.trim() ? sourceNote || null : null,
                  mobile: mobile || null,
                  searchNotes: searchNotes || null,
                }),
              () => setSaved(true),
            );
          }}
        >
          <div className="two">
            <div>
              <label htmlFor="eth-email">The dentist&rsquo;s email address</label>
              <input
                id="eth-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setSaved(false);
                }}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="eth-email-source">Where it was found</label>
              <select
                id="eth-email-source"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value as EthicsEmailSource | '');
                  setSaved(false);
                }}
                disabled={email.trim() === ''}
              >
                <option value="">Choose&hellip;</option>
                {ETHICS_EMAIL_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {ETHICS_EMAIL_SOURCE_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="two">
            <div>
              <label htmlFor="eth-email-note">Anything more about where it was found</label>
              <input
                id="eth-email-note"
                type="text"
                value={sourceNote}
                onChange={(e) => {
                  setSourceNote(e.target.value);
                  setSaved(false);
                }}
                disabled={email.trim() === ''}
              />
            </div>
            <div>
              <label htmlFor="eth-mobile">Phone</label>
              <input
                id="eth-mobile"
                type="tel"
                value={mobile}
                onChange={(e) => {
                  setMobile(e.target.value);
                  setSaved(false);
                }}
              />
            </div>
          </div>
          <div>
            <label htmlFor="eth-search-notes">Where you have looked so far</label>
            <textarea
              id="eth-search-notes"
              value={searchNotes}
              onChange={(e) => {
                setSearchNotes(e.target.value);
                setSaved(false);
              }}
              style={{ minHeight: 84 }}
            />
            <p className="rti-hint">
              For yourself, next week: &ldquo;Not in the registration file. Rang the clinic on
              the 21st, no answer.&rdquo;
            </p>
          </div>

          {needsSource && (
            <p className="rti-hint">
              Choose where the address was found. If the dentist later says the notice never
              reached them, that is the first thing asked.
            </p>
          )}
          {error && <p className="rti-error">{error}</p>}

          <div className="action-row">
            <BusyButton
              type="submit"
              disabled={pending || needsSource}
              busy={busy('save')}
              busyLabel={'Saving\u2026'}
            >
              Save
            </BusyButton>
            <a className="link-like" href={webSearchUrl(notice)} target="_blank" rel="noopener noreferrer">
              Search the web for this clinic (opens in a new tab)
            </a>
            <span className="rti-hint" role="status">
              {saved ? 'Saved.' : ''}
            </span>
          </div>
        </form>
      </div>
    </section>
  );
}

// ─── The notice ──────────────────────────────────────────────────────────────

/**
 * Read, copy, send.
 *
 * The wording is written from the notice's details and can be changed freely: it is the
 * Council's own letter. It goes out from the council mailbox, not from here, so the three
 * copy buttons are the working part of this panel - address, subject, wording - and
 * "I have sent this" is the officer telling the register what they did.
 */
export function NoticePanel({ notice, draft }: { notice: EthicsNotice; draft: EthicsNoticeDraft }) {
  const { pending, busy, error, setError, run } = useNoticeAction();
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [copied, setCopied] = useState<string | null>(null);
  const [sentOn, setSentOn] = useState(todayInIndia);
  const [sentBy, setSentBy] = useState<ServiceMode | ''>(notice.email ? 'email' : '');
  const [despatchNo, setDespatchNo] = useState('');

  async function copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Could not reach the clipboard. Select the text and copy it by hand.');
    }
  }

  const noAddress = sentBy === 'email' && !notice.email;

  return (
    <section className="panel panel-consequential" id="notice">
      <div className="panel-head">
        <h2>The notice</h2>
        {draft.edited && <span className="n">your wording</span>}
      </div>
      <div className="panel-body">
        {draft.edited && draft.outOfDate && !editing && (
          <div className="rti-warn">
            The details of this notice have changed since you edited the wording, and the
            wording below does not show the change. Correct it by hand, or start again from
            the details.
          </div>
        )}
        {draft.edited && !draft.outOfDate && !editing && draft.composedOn !== todayInIndia() && (
          <p className="rti-hint">
            You wrote this wording on {formatDate(draft.composedOn)}. Check the date at the top
            of the letter before it goes.
          </p>
        )}

        {editing ? (
          <form
            className="rti-form"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                'wording',
                () => send('PUT', `/${notice.id}/notice`, { subject, body }),
                (out) => {
                  setSubject(String(out.subject ?? subject));
                  setBody(String(out.body ?? body));
                  setEditing(false);
                },
              );
            }}
          >
            <div>
              <label htmlFor="eth-subject">Subject</label>
              <input id="eth-subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
              <p className="rti-hint">
                The notice number stays in the subject. It is how a reply is matched to this
                notice, so it is put back if it is taken out.
              </p>
            </div>
            <div>
              <label htmlFor="eth-body">Wording</label>
              <textarea
                id="eth-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                style={{ minHeight: 420 }}
              />
            </div>
            {error && <p className="rti-error">{error}</p>}
            <div className="action-row">
              <BusyButton type="submit" disabled={pending} busy={busy('wording')} busyLabel={'Saving\u2026'}>
                Keep this wording
              </BusyButton>
              <button
                type="button"
                className="link-like"
                disabled={pending}
                onClick={() => {
                  setSubject(draft.subject);
                  setBody(draft.body);
                  setEditing(false);
                }}
              >
                Discard the changes
              </button>
            </div>
          </form>
        ) : (
          <>
            <dl className="pairs">
              <div>
                <dt>To</dt>
                <dd className="wrap">{notice.email ?? 'No email address yet'}</dd>
              </div>
              <div>
                <dt>Subject</dt>
                <dd className="wrap">{draft.subject}</dd>
              </div>
            </dl>
            <div className="rti-letter eth-letter">{draft.body}</div>

            <div className="action-row">
              {notice.email && (
                <button type="button" className="action" onClick={() => copy('address', notice.email ?? '')}>
                  {copied === 'address' ? 'Copied' : 'Copy the address'}
                </button>
              )}
              <button type="button" className="action" onClick={() => copy('subject', draft.subject)}>
                {copied === 'subject' ? 'Copied' : 'Copy the subject'}
              </button>
              <button type="button" className="action" onClick={() => copy('body', draft.body)}>
                {copied === 'body' ? 'Copied' : 'Copy the wording'}
              </button>
              <button
                type="button"
                className="link-like"
                disabled={pending}
                onClick={() => {
                  setSubject(draft.subject);
                  setBody(draft.body);
                  setEditing(true);
                }}
              >
                Edit the wording
              </button>
              {draft.edited && (
                <BusyButton
                  type="button"
                  className="link-like"
                  disabled={pending}
                  busy={busy('reset')}
                  busyLabel={'Writing it again\u2026'}
                  onClick={() => {
                    if (!window.confirm('Throw away your wording and write the notice again from its details?')) return;
                    run('reset', () => send('POST', `/${notice.id}/notice`));
                  }}
                >
                  Start again from the details
                </BusyButton>
              )}
            </div>
            <p className="rti-hint">
              {draft.edited
                ? 'This is your own wording. It is no longer rewritten when the details of the notice change.'
                : 'Written from the details of this notice, and rewritten whenever they change.'}{' '}
              Paste it into a new email in the council mailbox and send it from there.
            </p>

            <form
              className="rti-form"
              onSubmit={(e) => {
                e.preventDefault();
                run('sent', () =>
                  send('POST', `/${notice.id}/sent`, {
                    sentOn,
                    sentBy,
                    despatchNo: despatchNo || null,
                  }),
                );
              }}
            >
              <div className="two">
                <div>
                  <label htmlFor="eth-sent-on">Sent on</label>
                  <input
                    id="eth-sent-on"
                    type="date"
                    value={sentOn}
                    min={notice.found_on}
                    max={todayInIndia()}
                    onChange={(e) => setSentOn(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="eth-sent-by">How it went</label>
                  <select
                    id="eth-sent-by"
                    value={sentBy}
                    onChange={(e) => setSentBy(e.target.value as ServiceMode | '')}
                    required
                  >
                    <option value="">Choose&hellip;</option>
                    {SERVICE_MODES.map((m) => (
                      <option key={m} value={m}>
                        {SERVICE_MODE_LABEL[m]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="two">
                <div>
                  <label htmlFor="eth-despatch">Outward number, if the office gave it one</label>
                  <input
                    id="eth-despatch"
                    type="text"
                    value={despatchNo}
                    onChange={(e) => setDespatchNo(e.target.value)}
                    placeholder="From the dispatch book"
                  />
                </div>
              </div>

              {noAddress && (
                <p className="rti-hint">
                  There is no email address on this notice yet. Add it under &ldquo;Email
                  address&rdquo; above, or choose how else the notice went.
                </p>
              )}
              {error && <p className="rti-error">{error}</p>}

              <div className="action-row">
                <BusyButton
                  type="submit"
                  disabled={pending || noAddress || sentBy === ''}
                  busy={busy('sent')}
                  busyLabel={'Recording\u2026'}
                >
                  I have sent this
                </BusyButton>
              </div>
              <p className="rti-hint">
                After this the notice cannot be changed: the register keeps it as it went.
              </p>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

// ─── Afterwards ──────────────────────────────────────────────────────────────

/**
 * What came back, and how it ended. Both are recorded when they happen and neither is
 * ever asked for: there is no reminder behind this panel.
 */
export function AfterPanel({
  notice,
  replies,
}: {
  notice: EthicsNotice;
  replies: EthicsNoticeFile['replies'];
}) {
  const { pending, busy, error, run } = useNoticeAction();
  const [receivedOn, setReceivedOn] = useState(todayInIndia);
  const [summary, setSummary] = useState('');
  const [outcome, setOutcome] = useState<EthicsOutcome | ''>(notice.outcome ?? '');
  const [outcomeNote, setOutcomeNote] = useState(notice.outcome_note ?? '');
  const [outcomeOn, setOutcomeOn] = useState(notice.outcome_on ?? todayInIndia());

  const needsNote = outcome !== '' && ETHICS_OUTCOMES_NEEDING_NOTE.includes(outcome) && !outcomeNote.trim();
  // "No reply" cannot be how it ended once a reply is on the notice.
  const outcomes = ETHICS_OUTCOMES.filter((o) => !(o === 'no_reply' && replies.length > 0));

  return (
    <section className="panel" id="afterwards">
      <div className="panel-head">
        <h2>Afterwards</h2>
        <span className="n">
          {replies.length === 0 ? 'no reply recorded' : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
        </span>
      </div>
      <div className="panel-body">
        {replies.length > 0 && (
          <ul className="plain">
            {replies.map((r) => (
              <li key={r.id}>
                <strong>{formatDate(r.receivedAt)}</strong>
                {r.fromEmail && <span className="meta wrap">{r.fromEmail}</span>}
                <p className="rti-asked">{r.body}</p>
              </li>
            ))}
          </ul>
        )}

        <form
          className="rti-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              'reply',
              () =>
                send('POST', `/${notice.id}/reply`, {
                  receivedOn,
                  summary,
                  fromEmail: notice.email,
                }),
              () => setSummary(''),
            );
          }}
        >
          <h3 className="eth-step">A reply came</h3>
          <div className="two">
            <div>
              <label htmlFor="eth-reply-on">Received on</label>
              <input
                id="eth-reply-on"
                type="date"
                value={receivedOn}
                min={notice.sent_on ?? undefined}
                max={todayInIndia()}
                onChange={(e) => setReceivedOn(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="eth-reply-summary">What it said</label>
            <textarea
              id="eth-reply-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              style={{ minHeight: 100 }}
              required
            />
            <p className="rti-hint">
              Paste the reply, or say what it said. A reply that came to the council mailbox
              can also be filed here from Inward mail.
            </p>
          </div>
          <div className="action-row">
            <BusyButton
              type="submit"
              disabled={pending || !summary.trim()}
              busy={busy('reply')}
              busyLabel={'Recording\u2026'}
            >
              Record the reply
            </BusyButton>
          </div>
        </form>

        <form
          className="rti-form"
          onSubmit={(e) => {
            e.preventDefault();
            run('outcome', () =>
              send('POST', `/${notice.id}/outcome`, {
                outcome,
                note: outcomeNote || null,
                on: outcomeOn,
              }),
            );
          }}
        >
          <h3 className="eth-step">How it ended</h3>
          <div className="two">
            <div>
              <label htmlFor="eth-outcome">Outcome</label>
              <select
                id="eth-outcome"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as EthicsOutcome | '')}
                required
              >
                <option value="">Not recorded</option>
                {outcomes.map((o) => (
                  <option key={o} value={o}>
                    {ETHICS_OUTCOME_LABEL[o]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="eth-outcome-on">On</label>
              <input
                id="eth-outcome-on"
                type="date"
                value={outcomeOn}
                min={notice.sent_on ?? undefined}
                max={todayInIndia()}
                onChange={(e) => setOutcomeOn(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="eth-outcome-note">Note</label>
            <input
              id="eth-outcome-note"
              type="text"
              value={outcomeNote}
              onChange={(e) => setOutcomeNote(e.target.value)}
            />
            {needsNote && <p className="rti-hint">Say what happened: this outcome needs a note.</p>}
          </div>

          {error && <p className="rti-error">{error}</p>}

          <div className="action-row">
            <BusyButton
              type="submit"
              disabled={pending || outcome === '' || needsNote}
              busy={busy('outcome')}
              busyLabel={'Recording\u2026'}
            >
              {notice.outcome ? 'Change how it ended' : 'Record how it ended'}
            </BusyButton>
          </div>
          <p className="rti-hint">
            Record it when you know. Nothing here sends a reminder, and it can be changed
            later if more comes in.
          </p>
        </form>
      </div>
    </section>
  );
}

// ─── Opened by mistake ───────────────────────────────────────────────────────

export function CancelNotice({ noticeId }: { noticeId: string }) {
  const { pending, busy, error, run } = useNoticeAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (!open) {
    return (
      <div className="action-row">
        <button type="button" className="link-like" onClick={() => setOpen(true)}>
          Cancel this notice
        </button>
      </div>
    );
  }
  return (
    <form
      className="rti-form"
      onSubmit={(e) => {
        e.preventDefault();
        run('cancel', () => send('POST', `/${noticeId}/cancel`, { reason }));
      }}
    >
      <div>
        <label htmlFor="eth-cancel-reason">Why it is being cancelled</label>
        <input
          id="eth-cancel-reason"
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Entered twice, wrong dentist, ..."
          required
        />
        <p className="rti-hint">
          For a notice opened by mistake. It keeps its number and stays in the register,
          marked cancelled, and can be brought back.
        </p>
      </div>
      {error && <p className="rti-error">{error}</p>}
      <div className="action-row">
        <BusyButton
          type="submit"
          className="action action-grave"
          disabled={pending || !reason.trim()}
          busy={busy('cancel')}
          busyLabel={'Cancelling\u2026'}
        >
          Cancel this notice
        </BusyButton>
        <button type="button" className="link-like" disabled={pending} onClick={() => setOpen(false)}>
          Keep it
        </button>
      </div>
    </form>
  );
}

export function RestoreNotice({ noticeId }: { noticeId: string }) {
  const { pending, busy, error, run } = useNoticeAction();
  return (
    <>
      <div className="action-row">
        <BusyButton
          type="button"
          className="action"
          disabled={pending}
          busy={busy('restore')}
          busyLabel={'Bringing it back\u2026'}
          onClick={() => run('restore', () => send('POST', `/${noticeId}/restore`))}
        >
          Bring this notice back
        </BusyButton>
      </div>
      {error && <p className="rti-error">{error}</p>}
    </>
  );
}
