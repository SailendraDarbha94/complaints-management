import { cookies } from 'next/headers';
import { errorMessageOf } from './error-message';
import type {
  CaseHistory,
  CommitteeMemberChoice,
  EthicsEmailSource,
  EthicsMedium,
  EthicsOutcome,
  EthicsSource,
  EthicsStatus,
  EthicsViolationCited,
  HistoryCopy,
  IssuedCopySummary,
  OpenedIssuedCopy,
  MailSuggestionConfidence,
  MailSuggestionDecision,
  MailSuggestionStatus,
  ServiceMode,
  TimelineItem,
} from '@ksdc/contracts';

/**
 * The web app is a thin client over the Nest API (build plan D7/§12). It holds no
 * database credentials and does no data access of its own: one place enforces row-level
 * security, and it is not this one.
 *
 * Session tokens live in HttpOnly cookies set by the API. In production both apps sit
 * under ksdc.in, so the browser treats them as same-site; in development both are on
 * localhost, which is same-site too (cookies ignore the port). Server-rendered requests
 * do not carry the browser's cookies automatically, so they are forwarded here.
 */

/**
 * What the SERVER fetches. A server-side fetch cannot use a relative URL, so this one does
 * need an absolute origin - it is this app calling its own route handlers.
 *
 * That hop is now pointless: a server component could import @ksdc/core and call the
 * services directly, saving a round trip through the loopback interface. It is kept for
 * the moment because it holds the diff down; removing it is the obvious next step.
 */
export const API_URL =
  process.env.API_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

/** What the browser talks to directly, for uploads and form posts. */
export { PUBLIC_API_URL } from './public-api';

export type Urgency =
  | 'needs_decision'
  | 'overdue'
  | 'due_today'
  | 'this_week'
  | 'later'
  | 'snoozed';

export interface QueueItem {
  followUpId: string;
  stage: string;
  urgency: Urgency;
  title: string;
  detail: string | null;
  dueOn: string;
  daysOverdue: number;
  snoozedUntil: string | null;
  escalationLevel: number;
  waitingOnKind: string;
  caseFileId: string | null;
  caseNumber: string | null;
  caseSummary: string | null;
  /** Where the case stands, what kind it is, and whether an email is filed on it. */
  caseState: string | null;
  caseKind: string | null;
  caseHasEmail: boolean;
  /** The day of the latest email received on the case since it began waiting at this step. */
  emailSinceWaiting: string | null;
  caseQuietDays: number | null;
  partyName: string | null;
  partyMobile: string | null;
  isStatutory: boolean;
  /** An RTI application, where this row belongs to one instead of to a case. */
  rtiRequestId: string | null;
  rtiNo: string | null;
  rtiDueOn: string | null;
}

export interface QueueGroup {
  key: string;
  label: string;
  count: number;
  overdueCount: number;
  items: QueueItem[];
}

export interface TodayResponse {
  summary: {
    today: string;
    total: number;
    needsDecision: number;
    overdue: number;
    dueToday: number;
    thisWeek: number;
    snoozed: number;
    snoozedOverdue: number;
  };
  byUrgency: QueueGroup[];
  byWaitingOn: QueueGroup[];
  ticker: { lastSuccessAt: string | null; stale: boolean; hoursSince: number | null };
}

/**
 * GET /v1/dashboard: the landing page's numbers (@ksdc/core's dashboard(), plus the
 * reminder job's health, as on Follow-ups). Hand-written to mirror core, like the rest of
 * this file.
 */
export interface DashboardTiles {
  openCases: number;
  onHold: number;
  casesAwaitingReply: number;
  respondentsAwaitingReply: number;
  rtiPending: number;
  rtiDueWithin7: number;
  rtiPastDue: number;
  /** Ethics notices entered and not yet sent. */
  ethicsUnsent: number;
  /** Of those, with no email address to send to. */
  ethicsEmailNeeded: number;
  closedThisYear: number;
  mailWaiting: number;
  mailUnconfirmed: number;
  /** From the Follow-ups queue's own summary. */
  overdue: number;
  dueToday: number;
  needsDecision: number;
  snoozedOverdue: number;
}

export interface Dashboard {
  /** The council's calendar day, 'YYYY-MM-DD'. Never the browser's. */
  today: string;
  /** 1 April of today's financial year. */
  yearStart: string;
  tiles: DashboardTiles;
  /** Every open state, lifecycle order, zeros kept. */
  byStage: Array<{ state: string; label: string; count: number }>;
  /** Exactly 12, 'YYYY-MM', oldest first, ending with the current month. */
  byMonth: Array<{ month: string; count: number }>;
  /** Needs a decision, overdue and due today, in Follow-ups' order; at most 8 items. */
  needsAttention: { total: number; items: QueueItem[] };
  ticker: TodayResponse['ticker'];
}

