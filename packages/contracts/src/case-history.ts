import { z } from 'zod';

/**
 * The Case history: one account of a case, from the complaint's arrival to today, built
 * by @ksdc/core (modules/cases/case-history.ts) from the register's own rows and shown on
 * the case page, printed, and (step 4) issued as numbered copies.
 *
 * Schemas, not only types, because an issued copy is frozen as JSON and read back years
 * later: what it held must be checkable against what this version says a history is.
 * HISTORY_FORMAT goes up whenever the shape changes in a way an old copy would not match.
 *
 * Dates are council-local days (YYYY-MM-DD), never times: many stored times are artificial
 * (06:00 UTC for a typed date), and a printed "11:30" would be a claim nobody made.
 */
export const HISTORY_FORMAT = 1;

export const HISTORY_COPIES = ['office', 'committee'] as const;
export const historyCopySchema = z.enum(HISTORY_COPIES);
export type HistoryCopy = z.infer<typeof historyCopySchema>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const mark = z.enum(['', '†', '‡']);

/** A line under an entry: how a notice was sent, a dispatch number, a copy on file. */
export const historyDetailSchema = z.object({
  text: z.string(),
  /** Shown on the committee copy. Letters, dispatch numbers and copies never are. */
  committee: z.boolean(),
});
export type HistoryDetail = z.infer<typeof historyDetailSchema>;

export const HISTORY_ENTRY_KINDS = [
  'event', // a step recorded on the case (milestones, folded with the history row)
  'state', // a history row that stands alone: hold, resume, cancel, restore
  'system', // written by the register itself: ready for the committee
  'respondent_named',
  'respondent_dropped',
  'letter_sent',
  'letter_received',
  'email_received',
  'email_returned',
  'paper_added',
  'original_returned',
  'reminder',
  'call',
  'note',
  'rti',
] as const;
export type HistoryEntryKind = (typeof HISTORY_ENTRY_KINDS)[number];

/**
 * Where an entry's note (the reason, the officer's words) was read from. The committee
 * copy prints a note only from a table migration 0010 already lets members read, so the
 * printed copy shows them nothing their own login could not.
 */
export const NOTE_SOURCES = ['milestone', 'respondent', 'case_file', 'history', 'reminder', 'other'] as const;

