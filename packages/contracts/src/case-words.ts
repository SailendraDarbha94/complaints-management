import type {
  CaseState,
  ClosureReason,
  CorrespondenceKind,
  DateSource,
  DocumentClass,
  IntakeSource,
  Milestone,
  PartyRole,
  RtiState,
  ServiceMode,
} from './enums.js';

/**
 * The words a case history is written in.
 *
 * One file, for the website's case page, the printed Case history and (later) the phone,
 * because a legal record that calls one thing by two names is telling its reader two
 * things. The stored values are the register's vocabulary and ADR-0001 locks them; what
 * lives here is only how they are said to a dental officer or a committee member.
 *
 * Past tense throughout: these say what happened. The website's buttons (EVENT_LABEL in
 * apps/web/lib/labels.ts) say what the officer is about to do, which is a different
 * sentence about the same event - "Record a reply" on the button, "Dr X replied" here.
 *
 * Here, in contracts, because both apps depend on it and neither may import @ksdc/core into
 * the browser (it brings the database driver). Nothing in this file touches a database.
 */

// ─── Milestones ──────────────────────────────────────────────────────────────

/**
 * Every milestone, in words. Keyed by the contract's own type, so a milestone added to
 * MILESTONES fails the typecheck here instead of printing its key into a record. The phone's
 * copy of this map (apps/mobile/src/lib/cases.ts) has no decision_recorded and prints it as
 * "Decision recorded" by accident; this one says it on purpose.
 */
export const MILESTONE_WORDS: Readonly<Record<Milestone, string>> = {
  received: 'Complaint received',
  acknowledged: 'Acknowledged',
  documents_requested: 'Documents asked for from the complainant',
  documents_complete: 'Documents complete',
  respondent_notice_despatched: 'Notice sent',
  respondent_reply_received: 'Reply received',
  respondent_declared_ex_parte: 'Declared ex parte',
  case_closed: 'Closed',
  case_reopened: 'Reopened',
  expert_referral_despatched: 'Referred to the dental college for an expert opinion',
  expert_report_received: 'Expert opinion received',
  expert_report_shared: 'Expert opinion shared with the parties',
  listed_for_sitting: 'Listed for a sitting of the committee',
  heard: 'Heard by the committee',
  decision_recorded: 'Committee decision recorded',
  order_despatched: 'Order dispatched',
};

/**
 * Milestones one step writes together, said as one line rather than two lines with the
 * same date (case-lifecycle.ts: REQUEST_DOCUMENTS, MARK_COMPLETE_ON_ARRIVAL, DESPATCH_ORDER).
 */
export const COMBINED_MILESTONE_WORDS: ReadonlyArray<{
  milestones: readonly Milestone[];
  words: string;
  /** For an ethics notice, where "documents complete" is not what happened. */
  ethics?: string;
}> = [
  { milestones: ['acknowledged', 'documents_requested'], words: 'Acknowledged; documents asked for from the complainant' },
  {
    milestones: ['acknowledged', 'documents_complete'],
    words: 'Acknowledged; documents complete on arrival',
    ethics: 'Taken up for scrutiny',
  },
  { milestones: ['order_despatched', 'case_closed'], words: 'Order dispatched; case closed' },
];

/** What an ethics notice says where a complaint says "Complaint received". */
export const ETHICS_RECEIVED_WORDS = 'Ethics notice opened by the Council';

// ─── History events that are not milestones ──────────────────────────────────

/**
 * The four history events no button presses. These are also the case page's words for
 * them (EVENT_LABEL in apps/web/lib/labels.ts takes them from here), so the button labels
 * and the history cannot drift apart on them. CANCEL_OPENED_IN_ERROR and
 * RESTORE_CANCELLED_CASE are the keys @ksdc/core writes (CANCEL_EVENT, RESTORE_EVENT);
 * labels.test.ts holds the spellings together.
 */
export const PAST_EVENT_WORDS = {
  LOG_INTAKE: 'Case opened',
  // "respondent", not "dentist": a respondent may be an establishment.
  ALL_RESPONDENTS_RESOLVED: 'Every respondent replied or was dealt with',
  CANCEL_OPENED_IN_ERROR: 'Cancelled - opened in error',
  RESTORE_CANCELLED_CASE: 'Restored after cancellation',
} as const;

/** The cascade line, said with what it means for the case. */
export const READY_FOR_COMMITTEE_WORDS = `${PAST_EVENT_WORDS.ALL_RESPONDENTS_RESOLVED} - ready for the committee`;

