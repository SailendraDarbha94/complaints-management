'use client';

import { useState } from 'react';
import {
  DATE_SOURCES,
  SERVICE_MODES,
  respondentCanTake,
  type CaseEvent,
  type DateSource,
  type NoticeState,
} from '@ksdc/contracts';
import { BusyButton } from '@/app/components/busy-button';
import { useAction } from '@/app/components/use-action';
import { caseEventRequestBody, noteTooLong } from '@/lib/case-event-request';
import { REASON_MAX_LENGTH } from '@/lib/form-limits';
import { DATE_SOURCE_LABEL, SERVICE_MODE_LABEL, dayInputValue } from '@/lib/labels';

/**
 * What the officer can do to this case, right now.
 *
 * The buttons come from the API's `availableEvents`, which the lifecycle service derives
 * from the transition table. Nothing here decides what is allowed — if this screen
 * re-implemented the guards they would drift, and a button that looks available but is
 * refused is worse than no button.
 */

interface EventOption {
  event: string;
  label: string;
  scope: 'case' | 'respondent' | 'hold';
  requiresReason: boolean;
  description: string;
}

interface RespondentOption {
  id: string;
  name: string;
  /** Where this dentist stands: which of their steps can be recorded depends on it. */
  noticeState: string;
}

/**
 * The dentists a step can be recorded against (respondentCanTake, the rule the service
 * applies too). Every dentist used to be listed, the first already chosen, so a reply was
 * easily recorded against the dentist who had replied last week.
 */
export function dentistsFor(event: string, respondents: readonly RespondentOption[]): RespondentOption[] {
  return respondents.filter((r) => respondentCanTake(event as CaseEvent, r.noticeState as NoticeState));
}

/** What to say when no dentist on the case can take the step. */
const NOBODY_FOR: Record<string, string> = {
  ISSUE_RESPONDENT_NOTICE:
    'Every dentist on this case has been dropped or declared ex parte, so there is nobody to send a notice to.',
  RECORD_RESPONDENT_REPLY: 'No dentist on this case is waiting to reply: every reply is recorded, or they are no longer respondents.',
  DECLARE_RESPONDENT_EX_PARTE: 'No dentist on this case is waiting for a reply, so nobody can be declared ex parte.',
  DROP_RESPONDENT: 'Every dentist on this case has already been dropped.',
};

const CLOSURE_REASONS = [
  ['withdrawn', 'Withdrawn by the complainant'],
  ['complainant_unresponsive', 'Complainant unresponsive'],
  ['amicable_settlement', 'Settled between the parties'],
  ['no_jurisdiction', 'Outside our jurisdiction'],
  ['duplicate', 'Duplicate of another case'],
  ['court_seized', 'Before a court'],
  ['notice_complied_with', 'Notice complied with'],
] as const;

/** These close the case, so the register needs a reason recorded against them. */
const NEEDS_CLOSURE_REASON = new Set(['CLOSE']);

/**
 * Steps that need no reason but are the better for a few words, and where they print.
 * Before this the form sent text only for a step that required it, so the committee's
 * decision was recorded with none of its wording, though the register had always had
 * room for it. Where the words print is said beside the box, because a note on a reply
 * reaches the committee copy and a note on lifting a hold does not.
 */
const OPTIONAL_NOTE: Record<string, { label: string; placeholder: string; where: string }> = {
  RECORD_DECISION: {
    label: "The committee's decision, in its own words (if you have them)",
    placeholder: 'As the resolution reads.',
    where: 'Printed with the decision on the case history, the committee copy included.',
  },
  RESUME: {
    label: 'Why the hold is lifted (if you want to say)',
    placeholder: 'For example: the court has disposed of the matter.',
    where: 'Printed on the office copy of the case history only.',
  },
  RECORD_RESPONDENT_REPLY: {
    label: 'A note on the reply (if you want one)',
    placeholder: 'For example: came by registered post; the original is on the file.',
    where: 'Printed with the reply on the case history, the committee copy included.',
  },
};

