'use client';

import { useState } from 'react';
import type { Route } from 'next';
import type { MailSuggestionView } from '@/lib/api';
import { PUBLIC_API_URL } from '@/lib/public-api';
import { SUGGESTION_CONFIDENCE_LABEL } from '@/lib/labels';
import { BusyButton } from '@/app/components/busy-button';
import { PendingLink } from '@/app/components/pending-link';
import { useCardAction } from './card-scope';
import {
  COPY_ACCEPT_EFFECT,
  acceptBlocker,
  allFilesSent,
  attachmentReadName,
  attachmentsReadLine,
  attachmentsReadSummary,
  closedCaseWarning,
  confidenceChipClass,
  joinNames,
  notForACopy,
  suggestedCase,
  suggestionHeadline,
} from './suggestion-text';

/**
 * The assistant's suggestion, on a card in the tray.
 *
 * One line under the snippet, saying what it suggests and how sure it is, with its reasons
 * a click away rather than in the way: the officer scanning twenty cards needs the verdict,
 * and only the doubtful ones need the argument.
 *
 * Accepting goes through the very services the ordinary buttons use, so what it can do is
 * exactly what they can do, and it confirms in the same places. Opening a case spends a
 * number from the legal register, so it confirms - naming the complainant and the dentists,
 * which the card's one line may have cut short. Adding to a case and setting aside are one
 * click, because the button itself names the case, or says it sets the message aside: the
 * ordinary "File it" and "Set aside" are one click too once their single field is filled,
 * and here the suggestion has filled it, in words on the button. The exception is a CLOSED
 * case: filing there cannot be undone from the tray and may mean the case should be
 * reopened, so it confirms, saying so - as the tray's own matcher warns before it does.
 *
 * Rejecting changes nothing but the suggestion: the message stays in the tray, and the
 * officer still decides it. A failure says so quietly and offers nothing to press - there is
 * nothing to accept, and the ordinary buttons beside it still work.
 *
 * Either way, when it opened an attachment, the card says so (WhatItRead): a file's
 * contents went to Anthropic, and a failed reading does not take that back.
 */
