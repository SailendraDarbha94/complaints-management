import { DECISION_STAGES, formatDay, type FollowupStage } from '@ksdc/contracts';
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
      if (caseKind === 'ethics_notice') {
        // An ethics notice has no complainant to ask for documents, and its letter to the
        // dentist is a notice, which the case can record only once it is under scrutiny.
        // Pointing at "Request documents" led the officer to a reminder for a complainant
        // the case does not have, and still left the letter unrecordable.
        if (!has('MARK_COMPLETE_ON_ARRIVAL')) return null;
        return (
          `When you have what you need to write to the dentist, press ${button('MARK_COMPLETE_ON_ARRIVAL')} ` +
          'below. That ends this reminder, and the letter to the dentist can then be drafted and recorded.'
        );
      }
      if (has('REQUEST_DOCUMENTS')) {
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
      // Only the recorded reply ends it. Filing their email from Inward mail puts it on the
      // case and ends nothing (mail-intake.service.ts attachToCase): an email on the case
      // may be the complainant's, or another dentist's.
      return has('RECORD_RESPONDENT_REPLY')
        ? `When the dentist replies, press ${button('RECORD_RESPONDENT_REPLY')} below and choose them. ` +
            'That ends this reminder. Adding their email from Inward mail keeps it on the case but does ' +
            'not record the reply.'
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

/**
 * What a reminder is still waiting for, in one line, for the lists that lead to the case:
 * the Dashboard's "Needs attention" and Follow-ups. reminderHint() above is the full
 * instruction, for the case page, where the buttons are.
 *
 * It exists because the card showed only the task's title. The officer had filed the email,
 * saw "Acknowledge and request documents" still there days later, and reasonably took it
 * that filing had not worked. So on a new case the line first says the email IS filed, and
 * then says what is not done yet. Null where the title already says everything, as every
 * RTI title does.
 */
export function waitingLine(item: {
  stage: string;
  caseState: string | null;
  caseKind: string | null;
  caseHasEmail: boolean;
  /** The latest email received on the case since it began waiting at this step, if any. */
  emailSinceWaiting?: string | null;
}): string | null {
  // Filing an email ends no reminder - only the recorded reply or documents do - so a row
  // waiting for one says when an email did come, and which button records it.
  const came = item.emailSinceWaiting ? `An email came on ${formatDay(item.emailSinceWaiting)}. ` : null;
  switch (item.stage) {
    case 'ad_hoc': {
      // As in reminderHint: only the task every new case starts with.
      if (item.caseState !== 'intake_received') return null;
      const next =
        item.caseKind === 'ethics_notice'
          ? 'Next: mark the papers complete, then send the dentist the letter.'
          : 'Next: ask the complainant for documents, or mark them complete if everything came.';
      return item.caseHasEmail ? `Email filed. ${next}` : next;
    }
    case 'await_patient_docs':
      return came
        ? `${came}If the documents came with it, press “Documents received” on the case.`
        : 'Waiting for the complainant’s documents. Clears when you press “Documents received” on the case.';
    case 'await_respondent_explanation':
      return came
        ? `${came}If it is this dentist’s reply, press “Record a reply” on the case.`
        : 'Waiting for the dentist’s reply. Clears when you press “Record a reply” on the case.';
    case 'await_order_despatch':
      return 'Next: send the decision letters, then record that they went.';
    case 'propose_ex_parte':
      return came
        ? `No reply from the dentist is recorded. ${came}If it is their reply, press “Record a reply” on the ` +
            'case; otherwise decide: go ahead without it, or keep waiting.'
        : 'No reply from the dentist is recorded. Decide: go ahead without it, or keep waiting.';
    case 'propose_closure':
      return came
        ? `No reply from the complainant is recorded. ${came}If the documents came, press “Documents ` +
            'received” on the case; otherwise decide: close the case, or keep waiting.'
        : 'No reply from the complainant is recorded. Decide: close the case, or keep waiting.';
    case 'no_next_step':
      return 'Next: open the case and take its next step, or draft a letter.';
    default:
      return null;
  }
}

/** A reminder that is a decision: no Done or Snooze, as on Follow-ups. */
export function isDecisionStage(stage: string): boolean {
  return (DECISION_STAGES as readonly string[]).includes(stage as FollowupStage);
}

/**
 * How a reminder on an RTI file ends, said beside it on the RTI page - the sibling of
 * reminderHint for cases. The Dashboard and Follow-ups lead to the RTI page, which listed
 * its reminders as bare text with nothing to press, so a card could be followed to a page
 * where nothing would deal with it.
 */
export function rtiReminderHint(stage: string, transferred: boolean): string | null {
  switch (stage) {
    case 'rti_reply_due':
      return transferred
        ? 'Ends when the letter telling the applicant of the transfer is recorded as sent, under “The reply”.'
        : 'The legal deadline. It ends when the reply’s dispatch is recorded under “The reply”, or a transfer, or the file is closed.';
    case 'rti_prepare_reply':
      return 'Ends when the decision is recorded on this page, or press Done once the reply is ready.';
    case 'rti_await_fee':
      return 'Ends when you record the payment under “Fee and transfer”.';
    case 'rti_await_third_party':
      return 'Ends when you record what they said under “Third party (s.11)”.';
    case 'ad_hoc':
      return 'Ends when you record the notice under “Third party (s.11)”.';
    default:
      return null;
  }
}
