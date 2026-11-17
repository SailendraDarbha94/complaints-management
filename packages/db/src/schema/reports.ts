import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { appUser, council } from './platform.js';
import { caseFile } from './cases.js';

/**
 * Numbered, frozen copies of the Case history (migration 0025; docs/case-history-plan.md
 * section 2.2, step 4).
 *
 * Every copy that leaves the officer's desk is issued here: to a named person, for a stated
 * purpose, with its own number (KSDC/CH/2026-27/0001) and the history exactly as it was
 * printed, wording and all, so it can be reprinted word for word years later.
 *
 * Append-only. The application has no UPDATE or DELETE grant on it, and a trigger refuses
 * both for everyone else, the owner included. A copy that was wrong is replaced by a new
 * copy that says which one it replaces and why.
 *
 * The snapshot is typed loosely here because this package cannot import the contracts'
 * CaseHistory schema without a cycle; CaseHistoryCopyService in @ksdc/core owns the shape.
 */
export const caseHistoryCopy = pgTable(
  'case_history_copy',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    councilId: uuid('council_id')
      .notNull()
      .references(() => council.id, { onDelete: 'restrict' }),
    caseFileId: uuid('case_file_id')
      .notNull()
      .references(() => caseFile.id, { onDelete: 'restrict' }),
    copyNo: text('copy_no').notNull(),

    /** 'office' | 'committee' */
    copy: text('copy').notNull(),
    /** 'office_record' | 'committee' | 'outside' */
    purpose: text('purpose').notNull(),
    recipient: text('recipient').notNull(),
    /** A per-member committee copy: the member's account. */
    recipientUserId: uuid('recipient_user_id').references(() => appUser.id, { onDelete: 'restrict' }),
    /** "The committee is asked: ...", committee copies only. Stored nowhere else. */
    question: text('question'),
    options: jsonb('options').$type<{ complaint?: boolean; letters?: boolean }>().notNull().default({}),

    /** The projected history, wording frozen. */
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    /** SHA-256 of the snapshot's canonical JSON. Not a seal; see migration 0025. */
    contentSha256: text('content_sha256').notNull(),
    formatVersion: integer('format_version').notNull(),

    /** The audit chain's head just before the copy was issued. */
    chainSeqBefore: bigint('chain_seq_before', { mode: 'number' }).notNull(),

    replacesCopyId: uuid('replaces_copy_id').references((): AnyPgColumn => caseHistoryCopy.id, {
      onDelete: 'restrict',
    }),
    replacementReason: text('replacement_reason'),

    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    issuedBy: uuid('issued_by').references(() => appUser.id, { onDelete: 'restrict' }),
    /** The issuer's name as the copy printed it, frozen with the copy. */
    issuedByName: text('issued_by_name'),
  },
  (t) => [
    uniqueIndex('case_history_copy_no_uq').on(t.councilId, t.copyNo),
    uniqueIndex('case_history_copy_replaces_uq')
      .on(t.replacesCopyId)
      .where(sql`${t.replacesCopyId} IS NOT NULL`),
    index('case_history_copy_case_ix').on(t.councilId, t.caseFileId, t.issuedAt),
    check('case_history_copy_copy_ck', sql`${t.copy} IN ('office', 'committee')`),
    check('case_history_copy_purpose_ck', sql`${t.purpose} IN ('office_record', 'committee', 'outside')`),
    check('case_history_copy_recipient_ck', sql`btrim(${t.recipient}) <> ''`),
    check(
      'case_history_copy_member_ck',
      sql`${t.recipientUserId} IS NULL OR (${t.copy} = 'committee' AND ${t.purpose} = 'committee')`,
    ),
    check('case_history_copy_question_ck', sql`${t.question} IS NULL OR ${t.copy} = 'committee'`),
    check('case_history_copy_sha256_ck', sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    check('case_history_copy_format_ck', sql`${t.formatVersion} > 0`),
    check('case_history_copy_chain_ck', sql`${t.chainSeqBefore} >= 0`),
    check(
      'case_history_copy_replacement_ck',
      sql`(${t.replacesCopyId} IS NULL) = (${t.replacementReason} IS NULL)`,
    ),
    check(
      'case_history_copy_reason_ck',
      sql`${t.replacementReason} IS NULL OR btrim(${t.replacementReason}) <> ''`,
    ),
    check(
      'case_history_copy_not_itself_ck',
      sql`${t.replacesCopyId} IS NULL OR ${t.replacesCopyId} <> ${t.id}`,
    ),
    check(
      'case_history_copy_issuer_ck',
      sql`(${t.issuedBy} IS NULL) = (${t.issuedByName} IS NULL) AND (${t.issuedByName} IS NULL OR btrim(${t.issuedByName}) <> '')`,
    ),
  ],
);
