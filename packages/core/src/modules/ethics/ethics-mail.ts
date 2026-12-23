import { sql } from 'drizzle-orm';
import type { Tx } from '@ksdc/db';
import { CASE_NUMBER_RE, ethicsStatusWords, type EthicsOutcome } from '@ksdc/contracts';
import { ConflictError, DomainError, NotFoundError } from '../../common/domain-error.js';
import { Logger } from '../../common/logger.js';
import { todayIn, type IsoDate } from '../../common/working-days.js';
import type { DocumentsService } from '../documents/documents.service.js';
import type { EngineContext } from '../followups/followup.service.js';
import type { MailAssistantHook } from '../mail/mail-intake.service.js';
import type { EthicsService } from './ethics.service.js';

/**
 * A dentist's emailed reply, from Inward mail onto its notice.
 *
 * Kept out of MailIntakeService on purpose. That service decides what a message is to the
 * COMPLAINTS register - a new complaint, a letter on a case, a copy of the Council's own -
 * and files mail by itself when a case number is quoted. Nothing here does that:
 *
 *   - It only ever SUGGESTS. A notice is offered when the message quotes its number or
 *     comes from the address it was sent to, and the officer files it with one press. A
 *     From line and a subject line can be written by anybody.
 *
 *   - It does not touch the sender rule. A council that takes complaints only as forwards
 *     from its Registrar's address sets every other sender aside on arrival, and a dentist
 *     answering a notice directly is such a sender. That rule stands; the reply is offered
 *     from "Set aside" exactly as from the tray, and can be filed from either.
 *
 *   - It opens no reminder and ends none. There are none on this register.
 *
 * Which notice a message might answer is worked out when the message is read, not stored
 * when it arrives: a suggestion kept from arrival is stale the day a notice is sent.
 */

/** A notice a message looks like a reply to. */
export interface NoticeCandidate {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
  sentOn: IsoDate;
  statusWords: string;
  /** Why it is offered, in the officer's words. Shown on the card. */
  because: string;
}

/** What a tray card needs: the first notice the message looks like a reply to. */
export interface NoticeHint {
  ethicsNoticeId: string;
  noticeNo: string;
  because: string;
}

/** A sent notice, as the "file under another notice" picker lists it. */
export interface NoticeChoice {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
  sentOn: IsoDate;
}

/** The notice a filed message is on. */
export interface FiledNotice {
  ethicsNoticeId: string;
  noticeNo: string;
  dentistName: string;
}

type SentNotice = {
  id: string;
  notice_no: string;
  dentist_name: string;
  email: string | null;
  sent_on: IsoDate;
  reply_received_on: IsoDate | null;
  outcome: EthicsOutcome | null;
};

/** What is read of a message to decide which notice it answers. */
interface Searched {
  subject: string;
  body: string;
  senders: string[];
}

/** Every distinct notice number in a text. A new RegExp each call: see matching.ts. */
function noticeNumbersIn(text: string): string[] {
  if (!text) return [];
  return [
    ...new Set(
      [...text.matchAll(new RegExp(CASE_NUMBER_RE.source, 'g'))]
        .filter((m) => m[2] === 'ETH')
        .map((m) => m[0].toUpperCase()),
    ),
  ];
}

/**
 * The notices a message looks like a reply to, the strongest reason first: its number in
 * the subject, its number in the text, then the address it was sent to. Pure.
 */
export function noticesAnswering(notices: readonly SentNotice[], m: Searched): NoticeCandidate[] {
  const inSubject = noticeNumbersIn(m.subject);
  const inBody = noticeNumbersIn(m.body);
  const senders = new Set(m.senders.map((s) => s.trim().toLowerCase()).filter(Boolean));

  const ranked: Array<{ n: SentNotice; rank: number; because: string }> = [];
  for (const n of notices) {
    const no = n.notice_no.toUpperCase();
    if (inSubject.includes(no)) {
      ranked.push({ n, rank: 0, because: `The subject quotes ${n.notice_no}.` });
    } else if (inBody.includes(no)) {
      ranked.push({ n, rank: 1, because: `The message quotes ${n.notice_no}.` });
    } else if (n.email && senders.has(n.email.toLowerCase())) {
      ranked.push({ n, rank: 2, because: `It is from ${n.email}, the address this notice was sent to.` });
    }
  }
  // Within a reason, the notice sent last: a dentist answers the latest letter.
  ranked.sort((a, b) => a.rank - b.rank || b.n.sent_on.localeCompare(a.n.sent_on));
  return ranked.map(({ n, because }) => ({
    ethicsNoticeId: n.id,
    noticeNo: n.notice_no,
    dentistName: n.dentist_name,
    sentOn: n.sent_on,
    statusWords: ethicsStatusWords({
      cancelledAt: null,
      sentOn: n.sent_on,
      email: n.email,
      replyReceivedOn: n.reply_received_on,
      outcome: n.outcome,
    }),
    because,
  }));
}

export class EthicsMailService {
  private readonly log = new Logger('ethics-mail');

