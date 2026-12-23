import { z } from 'zod';
import { ETHICS_OTHER_VIOLATION } from '@ksdc/contracts';

/**
 * What an ethics notice can cite, and what it says.
 *
 * The list is the Revised Dentists (Code of Ethics) Regulations, 2014 (Dental Council of
 * India, notified 27 June 2014), read for the things a council actually writes to a
 * dentist about - almost all of it Chapter 6, "Unethical Acts", clauses 8.1 to 8.15 -
 * together with the practices the Karnataka State Dental Council's own public notice of
 * 2 January 2025 names, and those the National Dental Commission's Ethics and Dental
 * Registration Board named in its advisory of 14 October 2026.
 *
 * THE CLAUSE NUMBERS WERE TAKEN FROM A THIRD-PARTY TRANSCRIPTION of the Regulations, not
 * from the Gazette: the official scans would not open. They are to be checked against the
 * office copy before the first real notice goes out. Correcting one is an edit to this
 * file; notices already sent keep the numbers they cited, because each notice stores its
 * own copy of what was ticked.
 *
 * The Regulations are national, so this list is the shipped default for every council. A
 * council that wants its own list or wording sets `ethics` in its configuration.
 *
 * Which ACT the notice names is deliberately not here. The National Dental Commission
 * Act, 2023 was reported in force from 19 March 2026 and the Dentists Act, 1948 repealed
 * with it, but the text of the saving clause could not be read. The wording below rests
 * on the Regulations alone, which the Commission's own board was still citing in October
 * 2026. The Registrar settles the rest.
 */

export const ethicsViolationSchema = z.object({
  /** Stable. Stored on every notice that cites it. */
  code: z.string().regex(/^[a-z0-9_]{2,60}$/),
  /** What the officer ticks, and what the notice prints. */
  label: z.string().min(3).max(300),
  /** Clause numbers of the Regulations, as printed there. */
  clauses: z.array(z.string().min(1).max(20)).max(12),
});
export type EthicsViolation = z.infer<typeof ethicsViolationSchema>;

export const ethicsWordingSchema = z.object({
  /** The subject line. The notice number is added after it. */
  subject: z.string().min(3),
  /** The "Sub:" line of the letter. */
  subjectLine: z.string().min(3),
  /** Before the officer's own account of what was found. `{council}` is the name. */
  opening: z.string().min(3),
  /** Before the list of clauses. */
  violationIntro: z.string().min(3),
  /** `{days}` is replaced by the number of days. */
  stop: z.string().min(3),
  explain: z.string().min(3),
  stopAndExplain: z.string().min(3),
  consequence: z.string().min(3),
  quoteNumber: z.string().min(3),
});
export type EthicsWording = z.infer<typeof ethicsWordingSchema>;

export const ethicsConfigSchema = z.object({
  /** Days the notice gives the dentist, unless the officer changes it. */
  replyDays: z.number().int().min(1).max(90),
  violations: z.array(ethicsViolationSchema).min(1),
  wording: ethicsWordingSchema,
});
export type EthicsConfig = z.infer<typeof ethicsConfigSchema>;

