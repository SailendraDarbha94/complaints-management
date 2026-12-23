import { z } from 'zod';
import {
  ETHICS_EMAIL_SOURCES,
  ETHICS_MEDIA,
  ETHICS_OUTCOMES,
  ETHICS_SOURCES,
  SERVICE_MODES,
} from '@ksdc/contracts';

/**
 * What the ethics-notice endpoints accept.
 *
 * Declared once, here, because opening a notice and changing one take the same details and
 * two copies of a list this long would drift. Every message is written for the officer:
 * a body that fails here answers 400 with these words, not a field path.
 */

/**
 * The kinds of paper filed on a notice: the proof of the violation, what the dentist sent
 * back, and proof that the notice went. Client-safe, so the upload form offers the same list
 * the route accepts.
 */
export const ETHICS_DOCUMENT_CLASSES = [
  'violation_evidence',
  'respondent_explanation',
  'service_proof',
  'other',
] as const;

export const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD.');

/** A notice's id from the address. A cut-short link answers 400, not a database error. */
export const NOTICE_ID = z.string().uuid('That is not a notice.');

const optionalText = (max: number) => z.string().trim().max(max).nullish();

const violation = z.object({
  code: z.string().trim().min(1).max(60),
  label: z.string().trim().max(300).nullish(),
  clauses: z.array(z.string().trim().max(20)).max(12).nullish(),
});

/** Everything about a notice that can be changed before it is sent. */
export const noticeDetails = z.object({
  foundOn: ISO_DATE,
  source: z.enum(ETHICS_SOURCES),
  sourceNote: optionalText(1000),
  dentistName: z.string().trim().min(1, 'The name of the dentist.').max(200),
  registrationNo: optionalText(60),
  clinicName: optionalText(200),
  place: optionalText(120),
  addressLines: z.array(z.string().trim().max(200)).max(8).optional(),
  mobile: optionalText(32),
  violations: z.array(violation).max(30),
  whatWasFound: z.string().trim().min(1, 'What was found, in a few lines.').max(4000),
  medium: z.enum(ETHICS_MEDIA).nullish(),
  link: optionalText(500),
  asksToStop: z.boolean(),
  asksForExplanation: z.boolean(),
  replyDays: z.number().int().min(1).max(90).optional(),
});

export const openNotice = noticeDetails.extend({
  // Checked properly by the service, which says what is wrong in the officer's words.
  email: optionalText(254),
  emailSource: z.enum(ETHICS_EMAIL_SOURCES).nullish(),
  emailSourceNote: optionalText(500),
});

export const emailSearch = z.object({
  email: z.string().trim().max(254).nullable().optional(),
  emailSource: z.enum(ETHICS_EMAIL_SOURCES).nullable().optional(),
  emailSourceNote: z.string().trim().max(500).nullable().optional(),
  mobile: z.string().trim().max(32).nullable().optional(),
  searchNotes: z.string().trim().max(4000).nullable().optional(),
});

export const saveWording = z.object({
  subject: z.string().trim().min(1, 'The subject line.').max(300),
  body: z.string().min(1, 'The wording of the notice.').max(20000),
});

export const recordSent = z.object({
  sentOn: ISO_DATE,
  sentBy: z.enum(SERVICE_MODES),
  /** The office-wide outward number, typed in after the letter is stamped. Never minted. */
  despatchNo: optionalText(60),
});

export const recordReply = z.object({
  receivedOn: ISO_DATE,
  summary: z.string().trim().min(1, 'What the reply said.').max(8000),
  fromEmail: optionalText(254),
});

export const recordOutcome = z.object({
  outcome: z.enum(ETHICS_OUTCOMES),
  note: optionalText(2000),
  on: ISO_DATE,
});

export const cancelNotice = z.object({
  reason: z.string().trim().min(1, 'Why the notice is being cancelled.').max(500),
});

export const lookupDentist = z.object({ q: z.string().trim().max(120) });