export interface Session {
  user: { id: string; email: string; name: string };
  council: { councilId: string; role: string };
}

export interface CaseListRow {
  id: string;
  register_sl_no: number;
  case_number: string;
  case_kind: string;
  state: string;
  waiting_on: string;
  on_hold: boolean;
  summary: string;
  intake_source: string;
  days_waiting: number | null;
  closed_at: string | null;
  closure_reason: string | null;
  is_backfilled: boolean;
  complainant_name: string | null;
}

export interface CaseParty {
  role: string;
  full_name: string;
  mobile: string | null;
  email: string | null;
  age_years: number | null;
  sex: string | null;
}

export interface CaseRespondent {
  id: string;
  full_name: string;
  notice_state: string;
  notice_count: number;
  ex_parte_eligible: boolean;
  ex_parte_at: string | null;
  dropped_at: string | null;
  registration_no: string | null;
  clinic_name: string | null;
  /** As typed on this case, else from the dentists' register. */
  mobile: string | null;
  email: string | null;
  address_lines: string[] | null;
  /** The person's own record alone, and the register's alone: what the edit form tells apart. */
  own_mobile: string | null;
  own_email: string | null;
  own_address_lines: string[] | null;
  register_mobile: string | null;
  register_email: string | null;
  register_address_lines: string[] | null;
  /** Other cases, not cancelled, that name the same person: an edit shows on them too. */
  other_cases: number;
  last_notice_at: string | null;
  replied_at: string | null;
}

export interface CaseMilestone {
  milestone: string;
  occurred_at: string;
  date_source: string;
  note: string | null;
}

export interface CaseHistoryEntry {
  event: string;
  from_state: string | null;
  to_state: string;
  reason: string | null;
  occurred_at: string;
  is_system: boolean;
}

export interface CaseLetter {
  id: string;
  kind: string;
  direction: 'in' | 'out';
  subject: string;
  body: string;
  to_name: string | null;
  from_email: string | null;
  sent_at: string | null;
  received_at: string | null;
  despatch_no: string | null;
  despatch_date: string | null;
  created_at: string;
  /**
   * An outgoing letter a copy of which reached the intake mailbox and was filed against it:
   * that message, and when the copy was emailed. Null for every other letter.
   */
  copy_mail_id: string | null;
  copy_emailed_at: string | null;
}

export interface CaseMail {
  id: string;
  subject: string;
  original_subject: string | null;
  original_from: string | null;
  original_from_name: string | null;
  envelope_from: string;
  envelope_from_name: string | null;
  envelope_date: string;
  original_date_text: string | null;
  body: string | null;
  forward_kind: string;
  matched_rung: string | null;
  /**
   * A copy of a letter the Council itself sent, filed against that letter. Never the
   * complaint: the server lists these after the complaint and replies.
   */
  council_copy: boolean;
}

export interface CaseDocument {
  id: string;
  title: string;
  documentClass: string;
  status: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  versionNo: number;
  /** Pages in the file; null when not counted (filed before counting began, or would not open). */
  pageCount: number | null;
  physicalOriginalHeld: boolean;
  physicalReturnedAt: string | null;
  mayBeSummarised: boolean;
}

export interface AvailableEvent {
  event: string;
  to: string;
  scope: 'case' | 'respondent' | 'hold';
  requiresReason: boolean;
  description: string;
}

export interface CaseDetail {
  case: {
    id: string;
    case_number: string;
    case_kind: string;
    state: string;
    waiting_on: string;
    waiting_since: string;
    on_hold: boolean;
    hold_reason: string | null;
    summary: string;
    remarks: string | null;
    intake_source: string;
    external_ref_no: string | null;
    external_authority_name: string | null;
    documents_complete_at: string | null;
    closed_at: string | null;
    closure_reason: string | null;
    is_backfilled: boolean;
    legacy_register_ref: string | null;
    register_sl_no: number;
    fiscal_year: string;
    /**
     * Set when the case was cancelled as opened in error - a duplicate, a message that was
     * not a complaint, a test. Nothing is deleted: the case keeps its number and the state
     * it was in, drops off every working list, and stays in the register marked cancelled.
     * All three are cleared together when it is restored.
     */
    deleted_at: string | null;
    /** Why, in the officer's words. Required whenever deleted_at is set. */
    deletion_reason: string | null;
    /** Who cancelled it (app_user id). */
    deleted_by: string | null;
    /** That person's name or email, for the banner. Absent if the API did not resolve it. */
    deleted_by_name?: string | null;
  } | null;
  parties: CaseParty[];
  respondents: CaseRespondent[];
  milestones: CaseMilestone[];
  history: CaseHistoryEntry[];
  letters: CaseLetter[];
  /**
   * Mail filed on the case: complaints and replies oldest first, then copies of the Council's
   * own letters (council_copy). The first that is not a copy is the complaint as received.
   */
  mail: CaseMail[];
  /** Files from this case's mail that are kept but not on the case yet; retried automatically. */
  heldAttachments: number;
  documents: CaseDocument[];
  followups: Array<{
    id: string;
    stage: string;
    status: string;
    dueOn: string;
    escalationLevel: number;
    snoozedUntil: string | null;
    title: string;
  }>;
  /** RTI applications asking about this case. Usually empty. */
  rtiRequests: Array<{
    id: string;
    rti_no: string;
    received_on: string;
    due_on: string;
    state: string;
    note: string | null;
  }>;
  availableEvents: AvailableEvent[];
  /**
   * The Chronology: the case history's timeline, office copy - every step, letter, email,
   * paper and reminder in order, with the gap markers and the † / ‡ date marks. Built by
   * @ksdc/core, so the page and the printed history say the same thing.
   */
  chronology: TimelineItem[];
}

