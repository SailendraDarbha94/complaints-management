import { describe, expect, it } from 'vitest';
import { DEFAULT_ETHICS } from '@ksdc/config';
import { clauseWords, composeEthicsNotice, type EthicsLetterInput } from './ethics-letter.js';

/** An invented dentist. Nothing here is a real person or a real clinic. */
const input = (over: Partial<EthicsLetterInput['notice']> = {}): EthicsLetterInput => ({
  council: { name: 'Karnataka State Dental Council', registrarName: 'A Registrar', registrarTitle: 'Registrar' },
  notice: {
    noticeNo: 'KSDC/ETH/2026-27/0007',
    dentistName: 'Dr. Example Dentist',
    registrationNo: '12345-A',
    clinicName: 'Example Dental Care',
    place: 'Mysuru',
    addressLines: ['12, Example Road', 'Mysuru 570001'],
    email: 'clinic@example.test',
    violations: [
      { code: 'advert_false_promises', label: 'Advertisement involving false promises', clauses: ['8.1.1'] },
      { code: 'unrecognised_degree', label: 'Displaying an unrecognised degree', clauses: ['3.4.2', '8.9.3'] },
    ],
    whatWasFound: 'An advertisement on the clinic page offering "painless implants, 50% off".',
    medium: 'instagram',
    link: 'https://instagram.example/exampledental',
    asksToStop: true,
    asksForExplanation: false,
    replyDays: 7,
    ...over,
  },
  wording: DEFAULT_ETHICS.wording,
  letterDate: '2026-12-22',
});

describe('clauseWords', () => {
  it('says one clause, two, and several', () => {
    expect(clauseWords(['8.1.1'])).toBe('Clause 8.1.1');
    expect(clauseWords(['3.4.2', '8.9.3'])).toBe('Clauses 3.4.2 and 8.9.3');
    expect(clauseWords(['5.1.1', '5.1.2', '8.6.1'])).toBe('Clauses 5.1.1, 5.1.2 and 8.6.1');
    expect(clauseWords([])).toBe('');
  });
});

describe('composeEthicsNotice', () => {
  it('puts the notice number in the subject, so a reply can be matched to it', () => {
    const { subject } = composeEthicsNotice(input());
    expect(subject).toBe('Notice regarding violation of the Code of Ethics [KSDC/ETH/2026-27/0007]');
  });

  it('addresses the dentist, dates the letter and carries the reference line', () => {
    const { body } = composeEthicsNotice(input());
    expect(body).toContain('To,\nDr. Example Dentist\nRegistration No. 12345-A\nExample Dental Care\n12, Example Road\nMysuru 570001\n');
    expect(body).toContain('Date: 22 December 2026');
    expect(body).toContain('Ref: Notice No. KSDC/ETH/2026-27/0007');
    // The place is already in the address, so it is not printed again on its own line.
    expect(body).not.toContain('Mysuru 570001\nMysuru\n');
  });

  it('prints the place when there is no postal address', () => {
    const { body } = composeEthicsNotice(input({ addressLines: [] }));
    expect(body).toContain('Example Dental Care\nMysuru\n');
  });

  it('prints what was found, where it was seen, and each violation with its clauses', () => {
    const { body } = composeEthicsNotice(input());
    expect(body).toContain('It has come to the notice of the Karnataka State Dental Council that:');
    expect(body).toContain('An advertisement on the clinic page offering "painless implants, 50% off".');
    expect(body).toContain('Seen on Instagram: https://instagram.example/exampledental');
    expect(body).toContain('1. Advertisement involving false promises (Clause 8.1.1)');
    expect(body).toContain('2. Displaying an unrecognised degree (Clauses 3.4.2 and 8.9.3)');
  });

  it('asks the dentist to stop, to explain, or both, in the days given', () => {
    const stop = composeEthicsNotice(input()).body;
    expect(stop).toContain('directed to stop the above forthwith');
    expect(stop).toContain('within 7 days');
    expect(stop).not.toContain('written explanation');

    const explain = composeEthicsNotice(input({ asksToStop: false, asksForExplanation: true, replyDays: 10 })).body;
    expect(explain).toContain('submit your written explanation to this office within 10 days');
    expect(explain).not.toContain('directed to stop');

    const both = composeEthicsNotice(input({ asksForExplanation: true })).body;
    expect(both).toContain('directed to stop the above forthwith');
    expect(both).toContain('written explanation');
  });

  it('is signed as the Council signs its letters', () => {
    const { body } = composeEthicsNotice(input());
    expect(body.endsWith('Yours faithfully,\n\n\nA Registrar\nRegistrar\nKarnataka State Dental Council')).toBe(true);
  });

  it('has nowhere to print who reported the dentist', () => {
    // The composer is not given the source at all: an informant cannot leak from a field
    // that does not exist.
    const keys = Object.keys(input().notice);
    expect(keys).not.toContain('source');
    expect(keys).not.toContain('sourceNote');
  });

  it('gives the same letter for the same details', () => {
    expect(composeEthicsNotice(input())).toEqual(composeEthicsNotice(input()));
  });
});
