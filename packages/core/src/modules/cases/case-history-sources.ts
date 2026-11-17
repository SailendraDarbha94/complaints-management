import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import type {
  CaseHistory,
  CaseKind,
  CaseState,
  ClosureReason,
  CorrespondenceKind,
  DateSource,
  DocumentClass,
  IntakeSource,
  MailStatus,
  Milestone,
  PartyRole,
  RtiState,
  ServiceMode,
} from '@ksdc/contracts';
import type { EngineContext } from '../followups/followup.service.js';
import { FollowupService } from '../followups/followup.service.js';
import { RtiService } from '../rti/rti.service.js';
import { DUPLICATE_REASON_PREFIX } from '../mail/mail-intake.service.js';
import { NotFoundError } from '../../common/domain-error.js';
import { buildCaseHistory, type HistorySources } from './case-history.js';

/**
 * Everything the Case history is built from, read in one go.
 *
 * Its own queries rather than the case page's, for three reasons: the history needs columns
 * the page does not (who recorded a step, when a respondent was named, a message's status
 * and filed date, which attachment created a paper); a copy of a Council letter must be
 * found only while it is still filed; and every query here names the council as well as
 * the case, so a case id from another council finds nothing even where row-level security
 * is not in force (the owner's connection, a script) - the pattern of case-list.ts.
 *
 * The reads run together in one Promise.all inside the caller's transaction, so the
 * history is one consistent picture of the case, not fifteen pictures a moment apart.
 */

type Row = Record<string, unknown>;

/** A timestamp as the ISO string the builder takes; node-postgres hands back Dates. */
function iso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return new Date(String(v)).toISOString();
}
function isoOrNull(v: unknown): string | null {
  return v === null || v === undefined ? null : iso(v);
}
function text(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}
function lines(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : [];
}

const followups = new FollowupService();
const rti = new RtiService();

/**
 * Which texts to read. Off by default: the case page reads the history every time it opens
 * and never shows a body, and a long case's mail can run to megabytes. The complaint and
 * the letter texts print only on the office copy, behind tick boxes (decision 7), so only
 * the print route that honours those ticks asks for them.
 */
export interface HistoryLoadOptions {
  bodies?: { complaint?: boolean; letters?: boolean };
}