  constructor(
    private readonly ethics: EthicsService,
    private readonly documents: DocumentsService,
    /** Read when needed, not held: the assistant is built after the mail service. */
    private readonly assistant: () => MailAssistantHook | null = () => null,
  ) {}

  /** Every notice that has gone and was not cancelled: the only ones a reply can be on. */
  private async sentNotices(tx: Tx, ctx: EngineContext): Promise<SentNotice[]> {
    const rows = await tx.execute<SentNotice>(sql`
      SELECT id, notice_no, dentist_name, email, sent_on::text AS sent_on,
             reply_received_on::text AS reply_received_on, outcome
      FROM ethics_notice
      WHERE council_id = ${ctx.councilId}::uuid AND sent_on IS NOT NULL AND cancelled_at IS NULL
      ORDER BY sent_on DESC, register_sl_no DESC
    `);
    return rows.rows;
  }

  /**
   * For the tray's cards: which of these messages looks like a reply to a notice. By the
   * subject and the sender only - a card does not carry the body. One query for the page.
   */
  async hintsFor(
    tx: Tx,
    ctx: EngineContext,
    messages: ReadonlyArray<{
      id: string;
      subject: string;
      original_subject: string | null;
      envelope_from: string;
      original_from: string | null;
    }>,
  ): Promise<Map<string, NoticeHint>> {
    const hints = new Map<string, NoticeHint>();
    if (messages.length === 0) return hints;
    const notices = await this.sentNotices(tx, ctx);
    if (notices.length === 0) return hints;
    for (const m of messages) {
      const [first] = noticesAnswering(notices, {
        subject: [m.subject, m.original_subject ?? ''].join('\n'),
        body: '',
        senders: [m.original_from, m.envelope_from].filter((a): a is string => Boolean(a)),
      });
      if (first) {
        hints.set(m.id, { ethicsNoticeId: first.ethicsNoticeId, noticeNo: first.noticeNo, because: first.because });
      }
    }
    return hints;
  }

  /**
   * For a message's own page: the notices it looks like a reply to, and - once filed - the
   * notice it is on.
   */
  async forMessage(
    tx: Tx,
    ctx: EngineContext,
    mailMessageId: string,
  ): Promise<{ candidates: NoticeCandidate[]; filedOn: FiledNotice | null; sent: NoticeChoice[] }> {
    const m = await this.find(tx, ctx, mailMessageId);
    if (!m) return { candidates: [], filedOn: null, sent: [] };

    if (m.ethics_notice_id) {
      const on = await tx.execute<{ id: string; notice_no: string; dentist_name: string }>(sql`
        SELECT id, notice_no, dentist_name FROM ethics_notice
        WHERE council_id = ${ctx.councilId}::uuid AND id = ${m.ethics_notice_id}::uuid
      `);
      const n = on.rows[0];
      return {
        candidates: [],
        filedOn: n ? { ethicsNoticeId: n.id, noticeNo: n.notice_no, dentistName: n.dentist_name } : null,
        sent: [],
      };
    }
    // A message already on a case is not offered a notice as well.
    if (m.status === 'filed') return { candidates: [], filedOn: null, sent: [] };

    const notices = await this.sentNotices(tx, ctx);
    return {
      candidates: noticesAnswering(notices, {
        subject: [m.subject, m.original_subject ?? ''].join('\n'),
        body: [m.body_text ?? '', m.original_body ?? ''].join('\n'),
        senders: [m.original_from, m.envelope_from].filter((a): a is string => Boolean(a)),
      }),
      filedOn: null,
      // Every notice a reply could be on, newest first: for a reply that names no number
      // and comes from an address the notice did not go to.
      sent: notices.slice(0, 200).map((n) => ({
        ethicsNoticeId: n.id,
        noticeNo: n.notice_no,
        dentistName: n.dentist_name,
        sentOn: n.sent_on,
      })),
    };
  }