export const HOLD_WORDS = 'Put on hold';

/** "Hold lifted after 41 days". Without a matching hold, just "Hold lifted". */
export function holdLiftedWords(days: number | null): string {
  if (days === null) return 'Hold lifted';
  return `Hold lifted after ${days} day${days === 1 ? '' : 's'}`;
}

// ─── The register's other vocabularies ───────────────────────────────────────

/**
 * Each of these is also what the website shows (labels.ts re-exports them), so the case
 * page and its printed history say the same word for the same thing.
 */
export const STATE_WORDS: Readonly<Record<CaseState, string>> = {
  intake_received: 'Received',
  awaiting_complainant_documents: 'Awaiting documents',
  under_scrutiny: 'Under scrutiny',
  awaiting_respondent_reply: 'Awaiting the dentist',
  ready_for_committee: 'Ready for the committee',
  awaiting_expert_report: 'Awaiting GDCRI',
  awaiting_order_despatch: 'Order to dispatch',
  closed: 'Closed',
};

export const PARTY_ROLE_WORDS: Readonly<Record<PartyRole, string>> = {
  complainant: 'Complainant',
  patient: 'Patient',
  respondent_dentist: 'Respondent',
  respondent_establishment: 'Establishment',
  informant: 'Informant',
  witness: 'Witness',
  legal_representative: 'Legal representative',
};

export const LETTER_WORDS: Readonly<Record<CorrespondenceKind, string>> = {
  ack_complaint: 'Acknowledgement',
  request_docs: 'Request for documents',
  request_docs_reminder: 'Reminder for documents',
  respondent_explanation_sought: 'Explanation sought',
  respondent_reminder: 'Reminder to dentist',
  respondent_final_notice: 'Final notice',
  summons_complainant: 'Hearing notice to complainant',
  summons_respondent: 'Hearing notice to dentist',
  member_intimation: 'Member intimation',
  expert_referral_letter: 'GDCRI referral',
  expert_referral_copy_to_patient: 'GDCRI referral - copy to patient',
  expert_report_share: 'Report shared',
  order_to_respondent: 'Order to dentist',
  order_to_complainant: 'Order to complainant',
  closure_intimation: 'Closure intimation',
  ethics_explanation: 'Ethics - explanation sought',
  ethics_cease_desist: 'Ethics - cease and desist',
  reply_to_referring_authority: 'Reply to referring authority',
  rti_reply_cover: 'RTI reply',
  inbound: 'Received',
  other: 'Other',
};

export const SERVICE_MODE_WORDS: Readonly<Record<ServiceMode, string>> = {
  email: 'Email',
  registered_post_ad: 'Registered post with acknowledgement due',
  speed_post: 'Speed post',
  courier: 'Courier',
  hand_delivery: 'By hand',
  whatsapp: 'WhatsApp',
};

/** "by speed post", for the middle of a sentence. */
export const SERVICE_MODE_SENT_WORDS: Readonly<Record<ServiceMode, string>> = {
  email: 'by email',
  registered_post_ad: 'by registered post with acknowledgement due',
  speed_post: 'by speed post',
  courier: 'by courier',
  hand_delivery: 'by hand',
  whatsapp: 'by WhatsApp',
};

export const CLOSURE_REASON_WORDS: Readonly<Record<ClosureReason, string>> = {
  complainant_unresponsive: 'Complainant unresponsive',
  amicable_settlement: 'Settled between the parties',
  decided_by_committee: 'Decided by the committee',
  withdrawn: 'Withdrawn',
  no_jurisdiction: 'Outside our jurisdiction',
  duplicate: 'Duplicate',
  court_seized: 'Before a court',
  notice_complied_with: 'Notice complied with',
  time_barred: 'Time barred',
};

export const DOCUMENT_CLASS_WORDS: Readonly<Record<DocumentClass, string>> = {
  complaint_material: "Complainant's material",
  respondent_explanation: "Dentist's explanation",
  expert_report: 'GDCRI expert report',
  committee_record: 'Committee record',
  outbound_letter: 'Outgoing letter',
  service_proof: 'Proof of service',
  legacy_register_extract: 'Page from the register',
  violation_evidence: 'Evidence of the violation',
  other: 'Other',
};

/** How the complaint reached the Council, for "received {by email} on …". Null: not said. */
export const INTAKE_CHANNEL_WORDS: Readonly<Record<IntakeSource, string | null>> = {
  direct_email: 'by email',
  support_forward: 'by email',
  dci_ndc_forward: null,
  police_forward: null,
  post: 'by post',
  walk_in: 'by hand',
  suo_motu: null,
  other: null,
};

