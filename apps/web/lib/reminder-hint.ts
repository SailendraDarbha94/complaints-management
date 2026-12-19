import { DECISION_STAGES, type FollowupStage } from '@ksdc/contracts';
import { EVENT_LABEL, LETTER_LABEL } from './labels';

/**
 * How a reminder on a case normally ends, said beside it on the case page.
 *
 * The Dashboard and Follow-ups send the officer to the case, and the case page used to list
 * its reminders as bare text: "Acknowledge and request documents, due 26 Sept" with nothing
 * to press and nothing saying which of the buttons further down would do it. So the officer
 * pressed the nearest thing that looked like acknowledging - the link to the original email
 * - and nothing changed. Each line here names the real button, in its real words, and only
 * when that button is on the page (`available`: the case's own availableEvents), so the
 * page never points at something that is not there.
 *
 * Done, Snooze and Drop sit under every reminder as they do on Follow-ups; this says what
 * the proper step is, because Done alone ends the reminder without moving the case.
 */
export function reminderHint(
  stage: string,
  caseState: string,
  available: ReadonlySet<string>,
  /** An ethics notice's composer offers only ethics letters (compose/page.tsx). */
  caseKind?: string | null,
): string | null {
  const button = (event: string) => `“${EVENT_LABEL[event] ?? event}”`;
  const has = (event: string) => available.has(event);

  switch (stage) {
    case 'ad_hoc': {
      // The task every case opened from an email starts with (case-intake.service.ts). On a
      // case that has moved on it is the officer's own task, with nothing to point at.
      if (caseState !== 'intake_received') return null;
      const parts: string[] = [];
      if (has('REQUEST_DOCUMENTS') && caseKind === 'ethics_notice') {
        parts.push(`Once the request has gone, press ${button('REQUEST_DOCUMENTS')} below.`);
      } else if (has('REQUEST_DOCUMENTS')) {
        parts.push(
          `Draft a letter below, choose “${LETTER_LABEL.request_docs ?? 'Request for documents'}”, ` +
            `and press “I have sent this” once it has gone - or press ${button('REQUEST_DOCUMENTS')} ` +
            'below if it went another way.',
        );
      }
      if (has('MARK_COMPLETE_ON_ARRIVAL')) {
        parts.push(`If the complaint came with everything, press ${button('MARK_COMPLETE_ON_ARRIVAL')} below.`);
      }
      if (parts.length === 0) return null;
      return `${parts.join(' ')} ${parts.length > 1 ? 'Either ends' : 'That ends'} this reminder.`;
    }
    case 'await_patient_docs':
      return has('DOCUMENTS_RECEIVED')
        ? `When the documents arrive, press ${button('DOCUMENTS_RECEIVED')} below. That ends this reminder.`
        : null;
    case 'await_respondent_explanation':
      // Filing a reply from the tray ends it too (ANSWERED_BY_A_REPLY in mail-intake.service.ts).
      return has('RECORD_RESPONDENT_REPLY')
        ? 'When the dentist replies, add their email to this case from Inward mail, or press ' +
            `${button('RECORD_RESPONDENT_REPLY')} below. Either ends this reminder.`
        : null;
    case 'await_order_despatch':
      return has('DESPATCH_ORDER')
        ? `Once the decision letters have gone, press ${button('DESPATCH_ORDER')} below. That ends this reminder.`
        : null;
    case 'propose_ex_parte':
      return has('DECLARE_RESPONDENT_EX_PARTE')
        ? `Your decision: press ${button('DECLARE_RESPONDENT_EX_PARTE')} below, or Drop this ` +
            'reminder with your reason to keep waiting.'
        : null;
    case 'propose_closure':
      return has('MARK_COMPLAINANT_UNRESPONSIVE')
        ? `Your decision: press ${button('MARK_COMPLAINANT_UNRESPONSIVE')} below, or Drop this ` +
            'reminder with your reason to keep waiting.'
        : null;
    case 'no_next_step':
      return 'Take the next step below, or draft a letter. This note clears itself once something is scheduled.';
    default:
      return null;
  }
}

/** A reminder that is a decision: no Done or Snooze, as on Follow-ups. */
export function isDecisionStage(stage: string): boolean {
  return (DECISION_STAGES as readonly string[]).includes(stage as FollowupStage);
}
