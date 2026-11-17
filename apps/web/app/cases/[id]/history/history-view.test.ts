import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { forCopy } from '@ksdc/core';
import { HISTORY_FORMAT, type CaseHistory } from '@ksdc/contracts';
import {
  COMMITTEE_FOOTER_WORDS,
  HistoryView,
  NO_COMPLAINT_TEXT_WORDS,
  NO_LETTER_TEXT_WORDS,
  OFFICE_FOOTER_WORDS,
  footerText,
  pagesWords,
} from './history-view';

/**
 * The printed copy's furniture: the footer on every page, the heading, the section count
 * at the end, and what each copy lays out. The contents of each copy are decided in
 * @ksdc/core (forCopy, tested there and in case-history-print.db.test.ts); this holds the
 * page to printing what it is given, and nothing that copy does not carry.
 */

const HERE = join(process.cwd(), 'app', 'cases', '[id]', 'history');

/** An office history with something in every section, in invented names. */
function office(over: Partial<CaseHistory['header']> = {}): CaseHistory {
  return {
    format: HISTORY_FORMAT,
    copy: 'office',
    caseId: 'case-1',
    header: {
      councilName: 'Karnataka State Dental Council',
      councilAddress: ['12 Council Road', 'Bengaluru 560001'],
      caseNumber: 'KSDC/COMP/2026-27/0042',
      registerSlNo: 42,
      kindWords: 'Patient complaint',
      isEthics: false,
      fiscalYear: '2026-27',
      summary: 'Crown came off within a week',
      noComplainant: null,
      intakeSource: 'Email',
      referredBy: null,
      referenceNo: null,
      referrerDueOn: null,
      state: 'Awaiting the respondent’s reply',
      closureNote: null,
      remarks: 'The bill looks altered',
      cancelled: false,
      ...over,
    },
    bands: [],
    summary: [{ key: 'receipt', text: 'The complaint was received by email on 5 Oct 2026.', committee: 'The complaint was received by email on 5 Oct 2026.', refs: [] }],
    parties: [
      { role: 'complainant', roleWords: 'Complainant', name: 'ಕವಿತ ದೇವಿ', confidential: false, mobile: '98450 12345', email: 'kdevi@example.in', addressLines: ['7 Secret Lane'], ageSex: null, note: null },
      { role: 'informant', roleWords: 'Informant', name: 'Sri Hidden Witness', confidential: true, mobile: null, email: null, addressLines: [], ageSex: null, note: null },
    ],
    respondents: [
      {
        id: 'r1',
        name: 'Dr. P. Shetty',
        isEstablishment: false,
        registrationNo: 'KA-1',
        clinic: null,
        position: 'Notice 1 sent on 10 Oct 2026; no reply logged.',
        notices: [{ seqNo: 1, day: '2026-10-10', mark: '', how: 'by speed post', letter: 'Notice to the respondent', despatchNo: 'OUT/7', proof: 'proof of service: none recorded in this system', repliedOn: null }],
        threshold: null,
        exParteReason: null,
        droppedReason: null,
      },
    ],
    explanations: {
      papers: [{ id: 'd1', documentClass: 'respondent_explanation', kindWords: "Respondent's explanation", title: null, filename: 'reply.pdf', addedOn: '2026-10-20', pages: 14, verbatim: true, provenance: 'upload', provenanceWords: null, original: null }],
      noExplanation: false,
      unconfirmedByEmail: 2,
    },
    timeline: [
      { type: 'entry', id: 'm:1', kind: 'event', day: '2026-10-05', mark: '†', text: 'Complaint received by email', details: [], note: null, noteSource: null, enteredOn: '2026-10-09', by: 'Test Officer', committee: true, respondentId: null },
      { type: 'gap', from: '2026-10-05', to: '2027-01-05', held: false, days: 92, text: '3 months with nothing recorded' },
      { type: 'entry', id: 'f:1', kind: 'reminder', day: '2027-01-05', mark: '', text: 'Reminder: ring the complainant', details: [], note: null, noteSource: null, enteredOn: null, by: null, committee: false, respondentId: null },
    ],
    letters: [{ id: 'l1', day: '2026-10-06', direction: 'out', kindWords: 'Request for documents', subject: 'Documents required', party: 'Kavitha Devi', despatch: 'OUT/1 on 6 Oct 2026', copy: 'Copy on file, emailed 6 Oct 2026', body: 'Please send the bills.' }],
    papers: [{ id: 'd1', documentClass: 'respondent_explanation', kindWords: "Respondent's explanation", title: null, filename: 'reply.pdf', addedOn: '2026-10-20', pages: 14, verbatim: true, provenance: 'upload', provenanceWords: null, original: null }],
    withdrawn: { count: 1, reasons: ['Belongs to another case'] },
    reminders: [{ id: 'f1', openedOn: '2027-01-05', text: 'Reminder: ring the complainant' }],
    rti: [],
    notes: [
      { text: 'Dates marked † are taken from the physical register.', office: true, committee: true },
      { text: "The dentist's explanation and the expert report are listed here, not reproduced. Read them in full.", office: false, committee: true },
    ],
    complaint: { from: 'Kavitha Devi <kdevi@example.in>', subject: 'Complaint', sent: '5 Oct 2026', body: 'ಕ್ರೌನ್ ಬಿದ್ದಿದೆ' },
  };
}