  /**
   * File a message under a notice as the dentist's reply.
   *
   * From the tray or from "Set aside": a reply the sender rule turned away on arrival is
   * still a reply. The message's own date is kept as when it came; its files go on the
   * notice as what the dentist sent; and the message leaves the tray as filed.
   */
  async fileOnNotice(
    tx: Tx,
    ctx: EngineContext,
    args: { mailMessageId: string; ethicsNoticeId: string },
    now?: Date,
  ): Promise<{ noticeNo: string; documentsFiled: number; documentsHeld: number }> {
    const m = await this.find(tx, ctx, args.mailMessageId);
    if (!m) throw new NotFoundError('That message is not in the tray.');
    if (m.status === 'filed') {
      throw new ConflictError(
        m.ethics_notice_id ? 'That message is already filed under a notice.' : 'That message is already on a case.',
      );
    }
    const notice = await this.ethics.mustFind(tx, ctx, args.ethicsNoticeId);
    if (notice.cancelled_at) throw new ConflictError('That notice was cancelled.');
    if (!notice.sent_on) {
      throw new DomainError(
        `${notice.notice_no} has not been sent yet, so nothing can be a reply to it. Record ` +
          'it as sent first.',
      );
    }

    // The dentist's own message and address, not the office's that passed it on.
    const from = m.original_from ?? m.envelope_from;
    const body = (m.original_body ?? m.body_text ?? '').trim();
    const receivedAt = new Date(m.original_date ?? m.envelope_date);
    const tz = ctx.config.calendar.timezone;

    // A Message-ID is unique per council on a letter and can legitimately repeat on mail,
    // so it goes on this letter only if no other holds it (as when mail is filed on a case).
    let messageId: string | null = m.message_id;
    if (messageId) {
      const taken = await tx.execute<{ id: string }>(sql`
        SELECT id FROM correspondence
        WHERE council_id = ${ctx.councilId}::uuid AND message_id = ${messageId} LIMIT 1
      `);
      if (taken.rows.length > 0) messageId = null;
    }

    const { correspondenceId } = await this.ethics.recordReply(
      tx,
      ctx,
      {
        ethicsNoticeId: notice.id,
        receivedOn: todayIn(tz, receivedAt),
        receivedAt,
        summary: body || '(The email had no text. See the files that came with it.)',
        fromEmail: from,
        subject: m.original_subject ?? m.subject,
        messageId,
      },
      now,
    );

    // Each file in its own savepoint, as on a case: one that will not go leaves the others
    // and the filing alone. It stays staged, and the page says it did not reach the notice.
    const staged = await tx.execute<{ id: string; filename: string; staging_key: string }>(sql`
      SELECT id, filename, staging_key FROM mail_attachment
      WHERE council_id = ${ctx.councilId}::uuid AND mail_message_id = ${m.id}::uuid
        AND staging_key IS NOT NULL AND document_id IS NULL
      ORDER BY created_at
    `);
    let filed = 0;
    for (const a of staged.rows) {
      try {
        await tx.transaction(async (sp) => {
          const committed = await this.documents.commit(sp, ctx, {
            ethicsNoticeId: notice.id,
            storageKey: a.staging_key,
            title: a.filename,
            originalFilename: a.filename,
            documentClass: 'respondent_explanation',
          });
          await sp.execute(sql`
            UPDATE mail_attachment SET document_id = ${committed.documentId}::uuid
            WHERE id = ${a.id}::uuid
          `);
        });
        filed++;
      } catch (err) {
        this.log.warn(
          `${a.filename} did not reach notice ${notice.notice_no}: ` +
            (err instanceof Error ? err.message : String(err)),
        );
      }
    }

    // case_file_id is cleared: a message sent back from a case cancelled as opened in error
    // still names that case, and a message is on a case or under a notice, never both.
    await tx.execute(sql`
      UPDATE mail_message
      SET status = 'filed', ethics_notice_id = ${notice.id}::uuid, case_file_id = NULL,
          correspondence_id = ${correspondenceId}::uuid,
          matched_rung = 'officer'::mail_match_rung,
          filed_at = now(), filed_by = ${ctx.userId ?? null}
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${m.id}::uuid
    `);

    await this.tellAssistant(tx, ctx, m.id, notice.notice_no);
    this.log.log(`message ${m.id} filed under ${notice.notice_no}`);
    return { noticeNo: notice.notice_no, documentsFiled: filed, documentsHeld: staged.rows.length - filed };
  }

  /**
   * The mail assistant reads the tray for the COMPLAINTS register, and to that register a
   * reply to an ethics notice is not a complaint. So it is told what it is told when a
   * message is set aside - which keeps its agreement figure honest (a "not a complaint"
   * reading was right) and leaves no suggestion pending on a message that has been dealt
   * with. In a savepoint, and never allowed to fail the filing: see MailIntakeService.
   */
  private async tellAssistant(tx: Tx, ctx: EngineContext, mailMessageId: string, noticeNo: string): Promise<void> {
    const hook = this.assistant();
    if (!hook) return;
    try {
      await tx.transaction((sp) =>
        hook.officerActed(sp, ctx, mailMessageId, {
          action: 'set_aside',
          reason: `Not a complaint: filed under ethics notice ${noticeNo}.`,
        }),
      );
    } catch (err) {
      this.log.warn(
        `the assistant's record for message ${mailMessageId} was not updated: ` +
          (err instanceof Error ? err.message : String(err)),
      );
    }
  }

  private async find(tx: Tx, ctx: EngineContext, id: string) {
    const rows = await tx.execute<{
      id: string;
      status: 'unfiled' | 'filed' | 'dismissed';
      subject: string;
      original_subject: string | null;
      body_text: string | null;
      original_body: string | null;
      envelope_from: string;
      original_from: string | null;
      envelope_date: Date;
      original_date: Date | null;
      message_id: string | null;
      ethics_notice_id: string | null;
    }>(sql`
      SELECT id, status, subject, original_subject, body_text, original_body, envelope_from,
             original_from, envelope_date, original_date, message_id, ethics_notice_id
      FROM mail_message
      WHERE council_id = ${ctx.councilId}::uuid AND id = ${id}::uuid
    `);
    return rows.rows[0] ?? null;
  }
}