export const ETHICS_VIOLATIONS: readonly EthicsViolation[] = [
  {
    code: 'advert_false_promises',
    label:
      'Advertisement involving demeaning solicitation or false promises, including on social media',
    clauses: ['8.1.1'],
  },
  {
    code: 'advert_corporate_or_camps',
    label:
      'Advertising through a corporate body, or through camps or handbills aimed at schools, old-age homes or other vulnerable groups',
    clauses: ['8.1.2'],
  },
  {
    code: 'advert_rebates',
    label: 'Publicity promising rebates, discounts or other benefits',
    clauses: ['8.1.3'],
  },
  {
    code: 'agents_canvassers',
    label: 'Using agents or canvassers to bring patients',
    clauses: ['8.1.4'],
  },
  {
    code: 'signboard_too_large',
    label: 'Signboard of a disproportionately large size',
    clauses: ['8.1.5'],
  },
  {
    code: 'product_endorsement',
    label: 'Endorsing a commercial product',
    clauses: ['8.1.6', '8.15.5'],
  },
  {
    code: 'surrogate_advertising',
    label:
      'Educational television, magazine or online content that carries the name, address or telephone number of the dentist or clinic',
    clauses: ['8.1.8', '8.1.9'],
  },
  {
    code: 'soliciting_self_promotion',
    label:
      'Soliciting patients or self-promotion, including patient testimonials and before-and-after photographs',
    clauses: ['8.2'],
  },
  {
    code: 'claims_of_superiority',
    label: 'Claiming to be the best, the first or superior to other dentists',
    clauses: ['8.2.7', '8.2.8'],
  },
  {
    code: 'misleading_website',
    label: 'Website content that is not factual or that misleads',
    clauses: ['8.2.9'],
  },
  {
    code: 'own_photograph',
    label: 'Own photograph on a signboard or letterhead',
    clauses: ['8.3.1'],
  },
  {
    code: 'signboard_beyond_name',
    label:
      'Signboard carrying more than name and qualifications, using flashing lights, or put up at premises where the dentist does not practise',
    clauses: ['8.3.2'],
  },
  {
    code: 'specialist_claim',
    label: 'Claiming to be a specialist without a recognised specialty qualification',
    clauses: ['8.3.3'],
  },
  {
    code: 'unrecognised_degree',
    label: 'Displaying a degree or abbreviation that is not recognised or not registered',
    clauses: ['3.4.2', '8.9.3'],
  },
  {
    code: 'registration_not_displayed',
    label:
      'Registration number not displayed at the clinic or on prescriptions, certificates and receipts',
    clauses: ['3.4.1'],
  },
  {
    code: 'unregistered_person',
    label: 'Employing an unregistered person, or allowing one to treat patients',
    clauses: ['3.6', '8.9.1'],
  },
  {
    code: 'commission_fee_splitting',
    label: 'Giving or receiving commission, rebates or a share of fees for referrals',
    clauses: ['5.1.1', '5.1.2', '8.6.1'],
  },
  {
    code: 'open_shop_dispensing',
    label: 'Selling medicines or dental appliances from an open shop, or dispensing drugs',
    clauses: ['8.5', '8.7'],
  },
  {
    code: 'clinic_called_hospital',
    label: 'Calling a clinic a hospital without in-patient facilities',
    clauses: ['8.10'],
  },
  {
    code: 'false_certificate',
    label: 'Issuing a false, untrue or misleading certificate',
    clauses: ['3.10', '8.9.2', '8.12'],
  },
  {
    code: 'recording_procedures',
    label: 'Recording or broadcasting consultations or dental procedures',
    clauses: ['4.2', '8.1', '8.2'],
  },
  {
    code: 'facial_aesthetics',
    label:
      'Facial aesthetic treatment or hair transplant by a dentist other than an oral and maxillofacial surgeon',
    clauses: ['9.1'],
  },
  {
    code: 'unregistered_courses',
    label:
      'Conducting dental courses, workshops or training without registration or prior permission',
    clauses: ['9.1'],
  },
];

export const ETHICS_WORDING: EthicsWording = {
  subject: 'Notice regarding violation of the Code of Ethics',
  subjectLine: 'Notice for violation of the Revised Dentists (Code of Ethics) Regulations, 2014',
  opening: 'It has come to the notice of the {council} that:',
  violationIntro:
    'This is contrary to the standards of professional conduct and etiquette laid down in ' +
    'the Revised Dentists (Code of Ethics) Regulations, 2014, which every registered dentist ' +
    'is bound to follow, and in particular to the following:',
  stop:
    'You are hereby directed to stop the above forthwith, to remove the material referred ' +
    'to, and to confirm in writing to this office within {days} days of receiving this ' +
    'notice that you have done so.',
  explain:
    'You are hereby called upon to submit your written explanation to this office within ' +
    '{days} days of receiving this notice.',
  stopAndExplain:
    'You are hereby directed to stop the above forthwith and to remove the material ' +
    'referred to, and you are called upon to submit your written explanation to this office ' +
    'within {days} days of receiving this notice.',
  consequence:
    'Please note that a dentist who does not follow the Code of Ethics is liable to ' +
    'disciplinary action under the said Regulations, and that such conduct renders the ' +
    'dentist unfit to be kept in the Dental Register.',
  quoteNumber: 'Please quote the notice number given above in your reply.',
};

export const DEFAULT_ETHICS: EthicsConfig = {
  replyDays: 7,
  violations: [...ETHICS_VIOLATIONS],
  wording: ETHICS_WORDING,
};

/** A catalogue may not use the code kept for the entry the officer types. */
export function assertNoReservedCode(violations: readonly EthicsViolation[]): void {
  if (violations.some((v) => v.code === ETHICS_OTHER_VIOLATION)) {
    throw new Error(`"${ETHICS_OTHER_VIOLATION}" is reserved for the violation the officer types`);
  }
}