function render(h: CaseHistory): string {
  return renderToStaticMarkup(
    createElement(HistoryView, { history: h, reference: 1234, generatedOn: '2026-11-17', generatedBy: 'Test Officer' }),
  );
}

const committeeOf = (h: CaseHistory) => forCopy(h, 'committee');

describe('the footer on every page', () => {
  it('on the committee copy: confidential to the Council, the case number and the reference', () => {
    const html = render(committeeOf(office()));
    const footer = /<footer class="history-footer">([^<]*)<\/footer>/.exec(html)?.[1];
    expect(footer).toBe(`${COMMITTEE_FOOTER_WORDS} · KSDC/COMP/2026-27/0042 · R-1234`);
    expect(COMMITTEE_FOOTER_WORDS).toBe('Confidential to the Council - for members of the committee');
  });

  it('on the office copy: a working copy, printed when and by whom', () => {
    expect(footerText({ history: office(), reference: 9, generatedOn: '2026-11-17', generatedBy: 'Test Officer' })).toBe(
      `${OFFICE_FOOTER_WORDS} · KSDC/COMP/2026-27/0042 · printed on 17 Nov 2026 by Test Officer · R-9`,
    );
    expect(OFFICE_FOOTER_WORDS).toBe('Office working copy - for use inside the Council, not an issued copy');
  });

  it('says CANCELLED on every page of a cancelled case', () => {
    const text = footerText({ history: office({ cancelled: true }), reference: 9, generatedOn: '2026-11-17', generatedBy: null });
    expect(text.startsWith('CANCELLED · ')).toBe(true);
  });
});

describe('the printed copy', () => {
  it('carries the council by name and address, the case number, and the reference', () => {
    const html = render(office());
    expect(html).toContain('KARNATAKA STATE DENTAL COUNCIL');
    expect(html).toContain('12 Council Road, Bengaluru 560001');
    expect(html).toContain('KSDC/COMP/2026-27/0042');
    expect(html).toContain('Reference R-1234');
  });

  it('ends by saying how many sections it has, so a missing page shows', () => {
    const officeHtml = render(office());
    const committeeHtml = render(committeeOf(office()));
    const count = (html: string) => (html.match(/<section /g) ?? []).length;
    // Office: summary, people, respondents, 3a, timeline, letters, papers, reminders, RTI,
    // notes, and the complaint appendix (asked for); the letter texts are in this fixture too.
    expect(count(officeHtml)).toBe(12);
    expect(officeHtml).toContain('End of copy - 12 sections');
    expect(count(committeeHtml)).toBe(7);
    expect(committeeHtml).toContain('End of copy - 7 sections');
  });

  it('gives section 3a its page counts and the papers whose type is not confirmed', () => {
    const html = render(office());
    expect(html).toContain('14 pages');
    expect(html).toContain('Also 2 papers received by email whose type is not confirmed.');
    expect(pagesWords(1)).toBe('1 page');
    expect(pagesWords(null)).toBe('pages not counted');
  });

  it('prints the office copy\'s phone number as a link the print rules turn into text', () => {
    const html = render(office());
    expect(html).toContain('href="tel:9845012345"');
    expect(html).toContain('Office remarks');
    expect(html).toContain('CONFIDENTIAL');
    expect(html).toContain('Sri Hidden Witness');
  });

  it('lays out nothing on the committee copy that it does not carry', () => {
    const html = render(committeeOf(office()));
    for (const banned of ['tel:', '98450', 'kdevi@example.in', 'Secret Lane', 'Office remarks', 'The bill looks altered', 'Sri Hidden Witness', 'OUT/7', 'Reminder', 'Letters</h2>', 'withdrawn', 'Appendix', 'Test Officer']) {
      expect(html, banned).not.toContain(banned);
    }
    expect(html).toContain('Informant (confidential)');
    expect(html).toContain('Committee copy');
  });

  it('says so under a ticked appendix that has nothing to print, rather than leaving it out', () => {
    // A complaint that came by post has no complaint email; a case may have no letter text.
    const bare: CaseHistory = { ...office(), complaint: null, letters: [] };
    const draw = (ticked?: { complaint: boolean; letters: boolean }) =>
      renderToStaticMarkup(
        createElement(HistoryView, { history: bare, reference: 1, generatedOn: '2026-11-17', generatedBy: null, ticked }),
      );
    const both = draw({ complaint: true, letters: true });
    expect(both).toContain('Appendix A: the complaint as received');
    expect(both).toContain(NO_COMPLAINT_TEXT_WORDS);
    expect(both).toContain('Appendix B: the letters in full');
    expect(both).toContain(NO_LETTER_TEXT_WORDS);
    expect(both).toContain('End of copy - 12 sections');
    expect(NO_COMPLAINT_TEXT_WORDS).toBe('No complaint email is filed on this case, so there is no text to print here.');
    expect(NO_LETTER_TEXT_WORDS).toBe('No letter text is stored for this case.');
    // Not ticked: no appendix, and no line about one.
    for (const html of [draw(), draw({ complaint: false, letters: false })]) {
      expect(html).not.toContain('Appendix');
      expect(html).toContain('End of copy - 10 sections');
    }
    // The committee copy never has an appendix, ticked or not.
    const committee = renderToStaticMarkup(
      createElement(HistoryView, { history: committeeOf(bare), reference: 1, generatedOn: '2026-11-17', generatedBy: null, ticked: { complaint: true, letters: true } }),
    );
    expect(committee).not.toContain('Appendix');
  });

  it('prints Kannada as given', () => {
    const html = render(office());
    expect(html).toContain('ಕವಿತ ದೇವಿ');
  });
});