export const INTAKE_SOURCE_WORDS: Readonly<Record<IntakeSource, string>> = {
  direct_email: 'Email to the Council',
  support_forward: 'Forwarded from the support mailbox',
  dci_ndc_forward: 'Forwarded by the DCI or NDC',
  police_forward: 'Forwarded by the police',
  post: 'By post',
  walk_in: 'In person',
  suo_motu: 'Taken up by the Council itself',
  other: 'Other',
};

/**
 * Where an RTI application stands. Keyed by the contract's own type, so a new state fails
 * the typecheck here rather than printing its key; the website's RTI_STATE_LABEL is this map.
 */
export const RTI_STATE_WORDS: Readonly<Record<RtiState, string>> = {
  received: 'Clock running',
  fee_awaited: 'Awaiting the fee',
  third_party_consultation: 'Third party consulted',
  transferred: 'Transferred out',
  replied: 'Replied',
  closed: 'Closed',
};

/** Papers whose kind the officer has not confirmed: until step 5, everything filed from email. */
export const UNCONFIRMED_EMAIL_PAPER_WORDS = 'Received by email - type not confirmed';

export function withCopyOfWords(kind: CorrespondenceKind | null): string {
  return kind ? `With the copy of the Council's letter (${LETTER_WORDS[kind]})` : "With the copy of a Council letter";
}

/** A confidential informant on the committee copy. Never their name (build plan §6). */
export const CONFIDENTIAL_INFORMANT_WORDS = 'Informant (confidential)';

export const NO_PROOF_OF_SERVICE_WORDS = 'proof of service: none recorded in this system';
export const PROOF_OF_SERVICE_ON_FILE_WORDS = 'proof of service on file';

// ─── Dates ───────────────────────────────────────────────────────────────────

/**
 * The mark beside a date that was not recorded as it happened. A reconstructed date must
 * never read as a recorded fact - not on screen, not in a printout, not in an RTI reply.
 * Two marks, not one: "from the book" and "my estimate" are different claims.
 */
export const DATE_MARK: Readonly<Record<DateSource, '' | '†' | '‡'>> = {
  recorded: '',
  from_physical_register: '†',
  estimated_by_officer: '‡',
};

export const DATE_MARK_NOTES = {
  '†': '† The date is taken from the physical register, not recorded as it happened.',
  '‡': '‡ The date is the officer\'s estimate, not recorded as it happened.',
} as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "3 Mar 2026" for a council-local day (YYYY-MM-DD). Spelled out rather than left to Intl,
 * whose month abbreviations differ between Node and browser versions ("Sep" or "Sept"):
 * a printed history must read the same on every machine that prints it.
 */