export const historyEntrySchema = z.object({
  type: z.literal('entry'),
  /** Stable across builds of the same record: the table and row it came from. */
  id: z.string(),
  kind: z.enum(HISTORY_ENTRY_KINDS),
  day,
  mark,
  text: z.string(),
  details: z.array(historyDetailSchema),
  note: z.string().nullable(),
  noteSource: z.enum(NOTE_SOURCES).nullable(),
  /** Office copy: the day it was entered, when that was a day or more after it happened. */
  enteredOn: day.nullable(),
  /** Office copy: who recorded it. */
  by: z.string().nullable(),
  committee: z.boolean(),
  /** Entries for one respondent carry their id, so the summary can cite them. */
  respondentId: z.string().nullable(),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

/** "· 4 months with nothing recorded ·" or "· on hold 3 months ·", between two entries. */
export const historyGapSchema = z.object({
  type: z.literal('gap'),
  from: day,
  to: day,
  held: z.boolean(),
  days: z.number().int(),
  text: z.string(),
});
export type HistoryGap = z.infer<typeof historyGapSchema>;

export const timelineItemSchema = z.discriminatedUnion('type', [historyEntrySchema, historyGapSchema]);
export type TimelineItem = z.infer<typeof timelineItemSchema>;

/** One sentence of the Summary of events, with the entries it was built from. */
export const historySentenceSchema = z.object({
  key: z.string(),
  text: z.string(),
  /** The committee copy's wording, or null when the sentence is for the office only. */
  committee: z.string().nullable(),
  refs: z.array(z.string()),
});
export type HistorySentence = z.infer<typeof historySentenceSchema>;

export const historyPartySchema = z.object({
  role: z.string(),
  roleWords: z.string(),
  name: z.string(),
  confidential: z.boolean(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  addressLines: z.array(z.string()),
  /** Age and sex, for a patient who is not the complainant. */
  ageSex: z.string().nullable(),
  note: z.string().nullable(),
});
export type HistoryParty = z.infer<typeof historyPartySchema>;

export const historyNoticeSchema = z.object({
  seqNo: z.number().int(),
  day: day.nullable(),
  mark,
  how: z.string().nullable(),
  letter: z.string().nullable(),
  despatchNo: z.string().nullable(),
  proof: z.string(),
  repliedOn: day.nullable(),
});
export type HistoryNotice = z.infer<typeof historyNoticeSchema>;

export const historyRespondentSchema = z.object({
  id: z.string(),
  name: z.string(),
  isEstablishment: z.boolean(),
  registrationNo: z.string().nullable(),
  clinic: z.string().nullable(),
  position: z.string(),
  notices: z.array(historyNoticeSchema),
  /** "The Council's practice is three notices before ex parte. …" when it matters. */
  threshold: z.string().nullable(),
  exParteReason: z.string().nullable(),
  droppedReason: z.string().nullable(),
});
export type HistoryRespondent = z.infer<typeof historyRespondentSchema>;

export const PAPER_PROVENANCES = ['upload', 'email', 'council_copy'] as const;

export const historyPaperSchema = z.object({
  id: z.string(),
  documentClass: z.string(),
  kindWords: z.string(),
  /** Null when the title is only the filename: a filename tells a reader nothing. */
  title: z.string().nullable(),
  filename: z.string(),
  addedOn: day,
  pages: z.number().int().nullable(),
  verbatim: z.boolean(),
  provenance: z.enum(PAPER_PROVENANCES),
  /** "Received by email - type not confirmed" or "With the copy of …". */
  provenanceWords: z.string().nullable(),
  original: z.string().nullable(),
});
export type HistoryPaper = z.infer<typeof historyPaperSchema>;

export const historyLetterSchema = z.object({
  id: z.string(),
  day: day.nullable(),
  direction: z.enum(['in', 'out']),
  kindWords: z.string(),
  subject: z.string(),
  party: z.string().nullable(),
  despatch: z.string().nullable(),
  /** "copy on file, emailed 3 Mar 2026", or that the copy went back to Inward mail. */
  copy: z.string().nullable(),
  body: z.string().nullable(),
});
export type HistoryLetter = z.infer<typeof historyLetterSchema>;

export const historyReminderSchema = z.object({
  id: z.string(),
  openedOn: day,
  text: z.string(),
});
export type HistoryReminder = z.infer<typeof historyReminderSchema>;

export const historyRtiSchema = z.object({
  rtiNo: z.string(),
  lines: z.array(z.object({ day, text: z.string() })),
  dueOn: day.nullable(),
  state: z.string(),
});
export type HistoryRti = z.infer<typeof historyRtiSchema>;

export const historyNoteSchema = z.object({ text: z.string(), office: z.boolean(), committee: z.boolean() });
export type HistoryNote = z.infer<typeof historyNoteSchema>;

export const historyBandSchema = z.object({
  kind: z.enum(['cancelled', 'on_hold', 'closed', 'backfilled']),
  text: z.string(),
  committee: z.boolean(),
});
export type HistoryBand = z.infer<typeof historyBandSchema>;

export const caseHistorySchema = z.object({
  format: z.literal(HISTORY_FORMAT),
  copy: historyCopySchema,
  caseId: z.string(),
  header: z.object({
    councilName: z.string(),
    councilAddress: z.array(z.string()),
    caseNumber: z.string(),
    registerSlNo: z.number().int(),
    kindWords: z.string(),
    /**
     * Always false. From when an ethics notice was going to be a kind of case; it never was
     * one, and has its own register. Kept because issued copies of a history carry it, and
     * a copy is read back exactly as it was issued.
     */
    isEthics: z.boolean(),
    fiscalYear: z.string(),
    summary: z.string(),
    /** "No complainant recorded", where the case has none. */
    noComplainant: z.string().nullable(),
    intakeSource: z.string(),
    referredBy: z.string().nullable(),
    referenceNo: z.string().nullable(),
    /** Office copy only. */
    referrerDueOn: day.nullable(),
    state: z.string(),
    closureNote: z.string().nullable(),
    /** Office copy only: the officer's own reading, kept from members as prejudicial. */
    remarks: z.string().nullable(),
    cancelled: z.boolean(),
  }),
  bands: z.array(historyBandSchema),
  summary: z.array(historySentenceSchema),
  parties: z.array(historyPartySchema),
  respondents: z.array(historyRespondentSchema),
  /** Section 3a: the dentist's explanation and the expert report, listed. */
  explanations: z.object({
    papers: z.array(historyPaperSchema),
    noExplanation: z.boolean(),
    /** Papers received by email whose kind is not confirmed (not those with a copy). */
    unconfirmedByEmail: z.number().int(),
  }),
  timeline: z.array(timelineItemSchema),
  letters: z.array(historyLetterSchema),
  papers: z.array(historyPaperSchema),
  withdrawn: z.object({ count: z.number().int(), reasons: z.array(z.string()) }),
  reminders: z.array(historyReminderSchema),
  rti: z.array(historyRtiSchema),
  notes: z.array(historyNoteSchema),
  /** Appendix A, the complaint as received: office copy, and only when asked for. */
  complaint: z.object({ from: z.string(), subject: z.string(), sent: z.string(), body: z.string() }).nullable(),
});
export type CaseHistory = z.infer<typeof caseHistorySchema>;

export interface HistoryCopyOptions {
  /** Appendix A on the office copy. Off unless asked for (decision 7). */
  complaint?: boolean;
  /** Appendix B, the letter texts, on the office copy. Off unless asked for. */
  letters?: boolean;
}

// ─── Issued copies (step 4) ──────────────────────────────────────────────────

/**
 * Why a numbered copy was issued. Every copy that leaves the officer's desk is issued to a
 * named person for one of these (decision 4): the office's own file, a member of the
 * committee, or someone outside the Council. A copy for someone outside defaults to the
 * committee copy's content; the officer still decides what may go out.
 */
export const ISSUED_COPY_PURPOSES = ['office_record', 'committee', 'outside'] as const;
export const issuedCopyPurposeSchema = z.enum(ISSUED_COPY_PURPOSES);
export type IssuedCopyPurpose = z.infer<typeof issuedCopyPurposeSchema>;

export const ISSUED_COPY_PURPOSE_WORDS: Record<IssuedCopyPurpose, string> = {
  office_record: "For the office's own file",
  committee: 'For a member of the committee',
  outside: 'For someone outside the Council',
};

/** The numbering series of issued copies: KSDC/CH/2026-27/0001. */
export const CASE_HISTORY_SERIES = 'CASE_HISTORY';
export const CASE_HISTORY_NUMBER_PREFIX = 'CH';

/**
 * Whether two typed recipients are the same person, as a replacement needs: the same words,
 * whatever the case, spacing, full stops or commas ("Dr Asha  Rao" and "dr. asha rao"). A
 * replacement goes to the person the copy it replaces went to; a copy for anyone else is a
 * new copy, not a replacement.
 */
export function sameRecipient(a: string, b: string): boolean {
  const key = (s: string) => s.toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  return key(a) === key(b);
}

/** One issued copy, as the case page and the Case history page list them. No contents. */
export interface IssuedCopySummary {
  id: string;
  caseFileId: string;
  copyNo: string;
  copy: HistoryCopy;
  purpose: IssuedCopyPurpose;
  recipient: string;
  /** Set on a per-member committee copy: the member's account. */
  recipientUserId: string | null;
  /** Office copy: whether the complaint and the letters in full were ticked. */
  complaint: boolean;
  letters: boolean;
  /** The council-local day it was issued (YYYY-MM-DD). */
  issuedOn: string;
  issuedBy: string | null;
  contentSha256: string;
  replacesCopyNo: string | null;
  replacementReason: string | null;
  /** The later copy that replaced this one, if any. */
  replacedByCopyNo: string | null;
}

/** A current committee member with an active account, offered for a per-member copy. */
export interface CommitteeMemberChoice {
  userId: string;
  name: string;
}

/** An issued copy opened again: what was frozen, and how the record has moved since. */
export interface OpenedIssuedCopy extends IssuedCopySummary {
  question: string | null;
  options: { complaint: boolean; letters: boolean };
  formatVersion: number;
  /** The frozen history, exactly as issued. */
  snapshot: CaseHistory;
  /** The audit chain's number for the issue, printed as "Reference R-<n>". */
  reference: number;
  /** The stored contents still give the fingerprint recorded when the copy was issued. */
  intact: boolean;
  /** Changes recorded on the case since the copy was issued (see CaseHistoryCopyService). */
  changesSince: number;
}
