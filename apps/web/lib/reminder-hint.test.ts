import { describe, expect, it } from 'vitest';
import { DECISION_STAGES } from '@ksdc/contracts';
import { isDecisionStage, reminderHint, rtiReminderHint, waitingLine } from './reminder-hint';

/**
 * What the case page says beside a reminder about how it ends. The officer pressed the link
 * to the original email to "acknowledge" a complaint because nothing on the page said what
 * would; these pin that each line names a real button, in its real words, and only when
 * that button is on the page.
 */

const events = (...names: string[]) => new Set(names);

describe('reminderHint', () => {
  it('tells how to acknowledge and request documents, naming the letter and both buttons', () => {
    const hint = reminderHint(
      'ad_hoc',
      'intake_received',
      events('REQUEST_DOCUMENTS', 'MARK_COMPLETE_ON_ARRIVAL', 'CLOSE'),
      'patient_complaint',
    );
    expect(hint).toBe(
      'Draft a letter below, choose “Request for documents”, and press “I have sent this” once ' +
        'it has gone - or press “Request documents” below if it went another way. If the ' +
        'complaint came with everything, press “Mark documents complete” below. Either ends this reminder.',
    );
  });

  it('names only the buttons the case offers', () => {
    expect(reminderHint('ad_hoc', 'intake_received', events('REQUEST_DOCUMENTS'), 'patient_complaint')).toMatch(
      /That ends this reminder\.$/,
    );
    expect(reminderHint('ad_hoc', 'intake_received', events('MARK_COMPLETE_ON_ARRIVAL'))).toBe(
      'If the complaint came with everything, press “Mark documents complete” below. That ends this reminder.',
    );
    expect(reminderHint('ad_hoc', 'intake_received', events('CLOSE'))).toBeNull();
    expect(reminderHint('await_patient_docs', 'awaiting_complainant_documents', events())).toBeNull();
    expect(reminderHint('await_respondent_explanation', 'awaiting_respondent_reply', events())).toBeNull();
    expect(reminderHint('await_order_despatch', 'awaiting_order_despatch', events())).toBeNull();
    expect(reminderHint('propose_ex_parte', 'awaiting_respondent_reply', events())).toBeNull();
    expect(reminderHint('propose_closure', 'awaiting_complainant_documents', events())).toBeNull();
  });

  it('leads an ethics notice to "Mark documents complete", after which its letter to the dentist can be recorded', () => {
    // "Request documents" opened a reminder for a complainant an ethics notice does not
    // have, and the letter to the dentist still could not be recorded from there.
    const hint = reminderHint(
      'ad_hoc',
      'intake_received',
      events('REQUEST_DOCUMENTS', 'MARK_COMPLETE_ON_ARRIVAL'),
      'ethics_notice',
    );
    expect(hint).toBe(
      'When you have what you need to write to the dentist, press “Mark documents complete” below. That ' +
        'ends this reminder, and the letter to the dentist can then be drafted and recorded.',
    );
    expect(hint).not.toMatch(/Request documents|Request for documents/);
    expect(reminderHint('ad_hoc', 'intake_received', events('REQUEST_DOCUMENTS'), 'ethics_notice')).toBeNull();
  });

  it('says nothing about an officer task on a case that has moved on', () => {
    expect(reminderHint('ad_hoc', 'under_scrutiny', events('ISSUE_RESPONDENT_NOTICE', 'CLOSE'))).toBeNull();
  });

  it('names the step that ends each kind of reminder', () => {
    expect(reminderHint('await_patient_docs', 'awaiting_complainant_documents', events('DOCUMENTS_RECEIVED'))).toBe(
      'When the documents arrive, press “Documents received” below. That ends this reminder.',
    );
    expect(
      reminderHint('await_respondent_explanation', 'awaiting_respondent_reply', events('RECORD_RESPONDENT_REPLY')),
    ).toBe(
      'When the dentist replies, press “Record a reply” below and choose them. That ends this reminder. ' +
        'Adding their email from Inward mail keeps it on the case but does not record the reply.',
    );
    expect(reminderHint('await_order_despatch', 'awaiting_order_despatch', events('DESPATCH_ORDER'))).toBe(
      'Once the decision letters have gone, press “Dispatch the order” below. That ends this reminder.',
    );
    expect(
      reminderHint('propose_ex_parte', 'awaiting_respondent_reply', events('DECLARE_RESPONDENT_EX_PARTE')),
    ).toBe('Your decision: press “Declare ex parte” below, or Drop this reminder with your reason to keep waiting.');
    expect(
      reminderHint('propose_closure', 'awaiting_complainant_documents', events('MARK_COMPLAINANT_UNRESPONSIVE')),
    ).toBe(
      'Your decision: press “Close - complainant unresponsive” below, or Drop this reminder with your ' +
        'reason to keep waiting.',
    );
    expect(reminderHint('no_next_step', 'under_scrutiny', events('CLOSE'))).toBe(
      'Take the next step below, or draft a letter. This note clears itself once something is scheduled.',
    );
    expect(reminderHint('await_gdc_report', 'awaiting_expert_report', events('RECORD_EXPERT_REPORT'))).toBeNull();
  });
});

