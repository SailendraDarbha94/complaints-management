import { z } from 'zod';

/**
 * Ethics notices: the vocabulary of the third register.
 *
 * The Council writes to a dentist when it finds the dentist breaking the Code of Ethics.
 * There is no complainant, no hearing and no reminder: the notice is found, addressed,
 * sent, and sometimes answered. Everything here is the words for those four things.
 *
 * These lists are text columns with CHECK constraints in the database (migration 0027),
 * not enum types, so each tuple below must match its CHECK. A test in @ksdc/db says so.
 */

const tuple = <T extends readonly [string, ...string[]]>(v: T) => v;

/** How the Council came to know. */
export const ETHICS_SOURCES = tuple([
  'council_noticed',
  'reported_by_dentist',
  'reported_by_public',
  'forwarded_by_authority',
  'other',
] as const);
export const ethicsSourceSchema = z.enum(ETHICS_SOURCES);
export type EthicsSource = z.infer<typeof ethicsSourceSchema>;

export const ETHICS_SOURCE_WORDS: Record<EthicsSource, string> = {
  council_noticed: 'Noticed by the Council',
  reported_by_dentist: 'Reported by a dentist',
  reported_by_public: 'Reported by a member of the public',
  forwarded_by_authority: 'Forwarded by an authority',
  other: 'Other',
};

/** Where the violation was seen. */
export const ETHICS_MEDIA = tuple([
  'instagram',
  'facebook',
  'youtube',
  'whatsapp',
  'website',
  'google_listing',
  'newspaper',
  'signboard',
  'pamphlet',
  'clinic_visit',
  'other',
] as const);
export const ethicsMediumSchema = z.enum(ETHICS_MEDIA);
export type EthicsMedium = z.infer<typeof ethicsMediumSchema>;

export const ETHICS_MEDIUM_WORDS: Record<EthicsMedium, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  whatsapp: 'WhatsApp',
  website: 'Website',
  google_listing: 'Google listing',
  newspaper: 'Newspaper or magazine',
  signboard: 'Signboard or hoarding',
  pamphlet: 'Pamphlet or handbill',
  clinic_visit: 'Seen at the clinic',
  other: 'Other',
};

/** Where the dentist's email address was found. */
export const ETHICS_EMAIL_SOURCES = tuple([
  'registration_records',
  'website_or_social',
  'phone_call',
  'earlier_record',
  'other',
] as const);
export const ethicsEmailSourceSchema = z.enum(ETHICS_EMAIL_SOURCES);
export type EthicsEmailSource = z.infer<typeof ethicsEmailSourceSchema>;

export const ETHICS_EMAIL_SOURCE_WORDS: Record<EthicsEmailSource, string> = {
  registration_records: 'Council registration records',
  website_or_social: 'Clinic website or social media',
  phone_call: 'Phone call to the clinic',
  earlier_record: 'An earlier notice or case',
  other: 'Other',
};

/**
 * How it ended, once somebody says so. `withdrawn` is the Council taking back a notice it
 * SENT; a notice opened by mistake and never sent is cancelled instead, which is not an
 * outcome.
 */
export const ETHICS_OUTCOMES = tuple([
  'complied',
  'explained',
  'disputed',
  'no_reply',
  'withdrawn',
  'other',
] as const);
export const ethicsOutcomeSchema = z.enum(ETHICS_OUTCOMES);
export type EthicsOutcome = z.infer<typeof ethicsOutcomeSchema>;

export const ETHICS_OUTCOME_WORDS: Record<EthicsOutcome, string> = {
  complied: 'Complied',
  explained: 'Explanation accepted',
  disputed: 'Disputed by the dentist',
  no_reply: 'No reply',
  withdrawn: 'Withdrawn by the Council',
  other: 'Other',
};

/** Outcomes that say nothing by themselves: the register asks for a note with them. */
export const ETHICS_OUTCOMES_NEEDING_NOTE: readonly EthicsOutcome[] = ['withdrawn', 'other'];

/**
 * One violation as cited on a notice: what was ticked, in the words and with the clause
 * numbers the list carried that day. Stored on the notice, so a later correction to the
 * list never changes what an old notice says it cited.
 */
export const ethicsViolationCitedSchema = z.object({
  code: z.string().min(1).max(60),
  label: z.string().min(3).max(300),
  clauses: z.array(z.string().min(1).max(20)).max(12),
});
export type EthicsViolationCited = z.infer<typeof ethicsViolationCitedSchema>;

/** The code of the one entry whose words the officer types. */
export const ETHICS_OTHER_VIOLATION = 'other';

/**
 * Where a notice stands. Derived, never stored: it is a reading of four columns, and a
 * stored copy would be one more thing to drift.
 *
 *   cancelled     opened by mistake, never sent
 *   email_needed  not sent, and no address to send it to
 *   ready         not sent, address in hand
 *   sent          sent; nothing has come back and nobody has said how it ended
 *   replied       sent, and a reply is on the file
 *   finished      somebody recorded how it ended
 */
export const ETHICS_STATUSES = tuple([
  'cancelled',
  'email_needed',
  'ready',
  'sent',
  'replied',
  'finished',
] as const);
export type EthicsStatus = (typeof ETHICS_STATUSES)[number];

export interface EthicsStatusFacts {
  cancelledAt: string | Date | null;
  sentOn: string | null;
  email: string | null;
  replyReceivedOn: string | null;
  outcome: EthicsOutcome | null;
}

export function ethicsStatus(n: EthicsStatusFacts): EthicsStatus {
  if (n.cancelledAt) return 'cancelled';
  if (!n.sentOn) return n.email?.trim() ? 'ready' : 'email_needed';
  if (n.outcome) return 'finished';
  return n.replyReceivedOn ? 'replied' : 'sent';
}

/** What the list and the page say for a status. A finished notice says how it ended. */
export function ethicsStatusWords(n: EthicsStatusFacts): string {
  switch (ethicsStatus(n)) {
    case 'cancelled':
      return 'Cancelled';
    case 'email_needed':
      return 'Email address needed';
    case 'ready':
      return 'Ready to send';
    case 'sent':
      return 'Sent, no reply recorded';
    case 'replied':
      return 'Reply received';
    case 'finished':
      return ETHICS_OUTCOME_WORDS[n.outcome!];
  }
}

/** The reference line on a notice. Not "Complaint No." - it is a different register. */
export function ethicsReferenceLine(noticeNo: string): string {
  return `Ref: Notice No. ${noticeNo}`;
}

/**
 * The two letter kinds an ethics notice's own letter is filed under. They are never letters
 * on a case: the case composer does not offer them, a draft of one on a case is refused,
 * and a copy of a Council letter is never taken for one.
 *
 * Checked by kind rather than by the absence of a template, because a council's database
 * may still hold a template for each from before the register existed - nothing is ever
 * deleted - and those rows must simply never be used.
 */
export const ETHICS_NOTICE_LETTER_KINDS = ['ethics_explanation', 'ethics_cease_desist'] as const;

export function isEthicsNoticeLetter(kind: string): boolean {
  return (ETHICS_NOTICE_LETTER_KINDS as readonly string[]).includes(kind);
}

/** The letter kind a notice is filed as: an existing kind, by what the notice asks. */
export function ethicsLetterKind(asksToStop: boolean): 'ethics_cease_desist' | 'ethics_explanation' {
  return asksToStop ? 'ethics_cease_desist' : 'ethics_explanation';
}