export interface TemplateRow {
  kind: string;
  name: string;
  is_system: boolean;
  requires_registrar_signature: boolean;
  version_no: number;
  subject_tpl: string;
  body: string;
  published_at: string;
  availableFields: string[];
}

export type RegisterRow = Record<string, string | number | boolean | null>;

// ─── RTI ─────────────────────────────────────────────────────────────────────

export interface RtiClock {
  dueOn: string;
  daysRemaining: number;
  excludedDays: number;
  onFeeHold: boolean;
  deemedRefusal: boolean;
  penaltyExposureRupees: number;
  transferDueOn: string;
  thirdPartyNoticeDueOn: string | null;
  thirdPartyRepresentationDueOn: string | null;
  appealRunsFrom: string;
  warnings: string[];
}

export interface RtiRequest {
  id: string;
  rti_no: string;
  fiscal_year: string;
  register_sl_no: number;
  received_on: string;
  received_via: string;
  date_source: string;
  applicant_name: string;
  applicant_address_lines: string[];
  applicant_email: string | null;
  applicant_phone: string | null;
  is_bpl: boolean;
  request_text: string;
  external_ref_no: string | null;
  application_fee_received: boolean;
  further_fee_intimated_on: string | null;
  further_fee_amount: string | null;
  further_fee_paid_on: string | null;
  transferred_to: string | null;
  transferred_on: string | null;
  life_or_liberty: boolean;
  life_or_liberty_reason: string | null;
  intends_to_disclose_third_party_on: string | null;
  third_party_name: string | null;
  third_party_notice_sent_on: string | null;
  third_party_notice_received_on: string | null;
  third_party_representation_on: string | null;
  third_party_objected: boolean | null;
  third_party_representation_note: string | null;
  state: string;
  decision: string | null;
  decided_on: string | null;
  decision_reasons: string | null;
  reply_correspondence_id: string | null;
  reply_despatched_on: string | null;
  due_on: string;
  closed_at: string | null;
  closure_note: string | null;
}

export interface RtiOfficeHolder {
  fullName: string;
  designation: string | null;
}

export interface RtiFile {
  request: RtiRequest | null;
  clock: RtiClock;
  exemptions: Array<{ id: string; section: string; applies_to: string; reasoning: string }>;
  /** Cancelled cases included: deleted_at set means cancelled as opened in error. */
  cases: Array<{
    case_file_id: string;
    case_number: string;
    summary: string;
    note: string | null;
    deleted_at: string | null;
    deletion_reason: string | null;
  }>;
  letters: Array<{
    id: string;
    kind: string;
    subject: string;
    sent_at: string | null;
    despatch_no: string | null;
  }>;
  documents: Array<{ id: string; title: string; document_class: string; status: string }>;
  followups: Array<{ id: string; stage: string; status: string; due_on: string; title: string; is_statutory: boolean }>;
  officers: { pio: RtiOfficeHolder | null; firstAppellateAuthority: RtiOfficeHolder | null };
}

// ─── Ethics notices ──────────────────────────────────────────────────────────
//
// Hand-written to mirror @ksdc/core's EthicsService, like the rest of this file. Dates are
// 'YYYY-MM-DD' strings; timestamps arrive as ISO strings.

