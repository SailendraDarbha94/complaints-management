import {
  ETHICS_MEDIUM_WORDS,
  ethicsReferenceLine,
  subjectWithReference,
  type EthicsMedium,
  type EthicsViolationCited,
} from '@ksdc/contracts';
import type { EthicsWording } from '@ksdc/config';
import type { IsoDate } from '../../common/working-days.js';
import { formatLetterDate } from '../correspondence/merge-context.js';

/**
 * The words of an ethics notice.
 *
 * Assembled in code from what the officer entered, like the RTI reply, but for the
 * opposite reason. Nothing here is statutory furniture that must not be edited: the
 * notice is the Council's own letter, and the officer may change any word of it before
 * it goes (EthicsService.saveWording). It is assembled because every notice differs in
 * the one paragraph that matters - what was found - and a fixed template has nowhere to
 * put a list of clauses that is one line long on one notice and four on the next.
 *
 * Pure: the same facts always give the same letter, which is how the service tells a
 * draft that is merely out of date from one the officer rewrote.
 *
 * NEVER printed: how the Council came to know, and who told it. An informant's name on a
 * notice is how a dentist learns which colleague reported them.
 */

export interface EthicsLetterCouncil {
  name: string;
  registrarName: string;
  registrarTitle: string;
}

export interface EthicsLetterNotice {
  noticeNo: string;
  dentistName: string;
  registrationNo: string | null;
  clinicName: string | null;
  place: string | null;
  addressLines: string[];
  email: string | null;
  violations: EthicsViolationCited[];
  whatWasFound: string;
  medium: EthicsMedium | null;
  link: string | null;
  asksToStop: boolean;
  asksForExplanation: boolean;
  replyDays: number;
}

export interface EthicsLetterInput {
  council: EthicsLetterCouncil;
  notice: EthicsLetterNotice;
  wording: EthicsWording;
  letterDate: IsoDate;
}

export interface EthicsLetter {
  subject: string;
  body: string;
}

function fill(text: string, council: string, days: number): string {
  return text.replaceAll('{council}', council).replaceAll('{days}', String(days));
}

/** "Clause 8.1.1" or "Clauses 3.4.2 and 8.9.3" or "Clauses 5.1.1, 5.1.2 and 8.6.1". */
export function clauseWords(clauses: readonly string[]): string {
  const c = clauses.map((x) => x.trim()).filter(Boolean);
  if (c.length === 0) return '';
  if (c.length === 1) return `Clause ${c[0]}`;
  return `Clauses ${c.slice(0, -1).join(', ')} and ${c[c.length - 1]}`;
}

export function composeEthicsNotice(input: EthicsLetterInput): EthicsLetter {
  const { council, notice, wording } = input;
  const lines: string[] = [];

  lines.push('To,');
  lines.push(notice.dentistName.trim());
  if (notice.registrationNo?.trim()) lines.push(`Registration No. ${notice.registrationNo.trim()}`);
  if (notice.clinicName?.trim()) lines.push(notice.clinicName.trim());
  const address = notice.addressLines.map((l) => l.trim()).filter(Boolean);
  for (const l of address) lines.push(l);
  // The place is the fallback for a notice with no postal address; printed after one only
  // where the address does not already say it.
  const place = notice.place?.trim();
  if (place && !address.some((l) => l.toLowerCase().includes(place.toLowerCase()))) lines.push(place);
  lines.push('');
  lines.push(`Date: ${formatLetterDate(input.letterDate)}`);
  lines.push(ethicsReferenceLine(notice.noticeNo));
  lines.push(`Sub: ${wording.subjectLine}`);
  lines.push('');
  lines.push('Respected Doctor,');
  lines.push('');
  lines.push(fill(wording.opening, council.name, notice.replyDays));
  lines.push('');
  for (const l of notice.whatWasFound.trim().split('\n')) lines.push(l.trimEnd());
  const where = [notice.medium ? ETHICS_MEDIUM_WORDS[notice.medium] : null, notice.link?.trim() || null]
    .filter(Boolean)
    .join(': ');
  if (where) {
    lines.push('');
    lines.push(`Seen on ${where}`);
  }
  lines.push('');

  if (notice.violations.length > 0) {
    lines.push(fill(wording.violationIntro, council.name, notice.replyDays));
    lines.push('');
    notice.violations.forEach((v, i) => {
      const cited = clauseWords(v.clauses);
      lines.push(`${i + 1}. ${v.label.trim()}${cited ? ` (${cited})` : ''}`);
    });
    lines.push('');
  }

  const ask =
    notice.asksToStop && notice.asksForExplanation
      ? wording.stopAndExplain
      : notice.asksToStop
        ? wording.stop
        : wording.explain;
  lines.push(fill(ask, council.name, notice.replyDays));
  lines.push('');
  lines.push(fill(wording.consequence, council.name, notice.replyDays));
  lines.push('');
  lines.push(fill(wording.quoteNumber, council.name, notice.replyDays));
  lines.push('');
  lines.push('Yours faithfully,');
  lines.push('');
  lines.push('');
  lines.push(council.registrarName);
  lines.push(council.registrarTitle);
  lines.push(council.name);

  return {
    subject: subjectWithReference(wording.subject, notice.noticeNo),
    body: lines.join('\n'),
  };
}
