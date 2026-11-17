import type { DateSource } from '@ksdc/contracts';
import { REASON_MAX_LENGTH, REASON_TOO_LONG } from './form-limits';

/**
 * What the case page's "Record what happened" form sends (POST /v1/cases/[id]/events/[event]),
 * built from what the officer filled in.
 *
 * Here, not in the component, so the rules can be tested against the route's own check
 * (case-event-request.test.ts runs the result through caseEventInput). Like form-limits.ts,
 * it must not load @ksdc/core: the form is a browser component.
 */

export interface CaseEventForm {
  event: string;
  /** The step requires a reason (the transition table says so). */
  requiresReason: boolean;
  /** The step takes an optional note (a decision, a resume, a reply). */
  takesNote: boolean;
  /** The step is served on one dentist, so the picked one is sent. */
  needsRespondent: boolean;
  needsClosureReason: boolean;
  reason: string;
  respondentId: string;
  closureReason: string;
  dateSource: DateSource;
  /** "When did this happen?", as the date input gives it (YYYY-MM-DD). */
  happenedOn: string;
  /** A notice's "Date it went out". */
  sentOn: string;
  serviceMode: string;
}

/** `today` is the Council's own day (YYYY-MM-DD), the default the form starts at. */
export function caseEventRequestBody(form: CaseEventForm, today: string): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (form.requiresReason) body.reason = form.reason;
  else if (form.takesNote && form.reason.trim()) body.reason = form.reason.trim();
  // needsRespondent, not scope: ISSUE_RESPONDENT_NOTICE is case-scoped but is still
  // served on one dentist, and this form has always shown a picker for it. Keying on
  // scope meant the picked dentist was collected and then thrown away.
  if (form.needsRespondent) body.caseRespondentId = form.respondentId;
  if (form.needsClosureReason) body.closureReason = form.closureReason;
  body.dateSource = form.dateSource;
  if (form.event === 'ISSUE_RESPONDENT_NOTICE') {
    // The engine moves the notice count only on the officer's word that the notice went
    // out, and when. "Date it went out" is the step's date: no second date is sent, so
    // the notice and its step cannot disagree (the route refuses two that differ).
    body.notice = { serviceMode: form.serviceMode, sentAt: form.sentOn };
  } else if (form.happenedOn !== today || form.dateSource !== 'recorded') {
    // Today, as it happened, is left to the register's clock, which keeps the moment the
    // button was pressed; any other answer sends the day the officer gave. Sending today
    // too would store it at midday (06:00Z), and a hold lifted this afternoon would sort
    // before the hold it lifts, put on this morning at its real moment.
    body.occurredAt = form.happenedOn;
  }
  return body;
}

/**
 * The refusal for a note too long to send, or null. The form says it beside the box before
 * sending, in the route's own words: a browser's maxlength would instead cut a pasted
 * resolution short without a word, and the cut text would print as the committee's own.
 */
export function noteTooLong(body: Record<string, unknown>): string | null {
  return typeof body.reason === 'string' && body.reason.length > REASON_MAX_LENGTH ? REASON_TOO_LONG : null;
}