export interface EthicsNotice {
  id: string;
  notice_no: string;
  fiscal_year: string;
  register_sl_no: number;
  found_on: string;
  source: EthicsSource;
  source_note: string | null;
  dentist_name: string;
  registration_no: string | null;
  clinic_name: string | null;
  place: string | null;
  address_lines: string[];
  email: string | null;
  mobile: string | null;
  email_source: EthicsEmailSource | null;
  email_source_note: string | null;
  search_notes: string | null;
  violations: EthicsViolationCited[];
  what_was_found: string;
  medium: EthicsMedium | null;
  link: string | null;
  asks_to_stop: boolean;
  asks_for_explanation: boolean;
  reply_days: number;
  sent_on: string | null;
  sent_by: ServiceMode | null;
  reply_received_on: string | null;
  outcome: EthicsOutcome | null;
  outcome_note: string | null;
  outcome_on: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
}

export type EthicsNoticeListRow = EthicsNotice & { status: EthicsStatus; status_words: string };

/** The list a notice is ticked from, and the days it gives unless the officer changes it. */
export interface EthicsOptions {
  violations: Array<{ code: string; label: string; clauses: string[] }>;
  replyDays: number;
}

/** What the register already knows about a dentist, and where it knows it from. */
export interface KnownDentist {
  from: 'notice' | 'register' | 'case';
  ref: string | null;
  name: string;
  registrationNo: string | null;
  clinicName: string | null;
  place: string | null;
  addressLines: string[];
  email: string | null;
  mobile: string | null;
}

export interface EthicsNoticeFile {
  notice: EthicsNotice;
  status: EthicsStatus;
  statusWords: string;
  letter: { id: string; subject: string; body: string; sentAt: string | null; despatchNo: string | null } | null;
  replies: Array<{ id: string; receivedAt: string | null; fromEmail: string | null; subject: string; body: string }>;
  documents: Array<{
    id: string;
    title: string;
    document_class: string;
    status: string;
    original_filename: string;
    mime_type: string;
    size_bytes: string;
    created_at: string;
  }>;
  earlier: Array<{
    id: string;
    notice_no: string;
    sent_on: string | null;
    violations: EthicsViolationCited[];
    status_words: string;
    same_registration: boolean;
  }>;
  cases: Array<{ id: string; case_number: string; same_registration: boolean }>;
  known: KnownDentist[];
  options: EthicsOptions;
}