describe('the history page files', () => {
  it('the shared view fetches nothing itself: each page fetches after its own check', () => {
    const view = readFileSync(join(HERE, 'history-view.tsx'), 'utf8');
    expect(view).not.toMatch(/\bfetch\w*\(/);
    expect(view).not.toMatch(/from '@\/lib\/api'/);
    expect(view).not.toMatch(/^'use client'/m);
  });

  it('one open of the page is one logged generation: the title and the page ask for the same one', () => {
    // React's cache() shares a load only when called with the same primitive arguments.
    // Pass an object, or different arguments, and every open logs two references.
    const page = readFileSync(join(HERE, 'page.tsx'), 'utf8');
    expect(page).toMatch(/const load = cache\(/);
    const calls = [...page.matchAll(/\bload\(([^)]*)\)/g)].map((m) => m[1]);
    expect(calls).toEqual(['id, r.copy, r.complaint, r.letters', 'id, r.copy, r.complaint, r.letters']);
    // And nothing asks for the history except through that one shared load.
    expect(page.match(/\bfetchCaseHistory\(/g) ?? []).toHaveLength(1);
    // The page passes its ticks to the view, so a ticked appendix with nothing in it says so.
    expect(page).toMatch(/ticked=\{\{ complaint: r\.complaint, letters: r\.letters \}\}/);
  });

  it('the question to the committee never goes into an address or the browser\'s storage', () => {
    const controls = readFileSync(join(HERE, 'controls.tsx'), 'utf8');
    const keys = [...controls.matchAll(/q\.set\('(\w+)'/g)].map((m) => m[1]);
    expect(keys.sort()).toEqual(['complaint', 'letters']);
    expect(controls).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    expect(controls).toMatch(/await document\.fonts\.ready;\s*window\.print\(\);/);
  });

  it('every rule in history.css is under .history, but the paper itself and the page behind it', () => {
    const css = readFileSync(join(HERE, 'history.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      // The @page box and its margin boxes are the paper, which no selector can scope.
      .replace(/@page\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    const selectors = [...css.matchAll(/([^{};]+)\{/g)]
      .map((m) => m[1]!.trim())
      .filter((s) => s && !s.startsWith('@'));
    expect(selectors.length).toBeGreaterThan(50);
    for (const group of selectors) {
      for (const s of group.split(',').map((x) => x.trim())) {
        expect(/^(\.history\b|:root:has\(\.history\)|html:has\(\.history\))/.test(s), s).toBe(true);
      }
    }
  });

  it('lifts every height cap and scroll box, and keeps the page light, when printing', () => {
    const css = readFileSync(join(HERE, 'history.css'), 'utf8');
    const print = css.slice(css.indexOf('@media print'));
    expect(print).toMatch(/\.history \*,[\s\S]*?max-height: none !important;\s*overflow: visible !important;/);
    expect(print).toMatch(/--paper: #ffffff/);
    expect(print).toMatch(/\.history \.history-footer \{\s*position: fixed;/);
    expect(print).toMatch(/thead \{\s*display: table-header-group;/);
    expect(print).toMatch(/a\[href\^='tel:'\]/);
    expect(css).toMatch(/@page \{\s*size: A4;/);
    expect(css).toMatch(/--f-body: [^;]*'Noto Sans Kannada'/);
    expect(css).toMatch(/--f-mono: [^;]*'Noto Sans Kannada'/);
  });
});
