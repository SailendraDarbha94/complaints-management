import { Logger } from './common/logger.js';
import { AuthService } from './modules/auth/auth.service.js';
import { SupabaseAuthService } from './modules/auth/supabase-auth.service.js';
import { TokenService } from './modules/auth/token.service.js';
import { CaseIntakeService } from './modules/cases/case-intake.service.js';
import { RespondentService } from './modules/cases/respondent.service.js';
import { CaseLifecycleService } from './modules/cases/case-lifecycle.service.js';
import { CaseHistoryCopyService } from './modules/cases/case-history-copy.service.js';
import { CorrespondenceService } from './modules/correspondence/correspondence.service.js';
import { DocumentsService } from './modules/documents/documents.service.js';
import { FollowupService } from './modules/followups/followup.service.js';
import { QueueService } from './modules/followups/queue.service.js';
import { DigestService } from './modules/notifications/digest.service.js';
import { SchedulerService } from './modules/jobs/scheduler.service.js';
import { RegisterService } from './modules/register/register.service.js';
import { RtiService } from './modules/rti/rti.service.js';
import { EthicsService } from './modules/ethics/ethics.service.js';
import { EthicsMailService } from './modules/ethics/ethics-mail.js';
import { MailIntakeService } from './modules/mail/mail-intake.service.js';
import { AssistantService } from './modules/assistant/assistant.service.js';
import { ConsoleMailer, MailerPort, SmtpMailer } from './modules/notifications/mailer.js';
import { GcsStorage, LocalStorage, StoragePort } from './modules/documents/storage.js';
import { SupabaseStorage } from './modules/documents/supabase-storage.js';

/**
 * Where the services are assembled.
 *
 * This replaces Nest's dependency-injection container, and it is deliberately a plain
 * object built once per process rather than a framework. Every service here takes its
 * collaborators as constructor arguments and every method takes (tx, ctx, args) - so the
 * tests go on constructing exactly what they need by hand, which is why none of them had
 * to change when NestJS came out.
 *
 * There is no interface to register against and no decorator to forget. The cost of the
 * container was a wiring file that had to be edited every time a constructor changed; the
 * cost of this is the same file, twenty lines shorter, that TypeScript checks.
 */

export interface Services {
  tokens: TokenService;
  auth: AuthService;
  /** Only used when AUTH_DRIVER=supabase. Cheap to construct either way. */
  supabaseAuth: SupabaseAuthService;
  followups: FollowupService;
  queue: QueueService;
  digest: DigestService;
  scheduler: SchedulerService;
  intake: CaseIntakeService;
  respondents: RespondentService;
  lifecycle: CaseLifecycleService;
  /** Numbered, frozen copies of the Case history (step 4 of docs/case-history-plan.md). */
  historyCopies: CaseHistoryCopyService;
  correspondence: CorrespondenceService;
  documents: DocumentsService;
  register: RegisterService;
  rti: RtiService;
  /** The register of ethics notices: its own book, with no reminders. */
  ethics: EthicsService;
  /** A dentist's emailed reply, from Inward mail onto its notice. Suggests; never files itself. */
  ethicsMail: EthicsMailService;
  mail: MailIntakeService;
  /** Off unless MAIL_ASSISTANT=on and a key is set. Cheap to construct either way. */
  assistant: AssistantService;
  mailer: MailerPort;
  storage: StoragePort;
}

/**
 * Which mailer. In development this writes to the log and to var/mail/outbox.log, so a
 * sign-in code needs no mail server; main.ts refuses to start in production unless this
 * is 'smtp', because otherwise the codes go to a file and nobody can get in.
 */
export function createMailer(): MailerPort {
  return process.env.MAIL_TRANSPORT === 'smtp' ? new SmtpMailer() : new ConsoleMailer();
}

/**
 * Which storage. 'local' writes under var/documents and signs its own URLs so the whole
 * upload flow works on a laptop with no cloud account at all.
 *
 * All three adapters implement the same five-method port, so nothing above this line
 * knows or cares which one is running.
 */
