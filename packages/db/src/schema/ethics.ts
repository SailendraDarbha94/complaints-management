import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ETHICS_EMAIL_SOURCES,
  ETHICS_MEDIA,
  ETHICS_OUTCOMES,
  ETHICS_SOURCES,
  type EthicsViolationCited,
} from '@ksdc/contracts';
import { appUser, council } from './platform.js';
import { registeredDentist } from './cases.js';
import { correspondence } from './correspondence.js';
import { serviceModeEnum } from './enums.js';

/**
 * The register of ethics notices (migration 0027).
 *
 * A third book, beside the complaints register and the RTI register. The Council writes
 * to a dentist when it finds the dentist breaking the Code of Ethics. Nobody complains,
 * nothing is heard and nothing is chased, so this is one row per notice and no follow-up
 * rows at all - which is why it is not a case kind.
 *
 * The lists (source, medium, where the email address came from, how it ended) are text
 * with CHECK constraints rather than enum types: they are the Council's working
 * vocabulary and will change. The tuples live in @ksdc/contracts; the CHECKs are in 0027.
 */
export const ethicsNotice = pgTable(
  'ethics_notice',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    councilId: uuid('council_id')
      .notNull()
      .references(() => council.id, { onDelete: 'restrict' }),

    /** KSDC/ETH/2026-27/0007 - the ETH series of the same numbering machinery. */
    noticeNo: text('notice_no').notNull(),
    fiscalYear: text('fiscal_year').notNull(),
    registerSlNo: integer('register_sl_no').notNull(),

    /** The day the violation came to the Council's notice. */
    foundOn: date('found_on').notNull(),
    source: text('source', { enum: ETHICS_SOURCES }).notNull().default('council_noticed'),
    /** Who told the Council, where somebody did. NEVER printed on the notice. */
    sourceNote: text('source_note'),

    /**
     * The dentist, as the notice is addressed. A snapshot, deliberately: the notice went
     * to this name at this address, whatever a register of dentists says later.
     */
    dentistName: text('dentist_name').notNull(),
    registrationNo: text('registration_no'),
    clinicName: text('clinic_name'),
    place: text('place'),
    addressLines: jsonb('address_lines')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    email: text('email'),
    mobile: text('mobile'),
    registeredDentistId: uuid('registered_dentist_id').references(() => registeredDentist.id, {
      onDelete: 'set null',
    }),

    /** Where the address came from: the first thing a dentist's lawyer asks. */
    emailSource: text('email_source', { enum: ETHICS_EMAIL_SOURCES }),
    emailSourceNote: text('email_source_note'),
    /** A running note of where the officer has looked. */
    searchNotes: text('search_notes'),

    /**
     * What was ticked, as the list stood that day: correcting the list later never
     * rewrites what an old notice cited.
     */
    violations: jsonb('violations')
      .$type<EthicsViolationCited[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The officer's own account of what was found. Printed in the notice. */
    whatWasFound: text('what_was_found').notNull(),
    medium: text('medium', { enum: ETHICS_MEDIA }),
    link: text('link'),

    asksToStop: boolean('asks_to_stop').notNull().default(true),
    asksForExplanation: boolean('asks_for_explanation').notNull().default(false),
    replyDays: integer('reply_days').notNull().default(7),

    noticeCorrespondenceId: uuid('notice_correspondence_id').references(() => correspondence.id, {
      onDelete: 'set null',
    }),
    /** The officer's "I have sent this". */
    sentOn: date('sent_on'),
    sentBy: serviceModeEnum('sent_by'),

    /** Recorded when it happens. Nothing here is ever chased. */
    replyReceivedOn: date('reply_received_on'),
    outcome: text('outcome', { enum: ETHICS_OUTCOMES }),
    outcomeNote: text('outcome_note'),
    outcomeOn: date('outcome_on'),

    /** Opened by mistake. The row and its number stay, as a cancelled case's do. */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => appUser.id, { onDelete: 'set null' }),
    cancellationReason: text('cancellation_reason'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ethics_notice_no_uq').on(t.councilId, t.noticeNo),
    uniqueIndex('ethics_notice_sl_uq').on(t.councilId, t.fiscalYear, t.registerSlNo),
    index('ethics_notice_reg_ix')
      .on(t.councilId, t.registrationNo)
      .where(sql`registration_no IS NOT NULL`),
    index('ethics_notice_name_ix').on(t.councilId, sql`lower(dentist_name)`),
    index('ethics_notice_unsent_ix')
      .on(t.councilId, t.createdAt)
      .where(sql`sent_on IS NULL AND cancelled_at IS NULL`),
    check('ethics_notice_asks_something', sql`asks_to_stop OR asks_for_explanation`),
    check('ethics_notice_reply_days_ck', sql`reply_days BETWEEN 1 AND 90`),
    check('ethics_notice_sent_needs_mode', sql`(sent_on IS NULL) = (sent_by IS NULL)`),
    check(
      'ethics_notice_email_needs_address',
      sql`sent_by IS DISTINCT FROM 'email'::service_mode OR email IS NOT NULL`,
    ),
    check('ethics_notice_reply_needs_sent', sql`reply_received_on IS NULL OR sent_on IS NOT NULL`),
    check('ethics_notice_outcome_needs_sent', sql`outcome IS NULL OR sent_on IS NOT NULL`),
    check('ethics_notice_outcome_needs_date', sql`(outcome IS NULL) = (outcome_on IS NULL)`),
    check(
      'ethics_notice_cancelled_needs_reason',
      sql`cancelled_at IS NULL OR cancellation_reason IS NOT NULL`,
    ),
    check('ethics_notice_cancelled_only_unsent', sql`cancelled_at IS NULL OR sent_on IS NULL`),
  ],
);
