/**
 * @ksdc/core — the complaints register, without a web framework.
 *
 * Everything here takes a transaction and a council context and returns data. It does not
 * know what an HTTP request is. That is deliberate: the same services are called from the
 * Next.js route handlers in apps/web, from the scheduled job, and directly from 269 tests
 * that construct them by hand.
 *
 * This package was apps/api until the NestJS layer came out. The services did not change,
 * because they never depended on it.
 */

// The container.
export {
  getServices,
  createMailer,
  createStorage,
  assertProductionConfig,
  type Services,
} from './services.js';

// Council scoping. Every database path goes through inCouncilScope.
export {
  inCouncilScope,
  isProduction,
  loadConfig,
  clearConfigCache,
  type RequestIdentity,
} from './context/council-context.js';

// Errors, and the one place that maps them onto a response.
export {
  DomainError,
  ConflictError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  isDomainError,
  toErrorResponse,
  type ErrorResponse,
} from './common/domain-error.js';

export { Logger } from './common/logger.js';
export {
  isWorkingDay,
  addWorkingDays,
  addCalendarDays,
  addDaysByBasis,
  daysBetween,
  daysOverdue,
  isBefore,
  todayIn,
  assertIsoDate,
  type Calendar,
  type IsoDate,
} from './common/working-days.js';