export function TraySuggestion({
  messageId,
  suggestion: s,
  isCouncilCopy = false,
}: {
  messageId: string;
  suggestion: MailSuggestionView;
  /** The register itself knows the message is a copy of a letter the Council sent. */
  isCouncilCopy?: boolean;
}) {
  const { busy, busyFor, step, setStep, send, errorFor } = useCardAction();
  const [note, setNote] = useState('');
  const mine = busyFor('suggestion');
  const error = errorFor('suggestion');

  const headline = suggestionHeadline(s);
  if (!headline) return null;

  const failed = s.status === 'failed';
  const chip = confidenceChipClass(s);
  // "Open a case" or "add it as their reply" on a message the register knows is a copy of
  // our letter: not offered (notForACopy). Rejecting still is.
  const notCopyAnswer = notForACopy(s, isCouncilCopy);
  const blocker = notCopyAnswer ?? acceptBlocker(s);
  const review = `/intake/${messageId}` as Route;

  function post(path: '/suggestion/accept' | '/suggestion/reject', body: unknown) {
    send(
      'suggestion',
      async () => {
        const res = await fetch(`${PUBLIC_API_URL}/v1/intake/${messageId}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message ?? 'That did not go through.');
        }
      },
      // The card goes as the refreshed tray arrives: accepted, it has left the tray;
      // rejected, it comes back without the suggestion. Either way, in one render.
      (_result, router) => {
        setStep(null);
        setNote('');
        router.refresh();
      },
    );
  }

  if (failed) {
    return (
      <div className="suggest suggest-quiet">
        <p className="suggest-line">{headline}</p>
        <WhatItRead suggestion={s} />
      </div>
    );
  }

  const nc = s.newComplaint;
  const dentists = nc ? joinNames(nc.respondents.map((r) => r.name)) : '';
  const closed = closedCaseWarning(s);
  // A follow-up's case, or a copy's: both are one click onto an open case, a confirm
  // onto a closed one.
  const onCase = suggestedCase(s);
  const isCopy = s.decision === 'council_letter_copy';

  return (
    <div className="suggest">
      <p className="suggest-line">
        {headline}
        {chip && s.confidence && (
          <span className={chip}>{SUGGESTION_CONFIDENCE_LABEL[s.confidence]}</span>
        )}
      </p>

      {/* 'Not sure' has its reasons in the line itself; repeating them below would be noise. */}
      {s.reasoning && s.decision !== 'unsure' && (
        <details className="suggest-why">
          <summary>Why it thinks so</summary>
          <p>{s.reasoning}</p>
        </details>
      )}
      <WhatItRead suggestion={s} />

      {step === 'accept' && onCase && closed ? (
        <form
          className="row-form"
          onSubmit={(e) => {
            e.preventDefault();
            post('/suggestion/accept', {});
          }}
        >
          <span>
            {closed} <PendingLink href={review}>Pick another case instead</PendingLink>
          </span>
          {error && <span className="rti-error">{error}</span>}
          <div className="action-buttons">
            <BusyButton type="submit" busy={mine} disabled={busy} busyLabel={isCopy ? 'Filing…' : 'Adding…'}>
              {isCopy ? 'File the copy on the closed case' : 'Add it to the closed case'}
            </BusyButton>
            <button type="button" className="link-button" disabled={busy} onClick={() => setStep(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : step === 'accept' && nc ? (
        <form
          className="row-form"
          onSubmit={(e) => {
            e.preventDefault();
            post('/suggestion/accept', {});
          }}
        >
          <span>
            Open a new case for <strong>{nc.complainantName}</strong>
            {nc.complainantEmail && (
              <>
                {' '}
                <span className="mono verbatim">&lt;{nc.complainantEmail}&gt;</span>
              </>
            )}
            {dentists ? (
              <>
                , naming <strong>{dentists}</strong>
              </>
            ) : (
              ', with no dentist named yet'
            )}
            ? It takes the next case number.{' '}
            <PendingLink href={review}>Change something first</PendingLink>
          </span>
          {error && <span className="rti-error">{error}</span>}
          <div className="action-buttons">
            <BusyButton type="submit" busy={mine} disabled={busy} busyLabel="Opening…">
              Open the case
            </BusyButton>
            <button type="button" className="link-button" disabled={busy} onClick={() => setStep(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : step === 'reject' ? (
        <form
          className="row-form"
          onSubmit={(e) => {
            e.preventDefault();
            post('/suggestion/reject', note.trim() ? { note: note.trim() } : {});
          }}
        >
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What was wrong with it? (optional)"
            aria-label="What was wrong with the suggestion (optional)"
          />
          <span className="rti-hint">The message stays here for you to decide.</span>
          {error && <span className="rti-error">{error}</span>}
          <div className="action-buttons">
            <BusyButton type="submit" busy={mine} disabled={busy} busyLabel="Turning down…">
              Reject the suggestion
            </BusyButton>
            <button type="button" className="link-button" disabled={busy} onClick={() => setStep(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="suggest-actions">
            {s.decision === 'new_complaint' && !blocker && (
              <button type="button" className="link-button" disabled={busy} onClick={() => setStep('accept')}>
                Accept
              </button>
            )}
            {(s.decision === 'follow_up' || isCopy) && !blocker && onCase && (
              <BusyButton
                type="button"
                className="link-button"
                busy={mine}
                disabled={busy}
                busyLabel={isCopy ? 'Filing…' : 'Adding…'}
                // A closed case confirms first (see above); an open one is one click.
                // A copy is filed as a copy - never as a reply, and starting no reminder.
                title={isCopy ? COPY_ACCEPT_EFFECT : undefined}
                onClick={() => (closed ? setStep('accept') : post('/suggestion/accept', {}))}
              >
                {isCopy ? 'Accept: file the copy on ' : 'Accept: add to '}
                {onCase.caseNumber}
                {onCase.closed ? ' (closed)' : ''}
              </BusyButton>
            )}
            {s.decision === 'not_a_complaint' && !blocker && (
              <BusyButton
                type="button"
                className="link-button"
                busy={mine}
                disabled={busy}
                busyLabel="Setting aside…"
                onClick={() => post('/suggestion/accept', {})}
              >
                Accept: set aside
              </BusyButton>
            )}
            <PendingLink href={review}>Review</PendingLink>
            <button type="button" className="link-button" disabled={busy} onClick={() => setStep('reject')}>
              Reject
            </button>
          </div>
          {/* Said only where the officer can act on it: a follow-up to a number that is not
              a live case is fixed on the message page, by picking the right case; a new
              complaint with nobody named as complainant, by entering who. */}
          {notCopyAnswer && <p className="suggest-note">{notCopyAnswer}</p>}
          {(s.decision === 'follow_up' || isCopy) && blocker && !notCopyAnswer && (
            <p className="suggest-note">{blocker} Review it to pick the right case.</p>
          )}
          {s.decision === 'new_complaint' && blocker && !notCopyAnswer && (
            <p className="suggest-note">{blocker} Review it to enter the complainant.</p>
          )}
          {error && <p className="rti-error">{error}</p>}
        </>
      )}
    </div>
  );
}

/**
 * "It read 1 attachment", opening to which files and that they went to Anthropic - the names
 * also on hover. Short on the card because what the officer scanning the tray needs is
 * THAT it looked inside a file (this suggestion leans on more than the email); which file,
 * and how much of it, is one click away, in the very sentence the message page uses. Files
 * sent by another reading of the same email (a failed "ask again") are counted here too:
 * the card is the only place the officer would see them.
 */
function WhatItRead({ suggestion: s }: { suggestion: MailSuggestionView }) {
  const summary = attachmentsReadSummary(s);
  const line = attachmentsReadLine(s);
  if (!summary || !line) return null;
  return (
    <details className="suggest-why suggest-read">
      <summary title={joinNames(allFilesSent(s).map(attachmentReadName))}>{summary}</summary>
      <p>{line}</p>
    </details>
  );
}