export interface EthicsNoticeDraft {
  correspondenceId: string | null;
  subject: string;
  body: string;
  edited: boolean;
  outOfDate: boolean;
  composedOn: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function forwardedCookies(): Promise<string> {
  const jar = await cookies();
  return jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

async function get<T>(path: string): Promise<T> {
  const cookie = await forwardedCookies();
  const res = await fetch(`${API_URL}/v1${path}`, {
    headers: cookie ? { cookie } : {},
    // The register changes as the officer works; never serve a stale queue.
    cache: 'no-store',
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiError(res.status, errorMessageOf(body, res.statusText));
  }
  return res.json() as Promise<T>;
}

export function fetchToday(): Promise<TodayResponse> {
  return get<TodayResponse>('/queue');
}

export function fetchDashboard(): Promise<Dashboard> {
  return get<Dashboard>('/dashboard');
}

export function fetchSession(): Promise<Session> {
  return get<Session>('/auth/me');
}

/** GET /v1/nav-counts: the sidebar's counts. Unchecked here; frameNavCounts() checks it. */
export function fetchNavCounts(): Promise<unknown> {
  return get<unknown>('/nav-counts');
}

export function fetchCases(): Promise<{ cases: CaseListRow[] }> {
  return get<{ cases: CaseListRow[] }>('/cases');
}

export function fetchCase(id: string): Promise<CaseDetail> {
  return get<CaseDetail>(`/cases/${id}`);
}

/**
 * What the Case history page asks for: which copy, and on the office copy whether the
 * complaint and the letter texts are printed in full (both off unless ticked). Named after
 * the contracts' HistoryEntry family: CaseHistoryEntry above is a state-history row.
 */
export interface HistoryRequest {
  copy: HistoryCopy;
  complaint?: boolean;
  letters?: boolean;
}

/** One generation of the Case history, as GET /v1/cases/{id}/history returns it. */
export interface HistoryResponse {
  history: CaseHistory;
  /** The audit chain's number for this generation, printed as "Reference R-<n>". */
  reference: number;
  /** The council-local day it was generated (YYYY-MM-DD). */
  generatedOn: string;
  generatedBy: string | null;
}

/**
 * The Case history. Every call writes an audit event (the reference printed on the page),
 * so it is fetched only when the page is actually opened, never on a prefetch.
 */
export function fetchCaseHistory(id: string, request: HistoryRequest): Promise<HistoryResponse> {
  const q = new URLSearchParams({ copy: request.copy });
  if (request.copy === 'office' && request.complaint) q.set('complaint', '1');
  if (request.copy === 'office' && request.letters) q.set('letters', '1');
  return get<HistoryResponse>(`/cases/${encodeURIComponent(id)}/history?${q.toString()}`);
}

/** The numbered copies issued of a case, and the committee members who may be issued one. */
export interface HistoryCopiesResponse {
  copies: IssuedCopySummary[];
  /** Current members with an active account, by name: offered for one copy each. */
  members: CommitteeMemberChoice[];
}

/** GET /v1/cases/{id}/history/copies. Lists copies; reads none of their contents. */
export function fetchHistoryCopies(caseId: string): Promise<HistoryCopiesResponse> {
  return get<HistoryCopiesResponse>(`/cases/${encodeURIComponent(caseId)}/history/copies`);
}

/**
 * One issued copy, frozen as issued, with whether it is intact and how many changes have
 * been recorded on the case since. Every call is logged (EXPORT_REOPENED), so it is
 * fetched only when the copy's page is actually opened, never on a prefetch. Opened under
 * its case: a copy of another case is refused before the opening is logged.
 */
export function fetchHistoryCopy(caseId: string, copyId: string): Promise<OpenedIssuedCopy> {
  const q = new URLSearchParams({ case: caseId });
  return get<OpenedIssuedCopy>(`/history-copies/${encodeURIComponent(copyId)}?${q.toString()}`);
}

export function fetchTemplates(): Promise<{ templates: TemplateRow[] }> {
  return get<{ templates: TemplateRow[] }>('/templates');
}

export function fetchRegister(fiscalYear?: string): Promise<{ rows: RegisterRow[] }> {
  const q = fiscalYear ? `?fiscalYear=${encodeURIComponent(fiscalYear)}` : '';
  return get<{ rows: RegisterRow[] }>(`/register${q}`);
}

export interface TrayCard {
  id: string;
  subject: string;
  snippet: string;
  envelope_from: string;
  envelope_from_name: string | null;
  envelope_date: string;
  ingested_at: string;
  forward_kind: string;
  original_from: string | null;
  original_from_name: string | null;
  original_subject: string | null;
  original_date_text: string | null;
  status: string;
  suggestion_note: string | null;
  suggested_case_file_id: string | null;
  suggested_case_number: string | null;
  attachment_count: number;
  skipped_count: number;
  /**
   * Who a case would be opened for, decided by the server. Null when the message does not
   * say - never the Council's own address.
   */
  complainant: { name: string; email: string } | null;
  /**
   * Set when the message is a copy of a letter the Council itself sent - forwarded to the
   * intake address, or sent with it in Cc. Who that letter went to. Optional on the wire: a
   * server not yet rebuilt does not send it.
   */
  councilCopy?: CouncilCopyInfo | null;
  /**
   * Who sent it, against the addresses the council's complaints come from (intakeSenders):
   * 'unverified' is one of those addresses that Gmail could not confirm - the card marks it.
   * Null when the council had no list when it arrived. Optional on the wire, like the above.
   */
  sender_check?: 'verified' | 'unverified' | 'not_allowed' | null;
  /** Why it was set aside, by the officer or on arrival. Null unless it was. */
  dismissed_reason?: string | null;
  /**
   * Set when the message looks like a dentist's reply to an ethics notice: it quotes the
   * notice's number, or comes from the address it went to. A suggestion only; the message
   * page files it. Not sent for the filed tray.
   */
  ethics_notice?: { ethicsNoticeId: string; noticeNo: string; because: string } | null;
  /**
   * What the mail assistant suggests for this message, if it has read it. Null when it has
   * not - switched off, over its daily limit, or the message filed or set itself aside
   * before it was asked.
   */
  suggestion: MailSuggestionView | null;
}

export interface TrayMessage {
  // Without the card's `suggestion`: the message page is given it alongside the message
  // (below), with the assistant's on/off state, rather than inside it.
  message: (Omit<TrayCard, 'suggestion'> & {
    body_text: string | null;
    original_body: string | null;
    original_to: string | null;
    envelope_to: string | null;
    message_id: string | null;
    matched_rung: string | null;
    case_file_id: string | null;
    case_number: string | null;
    /**
     * Set when that case was cancelled as opened in error. The message is then back in
     * the tray (status unfiled) with case_file_id still saying where it had been.
     */
    case_deleted_at: string | null;
    case_deletion_reason: string | null;
    dismissed_reason: string | null;
  }) | null;
  attachments: Array<{
    id: string;
    filename: string;
    declared_type: string | null;
    size_bytes: number;
    sha256: string;
    document_id: string | null;
    /** 'stored', or 'misfiled_withdrawn' when it was taken off the case as misfiled. */
    document_status: string | null;
    skipped_reason: string | null;
  }>;
  candidates: Array<{
    caseFileId: string;
    caseNumber: string;
    summary: string;
    isClosed: boolean;
    onHold: boolean;
    because: string;
  }>;
  /** The assistant's latest reading of this message; null if it has none. */
  suggestion: MailSuggestionView | null;
  /** Whether "Ask the assistant" can be offered, and if not, why not in plain words. */
  assistant: AssistantState;
  /**
   * Ethics notices: the ones this message looks like a reply to, every sent notice (for a
   * reply that names none), and - once filed under one - which. Optional on the wire, like
   * the card's newer fields.
   */
  notices?: { candidates: NoticeCandidate[]; filedOn: FiledNotice | null; sent: NoticeChoice[] };
}

/** An ethics notice a message looks like a reply to (@ksdc/core, EthicsMailService). */
export interface NoticeCandidate {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
  sentOn: string;
  statusWords: string;
  /** Why it is offered, in the officer's words. */
  because: string;
}

export interface NoticeChoice {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
  sentOn: string;
}

export interface FiledNotice {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
}

// ─── Copies of the Council's own letters ─────────────────────────────────────

export interface CouncilCopyInfo {
  recipients: Array<{ email: string; name: string | null }>;
  /**
   * When the letter went out by the copy's own account, and how far that can be trusted
   * (see CouncilCopyPlan). Sent on the message page, not on the tray's cards.
   */
  copyDate?: string;
  copyDateBasis?: CopyDateBasis;
}

/**
 * How far a copy's date can be trusted: 'exact' (a real timestamp), 'stated_day' (the day
 * the forward's own date line names), or 'forwarded' - only when the copy was forwarded,
 * which says the letter went out then or earlier.
 */
export type CopyDateBasis = 'exact' | 'stated_day' | 'forwarded';

export type CouncilCopyMode = 'link' | 'record_sent' | 'record_only';

/** GET /v1/intake/[id]/council-copy?caseId= - what filing the copy on that case would mean. */
export interface CouncilCopyPlan {
  caseFileId: string;
  caseNumber: string;
  recipients: Array<{ email: string; name: string | null }>;
  copyDate: string;
  copyDateBasis: CopyDateBasis;
  /** The forward's own date line, as written. */
  dateText: string | null;
  kind: string | null;
  /** The template's own name, or null when the subject is none of the Council's letters. */
  kindLabel: string | null;
  /**
   * Set when the subject is two of the Council's letters at once (the two hearing notices)
   * and who it went to does not settle which: both, for the officer to choose.
   */
  kindOptions: Array<{ kind: string; label: string }>;
  /** The person it went to, against this case. */
  check: 'confirmed' | 'mismatch' | 'unverified';
  checkNote: string;
  /**
   * The letter the case records that this is most likely the copy of: 'match', or
   * 'already_copied' (a copy is already on file), or 'earlier' (recorded well before the
   * copy's date - perhaps this letter, perhaps an earlier one).
   */
  recordedLetter: {
    id: string;
    kind: string;
    subject: string;
    sentAt: string;
    how: 'match' | 'already_copied' | 'earlier';
    /** A copy of it is already on file: filing this one adds a second. */
    copied: boolean;
    /**
     * It is this copy's letter beyond doubt. When not, attaching the copy to it is one of
     * the choices, worded "if it is", beside putting it on the case as a different letter.
     */
    sure: boolean;
  } | null;
  draft: { id: string; kind: string; subject: string } | null;
  event: string | null;
  eventAvailable: boolean;
  needsRespondent: boolean;
  /** sentTo: this dentist's address or name is on the copy's To line. */
  respondents: Array<{ id: string; name: string; noticeCount: number; sentTo: boolean }>;
  /** Recommended first. */
  actions: CouncilCopyMode[];
  explanation: string;
  /** What recording it as sent does to the case, in words. */
  effect: string | null;
  /** The reminders a letter received would stop: what "it is a reply" closes. */
  waitingForReply: Array<{ stage: string; label: string }>;
}

/** POST /v1/intake/[id]/council-copy */
export interface CouncilCopyFiled {
  filedAs: CouncilCopyMode;
  correspondenceId: string;
  transitioned: string | null;
  documentsFiled: number;
}

// ─── The mail assistant ──────────────────────────────────────────────────────

/**
 * The assistant's shapes, as the routes send them.
 *
 * Written out by hand, as every other shape in this file is, rather than imported from
 * packages/core/src/modules/assistant/types.ts, which is the contract and wins any
 * disagreement. Two reasons. @ksdc/core is resolved from its BUILT output, so importing
 * from it would put a rebuild of core between every change to the contract and a working
 * typecheck here. And this file describes the wire, not core's internals: what the screens
 * may rely on is what the route serialises, which is these.
 *
 * The enum types come from @ksdc/contracts, which the browser already loads, so a decision
 * added there is a compile error in labels.ts rather than a raw key on screen.
 */

export interface SuggestedRespondent {
  name: string;
  registrationNo: string | null;
  clinicName: string | null;
  /** A clinic or a chain rather than an individual dentist. */
  isEstablishment: boolean;
  /** Set when the model matched somebody already named on a case: joins the history up. */
  partyId: string | null;
  /** Set when the model matched an entry in the Council's register of dentists. */
  registeredDentistId: string | null;
  /**
   * NOT IN THE CONTRACT YET. How many cases this dentist is already named on, so the
   * screen can say "known to the register - 3 earlier cases". The contract's lookup knows it
   * (DentistHit.priorCases) but SuggestedRespondent does not carry it through; until it
   * does, the screen says "known to the register" without the number. Never sent back.
   */
  priorCases?: number | null;
}

export interface NewComplaintProposal {
  /** One neutral line, in the register's style. */
  summary: string;
  complainantName: string;
  complainantEmail: string | null;
  respondents: SuggestedRespondent[];
}

export type SuggestionOutcomeAction = 'opened_case' | 'filed_on_case' | 'set_aside' | 'rejected';

/**
 * One attached file whose CONTENTS the assistant read, and so sent to Anthropic. For a PDF,
 * how many of its pages were sent, of how many: a long one is cut to its first few, and a
 * suggestion made from ten pages of twenty-five may have missed the eleventh. Both null
 * for a photograph.
 */
export interface SuggestionAttachmentRead {
  filename: string;
  pagesSent: number | null;
  pagesTotal: number | null;
}

export interface MailSuggestionView {
  id: string;
  mailMessageId: string;
  createdAt: string;
  status: MailSuggestionStatus;
  decision: MailSuggestionDecision | null;
  confidence: MailSuggestionConfidence | null;
  /** One to four sentences, for the officer: why this, and what it relied on. */
  reasoning: string | null;
  notComplaint: { reason: string } | null;
  /**
   * caseFileId is null when that number is not (or no longer) a live case. `closed` is read
   * live: filing on a closed case is allowed, but only after the officer is told.
   */
  followUp: { caseFileId: string | null; caseNumber: string; because: string; closed: boolean } | null;
  /**
   * A copy of a letter the Council itself sent: which case it belongs on (resolved and read
   * live, as followUp's is), which letter it is in plain words, and why. Optional on the
   * wire: a server not yet rebuilt does not send it.
   */
  councilCopy?: {
    caseFileId: string | null;
    caseNumber: string;
    letter: string;
    because: string;
    closed: boolean;
  } | null;
  newComplaint: NewComplaintProposal | null;
  /**
   * The attachments it opened to decide - empty when it went by the email alone, as it
   * should for most mail. Recorded on a FAILED reading too: the files were sent before it
   * failed, and the officer must be able to see everything that left the office.
   */
  attachmentsRead: SuggestionAttachmentRead[];
  /**
   * Files this message's OTHER readings sent - a failed or replaced "ask again", or one
   * still under way - that attachmentsRead does not already name. The screens show one
   * reading per message, so without this those files would be on no screen at all.
   */
  otherReadingsSent: SuggestionAttachmentRead[];
  model: string;
  costUsd: number;
  /** Set when status is 'failed'. Plain English, and never quotes the email. */
  error: string | null;
  outcome: {
    action: SuggestionOutcomeAction;
    caseFileId: string | null;
    caseNumber: string | null;
    /**
     * Did what happened match the suggestion? Null for 'unsure' and for rejections - though
     * the report counts a rejection (of anything but 'unsure') as a disagreement.
     */
    agreed: boolean | null;
    note: string | null;
    at: string;
  } | null;
}

/**
 * What the officer changed before accepting. Anything left out keeps the suggestion's
 * value, and any change at all records the outcome as 'edited' - so the screen sends only
 * what actually differs, or an unchanged "Change and accept" would be counted as a change.
 */
export interface SuggestionOverrides {
  summary?: string;
  complainantName?: string;
  complainantEmail?: string | null;
  respondents?: Array<Omit<SuggestedRespondent, 'priorCases'>>;
  /** For a follow-up or a copy of a Council letter: file it on this case instead. */
  caseFileId?: string;
  /** For a non-complaint: the reason recorded when it is set aside. */
  reason?: string;
}

/** POST /v1/intake/[id]/suggestion/accept */
export interface SuggestionAccepted {
  caseFileId?: string;
  caseNumber?: string;
  documentsFiled?: number;
}

export interface AssistantState {
  enabled: boolean;
  /** Why it is off, in plain words; null when it is on. */
  reason: string | null;
  /** Reads new mail by itself (MAIL_ASSISTANT=on), or only the emails the officer asks about (=ask). */
  automatic: boolean;
  /**
   * May open an attached file when the email alone is not enough (MAIL_ASSISTANT_ATTACHMENTS=on),
   * and so send it. Optional on the wire: a server not yet rebuilt does not send it.
   */
  readsAttachments?: boolean;
}

/** GET /v1/assistant/report */
export interface AssistantReport {
  enabled: boolean;
  /** Reads new mail by itself (MAIL_ASSISTANT=on), or only the emails the officer asks about (=ask). */
  automatic: boolean;
  /** May open attached files when the email alone is not enough (MAIL_ASSISTANT_ATTACHMENTS=on). */
  readsAttachments?: boolean;
  /** Why it is off - which setting to fix - in plain words; null when it is on. */
  reason: string | null;
  model: string;
  /** YYYY-MM */
  month: string;
  totals: Record<MailSuggestionStatus, number>;
  agreement: {
    overall: { agreed: number; disagreed: number };
    byDecision: Record<MailSuggestionDecision, { agreed: number; disagreed: number }>;
  };
  costUsd: number;
  recentDisagreements: Array<{
    mailMessageId: string;
    subject: string;
    decision: MailSuggestionDecision | null;
    outcomeAction: string | null;
    note: string | null;
    at: string;
  }>;
}

export interface RespondentCandidate {
  partyId: string;
  fullName: string;
  registrationNo: string | null;
  clinicName: string | null;
  email: string | null;
  mobile: string | null;
  priorCases: number;
  /** WHICH cases — two dentists sharing a name are otherwise indistinguishable. */
  priorCaseNumbers: string[];
  registeredDentistId: string | null;
  because: string;
}

export interface TrayList {
  status: string;
  messages: TrayCard[];
  /**
   * On the waiting tray: how many emails from other senders were set aside on arrival
   * today, for the line pointing at "Set aside". Absent on the other lists.
   */
  setAsideToday?: number;
}

export function fetchTray(status = 'unfiled'): Promise<TrayList> {
  return get<TrayList>(`/intake?status=${status}`);
}

export function fetchTrayMessage(id: string): Promise<TrayMessage> {
  return get<TrayMessage>(`/intake/${id}`);
}

/** What filing a copy of a Council letter on this case would mean. */
export function fetchCouncilCopyPlan(id: string, caseId: string, kind?: string | null): Promise<CouncilCopyPlan> {
  return get<CouncilCopyPlan>(
    `/intake/${id}/council-copy?caseId=${encodeURIComponent(caseId)}` +
      (kind ? `&kind=${encodeURIComponent(kind)}` : ''),
  );
}

/**
 * The assistant's month: what it suggested and how often the officer agreed. With no month,
 * the route picks the current one, and says which in `month`.
 */
export function fetchAssistantReport(month?: string): Promise<AssistantReport> {
  const q = month ? `?month=${encodeURIComponent(month)}` : '';
  return get<AssistantReport>(`/assistant/report${q}`);
}

export function fetchRtiRegister(): Promise<{ requests: Array<RtiRequest & { clock: RtiClock }> }> {
  return get<{ requests: Array<RtiRequest & { clock: RtiClock }> }>('/rti');
}

export function fetchRtiFile(id: string): Promise<RtiFile> {
  return get<RtiFile>(`/rti/${id}`);
}

export function fetchEthicsRegister(): Promise<{ notices: EthicsNoticeListRow[]; options: EthicsOptions }> {
  return get<{ notices: EthicsNoticeListRow[]; options: EthicsOptions }>('/ethics');
}

export function fetchEthicsNotice(id: string): Promise<EthicsNoticeFile> {
  return get<EthicsNoticeFile>(`/ethics/${id}`);
}

/** The notice's wording as it stands. Reading it stores nothing. */
export function fetchEthicsDraft(id: string): Promise<EthicsNoticeDraft> {
  return get<EthicsNoticeDraft>(`/ethics/${id}/notice`);
}

/** True when the failure is "there is no such thing", rather than "something broke". */
export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export function fetchRtiOfficers(): Promise<{
  pio: RtiOfficeHolder | null;
  firstAppellateAuthority: RtiOfficeHolder | null;
}> {
  return get<{ pio: RtiOfficeHolder | null; firstAppellateAuthority: RtiOfficeHolder | null }>(
    '/rti/officers',
  );
}

/** True when the failure is "sign in", rather than "something broke". */
export function isUnauthorized(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}
