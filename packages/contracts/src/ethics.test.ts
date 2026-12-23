import { describe, expect, it } from 'vitest';
import {
  ETHICS_NOTICE_LETTER_KINDS,
  ETHICS_OUTCOMES,
  ETHICS_OUTCOME_WORDS,
  ETHICS_OUTCOMES_NEEDING_NOTE,
  ethicsLetterKind,
  ethicsReferenceLine,
  ethicsStatus,
  ethicsStatusWords,
  isEthicsNoticeLetter,
  type EthicsStatusFacts,
} from './ethics.js';
import {
  CASE_NUMBER_RE,
  CORRESPONDENCE_KINDS,
  FOLLOWUP_STAGES,
  LETTER_STEP,
  NOTICE_LETTER_KINDS,
  RETIRED_FOLLOWUP_STAGES,
  parseCaseNumber,
  subjectWithReference,
} from './index.js';

const facts = (over: Partial<EthicsStatusFacts> = {}): EthicsStatusFacts => ({
  cancelledAt: null,
  sentOn: null,
  email: null,
  replyReceivedOn: null,
  outcome: null,
  ...over,
});

describe('where an ethics notice stands', () => {
  it('needs an email address until it has one, and is then ready', () => {
    expect(ethicsStatus(facts())).toBe('email_needed');
    expect(ethicsStatus(facts({ email: '   ' }))).toBe('email_needed');
    expect(ethicsStatus(facts({ email: 'a@b.example' }))).toBe('ready');
    expect(ethicsStatusWords(facts())).toBe('Email address needed');
    expect(ethicsStatusWords(facts({ email: 'a@b.example' }))).toBe('Ready to send');
  });

  it('is sent once it has gone, with or without an address: it may have gone by post', () => {
    expect(ethicsStatus(facts({ sentOn: '2026-12-20' }))).toBe('sent');
    expect(ethicsStatusWords(facts({ sentOn: '2026-12-20' }))).toBe('Sent, no reply recorded');
  });

  it('is replied once a reply is on it, and finished only when somebody says how it ended', () => {
    const replied = facts({ sentOn: '2026-12-20', replyReceivedOn: '2026-12-21' });
    expect(ethicsStatus(replied)).toBe('replied');
    expect(ethicsStatusWords(replied)).toBe('Reply received');

    const ended = { ...replied, outcome: 'complied' as const };
    expect(ethicsStatus(ended)).toBe('finished');
    expect(ethicsStatusWords(ended)).toBe('Complied');
    // No reply at all can be how it ended, too.
    expect(ethicsStatusWords(facts({ sentOn: '2026-12-20', outcome: 'no_reply' }))).toBe('No reply');
  });

  it('is cancelled above everything else', () => {
    expect(ethicsStatus(facts({ cancelledAt: '2026-12-20T05:00:00Z', email: 'a@b.example' }))).toBe('cancelled');
    expect(ethicsStatusWords(facts({ cancelledAt: new Date() }))).toBe('Cancelled');
  });

  it('has words for every outcome, and asks for a note with the two that say nothing', () => {
    for (const o of ETHICS_OUTCOMES) expect(ETHICS_OUTCOME_WORDS[o]).toBeTruthy();
    expect(ETHICS_OUTCOMES_NEEDING_NOTE).toEqual(['withdrawn', 'other']);
  });
});

describe('the notice as a letter', () => {
  it('is filed under a letter kind that already exists', () => {
    expect(ethicsLetterKind(true)).toBe('ethics_cease_desist');
    expect(ethicsLetterKind(false)).toBe('ethics_explanation');
    expect(CORRESPONDENCE_KINDS).toContain(ethicsLetterKind(true));
    expect(CORRESPONDENCE_KINDS).toContain(ethicsLetterKind(false));
  });

  it('carries a number a reply can be matched by', () => {
    expect(ethicsReferenceLine('KSDC/ETH/2026-27/0007')).toBe('Ref: Notice No. KSDC/ETH/2026-27/0007');
    const subject = subjectWithReference('Notice regarding violation of the Code of Ethics', 'KSDC/ETH/2026-27/0007');
    expect(CASE_NUMBER_RE.test(`Re: ${subject}`)).toBe(true);
    expect(parseCaseNumber(`Re: ${subject}`)).toMatchObject({ series: 'ETH', fiscalYear: '2026-27', serial: 7 });
  });
});

describe('an ethics notice is not a case', () => {
  it('keeps its two letter kinds out of the letters a case can send', () => {
    for (const kind of ETHICS_NOTICE_LETTER_KINDS) {
      expect(isEthicsNoticeLetter(kind)).toBe(true);
      // Not a notice served on a respondent of a case, and it moves no case a step.
      expect(NOTICE_LETTER_KINDS as readonly string[]).not.toContain(kind);
      expect(LETTER_STEP[kind]).toBeUndefined();
    }
    expect(isEthicsNoticeLetter('respondent_explanation_sought')).toBe(false);
    expect(isEthicsNoticeLetter('ack_complaint')).toBe(false);
  });

  it('retires the reminder that chased a reply to one, without taking its name away', () => {
    // The name stays: the database's type has it, and a stored configuration may too.
    expect(RETIRED_FOLLOWUP_STAGES).toEqual(['await_ev_explanation']);
    for (const stage of RETIRED_FOLLOWUP_STAGES) expect(FOLLOWUP_STAGES).toContain(stage);
  });
});