export async function loadCaseHistorySources(
  tx: Tx,
  ctx: EngineContext,
  caseFileId: string,
  options: HistoryLoadOptions = {},
): Promise<HistorySources> {
  const council = ctx.councilId;
  const withLetterBodies = Boolean(options.bodies?.letters);
  const withComplaintBody = Boolean(options.bodies?.complaint);
  const caseRows = await tx.execute<Row>(sql`
    SELECT c.*, coalesce(nullif(btrim(u.full_name), ''), u.email) AS deleted_by_name
    FROM case_file c
    LEFT JOIN app_user u ON u.id = c.deleted_by
    WHERE c.council_id = ${council}::uuid AND c.id = ${caseFileId}::uuid
  `);
  const c = caseRows.rows[0];
  if (!c) throw new NotFoundError('That case is not in the register.');

  // Names of who recorded what, as the case page's cancelled banner resolves them: the
  // name, or the email when an account has none yet.
  const userName = (alias: string) => sql.raw(`coalesce(nullif(btrim(${alias}.full_name), ''), ${alias}.email)`);

  const [
    councilRow,
    parties,
    respondents,
    notices,
    milestones,
    history,
    letters,
    mail,
    documents,
    followupRows,
    contacts,
    notes,
    rtiRows,
    complaintBody,
  ] = await Promise.all([
    tx.execute<Row>(sql`
      SELECT name, address_lines, physical_register_retired_at
      FROM council WHERE id = ${council}::uuid`),
    tx.execute<Row>(sql`
      SELECT cp.id AS case_party_id, cp.role, cp.note, p.full_name, p.mobile, p.email,
             p.address_lines, p.age_years, p.sex, p.is_confidential
      FROM case_party cp JOIN party p ON p.id = cp.party_id AND p.council_id = ${council}::uuid
      WHERE cp.council_id = ${council}::uuid AND cp.case_file_id = ${caseFileId}::uuid
        AND cp.role NOT IN ('respondent_dentist', 'respondent_establishment')`),
    tx.execute<Row>(sql`
      SELECT cr.id, cr.notice_state, cr.notice_count, cr.first_reply_at, cr.ex_parte_at,
             cr.ex_parte_reason, cr.dropped_at, cr.dropped_reason, cr.created_at,
             cp.role, cp.note AS party_note, p.full_name,
             rd.registration_no, rd.clinic_name
      FROM case_respondent cr
      JOIN case_party cp ON cp.id = cr.case_party_id
      JOIN party p ON p.id = cp.party_id
      LEFT JOIN registered_dentist rd ON rd.id = p.registered_dentist_id
      WHERE cr.council_id = ${council}::uuid AND cr.case_file_id = ${caseFileId}::uuid`),
    tx.execute<Row>(sql`
      SELECT rn.id, rn.case_respondent_id, rn.seq_no, rn.correspondence_id, rn.sent_at,
             rn.service_mode, rn.service_proof_document_id, rn.reply_received_at,
             co.kind AS letter_kind
      FROM respondent_notice rn
      JOIN case_respondent cr ON cr.id = rn.case_respondent_id
      LEFT JOIN correspondence co ON co.id = rn.correspondence_id AND co.council_id = ${council}::uuid
      WHERE rn.council_id = ${council}::uuid AND cr.case_file_id = ${caseFileId}::uuid`),
    tx.execute<Row>(sql`
      SELECT m.id, m.milestone, m.occurred_at, m.date_source, m.case_respondent_id, m.note,
             m.recorded_at, ${userName('u')} AS recorded_by
      FROM case_milestone m LEFT JOIN app_user u ON u.id = m.recorded_by
      WHERE m.council_id = ${council}::uuid AND m.case_file_id = ${caseFileId}::uuid`),
    tx.execute<Row>(sql`
      SELECT h.id, h.event, h.from_state, h.to_state, h.reason, h.is_system, h.occurred_at,
             h.date_source,
             -- A row from before migration 0024 holds the moment the migration ran, not when
             -- it was entered (the column was added with now() as its default). Such rows
             -- are the ones nobody was asked about, date_source NULL; for them there is no
             -- entry time, and the builder falls back to occurred_at.
             CASE WHEN h.date_source IS NULL THEN NULL ELSE h.recorded_at END AS recorded_at,
             ${userName('u')} AS actor
      FROM case_state_history h LEFT JOIN app_user u ON u.id = h.actor_user_id
      WHERE h.council_id = ${council}::uuid AND h.case_file_id = ${caseFileId}::uuid`),
    // Sent and received letters; a draft (outgoing, never sent) is rewritten in place and
    // is a record of nothing. A copy of an outgoing letter is found as the case page finds
    // it, but a FILED copy first: one the cancellation sent back to the tray is said as such.
    tx.execute<Row>(sql`
      SELECT co.id, co.kind, co.direction, co.subject,
             ${withLetterBodies ? sql`co.body` : sql`NULL::text`} AS body, co.to_name, co.from_email,
             co.sent_at, co.sent_date_source::text AS sent_date_source, co.received_at, co.despatch_no, co.despatch_date::text AS despatch_date,
             co.created_at,
             cm.id AS copy_mail_id, cm.emailed_at AS copy_emailed_at, cm.status AS copy_status
      FROM correspondence co
      LEFT JOIN LATERAL (
        SELECT m.id, coalesce(m.original_date, m.envelope_date) AS emailed_at, m.status
        FROM mail_message m
        WHERE m.council_id = ${council}::uuid AND m.correspondence_id = co.id
          AND co.direction = 'out'::contact_direction
        ORDER BY (m.status = 'filed') DESC, m.ingested_at
        LIMIT 1
      ) cm ON true
      WHERE co.council_id = ${council}::uuid AND co.case_file_id = ${caseFileId}::uuid
        AND (co.direction = 'in'::contact_direction OR co.sent_at IS NOT NULL)`),
    // Mail on the case that is not a copy of a Council letter (a copy belongs on its
    // letter's line). One the officer said is not a copy files with an inbound letter, so
    // it is here. A message filed elsewhere since no longer points here, and is not.
    tx.execute<Row>(sql`
      SELECT m.id, m.status, coalesce(m.original_subject, m.subject) AS subject,
             coalesce(m.original_from_name, m.envelope_from_name) AS from_name,
             coalesce(m.original_from, m.envelope_from) AS from_address,
             m.original_date, m.original_date_text, m.envelope_date, m.filed_at,
             m.correspondence_id
      FROM mail_message m
      LEFT JOIN correspondence co ON co.id = m.correspondence_id AND co.council_id = ${council}::uuid
      WHERE m.council_id = ${council}::uuid AND m.case_file_id = ${caseFileId}::uuid
        AND coalesce(co.direction = 'out'::contact_direction, false) = false`),
    // Where each paper came from is the attachment that CREATED it: the earliest one that
    // points at it and is not a copy's duplicate. pointAtCaseDuplicates points a copy's
    // attachment at a paper already on the case - the complainant's bill, an upload - and
    // taking that as its origin would relabel the bill "with the copy" and hide it from
    // the committee.
    tx.execute<Row>(sql`
      SELECT d.id, d.title, d.document_class, d.status, d.misfiled_reason, d.created_at,
             d.physical_original_held, d.physical_returned_at,
             dv.original_filename, dv.page_count,
             via.mail_message_id, via.letter_direction, via.letter_kind
      FROM document d
      JOIN document_version dv ON dv.id = d.current_version_id
      LEFT JOIN LATERAL (
        SELECT a.mail_message_id, co.direction AS letter_direction, co.kind AS letter_kind
        FROM mail_attachment a
        JOIN mail_message m ON m.id = a.mail_message_id
        LEFT JOIN correspondence co ON co.id = m.correspondence_id AND co.council_id = ${council}::uuid
        WHERE a.council_id = ${council}::uuid AND a.document_id = d.id
          AND (a.skipped_reason IS NULL OR a.skipped_reason NOT LIKE ${DUPLICATE_REASON_PREFIX + '%'})
        ORDER BY a.created_at, a.id
        LIMIT 1
      ) via ON true
      WHERE d.council_id = ${council}::uuid AND d.case_file_id = ${caseFileId}::uuid`),
    followups.allForCase(tx, ctx, caseFileId),
    tx.execute<Row>(sql`
      SELECT k.id, k.channel, k.direction, k.summary, k.outcome, k.occurred_at,
             ${userName('u')} AS recorded_by
      FROM contact_event k LEFT JOIN app_user u ON u.id = k.recorded_by
      WHERE k.council_id = ${council}::uuid AND k.case_file_id = ${caseFileId}::uuid`),
    tx.execute<Row>(sql`
      SELECT n.id, n.body, n.created_at, n.supersedes_note_id, ${userName('u')} AS created_by
      FROM case_note n LEFT JOIN app_user u ON u.id = n.created_by
      WHERE n.council_id = ${council}::uuid AND n.case_file_id = ${caseFileId}::uuid`),
    rti.forCase(tx, ctx, caseFileId),
    // The complaint as received: the body of the one message the builder takes for it, in
    // its order (earliest by the email's own date, then arrival, then id), and no other.
    withComplaintBody
      ? tx.execute<Row>(sql`
          SELECT m.id, coalesce(m.original_body, m.body_text, '') AS body
          FROM mail_message m
          LEFT JOIN correspondence co ON co.id = m.correspondence_id AND co.council_id = ${council}::uuid
          WHERE m.council_id = ${council}::uuid AND m.case_file_id = ${caseFileId}::uuid
            AND coalesce(co.direction = 'out'::contact_direction, false) = false
          ORDER BY coalesce(m.original_date, m.envelope_date), m.envelope_date, m.id
          LIMIT 1`)
      : Promise.resolve(null),
  ]);
  const complaint = complaintBody?.rows[0];

  const councilFacts = councilRow.rows[0] ?? {};
  return {
    case: {
      id: String(c.id),
      caseNumber: String(c.case_number),
      caseKind: c.case_kind as CaseKind,
      fiscalYear: String(c.fiscal_year),
      registerSlNo: Number(c.register_sl_no),
      state: c.state as CaseState,
      onHold: Boolean(c.on_hold),
      holdReason: text(c.hold_reason),
      heldSince: isoOrNull(c.held_since),
      intakeSource: c.intake_source as IntakeSource,
      externalRefNo: text(c.external_ref_no),
      externalAuthorityName: text(c.external_authority_name),
      externalDueAt: c.external_due_at ? String(c.external_due_at).slice(0, 10) : null,
      summary: String(c.summary ?? ''),
      remarks: text(c.remarks),
      closedAt: isoOrNull(c.closed_at),
      closureReason: (c.closure_reason as ClosureReason | null) ?? null,
      closureNote: text(c.closure_note),
      isBackfilled: Boolean(c.is_backfilled),
      legacyRegisterRef: text(c.legacy_register_ref),
      deletedAt: isoOrNull(c.deleted_at),
      deletionReason: text(c.deletion_reason),
      deletedByName: text(c.deleted_by_name),
    },
    council: {
      name: String(councilFacts.name ?? 'the Council'),
      addressLines: lines(councilFacts.address_lines),
      physicalRegisterRetiredAt: isoOrNull(councilFacts.physical_register_retired_at),
    },
    parties: parties.rows.map((p) => ({
      casePartyId: String(p.case_party_id),
      role: p.role as PartyRole,
      fullName: String(p.full_name),
      mobile: text(p.mobile),
      email: text(p.email),
      addressLines: lines(p.address_lines),
      ageYears: p.age_years === null || p.age_years === undefined ? null : Number(p.age_years),
      sex: text(p.sex),
      isConfidential: Boolean(p.is_confidential),
      note: text(p.note),
    })),
    respondents: respondents.rows.map((r) => ({
      id: String(r.id),
      fullName: String(r.full_name),
      isEstablishment: r.role === 'respondent_establishment',
      registrationNo: text(r.registration_no),
      clinicName: text(r.clinic_name),
      partyNote: text(r.party_note),
      noticeCount: Number(r.notice_count),
      noticeState: String(r.notice_state),
      firstReplyAt: isoOrNull(r.first_reply_at),
      exParteAt: isoOrNull(r.ex_parte_at),
      exParteReason: text(r.ex_parte_reason),
      droppedAt: isoOrNull(r.dropped_at),
      droppedReason: text(r.dropped_reason),
      createdAt: iso(r.created_at),
    })),
    notices: notices.rows.map((n) => ({
      id: String(n.id),
      caseRespondentId: String(n.case_respondent_id),
      seqNo: Number(n.seq_no),
      correspondenceId: text(n.correspondence_id),
      letterKind: (n.letter_kind as CorrespondenceKind | null) ?? null,
      sentAt: isoOrNull(n.sent_at),
      serviceMode: (n.service_mode as ServiceMode | null) ?? null,
      hasServiceProof: n.service_proof_document_id !== null && n.service_proof_document_id !== undefined,
      replyReceivedAt: isoOrNull(n.reply_received_at),
    })),
    milestones: milestones.rows.map((m) => ({
      id: String(m.id),
      milestone: m.milestone as Milestone,
      occurredAt: iso(m.occurred_at),
      dateSource: m.date_source as DateSource,
      caseRespondentId: text(m.case_respondent_id),
      note: text(m.note),
      recordedAt: iso(m.recorded_at),
      recordedBy: text(m.recorded_by),
    })),
    history: history.rows.map((h) => ({
      id: String(h.id),
      event: String(h.event),
      fromState: (h.from_state as CaseState | null) ?? null,
      toState: h.to_state as CaseState,
      reason: text(h.reason),
      actor: text(h.actor),
      isSystem: Boolean(h.is_system),
      occurredAt: iso(h.occurred_at),
      dateSource: (h.date_source as DateSource | null) ?? null,
      recordedAt: isoOrNull(h.recorded_at),
    })),
    letters: letters.rows.map((l) => ({
      id: String(l.id),
      kind: l.kind as CorrespondenceKind,
      direction: l.direction as 'in' | 'out',
      subject: String(l.subject),
      body: withLetterBodies ? String(l.body ?? '') : null,
      toName: text(l.to_name),
      fromEmail: text(l.from_email),
      sentAt: isoOrNull(l.sent_at),
      sentDateSource: (l.sent_date_source as DateSource | null) ?? null,
      receivedAt: isoOrNull(l.received_at),
      despatchNo: text(l.despatch_no),
      despatchDate: text(l.despatch_date),
      createdAt: iso(l.created_at),
      copy: l.copy_mail_id
        ? { mailId: String(l.copy_mail_id), emailedAt: iso(l.copy_emailed_at), status: l.copy_status as MailStatus }
        : null,
    })),
    mail: mail.rows.map((m) => ({
      id: String(m.id),
      status: m.status as MailStatus,
      subject: String(m.subject ?? ''),
      fromName: text(m.from_name),
      fromAddress: String(m.from_address ?? ''),
      originalDate: isoOrNull(m.original_date),
      originalDateText: text(m.original_date_text),
      envelopeDate: iso(m.envelope_date),
      filedAt: isoOrNull(m.filed_at),
      correspondenceId: text(m.correspondence_id),
      body: complaint && String(complaint.id) === String(m.id) ? String(complaint.body ?? '') : null,
    })),
    documents: documents.rows.map((d) => ({
      id: String(d.id),
      title: String(d.title),
      documentClass: d.document_class as DocumentClass,
      status: String(d.status),
      misfiledReason: text(d.misfiled_reason),
      filename: String(d.original_filename),
      createdAt: iso(d.created_at),
      physicalOriginalHeld: Boolean(d.physical_original_held),
      physicalReturnedAt: isoOrNull(d.physical_returned_at),
      // Counted on commit (migration 0023); null for a paper filed before that and not yet
      // counted, and for a PDF that would not open. The history then prints no count.
      pageCount: d.page_count === null || d.page_count === undefined ? null : Number(d.page_count),
      via: d.mail_message_id
        ? {
            mailMessageId: String(d.mail_message_id),
            councilCopy: d.letter_direction === 'out',
            letterKind: d.letter_direction === 'out' ? ((d.letter_kind as CorrespondenceKind | null) ?? null) : null,
          }
        : null,
    })),
    followups: followupRows.map((f) => ({
      id: f.id,
      stage: f.stage,
      status: f.status,
      title: f.title,
      openedOn: f.openedOn,
      dueOn: f.dueOn,
      escalationLevel: f.escalationLevel,
      escalatedFromId: f.escalatedFromId,
      snoozedUntil: f.snoozedUntil,
      satisfiedAt: f.satisfiedAt,
      resolutionNote: f.resolutionNote,
    })),
    contacts: contacts.rows.map((k) => ({
      id: String(k.id),
      channel: String(k.channel),
      direction: String(k.direction),
      summary: String(k.summary),
      outcome: text(k.outcome),
      occurredAt: iso(k.occurred_at),
      recordedBy: text(k.recorded_by),
    })),
    notes: notes.rows.map((n) => ({
      id: String(n.id),
      body: String(n.body),
      createdAt: iso(n.created_at),
      createdBy: text(n.created_by),
      supersedesNoteId: text(n.supersedes_note_id),
    })),
    rti: rtiRows.map((r) => ({
      id: r.id,
      rtiNo: r.rti_no,
      receivedOn: r.received_on,
      dueOn: r.due_on ?? null,
      state: r.state as RtiState,
      decidedOn: r.decided_on,
      replyDespatchedOn: r.reply_despatched_on,
      thirdPartyNoticeSentOn: r.third_party_notice_sent_on,
      thirdPartyNoticeReceivedOn: r.third_party_notice_received_on,
      thirdPartyRepresentationOn: r.third_party_representation_on,
    })),
  };
}

/**
 * Read and build: the office history of one case, as the register holds it now. Without
 * `bodies` the complaint appendix is null and letter texts are null, whatever forCopy is
 * later asked for; forCopy's own nulling stays as the guard.
 */
export async function caseHistoryFor(
  tx: Tx,
  ctx: EngineContext,
  caseFileId: string,
  options: HistoryLoadOptions = {},
): Promise<CaseHistory> {
  const sources = await loadCaseHistorySources(tx, ctx, caseFileId, options);
  return buildCaseHistory(sources, {
    timezone: ctx.config.calendar.timezone,
    noticesBeforeExParte: ctx.config.respondents.noticesBeforeExParte,
  });
}