// Sessions.
export {
  identityFromToken,
  tokenFrom,
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from './modules/auth/session.js';
export { AuthService } from './modules/auth/auth.service.js';
export {
  identityFromSupabaseToken,
  resetSupabaseKeyCache,
} from './modules/auth/supabase-jwt.js';
export {
  SupabaseAuthService,
  type SupabaseSession,
} from './modules/auth/supabase-auth.service.js';
export { TokenService, generateSigningKeys, type AccessClaims } from './modules/auth/token.service.js';

// The domain.
export { CaseIntakeService, type IntakeInput } from './modules/cases/case-intake.service.js';
export {
  CaseLifecycleService,
  CANCEL_REASON_MIN_LENGTH,
  CANCEL_EVENT,
  RESTORE_EVENT,
  type CancelResult,
  type RestoreResult,
} from './modules/cases/case-lifecycle.service.js';
export { workingCaseList, type CaseListRow } from './modules/cases/case-list.js';
// The Case history: one account of a case, which the case page and the printout share.
export {
  buildCaseHistory,
  forCopy,
  dayOf,
  type HistorySources,
  type BuildOptions,
} from './modules/cases/case-history.js';
export {
  loadCaseHistorySources,
  caseHistoryFor,
  type HistoryLoadOptions,
} from './modules/cases/case-history-sources.js';
export {
  generateCaseHistory,
  HISTORY_EXPORT_ACTION,
  OFFICE_ONLY_APPENDICES_MESSAGE,
  type HistoryPrintOptions,
  type PrintedHistory,
} from './modules/cases/case-history-print.js';
export {
  CaseHistoryCopyService,
  COPY_MESSAGES,
  HISTORY_ISSUED_ACTION,
  HISTORY_REOPENED_ACTION,
  QUESTION_MAX_LENGTH,
  RECIPIENT_MAX_LENGTH,
  REPLACEMENT_REASON_MAX_LENGTH,
  canonicalJson,
  fingerprintOf,
  fiscalYearOfDay,
  formatCopyNumber,
  type IssueCopyInput,
  type IssueForMembersInput,
  type IssuedCopyRef,
} from './modules/cases/case-history-copy.service.js';
// A case cancelled as opened in error is frozen; every write onto a case asks this first.
export { assertCaseLive, CaseCancelledError, type LiveCase } from './modules/cases/case-guard.js';
export {
  ADDRESS_LINE_MAX_LENGTH,
  ADDRESS_MAX_LINES,
  CONTACT_MESSAGES,
  RESPONDENT_CONTACT_ACTION,
  RespondentService,
  type AddRespondentInput,
  type RespondentCandidate,
  type RespondentContact,
  type UpdateContactInput,
} from './modules/cases/respondent.service.js';
export { FollowupService, type EngineContext } from './modules/followups/followup.service.js';
export { QueueService, type TodayQueue } from './modules/followups/queue.service.js';
// The Dashboard: the landing page's counts, beside the queue they share their numbers with;
// and the sidebar's badges, counted by the same definitions.
export {
  dashboard,
  navCounts,
  type NavCounts,
  type Dashboard,
  type DashboardTiles,
  type DashboardStage,
  type DashboardMonth,
} from './modules/dashboard/dashboard.js';
export { CorrespondenceService } from './modules/correspondence/correspondence.service.js';
export { DocumentsService } from './modules/documents/documents.service.js';
export { countPages, backfillPageCounts, type PageCountBackfill } from './modules/documents/page-count.js';
export { RegisterService, REGISTER_CANCELLED_STATUS } from './modules/register/register.service.js';

// RTI: its own register, its own clock, its own composer. See modules/rti.
export {
  RtiService,
  type ReceiveRtiInput,
  type RtiRequestRow,
  type RtiExemptionRow,
  type RtiFile,
} from './modules/rti/rti.service.js';
export {
  rtiClock,
  predictDueOn,
  statutoryPeriodDays,
  type RtiClock,
} from './modules/rti/rti-clock.js';
// Ethics notices: the third register. One row per notice, no reminders. See modules/ethics.
export {
  EthicsService,
  type OpenEthicsNoticeInput,
  type EthicsNoticeDetails,
  type EthicsViolationInput,
  type EthicsNoticeRow,
  type EthicsNoticeListRow,
  type EthicsNoticeFile,
  type EthicsNoticeDraft,
  type KnownDentist,
} from './modules/ethics/ethics.service.js';
export {
  EthicsMailService,
  noticesAnswering,
  type NoticeCandidate,
  type NoticeHint,
  type NoticeChoice,
  type FiledNotice,
} from './modules/ethics/ethics-mail.js';
export {
  composeEthicsNotice,
  clauseWords,
  type EthicsLetter,
  type EthicsLetterInput,
} from './modules/ethics/ethics-letter.js';
// Inward mail: the tray the officer forwards complaints into.
export {
  MailIntakeService,
  MAIL_ROBOT_USER_ID,
  type IngestMeta,
  type IngestResult,
  type TrayRow,
  type CouncilCopyMode,
  type CouncilCopyPlan,
  type CouncilCopyFiled,
} from './modules/mail/mail-intake.service.js';
export { unwrapForward, snippetOf, type ForwardedOriginal } from './modules/mail/forwarded.js';
export {
  matchMessage,
  matchCouncilCopy,
  referencesIn,
  type MatchResult,
  type CouncilCopyMatch,
  type CouncilCopyCheck,
} from './modules/mail/matching.js';
export {
  addressesIn,
  councilCopyOf,
  inferLetterKind,
  type CouncilCopy,
  type CouncilCopyRecipient,
} from './modules/mail/council-copy.js';
export {
  sweepMailbox,
  mailboxOrThrow,
  councilForMailbox,
  forTheAssistant,
  type SweepResult,
  type SweepOptions,
} from './modules/mail/sweep.js';
export {
  MAIL_PROVIDER_NAME,
  TRUSTED_AUTHSERV_ID,
  senderCheckOf,
  senderVerified,
} from './modules/mail/sender-check.js';
export { applySenderRule, type SenderRuleOutcome } from './modules/mail/sender-rule.js';
export type { MailAssistantHook, OfficerMailAction } from './modules/mail/mail-intake.service.js';

// The mail assistant, stage 1: it suggests, the officer decides. See modules/assistant.
export {
  AssistantService,
  MAX_BODY_CHARS,
  SET_ASIDE_PREFIX,
  type AcceptResult,
} from './modules/assistant/assistant.service.js';
export {
  assistantConfigFromEnv,
  playbookVersionOf,
  ASSISTANT_DEFAULTS,
  ASSISTANT_EFFORTS,
  type AssistantConfig,
} from './modules/assistant/config.js';
export {
  registerTools,
  attachmentsOf,
  CASE_SEARCH_LIMIT,
  type AttachmentAccess,
  type MessageAttachment,
} from './modules/assistant/register-tools.js';
export type {
  TriageEmail,
  TriageAttachment,
  AttachmentReadResult,
  AttachmentReadRecord,
  TriageTools,
  CaseSearchHit,
  CaseDetail,
  DentistHit,
  SuggestedRespondent,
  TriageProposal,
  TriageUsage,
  TriageResult,
  TriageOptions,
  AssistantEffort,
  RunTriage,
  MailSuggestionView,
  SuggestionFileSent,
  SuggestionOverrides,
  AssistantReport,
} from './modules/assistant/types.js';
export {
  Mailbox,
  mailboxConfigFromEnv,
  mailboxKey,
  type MailboxConfig,
} from './modules/mail/mailbox.js';

export {
  composeRtiReply,
  type RtiReplyDraft,
  type RtiOfficeHolder,
} from './modules/rti/rti-reply.js';
export { DigestService } from './modules/notifications/digest.service.js';
export { SchedulerService } from './modules/jobs/scheduler.service.js';
export { MailerPort, ConsoleMailer, SmtpMailer } from './modules/notifications/mailer.js';

// Storage: the port, its adapters, and the rules about what may be stored.
export {
  StoragePort,
  LocalStorage,
  GcsStorage,
  UnsupportedFileError,
  sniff,
  MAX_UPLOAD_BYTES,
  STAGING_PREFIX,
  DOCUMENTS_PREFIX,
  QUARANTINE_PREFIX,
  type SignedUpload,
  type SignedDownload,
  type SniffResult,
} from './modules/documents/storage.js';