describe('waitingLine', () => {
  const line = (over: Partial<Parameters<typeof waitingLine>[0]>) =>
    waitingLine({ stage: 'ad_hoc', caseState: 'intake_received', caseKind: 'patient_complaint', caseHasEmail: true, ...over });

  it('says the email is filed and what is still to do, so filing is not taken for the task', () => {
    expect(line({})).toBe(
      'Email filed. Next: ask the complainant for documents, or mark them complete if everything came.',
    );
  });

  it('does not claim an email on a case that came by post or by hand', () => {
    expect(line({ caseHasEmail: false })).toBe(
      'Next: ask the complainant for documents, or mark them complete if everything came.',
    );
  });

  it('does not speak of a complainant on an ethics notice', () => {
    expect(line({ caseKind: 'ethics_notice' })).toBe(
      'Email filed. Next: mark the papers complete, then send the dentist the letter.',
    );
  });

  it('says when an email came on a case waiting for a reply, and which button records it', () => {
    // Filing an email ends no reminder: a row waiting for a reply says one may have come.
    const came = (stage: string) => line({ stage, caseState: 'under_scrutiny', emailSinceWaiting: '2026-12-18' });
    expect(came('await_respondent_explanation')).toBe(
      'An email came on 18 Dec 2026. If it is this dentist’s reply, press “Record a reply” on the case.',
    );
    expect(came('await_patient_docs')).toBe(
      'An email came on 18 Dec 2026. If the documents came with it, press “Documents received” on the case.',
    );
    expect(came('propose_ex_parte')).toMatch(/^No reply from the dentist is recorded\. An email came on 18 Dec 2026\. If it is their reply, press “Record a reply”/);
    expect(came('propose_closure')).toMatch(/An email came on 18 Dec 2026\. If the documents came, press “Documents received”/);
    // Without one, the plain line.
    expect(line({ stage: 'await_respondent_explanation', caseState: 'under_scrutiny', emailSinceWaiting: null })).toBe(
      'Waiting for the dentist’s reply. Clears when you press “Record a reply” on the case.',
    );
  });

  it('says who is awaited, or what is to be decided, on each kind the case page explains', () => {
    for (const stage of [
      'await_patient_docs',
      'await_respondent_explanation',
      'await_order_despatch',
      'propose_ex_parte',
      'propose_closure',
      'no_next_step',
    ]) {
      expect(line({ stage, caseState: 'under_scrutiny' }), stage).toMatch(/^(Waiting for|Next:|No reply from) /);
    }
  });

  it('stays quiet where the title already says it: an officer task later on, and RTI', () => {
    expect(line({ caseState: 'under_scrutiny' })).toBeNull();
    expect(line({ stage: 'rti_reply_due', caseState: null, caseKind: null })).toBeNull();
  });
});

describe('isDecisionStage', () => {
  it('is the Follow-ups list’s own "Needs a decision" stages, and nothing else', () => {
    expect(DECISION_STAGES).toEqual(['propose_ex_parte', 'propose_closure', 'no_next_step']);
    for (const s of DECISION_STAGES) expect(isDecisionStage(s)).toBe(true);
    for (const s of ['ad_hoc', 'await_patient_docs', 'await_respondent_explanation', 'rti_reply_due']) {
      expect(isDecisionStage(s)).toBe(false);
    }
  });
});

describe('rtiReminderHint', () => {
  it('says how each RTI reminder ends, naming the panel on the RTI page that ends it', () => {
    expect(rtiReminderHint('rti_reply_due', false)).toMatch(/^The legal deadline\. It ends when the reply’s dispatch is recorded/);
    expect(rtiReminderHint('rti_reply_due', true)).toMatch(/letter telling the applicant of the transfer/);
    expect(rtiReminderHint('rti_prepare_reply', false)).toMatch(/decision is recorded/);
    expect(rtiReminderHint('rti_await_fee', false)).toMatch(/“Fee and transfer”/);
    expect(rtiReminderHint('rti_await_third_party', false)).toMatch(/“Third party \(s\.11\)”/);
    expect(rtiReminderHint('ad_hoc', false)).toMatch(/record the notice/);
    expect(rtiReminderHint('await_patient_docs', false)).toBeNull();
  });
});