export function formatDay(day: string | null | undefined): string {
  if (!day) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return day;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** Whole days from one council-local day to another. */
export function daysBetweenDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Months between two days, for the gap markers. The rule the phone already uses
 * (apps/mobile/src/lib/cases.ts gapMonths): 60 days or more is a gap, counted in months of
 * thirty days, rounded. Under 60 days is not a gap and returns 0.
 */
export function gapMonths(fromDay: string, toDay: string): number {
  const days = daysBetweenDays(fromDay, toDay);
  return days >= 60 ? Math.round(days / 30) : 0;
}

export const GAP_MIN_DAYS = 60;

/** "· 4 months with nothing recorded ·" */
export function silenceWords(months: number): string {
  return `${months} month${months === 1 ? '' : 's'} with nothing recorded`;
}

/** "· on hold 3 months ·", or days when it is under a month. */
export function heldWords(days: number): string {
  const months = Math.round(days / 30);
  return months >= 1 ? `on hold ${months} month${months === 1 ? '' : 's'}` : `on hold ${days} day${days === 1 ? '' : 's'}`;
}

// ─── Respondents ─────────────────────────────────────────────────────────────

/** "Dr K. N. Prasad", or "Smile Dental Clinic (establishment)". */
export function respondentName(name: string, isEstablishment: boolean): string {
  return isEstablishment ? `${name} (establishment)` : name;
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function numberWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/**
 * A respondent's position as a sentence, not a badge - what is said aloud in the room.
 * Adapted from the phone's respondentPosition (apps/mobile/src/lib/cases.ts), with the
 * register's rule that silence is "no reply logged", never "did not respond": the officer
 * logs replies by hand, so the software cannot tell silence from an unlogged reply.
 */
export function respondentPositionWords(r: {
  noticeCount: number;
  firstReplyDay: string | null;
  exParteDay: string | null;
  droppedDay: string | null;
  lastNoticeDay: string | null;
}): string {
  if (r.droppedDay) return `Dropped from the case on ${formatDay(r.droppedDay)}.`;
  if (r.exParteDay) return `Declared ex parte on ${formatDay(r.exParteDay)}.`;
  if (r.firstReplyDay) return `Replied on ${formatDay(r.firstReplyDay)}.`;
  if (r.noticeCount === 0) return 'No notice has been sent yet.';
  const n = r.noticeCount === 1 ? 'one notice' : `${numberWord(r.noticeCount)} notices`;
  return `No reply logged after ${n}${r.lastNoticeDay ? `, the last on ${formatDay(r.lastNoticeDay)}` : ''}.`;
}

// ─── Reminders ───────────────────────────────────────────────────────────────

/** How a reminder ended, for the office copy. */
export function reminderOutcomeWords(outcome: {
  status: string;
  day: string | null;
  note: string | null;
  stoppedByCancellation: boolean;
  /** Stopped because the case was closed: superseded, with the closure's note and date. */
  stoppedByClosure: boolean;
  proposalRaised: boolean;
}): string {
  const on = outcome.day ? ` on ${formatDay(outcome.day)}` : '';
  switch (outcome.status) {
    case 'satisfied':
      return `done${on}${outcome.note ? `: ${outcome.note}` : ''}`;
    case 'cancelled':
      return outcome.stoppedByCancellation
        ? `stopped${on} when the case was cancelled`
        : `dismissed${on}${outcome.note ? `: ${outcome.note}` : ''}`;
    // A superseded row carries a date only when closing the case stopped it; the other
    // supersede writes, and every escalation, set the status only.
    case 'superseded':
      return outcome.stoppedByClosure
        ? `stopped${on} because the case was closed`
        : 'no longer needed once the case moved on';
    case 'escalated':
      return outcome.proposalRaised ? 'proposal raised for the officer' : 'chased again';
    case 'snoozed':
      return 'still open (snoozed)';
    default:
      return 'still open';
  }
}

// ─── Standing notes ──────────────────────────────────────────────────────────

/**
 * What every copy says about the limits of what it shows, until the steps that close each
 * gap exist (docs/case-history-plan.md §2.7). Plain, and not a disclaimer to skim past:
 * each is a thing a reader would otherwise get wrong.
 */
export const STANDING_NOTES = {
  // A typed date is the day the officer gave, which can be weeks before it was entered; so
  // "unmarked" cannot simply mean "the day it was entered". Since the form began asking
  // "When did this happen?", every step carries the day the officer gave; steps recorded
  // before that carry the day the button was pressed, and the note must say both.
  unmarked:
    'Unmarked dates are as recorded in this system: for a notice or letter, the day the ' +
    'officer gave as the day it went out; for an email, the date it bears; for any other ' +
    'step, the day the officer gave as the day it happened, or, for a step recorded before ' +
    'this system asked, the day it was entered.',
  /** Office copy only: the committee copy does not show the day an entry was made. */
  enteredLater: 'Where an entry was made on a later day, that day is shown beside it.',
  entryDays: 'Dates of papers, and of naming a respondent, are the day they were entered in this system.',
  calls: 'Telephone calls appear only where they were noted on a reminder.',
  proof: 'Proof of service is not yet linked to notices in this system.',
  emailPapers:
    'Papers that came by email are shown as "type not confirmed": their kind has not been ' +
    "checked, and a dentist's explanation sent by email is among them.",
  decisionWording: 'The committee\'s decision wording was not recorded with the decision step.',
  notReproduced:
    "The dentist's explanation and the expert report are listed here, not reproduced. Read " +
    'them in full.',
  registerLegal: 'The physical register remains the legal record. This is a copy taken from it.',
} as const;

export function registerRetiredNote(day: string): string {
  return `The physical register was retired on ${formatDay(day)}. This system is the record.`;
}

/** The register's own words for a cancelled number (register.service.ts csv). */
export const CANCELLED_CASE_NOTE =
  'This case number was cancelled as opened in error - a duplicate, a message that was not a ' +
  'complaint, or a test entry. It keeps its number so the numbering has no gap. Nothing was ' +
  'deleted. Mail filed on it went back to Inward mail, and mail later filed on another case ' +
  'no longer appears here.';