export function createStorage(): StoragePort {
  switch (process.env.STORAGE_DRIVER) {
    case 'supabase':
      return new SupabaseStorage();
    case 'gcs':
      return new GcsStorage();
    default:
      return new LocalStorage();
  }
}

/**
 * Built once per process and reused.
 *
 * Next.js re-evaluates server modules on every change in development, so this is cached on
 * globalThis rather than in a module-scoped variable: a module-scoped singleton is rebuilt
 * on each hot reload, and the token service would then sign with a key the previous
 * instance's tokens cannot be verified against.
 */
const CACHE_KEY = Symbol.for('ksdc.services');

interface Global {
  [CACHE_KEY]?: Services;
}

export async function getServices(): Promise<Services> {
  const g = globalThis as unknown as Global;
  if (g[CACHE_KEY]) return g[CACHE_KEY];

  const mailer = createMailer();
  const storage = createStorage();

  const tokens = new TokenService();
  const followups = new FollowupService();
  const queue = new QueueService();
  const lifecycle = new CaseLifecycleService(followups);
  const digest = new DigestService(queue, mailer);

  // Hoisted out of the literal below because the mail service takes them as collaborators
  // and an object literal cannot refer to its own siblings.
  const intake = new CaseIntakeService(followups);
  const correspondenceService = new CorrespondenceService(lifecycle, followups);
  const documentsService = new DocumentsService(storage);
  const respondents = new RespondentService();

  // The mail service and the assistant need each other: an accepted suggestion is carried
  // out by the mail service's own openCase / fileOnCase / dismiss, and the mail service
  // tells the assistant when the officer used those buttons directly. So the mail service
  // is handed a hook that reaches the assistant through a variable assigned just below -
  // by the time any request or sweep calls the hook, both exist.
  let assistant: AssistantService | null = null;
  const mail = new MailIntakeService(
    storage,
    intake,
    correspondenceService,
    documentsService,
    followups,
    {
      officerActed: (tx, ctx, mailMessageId, act) =>
        assistant ? assistant.officerActed(tx, ctx, mailMessageId, act) : Promise.resolve(),
      suggestAfterSweep: (ctx, ids) =>
        assistant ? assistant.suggestAfterSweep(ctx, ids) : Promise.resolve(),
    },
  );
  // The same store the mail service stages attachments into: the assistant's file reader
  // (off unless MAIL_ASSISTANT_ATTACHMENTS=on) reads them from where the tray keeps them.
  assistant = new AssistantService(mail, respondents, storage);

  const ethics = new EthicsService();

  const services: Services = {
    tokens,
    auth: new AuthService(tokens, mailer),
    supabaseAuth: new SupabaseAuthService(),
    followups,
    queue,
    digest,
    scheduler: new SchedulerService(followups, digest),
    intake,
    respondents,
    lifecycle,
    historyCopies: new CaseHistoryCopyService(),
    correspondence: correspondenceService,
    documents: documentsService,
    register: new RegisterService(),
    rti: new RtiService(),
    ethics,
    // The assistant is told when a message goes under a notice, through the mail service's
    // own hook - read at the moment of filing, by which time both exist.
    ethicsMail: new EthicsMailService(ethics, documentsService, () => mail.assistantHook),
    mail,
    assistant,
    mailer,
    storage,
  };

  g[CACHE_KEY] = services;
  return services;
}

/**
 * Refuse to start misconfigured.
 *
 * This used to live in main.ts, which no longer exists. Route handlers have no startup
 * hook, so it is called once from the services factory's first use and from the scripts.
 */
export function assertProductionConfig(): void {
  const log = new Logger('config');

  if (process.env.NODE_ENV !== 'production') {
    log.warn(
      'Development mode: sign-in codes are written to the log and var/mail/outbox.log ' +
        'instead of being emailed.',
    );
    return;
  }

  for (const required of ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'DATABASE_URL']) {
    if (!process.env[required]) throw new Error(`${required} must be set in production`);
  }
  // Otherwise sign-in codes go to a log file and nobody can get in.
  if (process.env.MAIL_TRANSPORT !== 'smtp') {
    throw new Error('MAIL_TRANSPORT must be "smtp" in production');
  }
}