export function CaseActions({
  caseId,
  apiUrl,
  events,
  respondents,
}: {
  caseId: string;
  apiUrl: string;
  events: EventOption[];
  respondents: RespondentOption[];
}) {
  const [open, setOpen] = useState<EventOption | null>(null);
  const [reason, setReason] = useState('');
  const [closureReason, setClosureReason] = useState<string>('withdrawn');
  // Chosen when the form opens: the one dentist who can take the step, or nobody - so with
  // two or more the officer picks, rather than the first name standing in for a choice.
  const [respondentId, setRespondentId] = useState<string>('');
  // When the step happened, and how the officer knows. Today is the usual answer, so it is
  // the default; it is asked because a step typed in from the paper register, or a week
  // late, would otherwise carry the day the button was pressed, and the case history
  // would print that as the day it happened.
  const [happenedOn, setHappenedOn] = useState<string>(() => dayInputValue(null));
  const [dateSource, setDateSource] = useState<DateSource>('recorded');
  // For a notice sent outside the software: when it went and how. Today, in the Council's
  // own calendar, is the usual answer; it is asked rather than assumed because the date is
  // what the dentist's reply deadline runs from.
  const [sentOn, setSentOn] = useState<string>(() => dayInputValue(null));
  // No default. Proof of service, not the count, is what an ex parte finding rests on if
  // it is challenged, so the mode is the officer's answer rather than a guess left in place.
  const [serviceMode, setServiceMode] = useState<string>('');
  // Pending until the refreshed case - new state, new buttons - is on screen. Ending at
  // the response left "Record: Close the case" pressable over the old page.
  const action = useAction();

  if (events.length === 0) return null;

  function start(option: EventOption) {
    setOpen(option);
    setReason('');
    action.setError(null);
    const candidates = dentistsFor(option.event, respondents);
    setRespondentId(candidates.length === 1 ? candidates[0]!.id : '');
    setHappenedOn(dayInputValue(null));
    setDateSource('recorded');
    setSentOn(dayInputValue(null));
    setServiceMode('');
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!open) return;

    const event = open.event;
    const body = caseEventRequestBody(
      {
        event,
        requiresReason: open.requiresReason,
        takesNote: Boolean(OPTIONAL_NOTE[event]),
        needsRespondent,
        needsClosureReason: NEEDS_CLOSURE_REASON.has(event),
        reason,
        respondentId,
        closureReason,
        dateSource,
        happenedOn,
        sentOn,
        serviceMode,
      },
      dayInputValue(null),
    );
    // Said here, beside the form, rather than cut short by the box: see noteTooLong.
    const tooLong = noteTooLong(body);
    if (tooLong) {
      action.setError(tooLong);
      return;
    }

    action.run(
      async () => {
        const res = await fetch(`${apiUrl}/v1/cases/${caseId}/events/${event}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message ?? 'That did not work. Try again.');
        }
      },
      (_result, router) => {
        setOpen(null);
        router.refresh();
      },
    );
  }

  const needsRespondent = open?.scope === 'respondent' || open?.event === 'ISSUE_RESPONDENT_NOTICE';
  const candidates = open && needsRespondent ? dentistsFor(open.event, respondents) : [];
  const optionalNote = open && !open.requiresReason ? OPTIONAL_NOTE[open.event] : undefined;

  // No maxlength on the boxes: a browser cuts pasted text at it without a word, and the cut
  // text is what would print. The count is shown instead, and submit() refuses a longer
  // text out loud (the route refuses it too).
  const characterCount = (
    <p className={reason.length > REASON_MAX_LENGTH ? 'form-error' : 'form-note'}>
      {reason.length.toLocaleString('en-IN')} of {REASON_MAX_LENGTH.toLocaleString('en-IN')} characters
    </p>
  );

  const howDoYouKnow = (
    <label>
      How do you know?
      <select
        value={dateSource}
        disabled={action.pending}
        onChange={(ev) => setDateSource(ev.target.value as DateSource)}
      >
        {DATE_SOURCES.map((source) => (
          <option key={source} value={source}>
            {DATE_SOURCE_LABEL[source]}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Record what happened</h2>
      </div>
      <div className="panel-body">
        <div className="action-row">
          {events.map((e) => (
            <button
              key={e.event}
              type="button"
              className={`action ${e.event.startsWith('CLOSE') || e.event === 'REOPEN' ? 'action-grave' : ''}`}
              title={e.description}
              // Opening another event mid-record would swap the form out from under the
              // request, and the refresh would then close the one the officer just opened.
              disabled={action.pending}
              onClick={() => start(e)}
            >
              {e.label}
            </button>
          ))}
        </div>

        {open && (
          <form className="action-form" onSubmit={submit}>
            <p className="action-why">{open.description}</p>

            {needsRespondent &&
              (respondents.length === 0 ? (
                <p className="form-error">
                  No respondent has been named on this case yet, so there is nobody to
                  send a notice to.
                </p>
              ) : candidates.length === 0 ? (
                <p className="form-error">{NOBODY_FOR[open.event] ?? 'No dentist on this case can take this step.'}</p>
              ) : (
                <label>
                  Which dentist
                  <select
                    value={respondentId}
                    required
                    onChange={(ev) => setRespondentId(ev.target.value)}
                    // The body was built at the click. Another dentist picked, or a reason
                    // corrected, while it is in flight would be dropped, and the form would
                    // then close as though the edit had been recorded. So the fields freeze
                    // with the buttons.
                    disabled={action.pending}
                  >
                    {candidates.length > 1 && (
                      <option value="" disabled>
                        Choose the dentist
                      </option>
                    )}
                    {candidates.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}

            {NEEDS_CLOSURE_REASON.has(open.event) && (
              <label>
                Closure reason
                <select
                  value={closureReason}
                  onChange={(ev) => setClosureReason(ev.target.value)}
                  disabled={action.pending}
                >
                  {CLOSURE_REASONS.map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {open.requiresReason && (
              <label>
                Reason — this becomes part of the record
                <textarea
                  value={reason}
                  onChange={(ev) => setReason(ev.target.value)}
                  rows={3}
                  required
                  autoFocus
                  disabled={action.pending}
                  placeholder="What happened, in the words you would use in the register."
                />
              </label>
            )}
            {open.requiresReason && characterCount}

            {optionalNote && (
              <>
                <label>
                  {optionalNote.label}
                  <textarea
                    value={reason}
                    onChange={(ev) => setReason(ev.target.value)}
                    rows={3}
                    disabled={action.pending}
                    placeholder={optionalNote.placeholder}
                  />
                </label>
                {characterCount}
                <p className="form-note">{optionalNote.where}</p>
              </>
            )}

            {open.event === 'ISSUE_RESPONDENT_NOTICE' ? (
              <>
                <label>
                  Date it went out
                  <input
                    type="date"
                    value={sentOn}
                    // Today in the Council's calendar, read when the form renders: a notice
                    // cannot have gone out on a day that has not come yet.
                    max={dayInputValue(null)}
                    required
                    disabled={action.pending}
                    onChange={(ev) => setSentOn(ev.target.value)}
                  />
                </label>

                {howDoYouKnow}

                <label>
                  How it was sent
                  <select
                    value={serviceMode}
                    required
                    disabled={action.pending}
                    onChange={(ev) => setServiceMode(ev.target.value)}
                  >
                    <option value="" disabled>
                      Choose how it went
                    </option>
                    {SERVICE_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {SERVICE_MODE_LABEL[mode]}
                      </option>
                    ))}
                  </select>
                </label>

                <p className="form-note">
                  This button is for a notice you sent outside this software - typed and
                  posted by hand, or emailed from somewhere else. It records the notice as
                  dispatched on that date and moves that dentist&rsquo;s notice count. If you
                  have not sent one yet, use &ldquo;Draft a letter&rdquo; under Letters
                  instead: draft it there, send it, and confirm it from there.
                </p>
              </>
            ) : (
              <>
                <label>
                  When did this happen?
                  <input
                    type="date"
                    value={happenedOn}
                    // Today in the Council's calendar: nothing can be recorded as having
                    // happened on a day that has not come yet.
                    max={dayInputValue(null)}
                    required
                    disabled={action.pending}
                    onChange={(ev) => setHappenedOn(ev.target.value)}
                  />
                </label>

                {howDoYouKnow}
              </>
            )}

            {dateSource !== 'recorded' && (
              <p className="form-note">
                The case history marks this date{' '}
                {dateSource === 'from_physical_register'
                  ? '† (taken from the paper register)'
                  : '‡ (your estimate)'}
                , so nobody reading it later takes it for a date recorded on the day.
              </p>
            )}

            {action.error && <p className="form-error">{action.error}</p>}

            <div className="action-buttons">
              <BusyButton
                type="submit"
                busy={action.pending}
                busyLabel="Recording…"
                disabled={needsRespondent && (candidates.length === 0 || !respondentId)}
              >
                {`Record: ${open.label}`}
              </BusyButton>
              <button
                type="button"
                className="link-button"
                disabled={action.pending}
                onClick={() => setOpen(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
