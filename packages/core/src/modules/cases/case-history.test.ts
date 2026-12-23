import { describe, expect, it } from 'vitest';
import {
  CASE_EVENTS,
  MILESTONES,
  MILESTONE_WORDS,
  READY_FOR_COMMITTEE_WORDS,
  STANDING_NOTES,
  transitionFor,
  type CaseHistory,
  type HistoryEntry,
  type HistoryGap,
} from '@ksdc/contracts';
import { buildCaseHistory, confidentialScrub, forCopy, isFilenameTitle, type HistorySources } from './case-history.js';
import { CANCEL_EVENT, CANCELLATION_NOTE_PREFIX, RESTORE_EVENT } from './case-lifecycle.service.js';
import { CLOSURE_NOTE } from '../followups/followup.service.js';

/**
 * The Case history, built from hand-made rows - no database. What is held here is the
 * promise that the case page's Chronology and the printed history rest on: the same record
 * always gives the same history, in the same order, saying only what the record holds.
 * Names are invented.
 */

const OPTS = { timezone: 'Asia/Kolkata', noticesBeforeExParte: 3 };
const CASE_ID = '00000000-0000-4000-8000-0000000000c1';
const DR = '00000000-0000-4000-8000-0000000000d1';
const DR2 = '00000000-0000-4000-8000-0000000000d2';

/** Midday in Bengaluru on a given day, the way a typed date is stored. */
const on = (day: string, hhmm = '06:00') => `${day}T${hhmm}:00.000Z`;

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

function base(over: Partial<HistorySources['case']> = {}): HistorySources {
  return {
    case: {
      id: CASE_ID,
      caseNumber: 'KSDC/COMP/2026-27/0042',
      fiscalYear: '2026-27',
      registerSlNo: 42,
      state: 'under_scrutiny',
      onHold: false,
      holdReason: null,
      heldSince: null,
      intakeSource: 'direct_email',
      externalRefNo: null,
      externalAuthorityName: null,
      externalDueAt: null,
      summary: 'Crown came off within a week',
      remarks: 'Complainant is anxious; ring before 5pm',
      closedAt: null,
      closureReason: null,
      closureNote: null,
      isBackfilled: false,
      legacyRegisterRef: null,
      deletedAt: null,
      deletionReason: null,
      deletedByName: null,
      ...over,
    },
    council: { name: 'Test Dental Council', addressLines: ['1 Test Road'], physicalRegisterRetiredAt: null },
    parties: [
      {
        casePartyId: uid(),
        role: 'complainant',
        fullName: 'Smt. Kavitha Devi',
        mobile: '9845012345',
        email: 'kdevi@example.in',
        addressLines: ['12 Example Street'],
        ageYears: null,
        sex: null,
        isConfidential: false,
        note: null,
      },
    ],
    respondents: [],
    notices: [],
    milestones: [],
    history: [],
    letters: [],
    mail: [],
    documents: [],
    followups: [],
    contacts: [],
    notes: [],
    rti: [],
  };
}

type M = HistorySources['milestones'][number];
type H = HistorySources['history'][number];

const milestone = (milestone: M['milestone'], at: string, over: Partial<M> = {}): M => ({
  id: uid(),
  milestone,
  occurredAt: at,
  dateSource: 'recorded',
  caseRespondentId: null,
  note: null,
  recordedAt: at,
  recordedBy: 'Test Officer',
  ...over,
});
const historyRow = (event: string, at: string, over: Partial<H> = {}): H => ({
  id: uid(),
  event,
  fromState: 'under_scrutiny',
  toState: 'under_scrutiny',
  reason: null,
  actor: 'Test Officer',
  isSystem: false,
  occurredAt: at,
  // As a row written before migration 0024: nobody was asked, and it has no entry time.
  dateSource: null,
  recordedAt: null,
  ...over,
});
const respondent = (id: string, name: string, over: Partial<HistorySources['respondents'][number]> = {}) => ({
  id,
  fullName: name,
  isEstablishment: false,
  registrationNo: 'KA-1234',
  clinicName: null,
  partyNote: null,
  noticeCount: 0,
  noticeState: 'not_issued',
  firstReplyAt: null,
  exParteAt: null,
  exParteReason: null,
  droppedAt: null,
  droppedReason: null,
  createdAt: on('2026-04-03', '04:00'),
  ...over,
});

/** A complaint received, acknowledged, documents asked for and received. */
function intakeSteps(s: HistorySources, src: M['dateSource'] = 'recorded') {
  const r = on('2026-04-01', '04:00');
  const ack = on('2026-04-02');
  const docs = on('2026-04-10');
  s.milestones.push(
    milestone('received', r, { dateSource: src }),
    milestone('acknowledged', ack, { dateSource: src }),
    milestone('documents_requested', ack, { dateSource: src }),
    milestone('documents_complete', docs, { dateSource: src }),
  );
  s.history.push(
    historyRow('LOG_INTAKE', r, { fromState: null, toState: 'intake_received' }),
    historyRow('REQUEST_DOCUMENTS', ack, { fromState: 'intake_received', toState: 'awaiting_complainant_documents' }),
    historyRow('DOCUMENTS_RECEIVED', docs, { fromState: 'awaiting_complainant_documents', toState: 'under_scrutiny' }),
  );
}

/** A notice to a respondent, as apply() writes it: milestone, history row and notice at one instant. */
function notice(
  s: HistorySources,
  respondentId: string,
  seqNo: number,
  at: string,
  over: Partial<HistorySources['notices'][number]> = {},
  milestoneOver: Partial<M> = {},
) {
  s.milestones.push(milestone('respondent_notice_despatched', at, { caseRespondentId: respondentId, ...milestoneOver }));
  s.history.push(historyRow('ISSUE_RESPONDENT_NOTICE', at, { toState: 'awaiting_respondent_reply' }));
  const n = {
    id: uid(),
    caseRespondentId: respondentId,
    seqNo,
    correspondenceId: null,
    letterKind: null,
    sentAt: at,
    serviceMode: 'speed_post' as const,
    hasServiceProof: false,
    replyReceivedAt: null,
    ...over,
  };
  s.notices.push(n);
  return n;
}

const entries = (h: CaseHistory) => h.timeline.filter((t): t is HistoryEntry => t.type === 'entry');
const gaps = (h: CaseHistory) => h.timeline.filter((t): t is HistoryGap => t.type === 'gap');
const texts = (h: CaseHistory) => entries(h).map((e) => e.text);
const build = (s: HistorySources) => buildCaseHistory(s, OPTS);

/** Deterministic shuffle, so a failure can be reproduced. */
function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const out = [...xs];
  let x = seed;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
function shuffleAll(s: HistorySources, seed: number): HistorySources {
  return {
    ...s,
    milestones: shuffled(s.milestones, seed),
    history: shuffled(s.history, seed + 1),
    notices: shuffled(s.notices, seed + 2),
    letters: shuffled(s.letters, seed + 3),
    mail: shuffled(s.mail, seed + 4),
    documents: shuffled(s.documents, seed + 5),
    followups: shuffled(s.followups, seed + 6),
    respondents: shuffled(s.respondents, seed + 7),
    rti: shuffled(s.rti, seed + 8),
  };
}

function rtiRow(rtiNo: string, receivedOn: string, over: Partial<HistorySources['rti'][number]> = {}): HistorySources['rti'][number] {
  return {
    id: uid(), rtiNo, receivedOn, dueOn: null, state: 'received', decidedOn: null, replyDespatchedOn: null,
    thirdPartyNoticeSentOn: null, thirdPartyNoticeReceivedOn: null, thirdPartyRepresentationOn: null, ...over,
  };
}

// ─── Words ───────────────────────────────────────────────────────────────────

describe('words', () => {
  it('every milestone has words, decision_recorded included', () => {
    for (const m of MILESTONES) {
      expect(MILESTONE_WORDS[m]?.trim(), m).toBeTruthy();
      expect(MILESTONE_WORDS[m]).not.toContain('_');
    }
    expect(MILESTONE_WORDS.decision_recorded).toBe('Committee decision recorded');
  });

  /**
   * The builder's last resort prints an event it has no words for as "Recorded: <key>",
   * which is code in a record the officer prints. Walking every event means one added to
   * the transition table fails here instead of reaching the chronology in code words.
   */
  it('every case event, and cancel and restore, prints in words, never as a code word', () => {
    expect(CASE_EVENTS.length, 'a broken import would make this vacuous').toBeGreaterThan(15);
    for (const event of [...CASE_EVENTS, CANCEL_EVENT, RESTORE_EVENT]) {
      const rule = (CASE_EVENTS as readonly string[]).includes(event) ? transitionFor(event as (typeof CASE_EVENTS)[number]) : null;
      const at = on('2026-04-15');
      const s = base();
      const scoped = rule?.scope === 'respondent' || event === 'ISSUE_RESPONDENT_NOTICE';
      s.respondents.push(respondent(DR, 'Dr K. N. Prasad', event === 'DROP_RESPONDENT' ? { droppedAt: at, droppedReason: 'Not the treating dentist' } : {}));
      s.history.push(historyRow(event, at, { reason: rule?.requiresReason ? 'A reason' : null, isSystem: event === 'ALL_RESPONDENTS_RESOLVED' }));
      for (const m of rule?.milestones ?? []) s.milestones.push(milestone(m, at, { caseRespondentId: scoped ? DR : null }));
      if (event === 'ISSUE_RESPONDENT_NOTICE') {
        s.notices.push({ id: uid(), caseRespondentId: DR, seqNo: 1, correspondenceId: null, letterKind: null, sentAt: at, serviceMode: 'email', hasServiceProof: false, replyReceivedAt: null });
      }
      const lines = entries(build(s)).filter((e) => e.kind !== 'respondent_named');
      expect(lines.length, event).toBeGreaterThan(0);
      for (const e of lines) {
        expect(e.text, event).not.toMatch(/^Recorded:/);
        expect(e.text, event).not.toContain('_');
        expect(e.text, event).not.toMatch(/[A-Z]{2,}_/);
      }
    }
  });

  it('the cascade line says "respondent", never "dentist", so an establishment reads correctly', () => {
    expect(READY_FOR_COMMITTEE_WORDS).toBe('Every respondent replied or was dealt with - ready for the committee');
    expect(READY_FOR_COMMITTEE_WORDS).not.toMatch(/dentist/i);
  });

  it('an RTI application is in the website\'s words for its state', () => {
    const s = base();
    s.rti.push(rtiRow('RTI/2026-27/0001', '2026-04-01'), rtiRow('RTI/2026-27/0002', '2026-04-02', { state: 'third_party_consultation' }));
    expect(build(s).rti.map((r) => r.state)).toEqual(['Clock running', 'Third party consulted']);
  });
});

// ─── Folding ─────────────────────────────────────────────────────────────────

describe('each step prints once', () => {
  it('CLOSE, REOPEN, ex parte and a settlement are one line each, never a milestone line and a history line', () => {
    const s = base({ state: 'closed', closedAt: on('2026-09-01'), closureReason: 'amicable_settlement' });
    intakeSteps(s);
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { exParteAt: on('2026-06-01'), exParteReason: 'Three notices, no reply' }));
    notice(s, DR, 1, on('2026-04-15'));
    s.milestones.push(
      milestone('respondent_declared_ex_parte', on('2026-06-01'), { caseRespondentId: DR, note: 'Three notices, no reply' }),
      milestone('case_closed', on('2026-07-01'), { note: 'Closed for want of response' }),
      milestone('case_reopened', on('2026-08-01'), { note: 'Court directs a rehearing' }),
      milestone('case_closed', on('2026-09-01'), { note: 'Settled' }),
    );
    s.history.push(
      historyRow('DECLARE_RESPONDENT_EX_PARTE', on('2026-06-01'), { reason: 'Three notices, no reply' }),
      historyRow('CLOSE', on('2026-07-01'), { toState: 'closed', reason: 'Closed for want of response' }),
      historyRow('REOPEN', on('2026-08-01'), { fromState: 'closed', toState: 'under_scrutiny', reason: 'Court directs a rehearing' }),
      historyRow('REPORT_SETTLEMENT', on('2026-09-01'), { toState: 'closed', reason: 'Settled' }),
    );
    const t = texts(build(s));
    expect(t.filter((x) => x.includes('declared ex parte'))).toEqual(['Dr K. N. Prasad declared ex parte']);
    expect(t.filter((x) => x === 'Closed')).toHaveLength(1);
    expect(t.filter((x) => x === 'Reopened')).toHaveLength(1);
    expect(t.filter((x) => x === 'Closed: settled between the parties')).toHaveLength(1);
    // No history line printed beside its milestone.
    expect(t.some((x) => /REOPEN|CLOSE|Recorded:/.test(x))).toBe(false);
  });

  it('RESUME and ALL_RESPONDENTS_RESOLVED appear, though they write no milestone', () => {
    const s = base({ state: 'ready_for_committee' });
    intakeSteps(s);
    s.history.push(
      historyRow('PUT_ON_HOLD', on('2026-04-20'), { reason: 'Matter before the City Civil Court' }),
      historyRow('RESUME', on('2026-05-31')),
      historyRow('ALL_RESPONDENTS_RESOLVED', on('2026-06-05'), { isSystem: true, actor: null, toState: 'ready_for_committee' }),
    );
    const h = build(s);
    expect(texts(h)).toContain('Put on hold');
    expect(texts(h)).toContain('Hold lifted after 41 days');
    expect(texts(h)).toContain(READY_FOR_COMMITTEE_WORDS);
    expect(entries(h).find((e) => e.text === READY_FOR_COMMITTEE_WORDS)!.kind).toBe('system');
  });

  it('the acknowledgement and the documents request are one line; so are acknowledged and complete on arrival', () => {
    const s = base();
    intakeSteps(s);
    expect(texts(build(s))).toContain('Acknowledged; documents asked for from the complainant');

    const t = base();
    const at = on('2026-04-02');
    t.milestones.push(milestone('received', on('2026-04-01')), milestone('acknowledged', at), milestone('documents_complete', at));
    t.history.push(historyRow('MARK_COMPLETE_ON_ARRIVAL', at, { fromState: 'intake_received' }));
    expect(texts(build(t))).toContain('Acknowledged; documents complete on arrival');
  });

  it('the order dispatched and the closing are one line', () => {
    const s = base({ state: 'closed', closedAt: on('2026-09-01'), closureReason: 'decided_by_committee' });
    s.milestones.push(milestone('order_despatched', on('2026-09-01')), milestone('case_closed', on('2026-09-01')));
    s.history.push(historyRow('DESPATCH_ORDER', on('2026-09-01'), { toState: 'closed' }));
    expect(texts(build(s))).toEqual(['Order dispatched; case closed']);
  });
});

// ─── Order ───────────────────────────────────────────────────────────────────

describe('order', () => {
  /** The last reply, and the cascade it set off - one transaction, one instant. */
  function cascadeCase(systemFirst: boolean) {
    const s = base({ state: 'ready_for_committee' });
    intakeSteps(s);
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { firstReplyAt: on('2026-05-02') }));
    notice(s, DR, 1, on('2026-04-15'));
    const at = on('2026-05-02', '07:15');
    // Ids chosen so the system row would sort first if ids decided between kinds.
    const replyId = systemFirst ? 'ffffffff-ffff-4fff-8fff-ffffffffffff' : uid();
    const sysId = systemFirst ? '00000000-0000-4000-8000-000000000000' : uid();
    s.milestones.push(milestone('respondent_reply_received', at, { id: replyId, caseRespondentId: DR }));
    s.history.push(
      historyRow('RECORD_RESPONDENT_REPLY', at, { id: replyId, toState: 'awaiting_respondent_reply' }),
      historyRow('ALL_RESPONDENTS_RESOLVED', at, { id: sysId, isSystem: true, actor: null, toState: 'ready_for_committee' }),
    );
    return s;
  }

  it('prints the last reply before "ready for the committee", for any order of rows and any ids', () => {
    for (const systemFirst of [true, false]) {
      const s = cascadeCase(systemFirst);
      for (let seed = 1; seed <= 25; seed++) {
        const t = texts(build(shuffleAll(s, seed)));
        expect(t.indexOf('Dr K. N. Prasad replied')).toBeGreaterThan(-1);
        expect(t.indexOf('Dr K. N. Prasad replied')).toBeLessThan(t.indexOf(READY_FOR_COMMITTEE_WORDS));
      }
    }
  });

  it('gives identical output for shuffled input', () => {
    const s = cascadeCase(false);
    s.documents.push(paper('Bill.pdf', on('2026-04-05')), paper('OPG.png', on('2026-04-05')));
    s.followups.push(reminder('Acknowledge and request documents', '2026-04-01', { status: 'superseded' }));
    // Rows the database returns in no promised order, and that tie on every date.
    s.documents.push(
      paper('R1', on('2026-04-06'), { filename: 'r1.pdf', status: 'misfiled_withdrawn', misfiledReason: 'Wrong patient' }),
      paper('R2', on('2026-04-06'), { filename: 'r2.pdf', status: 'misfiled_withdrawn', misfiledReason: 'Another case' }),
    );
    s.mail.push(
      mailRow({ originalDate: on('2026-04-01', '03:00'), body: 'First forward' }),
      mailRow({ originalDate: on('2026-04-01', '03:00'), body: 'Second forward' }),
    );
    s.rti.push(rtiRow('RTI/2026-27/0002', '2026-04-20'), rtiRow('RTI/2026-27/0001', '2026-04-20', { decidedOn: '2026-04-20' }));
    const first = JSON.stringify(build(s));
    for (let seed = 1; seed <= 20; seed++) expect(JSON.stringify(build(shuffleAll(s, seed)))).toBe(first);
    expect(build(s).rti.map((r) => r.rtiNo)).toEqual(['RTI/2026-27/0001', 'RTI/2026-27/0002']);
  });

  /**
   * A typed date is stored at 06:00Z (11:30 in Bengaluru); a button pressed carries its
   * real time. The order within a day is the order things were entered in, which is the
   * order the lifecycle allowed them in.
   */
  it('a step typed for today prints after a step entered earlier that day, whatever its stored time', () => {
    const s = base();
    const arrived = on('2026-03-03', '08:30'); // 14:00 in Bengaluru
    const filed = on('2026-03-03', '08:35');
    s.milestones.push(milestone('received', arrived, { recordedAt: filed }));
    s.history.push(historyRow('LOG_INTAKE', arrived, { fromState: null, toState: 'intake_received' }));
    s.mail.push(mailRow({ originalDate: arrived, originalDateText: null, envelopeDate: arrived, filedAt: filed }));
    // "I have sent this" at 15:00, with today's date: stored at 06:00Z.
    const typed = on('2026-03-03');
    const pressed = on('2026-03-03', '09:30');
    s.milestones.push(milestone('acknowledged', typed, { recordedAt: pressed }), milestone('documents_requested', typed, { recordedAt: pressed }));
    s.history.push(historyRow('REQUEST_DOCUMENTS', typed, { fromState: 'intake_received', toState: 'awaiting_complainant_documents' }));
    expect(texts(build(s))).toEqual([
      'Complaint received by email',
      'Email received from Kavitha Devi',
      'Acknowledged; documents asked for from the complainant',
    ]);
  });

  it('steps entered at one moment (a script, one transaction) still print in the order they happened', () => {
    const s = base();
    const entered = on('2026-04-20', '10:00');
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { createdAt: on('2026-04-01') }));
    // Pushed in the wrong order on purpose; both entered at 10:00 on the 20th.
    notice(s, DR, 1, on('2026-04-10', '08:00'), {}, { recordedAt: entered });
    s.milestones.push(milestone('documents_complete', on('2026-04-10', '06:00'), { recordedAt: entered }));
    s.history.push(historyRow('DOCUMENTS_RECEIVED', on('2026-04-10', '06:00')));
    expect(texts(build(s)).filter((t) => !t.includes('named as a respondent'))).toEqual([
      'Documents complete',
      'Notice 1 sent to Dr K. N. Prasad',
    ]);
  });

  it('documents received at 16:00 print before a notice typed for that day', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { createdAt: on('2026-04-09') }));
    const pressed = on('2026-04-10', '10:30'); // 16:00 in Bengaluru
    s.milestones.push(milestone('documents_complete', pressed));
    s.history.push(historyRow('DOCUMENTS_RECEIVED', pressed, { fromState: 'awaiting_complainant_documents' }));
    notice(s, DR, 1, on('2026-04-10'), {}, { recordedAt: on('2026-04-10', '11:00') });
    expect(texts(build(s)).filter((t) => !t.includes('named as a respondent'))).toEqual([
      'Documents complete',
      'Notice 1 sent to Dr K. N. Prasad',
    ]);
  });

  it('puts date-only entries (reminders, RTI dates) after the timed entries of their day', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-04-01', '12:00')));
    s.history.push(historyRow('LOG_INTAKE', on('2026-04-01', '12:00'), { fromState: null }));
    s.followups.push(reminder('Acknowledge and request documents', '2026-04-01'));
    s.rti.push({
      id: uid(), rtiNo: 'RTI/2026-27/0001', receivedOn: '2026-04-01', dueOn: '2026-05-01', state: 'received',
      decidedOn: null, replyDespatchedOn: null, thirdPartyNoticeSentOn: null, thirdPartyNoticeReceivedOn: null,
      thirdPartyRepresentationOn: null,
    });
    const k = entries(build(s)).map((e) => e.kind);
    expect(k.indexOf('event')).toBeLessThan(k.indexOf('reminder'));
    expect(k.indexOf('event')).toBeLessThan(k.indexOf('rti'));
  });

  it('prints days, not times, and orders two steps of one day by their time', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-04-01', '03:00')));
    s.history.push(historyRow('LOG_INTAKE', on('2026-04-01', '03:00'), { fromState: null }));
    s.history.push(historyRow('PUT_ON_HOLD', on('2026-04-01', '10:00'), { reason: 'Party indisposed' }));
    const e = entries(build(s));
    expect(e.map((x) => x.day)).toEqual(['2026-04-01', '2026-04-01']);
    expect(e.map((x) => x.text)).toEqual(['Complaint received by email', 'Put on hold']);
    // A time late in the UTC day is the next day in Bengaluru.
    const late = base();
    late.milestones.push(milestone('received', '2026-04-01T20:00:00.000Z'));
    expect(entries(build(late))[0]!.day).toBe('2026-04-02');
    expect(JSON.stringify(build(s))).not.toMatch(/T\d\d:\d\d/);
  });
});

// ─── Date marks ──────────────────────────────────────────────────────────────

describe('date marks', () => {
  it('a folded line inherits † or ‡ from its milestones', () => {
    const s = base({ isBackfilled: true });
    intakeSteps(s, 'from_physical_register');
    s.milestones.push(milestone('case_reopened', on('2026-06-01'), { dateSource: 'estimated_by_officer' }));
    s.history.push(historyRow('REOPEN', on('2026-06-01'), { fromState: 'closed' }));
    const e = entries(build(s));
    expect(e.find((x) => x.text.startsWith('Complaint received'))!.mark).toBe('†');
    expect(e.find((x) => x.text.startsWith('Acknowledged'))!.mark).toBe('†');
    expect(e.find((x) => x.text === 'Reopened')!.mark).toBe('‡');
  });

  it('hold, resume, drop and the cascade line written before migration 0024 stand alone and print unmarked', () => {
    const s = base({ state: 'ready_for_committee', isBackfilled: true });
    intakeSteps(s, 'from_physical_register');
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { droppedAt: on('2026-05-01'), droppedReason: 'Not the treating dentist' }));
    s.history.push(
      historyRow('PUT_ON_HOLD', on('2026-04-20'), { reason: 'Sub judice' }),
      historyRow('RESUME', on('2026-04-25')),
      historyRow('DROP_RESPONDENT', on('2026-05-01'), { reason: 'Not the treating dentist' }),
      historyRow('ALL_RESPONDENTS_RESOLVED', on('2026-05-01'), { isSystem: true, actor: null }),
    );
    const e = entries(build(s));
    for (const t of ['Put on hold', 'Hold lifted after 5 days', 'Dr K. N. Prasad dropped from the case', READY_FOR_COMMITTEE_WORDS]) {
      expect(e.find((x) => x.text === t)?.mark, t).toBe('');
    }
    // The drop is said once, by the line that can name the respondent.
    expect(e.filter((x) => /dropped/i.test(x.text))).toHaveLength(1);
  });

  it('says "(entered …)" on the office copy when a step was entered a day or more late', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-04-01'), { recordedAt: on('2026-04-09') }));
    expect(entries(build(s))[0]!.enteredOn).toBe('2026-04-09');
    expect(entries(forCopy(build(s), 'committee'))[0]!.enteredOn).toBeNull();
  });
});

// ─── Honest dates (step 3) ───────────────────────────────────────────────────

describe('honest dates: what the officer said about each date', () => {
  /** A history row as apply() writes it since migration 0024: the answer, and when it was entered. */
  const asked = (event: string, at: string, dateSource: NonNullable<H['dateSource']>, recordedAt: string, over: Partial<H> = {}) =>
    historyRow(event, at, { dateSource, recordedAt, ...over });

  it('a backdated hold prints ‡ on both its lines, on both copies and in the summary', () => {
    const s = base();
    intakeSteps(s);
    const entered = on('2026-06-10', '09:00');
    s.history.push(
      asked('PUT_ON_HOLD', on('2026-04-20'), 'estimated_by_officer', entered, { reason: 'Matter before the City Civil Court' }),
      asked('RESUME', on('2026-05-20'), 'estimated_by_officer', entered),
    );
    const h = build(s);
    for (const copy of [h, forCopy(h, 'committee')]) {
      const e = entries(copy);
      expect(e.find((x) => x.text === 'Put on hold')!.mark).toBe('‡');
      expect(e.find((x) => x.text === 'Hold lifted after 30 days')!.mark).toBe('‡');
    }
    expect(h.summary.find((x) => x.key.startsWith('hold:'))!.text).toBe(
      'On hold from 20 Apr 2026‡ to 20 May 2026‡: Matter before the City Civil Court.',
    );
    expect(forCopy(h, 'committee').summary.find((x) => x.key.startsWith('hold:'))!.text).toBe(
      'On hold from 20 Apr 2026‡ to 20 May 2026‡.',
    );
    // Typed in on 10 June: the office copy says so beside each line, the committee copy does not.
    expect(entries(h).find((x) => x.text === 'Put on hold')!.enteredOn).toBe('2026-06-10');
    expect(entries(forCopy(h, 'committee')).find((x) => x.text === 'Put on hold')!.enteredOn).toBeNull();
  });

  it('a hold from the paper register prints †, its band too; one recorded as it happened prints unmarked', () => {
    const s = base({ onHold: true, holdReason: 'Sub judice', heldSince: on('2026-04-20') });
    intakeSteps(s);
    s.history.push(asked('PUT_ON_HOLD', on('2026-04-20'), 'from_physical_register', on('2026-06-10'), { reason: 'Sub judice' }));
    const h = build(s);
    expect(entries(h).find((x) => x.text === 'Put on hold')!.mark).toBe('†');
    expect(h.bands.find((b) => b.kind === 'on_hold')!.text).toBe('On hold since 20 Apr 2026†: Sub judice');

    const t = base();
    intakeSteps(t);
    t.history.push(asked('PUT_ON_HOLD', on('2026-04-20', '09:00'), 'recorded', on('2026-04-20', '09:00'), { reason: 'Sub judice' }));
    expect(entries(build(t)).find((x) => x.text === 'Put on hold')!.mark).toBe('');
    expect(entries(build(t)).find((x) => x.text === 'Put on hold')!.enteredOn).toBeNull();
  });

  it('the cascade line ("ready for the committee") carries the same mark as the reply that set it off', () => {
    const s = base({ state: 'ready_for_committee', isBackfilled: true });
    intakeSteps(s, 'from_physical_register');
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { firstReplyAt: on('2026-05-02') }));
    notice(s, DR, 1, on('2026-04-15'), {}, { dateSource: 'from_physical_register' });
    const at = on('2026-05-02');
    const entered = on('2026-11-17', '05:00');
    s.milestones.push(milestone('respondent_reply_received', at, { caseRespondentId: DR, dateSource: 'from_physical_register', recordedAt: entered }));
    s.history.push(
      asked('RECORD_RESPONDENT_REPLY', at, 'from_physical_register', entered, { toState: 'awaiting_respondent_reply' }),
      asked('ALL_RESPONDENTS_RESOLVED', at, 'from_physical_register', entered, { isSystem: true, actor: null, toState: 'ready_for_committee' }),
    );
    const e = entries(build(s));
    const reply = e.find((x) => x.text === 'Dr K. N. Prasad replied')!;
    const ready = e.find((x) => x.text === READY_FOR_COMMITTEE_WORDS)!;
    expect(reply.mark).toBe('†');
    expect(ready.mark).toBe(reply.mark);
    expect(e.indexOf(reply)).toBeLessThan(e.indexOf(ready));
  });

  it('a drop typed in from the book lends its mark to the line that names the dropped respondent', () => {
    const s = base();
    intakeSteps(s);
    const at = on('2026-05-01');
    s.respondents.push(
      respondent(DR, 'Dr K. N. Prasad', { droppedAt: at, droppedReason: 'Not the treating dentist' }),
      respondent(DR2, 'Dr S. Rao', { droppedAt: at, droppedReason: 'Wrong clinic' }),
    );
    // Two drops with one typed date: each row lends its own answer once.
    s.history.push(
      asked('DROP_RESPONDENT', at, 'from_physical_register', on('2026-06-01', '04:00'), { reason: 'Not the treating dentist' }),
      asked('DROP_RESPONDENT', at, 'from_physical_register', on('2026-06-01', '04:05'), { reason: 'Wrong clinic' }),
    );
    const dropped = entries(build(s)).filter((x) => x.kind === 'respondent_dropped');
    expect(dropped.map((x) => x.mark)).toEqual(['†', '†']);
    expect(dropped.every((x) => x.enteredOn === '2026-06-01')).toBe(true);
  });

  it('two drops typed for one day keep their own answers, whoever was dropped first', () => {
    const s = base();
    intakeSteps(s);
    const at = on('2026-05-01');
    s.respondents.push(
      respondent(DR, 'Dr K. N. Prasad', { droppedAt: at, droppedReason: 'Not the treating dentist' }),
      respondent(DR2, 'Dr S. Rao', { droppedAt: at, droppedReason: 'Wrong clinic' }),
    );
    // Dr Rao (the later id) was dropped first, from the book; Dr Prasad a day later, estimated.
    s.history.push(
      asked('DROP_RESPONDENT', at, 'from_physical_register', on('2026-06-01', '04:00'), { reason: 'Wrong clinic' }),
      asked('DROP_RESPONDENT', at, 'estimated_by_officer', on('2026-06-02', '04:05'), { reason: 'Not the treating dentist' }),
    );
    for (const seed of [0, 1, 2, 3, 4, 5]) {
      const dropped = entries(build(seed ? shuffleAll(s, seed) : s)).filter((x) => x.kind === 'respondent_dropped');
      const prasad = dropped.find((x) => x.respondentId === DR)!;
      const rao = dropped.find((x) => x.respondentId === DR2)!;
      expect([prasad.mark, prasad.enteredOn]).toEqual(['‡', '2026-06-02']);
      expect([rao.mark, rao.enteredOn]).toEqual(['†', '2026-06-01']);
    }
  });

  it('a standalone line takes its place in its day from when it was entered; an older row from its stored time', () => {
    const s = base();
    const pressed = on('2026-04-10', '10:30'); // 16:00 in Bengaluru
    s.milestones.push(milestone('documents_complete', pressed));
    s.history.push(historyRow('DOCUMENTS_RECEIVED', pressed, { fromState: 'awaiting_complainant_documents', dateSource: 'recorded', recordedAt: pressed }));
    // A hold typed for the 10th, stored at 06:00Z, but put on after the documents came.
    s.history.push(asked('PUT_ON_HOLD', on('2026-04-10'), 'recorded', on('2026-04-10', '11:00'), { reason: 'Party indisposed' }));
    expect(texts(build(s))).toEqual(['Documents complete', 'Put on hold']);
    for (let seed = 1; seed <= 10; seed++) expect(texts(build(shuffleAll(s, seed)))).toEqual(['Documents complete', 'Put on hold']);

    // The same hold written before migration 0024 has no entry time: its stored time decides.
    const old = base();
    old.milestones.push(milestone('documents_complete', pressed));
    old.history.push(historyRow('DOCUMENTS_RECEIVED', pressed, { fromState: 'awaiting_complainant_documents' }));
    old.history.push(historyRow('PUT_ON_HOLD', on('2026-04-10'), { reason: 'Party indisposed' }));
    expect(texts(build(old))).toEqual(['Put on hold', 'Documents complete']);
  });

  it('a hold lifted with the day typed in pairs with the hold put on that morning, though stored before it', () => {
    const s = base();
    intakeSteps(s);
    const put = on('2026-04-20', '08:00'); // 13:30 in Bengaluru, as pressed
    s.history.push(
      asked('PUT_ON_HOLD', put, 'recorded', put, { reason: 'Party indisposed' }),
      // Lifted that afternoon from the paper register: the typed day is stored at 06:00Z.
      asked('RESUME', on('2026-04-20'), 'from_physical_register', on('2026-04-20', '10:00')),
    );
    const h = build(s);
    expect(texts(h).slice(-2)).toEqual(['Put on hold', 'Hold lifted after 0 days']);
    expect(h.summary.find((x) => x.key.startsWith('hold:'))!.text).toBe('On hold from 20 Apr 2026 to 20 Apr 2026†: Party indisposed.');
  });

  it('the decision in the committee\'s words is the decision line\'s note, on both copies, and the "not recorded" note goes', () => {
    const words = 'Resolved that the respondent be warned and directed to complete 10 hours of continuing education.';
    const at = on('2026-07-01', '09:00');
    const s = base({ state: 'awaiting_order_despatch' });
    intakeSteps(s);
    s.milestones.push(milestone('decision_recorded', at, { note: words }));
    s.history.push(asked('RECORD_DECISION', at, 'recorded', at, { reason: words, fromState: 'ready_for_committee', toState: 'awaiting_order_despatch' }));
    const h = build(s);
    const line = entries(h).find((x) => x.text === MILESTONE_WORDS.decision_recorded)!;
    expect(line.note).toBe(words);
    expect(entries(forCopy(h, 'committee')).find((x) => x.text === MILESTONE_WORDS.decision_recorded)!.note).toBe(words);
    expect(h.notes.map((n) => n.text)).not.toContain(STANDING_NOTES.decisionWording);

    // A decision recorded without its words still says so.
    const t = base({ state: 'awaiting_order_despatch' });
    intakeSteps(t);
    t.milestones.push(milestone('decision_recorded', at));
    t.history.push(asked('RECORD_DECISION', at, 'recorded', at, { fromState: 'ready_for_committee', toState: 'awaiting_order_despatch' }));
    expect(build(t).notes.map((n) => n.text)).toContain(STANDING_NOTES.decisionWording);
  });

  it('a reminder closed by a backdated reply prints on the reply\'s day, beside the reply', () => {
    // Since step 3 the engine closes the reminder at the reply's own time (closeForRespondent
    // takes the event's occurredAt), so the two agree; case-history.db.test.ts holds the engine to it.
    const s = base();
    s.milestones.push(milestone('respondent_reply_received', on('2026-05-05'), { caseRespondentId: DR, recordedAt: on('2026-05-20') }));
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { firstReplyAt: on('2026-05-05') }));
    s.followups.push(reminder('Dr Prasad to send an explanation', '2026-04-15', { status: 'satisfied', satisfiedAt: on('2026-05-05'), resolutionNote: 'Explanation received' }));
    expect(build(s).reminders[0]!.text).toContain('done on 5 May 2026: Explanation received');
  });

  it('the notes say what an unmarked date is, for steps recorded before and after the form asked', () => {
    expect(STANDING_NOTES.unmarked).toMatch(/the day the officer gave as the day it happened/);
    expect(STANDING_NOTES.unmarked).toMatch(/recorded before this system asked, the day it was entered/);
  });
});

// ─── Gaps ────────────────────────────────────────────────────────────────────

describe('gaps', () => {
  it('marks 60 days or more with nothing recorded, and nothing under 60', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-01-01')), milestone('acknowledged', on('2026-03-01')));
    expect(gaps(build(s))).toHaveLength(0); // 59 days
    s.milestones.push(milestone('documents_complete', on('2026-07-01')));
    const g = gaps(build(s));
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ from: '2026-03-01', to: '2026-07-01', held: false, text: '4 months with nothing recorded' });
  });

  it('does not count reminders or system lines as something happening', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-01-01')), milestone('documents_complete', on('2026-05-01')));
    s.followups.push(reminder('Chase the complainant', '2026-03-01'));
    s.history.push(historyRow('ALL_RESPONDENTS_RESOLVED', on('2026-03-02'), { isSystem: true }));
    expect(gaps(build(s))).toHaveLength(1);
  });

  it('a gap through a hold prints "on hold", and Silence picks the longest gap outside holds and closures', () => {
    const s = base({ state: 'closed', closedAt: on('2027-06-01'), closureReason: 'withdrawn' });
    s.milestones.push(milestone('received', on('2026-01-01')));
    // Held for five months: not silence.
    s.history.push(
      historyRow('PUT_ON_HOLD', on('2026-02-01'), { reason: 'Before the City Civil Court' }),
      historyRow('RESUME', on('2026-07-01')),
    );
    // Three months of real silence.
    s.milestones.push(milestone('documents_complete', on('2026-10-01')));
    // Closed for eight months, then reopened: not silence either.
    s.milestones.push(milestone('case_closed', on('2026-10-15')), milestone('case_reopened', on('2027-06-01')));
    s.history.push(
      historyRow('CLOSE', on('2026-10-15'), { toState: 'closed' }),
      historyRow('REOPEN', on('2027-06-01'), { fromState: 'closed', toState: 'under_scrutiny' }),
    );
    const h = build(s);
    const g = gaps(h);
    expect(g.find((x) => x.held)).toMatchObject({ from: '2026-02-01', to: '2026-07-01', text: 'on hold 5 months' });
    expect(g.filter((x) => !x.held)).toEqual([expect.objectContaining({ from: '2026-07-01', to: '2026-10-01' })]);
    expect(h.summary.find((x) => x.key === 'silence')!.text).toBe(
      'Nothing was recorded between 1 Jul 2026 and 1 Oct 2026 (3 months).',
    );
  });

  it('a silence before a hold and the hold that follows it are two markers, one per gap', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-01-01')));
    s.history.push(historyRow('PUT_ON_HOLD', on('2026-04-01'), { reason: 'Party indisposed' }));
    // The hold is the entry that ends the first gap; a long held stretch follows to the resume.
    s.history.push(historyRow('RESUME', on('2026-08-01')));
    const g = gaps(build(s));
    expect(g.map((x) => [x.held, x.from, x.to])).toEqual([
      [false, '2026-01-01', '2026-04-01'],
      [true, '2026-04-01', '2026-08-01'],
    ]);
  });

  it('splits one gap where a hold begins inside it: the silent part, then the held part', () => {
    // A hold known only from the case itself (no PUT_ON_HOLD row), so it starts mid-gap.
    const s = base({ onHold: true, heldSince: on('2026-04-01'), holdReason: 'Before the City Civil Court' });
    s.milestones.push(milestone('received', on('2026-01-01')));
    s.documents.push(paper('Court order', on('2026-08-01'), { filename: 'order.pdf' }));
    const h = build(s);
    const after = h.timeline.findIndex((t) => t.type === 'entry' && t.day === '2026-01-01');
    expect(h.timeline.slice(after + 1, after + 3).map((t) => (t.type === 'gap' ? [t.held, t.from, t.to, t.text] : t.type))).toEqual([
      [false, '2026-01-01', '2026-04-01', '3 months with nothing recorded'],
      [true, '2026-04-01', '2026-08-01', 'on hold 4 months'],
    ]);
    expect(h.summary.find((x) => x.key === 'silence')!.text).toBe('Nothing was recorded between 1 Jan 2026 and 1 Apr 2026 (3 months).');
  });

  it('splits one gap where a cancellation begins inside it, and does not call the cancelled time silence', () => {
    // Cancelled, with no CANCEL row: the quiet time starts mid-gap and is longer than the silence.
    const s = base({ deletedAt: on('2026-04-01'), deletionReason: 'Duplicate', deletedByName: 'Test Officer' });
    s.milestones.push(milestone('received', on('2026-01-01')));
    s.documents.push(paper('Late paper', on('2026-12-01'), { filename: 'late.pdf' }));
    const h = build(s);
    expect(gaps(h).map((x) => [x.held, x.from, x.to])).toEqual([[false, '2026-01-01', '2026-04-01']]);
    expect(h.summary.find((x) => x.key === 'silence')!.text).toBe('Nothing was recorded between 1 Jan 2026 and 1 Apr 2026 (3 months).');
  });
});

// ─── Respondents ─────────────────────────────────────────────────────────────

describe('respondents', () => {
  it('names the respondent on the notice, reply, ex parte and drop lines, with how each notice went', () => {
    const s = base();
    intakeSteps(s);
    s.respondents.push(
      respondent(DR, 'Dr K. N. Prasad', { exParteAt: on('2026-07-01'), exParteReason: 'No reply after three notices' }),
      respondent(DR2, 'Dr A. Rao', { createdAt: on('2026-04-04', '04:00'), droppedAt: on('2026-05-01'), droppedReason: 'Not the treating dentist' }),
    );
    notice(s, DR, 1, on('2026-04-15'));
    notice(s, DR, 2, on('2026-05-15'), { serviceMode: 'registered_post_ad', hasServiceProof: true });
    s.milestones.push(milestone('respondent_declared_ex_parte', on('2026-07-01'), { caseRespondentId: DR }));
    s.history.push(historyRow('DECLARE_RESPONDENT_EX_PARTE', on('2026-07-01'), { reason: 'No reply after three notices' }));
    const e = entries(build(s));
    const n1 = e.find((x) => x.text === 'Notice 1 sent to Dr K. N. Prasad')!;
    expect(n1.details.map((d) => d.text)).toEqual(['By speed post', 'Proof of service: none recorded in this system']);
    const n2 = e.find((x) => x.text === 'Notice 2 sent to Dr K. N. Prasad')!;
    expect(n2.details.map((d) => d.text)).toContain('Proof of service on file');
    expect(e.find((x) => x.text === 'Dr K. N. Prasad declared ex parte')!.note).toBe('No reply after three notices');
    expect(e.find((x) => x.text === 'Dr A. Rao dropped from the case')!.note).toBe('Not the treating dentist');
    expect(e.find((x) => x.text === 'Dr K. N. Prasad named as a respondent on the system')).toBeDefined();
  });

  it('two dentists\' notices with the same typed date are two named lines, each with its own details and letter', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad'), respondent(DR2, 'Dr A. Rao'));
    const at = on('2026-03-03'); // both typed "3 Mar": the same 06:00Z instant
    const l1 = letter({ kind: 'respondent_explanation_sought', toName: 'Dr K. N. Prasad', sentAt: at, despatchNo: 'OUT/1' });
    const l2 = letter({ kind: 'respondent_explanation_sought', toName: 'Dr A. Rao', sentAt: at, despatchNo: 'OUT/2' });
    s.letters.push(l1, l2);
    notice(s, DR, 1, at, { correspondenceId: l1.id, serviceMode: 'speed_post' });
    notice(s, DR2, 1, at, { correspondenceId: l2.id, serviceMode: 'hand_delivery' });
    for (let seed = 0; seed <= 10; seed++) {
      const e = entries(build(seed ? shuffleAll(s, seed) : s)).filter((x) => x.kind !== 'respondent_named');
      expect(e.map((x) => x.text).sort()).toEqual(['Notice 1 sent to Dr A. Rao', 'Notice 1 sent to Dr K. N. Prasad']);
      const prasad = e.find((x) => x.text.endsWith('Prasad'))!;
      const rao = e.find((x) => x.text.endsWith('Rao'))!;
      expect(prasad.respondentId).toBe(DR);
      expect(rao.respondentId).toBe(DR2);
      expect(prasad.details.map((d) => d.text)).toEqual([
        'By speed post', 'Proof of service: none recorded in this system', 'Letter: Explanation sought, to Dr K. N. Prasad', 'Dispatch no. OUT/1',
      ]);
      expect(rao.details.map((d) => d.text)).toEqual([
        'By hand', 'Proof of service: none recorded in this system', 'Letter: Explanation sought, to Dr A. Rao', 'Dispatch no. OUT/2',
      ]);
    }
  });

  it('one dentist\'s notices 1 and 2 on the same typed day are two lines, in the order they were entered', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad'));
    const at = on('2026-03-03');
    notice(s, DR, 1, at, { serviceMode: 'speed_post' }, { recordedAt: on('2026-03-03', '09:00') });
    notice(s, DR, 2, at, { serviceMode: 'hand_delivery' }, { recordedAt: on('2026-03-03', '10:00') });
    const e = entries(build(shuffleAll(s, 3))).filter((x) => x.kind !== 'respondent_named');
    expect(e.map((x) => [x.text, x.details[0]!.text])).toEqual([
      ['Notice 1 sent to Dr K. N. Prasad', 'By speed post'],
      ['Notice 2 sent to Dr K. N. Prasad', 'By hand'],
    ]);
  });

  it('notices entered out of date order keep their own number, mode and mark; "the last" is the latest day', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { createdAt: on('2026-02-20'), noticeState: 'awaiting_reply' }));
    // Entered first: the 10 Mar notice by speed post (notice 1).
    notice(s, DR, 1, on('2026-03-10'), { serviceMode: 'speed_post' }, { recordedAt: on('2026-03-10', '09:00') });
    // Entered later: a notice handed over on 1 Mar, date estimated (notice 2).
    notice(s, DR, 2, on('2026-03-01'), { serviceMode: 'hand_delivery' }, { recordedAt: on('2026-03-12'), dateSource: 'estimated_by_officer' });
    const h = build(s);
    const e = entries(h).filter((x) => x.kind === 'event');
    expect(e.map((x) => [x.day, x.text, x.mark, x.details[0]!.text])).toEqual([
      ['2026-03-01', 'Notice 2 sent to Dr K. N. Prasad', '‡', 'By hand'],
      ['2026-03-10', 'Notice 1 sent to Dr K. N. Prasad', '', 'By speed post'],
    ]);
    expect(h.respondents[0]!.notices.map((n) => [n.seqNo, n.day, n.mark, n.how])).toEqual([
      [1, '2026-03-10', '', 'by speed post'],
      [2, '2026-03-01', '‡', 'by hand'],
    ]);
    expect(h.respondents[0]!.position).toBe('No reply logged after two notices, the last on 10 Mar 2026.');
    expect(h.summary.find((x) => x.key === `respondent:${DR}`)!.text).toBe(
      'Two notices were sent to Dr K. N. Prasad, the last on 10 Mar 2026; proof of service is recorded for none. No reply is logged.',
    );
  });

  it('an establishment reads as one, without a registration number, in the lines and the summary', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Smile Dental Clinic', { isEstablishment: true, registrationNo: 'KA-1' }));
    notice(s, DR, 1, on('2026-04-15'));
    const h = build(s);
    expect(texts(h)).toContain('Notice 1 sent to Smile Dental Clinic (establishment)');
    expect(h.respondents[0]).toMatchObject({ name: 'Smile Dental Clinic (establishment)', registrationNo: null });
    const sentence = h.summary.find((x) => x.key === `respondent:${DR}`)!.text;
    expect(sentence).toContain('Smile Dental Clinic (establishment)');
    expect(sentence).not.toMatch(/dentist/i);
  });

  it('leaves out the "named" line on a case entered from the book, and when an earlier line names them', () => {
    const s = base({ isBackfilled: true });
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { createdAt: on('2026-11-01') }));
    notice(s, DR, 1, on('2026-04-15'));
    expect(texts(build(s)).some((t) => t.includes('named as a respondent'))).toBe(false);

    const t = base();
    // Named today, but a notice dated before it (from the book) already names them.
    t.respondents.push(respondent(DR, 'Dr K. N. Prasad', { createdAt: on('2026-11-01') }));
    notice(t, DR, 1, on('2026-04-15'));
    expect(texts(build(t)).some((x) => x.includes('named as a respondent'))).toBe(false);
  });
});

// ─── Letters, copies, mail, papers ───────────────────────────────────────────

function letter(over: Partial<HistorySources['letters'][number]> = {}): HistorySources['letters'][number] {
  return {
    id: uid(),
    kind: 'ack_complaint',
    direction: 'out',
    subject: 'Acknowledgement of your complaint',
    body: 'Dear Madam, your complaint is received.',
    toName: 'Smt. Kavitha Devi',
    fromEmail: null,
    sentAt: on('2026-04-02'),
    sentDateSource: null,
    receivedAt: null,
    despatchNo: null,
    despatchDate: null,
    createdAt: on('2026-04-02', '05:00'),
    copy: null,
    ...over,
  };
}
function mailRow(over: Partial<HistorySources['mail'][number]> = {}): HistorySources['mail'][number] {
  return {
    id: uid(),
    status: 'filed',
    subject: 'Complaint against my dentist',
    fromName: 'Kavitha Devi',
    fromAddress: 'kdevi@example.in',
    originalDate: null,
    originalDateText: 'Wed, 1 Apr 2026 at 09:10',
    envelopeDate: on('2026-04-01', '04:00'),
    filedAt: on('2026-04-01', '05:00'),
    correspondenceId: null,
    body: 'The crown came off within a week.',
    ...over,
  };
}
function paper(title: string, at: string, over: Partial<HistorySources['documents'][number]> = {}): HistorySources['documents'][number] {
  return {
    id: uid(),
    title,
    documentClass: 'complaint_material',
    status: 'stored',
    misfiledReason: null,
    filename: title,
    createdAt: at,
    physicalOriginalHeld: false,
    physicalReturnedAt: null,
    pageCount: null,
    via: null,
    ...over,
  };
}
function reminder(title: string, openedOn: string, over: Partial<HistorySources['followups'][number]> = {}): HistorySources['followups'][number] {
  return {
    id: uid(),
    stage: 'await_respondent_explanation',
    status: 'open',
    title,
    openedOn,
    dueOn: openedOn,
    escalationLevel: 0,
    escalatedFromId: null,
    snoozedUntil: null,
    satisfiedAt: null,
    resolutionNote: null,
    ...over,
  };
}

describe('letters and their copies', () => {
  it('leaves drafts out entirely', () => {
    const s = base();
    s.letters.push(letter({ sentAt: null, subject: 'A draft never sent' }));
    const h = build(s);
    expect(JSON.stringify(h)).not.toContain('A draft never sent');
  });

  it('a letter that moved no step prints its own date mark; one confirmed before the question prints unmarked', () => {
    const s = base();
    s.letters.push(
      letter({ kind: 'ack_complaint', sentAt: on('2026-04-02'), sentDateSource: 'from_physical_register' }),
      letter({ kind: 'summons_complainant', sentAt: on('2026-04-05'), sentDateSource: 'estimated_by_officer' }),
      letter({ kind: 'closure_intimation', sentAt: on('2026-04-08'), sentDateSource: 'recorded' }),
      letter({ kind: 'ack_complaint', sentAt: on('2026-04-09'), sentDateSource: null }),
    );
    const sent = entries(build(s)).filter((x) => x.kind === 'letter_sent');
    expect(sent.map((x) => [x.day, x.mark])).toEqual([
      ['2026-04-02', '†'],
      ['2026-04-05', '‡'],
      ['2026-04-08', ''],
      ['2026-04-09', ''],
    ]);
  });

  it('a copy of a Council letter prints once, on its letter\'s line, never as an email received', () => {
    const s = base();
    s.letters.push(letter({ copy: { mailId: uid(), emailedAt: on('2026-04-03'), status: 'filed' } }));
    const e = entries(build(s));
    expect(e.filter((x) => x.kind === 'email_received')).toHaveLength(0);
    const line = e.find((x) => x.kind === 'letter_sent')!;
    expect(line.text).toBe('Letter sent: Acknowledgement, to Smt. Kavitha Devi');
    expect(line.details.map((d) => d.text)).toContain('Copy on file, emailed 3 Apr 2026');
    expect(line.committee).toBe(false);
  });

  it('a letter recorded from a copy prints as the step it moved, with its copy on that line', () => {
    const s = base();
    const at = on('2026-04-02');
    s.milestones.push(milestone('acknowledged', at), milestone('documents_requested', at));
    s.history.push(historyRow('REQUEST_DOCUMENTS', at, { fromState: 'intake_received' }));
    s.letters.push(letter({ kind: 'request_docs', sentAt: at, copy: { mailId: uid(), emailedAt: at, status: 'filed' } }));
    const e = entries(build(s));
    expect(e).toHaveLength(1);
    expect(e[0]!.text).toBe('Acknowledged; documents asked for from the complainant');
    expect(e[0]!.details.map((d) => [d.text, d.committee])).toEqual([
      ['Letter: Request for documents, to Smt. Kavitha Devi', false],
      ['Copy on file, emailed 2 Apr 2026', false],
    ]);
  });

  it('a notice recorded from a copy carries its letter, dispatch number and copy on the notice line', () => {
    const s = base();
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad'));
    const l = letter({
      kind: 'respondent_explanation_sought',
      toName: 'Dr K. N. Prasad',
      sentAt: on('2026-04-15'),
      despatchNo: 'OUT/298',
      despatchDate: '2026-04-15',
      copy: { mailId: uid(), emailedAt: on('2026-04-15'), status: 'filed' },
    });
    s.letters.push(l);
    notice(s, DR, 1, on('2026-04-15'), { correspondenceId: l.id, letterKind: 'respondent_explanation_sought', serviceMode: 'email' });
    const e = entries(build(s)).filter((x) => x.kind !== 'respondent_named');
    expect(e).toHaveLength(1);
    expect(e[0]!.details.map((d) => d.text)).toEqual([
      'By email',
      'Proof of service: none recorded in this system',
      'Letter: Explanation sought, to Dr K. N. Prasad',
      'Dispatch no. OUT/298, 15 Apr 2026',
      'Copy on file, emailed 15 Apr 2026',
    ]);
  });

  it('a copy sent back to Inward mail by a cancellation says so on its letter line', () => {
    const s = base();
    s.letters.push(letter({ copy: { mailId: uid(), emailedAt: on('2026-04-03'), status: 'unfiled' } }));
    const line = entries(build(s)).find((x) => x.kind === 'letter_sent')!;
    expect(line.details.map((d) => d.text)).toContain('A copy was filed and went back to Inward mail');
  });

  it('a message the officer said is not a copy prints as an email received', () => {
    // The loader leaves copies out of `mail`; one marked "not a copy" files with an
    // inbound letter and arrives here like any other.
    const s = base();
    const inbound = letter({ direction: 'in', kind: 'inbound', sentAt: null, receivedAt: on('2026-04-20'), fromEmail: 'registrar@test' });
    s.letters.push(inbound);
    s.mail.push(mailRow({ correspondenceId: inbound.id, fromName: 'Registrar', envelopeDate: on('2026-04-20'), filedAt: on('2026-04-20') }));
    const e = entries(build(s));
    expect(e.map((x) => x.kind)).toEqual(['email_received']);
    expect(e[0]!.text).toBe('Email received from Registrar');
  });

  it('shows both dates of an email: its own and the day it was filed', () => {
    const s = base();
    s.mail.push(mailRow({ filedAt: on('2026-04-06') }));
    const d = entries(build(s))[0]!.details.map((x) => x.text);
    expect(d).toEqual(['"Complaint against my dentist"', 'Sent Wed, 1 Apr 2026 at 09:10', 'Filed on the case 6 Apr 2026']);
  });
});

describe('papers', () => {
  it('papers that came with a copy print "With the copy of …" and are not counted as type not confirmed', () => {
    const s = base();
    s.documents.push(
      paper('bill.pdf', on('2026-04-02'), { via: { mailMessageId: uid(), councilCopy: false, letterKind: null } }),
      paper('opg.png', on('2026-04-03'), { via: { mailMessageId: uid(), councilCopy: true, letterKind: 'request_docs' } }),
    );
    const h = build(s);
    expect(h.papers.map((p) => p.provenanceWords)).toEqual([
      'Received by email - type not confirmed',
      "With the copy of the Council's letter (Request for documents)",
    ]);
    expect(h.explanations.unconfirmedByEmail).toBe(1);
    const c = forCopy(h, 'committee');
    expect(c.papers.map((p) => p.addedOn)).toEqual(['2026-04-02']);
    expect(entries(c).filter((e) => e.kind === 'paper_added')).toHaveLength(1);
  });

  it('a title that is only the filename is not printed as a title', () => {
    const s = base();
    s.documents.push(paper('IMG_20260302_114233.jpg', on('2026-04-02')), paper('Bill from the clinic', on('2026-04-02'), { filename: 'scan1.pdf' }));
    const h = build(s);
    expect(h.papers.map((p) => p.title)).toEqual([null, 'Bill from the clinic']);
    expect(texts(h)).toContain("Added to the file: Complainant's material");
  });

  it('the upload form\'s suggested title - the filename without its extension - is not a title either', () => {
    expect(isFilenameTitle('IMG_1234', 'IMG_1234.jpg')).toBe(true);
    expect(isFilenameTitle(' img_1234 ', 'IMG_1234.JPG')).toBe(true);
    expect(isFilenameTitle('Bill from the clinic', 'IMG_1234.jpg')).toBe(false);
    const s = base();
    s.documents.push(paper('IMG_1234', on('2026-04-02'), { filename: 'IMG_1234.jpg' }));
    const h = build(s);
    expect(h.papers[0]!.title).toBeNull();
    expect(texts(h)).toEqual(["Added to the file: Complainant's material"]);
    expect(JSON.stringify(forCopy(h, 'committee'))).not.toContain('IMG_1234');
  });

  it('a withdrawn paper is counted with its reason on the office copy and absent from the committee copy', () => {
    const s = base();
    s.documents.push(paper("Another patient's OPG", on('2026-04-02'), { status: 'misfiled_withdrawn', misfiledReason: 'Wrong patient' }));
    const h = build(s);
    expect(h.withdrawn).toEqual({ count: 1, reasons: ['Wrong patient'] });
    expect(JSON.stringify(h.timeline)).not.toContain("Another patient's OPG");
    expect(forCopy(h, 'committee').withdrawn).toEqual({ count: 0, reasons: [] });
  });

  it('lists the dentist\'s explanation and the expert report, and says when there is no explanation', () => {
    const s = base();
    expect(build(s).explanations.noExplanation).toBe(true);
    s.documents.push(paper('Explanation of Dr Prasad', on('2026-05-02'), { documentClass: 'respondent_explanation', filename: 'x.pdf' }));
    const h = build(s);
    expect(h.explanations.noExplanation).toBe(false);
    expect(h.explanations.papers[0]).toMatchObject({ verbatim: true, kindWords: "Dentist's explanation" });
  });

  it('an original returned is its own line on the office copy', () => {
    const s = base();
    s.documents.push(paper('Original X-ray', on('2026-04-02'), { filename: 'x.png', physicalOriginalHeld: true, physicalReturnedAt: on('2026-06-02') }));
    const h = build(s);
    expect(texts(h)).toContain('Original returned: Original X-ray');
    expect(h.papers[0]!.original).toBe('Original returned on 2 Jun 2026');
  });
});

// ─── Reminders ───────────────────────────────────────────────────────────────

describe('reminders', () => {
  it('tells a dismissal from a stop caused by cancelling the case', () => {
    const s = base();
    s.followups.push(
      reminder('Ring the complainant', '2026-04-01', { status: 'cancelled', satisfiedAt: on('2026-04-05'), resolutionNote: 'Spoke to her; not needed' }),
      reminder('Dr Prasad to send an explanation', '2026-04-02', {
        status: 'cancelled',
        satisfiedAt: on('2026-04-06'),
        resolutionNote: `${CANCELLATION_NOTE_PREFIX}Duplicate of 0041`,
      }),
    );
    const r = build(s).reminders.map((x) => x.text);
    expect(r[0]).toBe('Reminder: Ring the complainant, due 1 Apr 2026 - dismissed on 5 Apr 2026: Spoke to her; not needed');
    expect(r[1]).toBe('Reminder: Dr Prasad to send an explanation, due 2 Apr 2026 - stopped on 6 Apr 2026 when the case was cancelled');
  });

  it('says a reminder was stopped because the case was closed, on the closure\'s day', () => {
    const s = base({ state: 'closed', closedAt: on('2026-05-02'), closureReason: 'withdrawn' });
    s.followups.push(
      reminder('Dr Prasad to send an explanation', '2026-04-02', {
        status: 'superseded',
        satisfiedAt: on('2026-05-02'),
        resolutionNote: CLOSURE_NOTE,
      }),
      // A stage the step's own rule retired is still "no longer needed", undated.
      reminder('Send the order to the parties', '2026-04-20', { status: 'superseded' }),
    );
    const r = build(s).reminders.map((x) => x.text);
    expect(r).toEqual([
      'Reminder: Dr Prasad to send an explanation, due 2 Apr 2026 - stopped on 2 May 2026 because the case was closed',
      'Reminder: Send the order to the parties, due 20 Apr 2026 - no longer needed once the case moved on',
    ]);
  });

  it('collapses an escalation chain into one line, and hides superseded "no next step" flags', () => {
    const s = base();
    const a = reminder('Dr Prasad to send an explanation', '2026-01-02', { status: 'escalated' });
    const b = reminder('Dr Prasad to send an explanation - no reply logged, check the mailbox', '2026-02-02', { status: 'escalated', escalatedFromId: a.id, escalationLevel: 1 });
    const c = reminder('Dr Prasad to send an explanation - no reply logged, check the mailbox - no reply logged, check the mailbox', '2026-03-04', { status: 'escalated', escalatedFromId: b.id, escalationLevel: 2 });
    s.followups.push(c, a, b, reminder('This case has no next step scheduled', '2026-01-01', { stage: 'no_next_step', status: 'superseded' }));
    const h = build(s);
    expect(h.reminders.map((x) => x.text)).toEqual([
      'Dr Prasad to send an explanation: reminded three times, 2 Jan 2026 - 4 Mar 2026; proposal raised for the officer',
    ]);
    expect(entries(h).filter((e) => e.kind === 'reminder')).toHaveLength(1);
  });

  it('a reminder closed by a reply entered late carries the day it was closed, not the reply\'s day', () => {
    // closeForRespondent stamps satisfied_at with the clock (followup.service.ts), so a reply
    // backdated to 5 May and entered on 20 May closes its reminder on 20 May. Step 3 passes
    // the event's time through; until then the history says what the record says.
    const s = base();
    s.milestones.push(milestone('respondent_reply_received', on('2026-05-05'), { recordedAt: on('2026-05-20') }));
    s.followups.push(reminder('Dr Prasad to send an explanation', '2026-04-15', { status: 'satisfied', satisfiedAt: on('2026-05-20'), resolutionNote: 'Explanation received' }));
    expect(build(s).reminders[0]!.text).toContain('done on 20 May 2026: Explanation received');
  });
});

// ─── Cancelled; no complainant ───────────────────────────────────────────────────────

describe('a case cancelled and restored', () => {
  it('prints the cancellation and the restore in order, on the office copy only', () => {
    const s = base();
    intakeSteps(s);
    s.history.push(
      historyRow('CANCEL_OPENED_IN_ERROR', on('2026-04-12'), { reason: 'Duplicate of 0041' }),
      historyRow('RESTORE_CANCELLED_CASE', on('2026-04-13'), { reason: 'Restored. It had been cancelled on 2026-04-12 as opened in error: Duplicate of 0041' }),
    );
    const h = build(s);
    const t = texts(h);
    expect(t.indexOf('Cancelled - opened in error')).toBeLessThan(t.indexOf('Restored after cancellation'));
    expect(entries(h).find((e) => e.text === 'Cancelled - opened in error')!.note).toBe('Duplicate of 0041');
    expect(texts(forCopy(h, 'committee'))).not.toContain('Cancelled - opened in error');
  });

  it('a case still cancelled has its band and note, and no committee copy', () => {
    const s = base({ deletedAt: on('2026-04-12'), deletionReason: 'Duplicate of 0041', deletedByName: 'Test Officer' });
    s.history.push(historyRow('CANCEL_OPENED_IN_ERROR', on('2026-04-12'), { reason: 'Duplicate of 0041' }));
    const h = build(s);
    expect(h.bands[0]!.text).toBe('CANCELLED - OPENED IN ERROR on 12 Apr 2026 by Test Officer: Duplicate of 0041');
    expect(h.notes.some((n) => n.text.startsWith('This case number was cancelled'))).toBe(true);
    expect(() => forCopy(h, 'committee')).toThrow(/never before the committee/);
  });
});

describe('a case with nobody recorded as complaining', () => {
  // The Council may take a matter up itself. It is still a patient complaint, numbered and
  // told like any other: an ethics notice is not a case, and has its own register.
  it('says so in the header, and tells the rest as it tells any complaint', () => {
    const s = base({ intakeSource: 'suo_motu', state: 'closed', closedAt: on('2026-08-01'), closureReason: 'notice_complied_with' });
    s.parties = [];
    const at = on('2026-04-02');
    s.milestones.push(milestone('received', on('2026-04-01')), milestone('acknowledged', at), milestone('documents_complete', at));
    s.history.push(historyRow('LOG_INTAKE', on('2026-04-01'), { fromState: null }), historyRow('MARK_COMPLETE_ON_ARRIVAL', at));
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad', { firstReplyAt: on('2026-05-01') }));
    notice(s, DR, 1, on('2026-04-10'), { letterKind: 'respondent_explanation_sought' });
    notice(s, DR, 2, on('2026-04-25'), { letterKind: 'respondent_reminder' });
    s.milestones.push(milestone('case_closed', on('2026-08-01')));
    s.history.push(historyRow('CLOSE', on('2026-08-01'), { toState: 'closed' }));
    const h = build(s);

    expect(h.header).toMatchObject({
      kindWords: 'Patient complaint',
      // Always false now; kept because issued copies carry the field.
      isEthics: false,
      noComplainant: 'No complainant recorded',
    });
    const t = texts(h);
    expect(t).toContain('Acknowledged; documents complete on arrival');
    expect(t).toContain('Notice 1 sent to Dr K. N. Prasad');
    expect(t).toContain('Notice 2 sent to Dr K. N. Prasad');
    expect(t).toContain('Notice complied with; closed');
    expect(h.summary.find((x) => x.key === 'papers')!.text).toBe('The complaint was complete when it arrived.');
    expect(h.summary.find((x) => x.key === `respondent:${DR}`)!.text).toBe(
      'Two notices were sent to Dr K. N. Prasad, the last on 25 Apr 2026; proof of service is recorded for none. Dr K. N. Prasad replied on 1 May 2026.',
    );
    expect(h.summary.find((x) => x.key === 'closure')!.text).toBe('The notice was complied with; closed on 1 Aug 2026.');
  });
});

// ─── Summary of events ───────────────────────────────────────────────────────

describe('summary of events', () => {
  it('receipt: by what route, and a referral with its reference; marks a reconstructed date', () => {
    const s = base({ intakeSource: 'dci_ndc_forward', externalAuthorityName: 'Dental Council of India', externalRefNo: 'DCI/77' });
    s.milestones.push(milestone('received', on('2026-04-01'), { dateSource: 'from_physical_register' }));
    expect(build(s).summary[0]!.text).toBe(
      'The complaint was received on 1 Apr 2026†, referred by Dental Council of India (their ref. DCI/77).',
    );
    const t = base({ intakeSource: 'post' });
    t.milestones.push(milestone('received', on('2026-04-01')));
    expect(build(t).summary[0]!.text).toBe('The complaint was received by post on 1 Apr 2026.');
  });

  it('papers: asked and complete; complete on arrival; asked and not complete', () => {
    const s = base();
    intakeSteps(s);
    expect(build(s).summary.find((x) => x.key === 'papers')!.text).toBe(
      'Documents were asked for on 2 Apr 2026 and were complete on 10 Apr 2026.',
    );
    const t = base();
    t.milestones.push(milestone('documents_complete', on('2026-04-02')));
    expect(build(t).summary.find((x) => x.key === 'papers')!.text).toBe('The complaint was complete when it arrived.');
    const u = base();
    u.milestones.push(milestone('documents_requested', on('2026-04-02')));
    expect(build(u).summary.find((x) => x.key === 'papers')!.text).toBe(
      'Documents were asked for on 2 Apr 2026; they are not recorded as complete.',
    );
  });

  it('each respondent: notices, proof, and replied / no reply logged / ex parte / dropped - never "did not respond"', () => {
    const cases: Array<[Partial<HistorySources['respondents'][number]>, string]> = [
      [{ firstReplyAt: on('2026-05-01') }, 'Dr K. N. Prasad replied on 1 May 2026.'],
      [{}, 'No reply is logged.'],
      [{ exParteAt: on('2026-07-01'), exParteReason: 'Three notices, no reply' }, 'Dr K. N. Prasad was declared ex parte on 1 Jul 2026: Three notices, no reply.'],
      [{ droppedAt: on('2026-06-01'), droppedReason: 'Not the treating dentist' }, 'Dr K. N. Prasad was dropped on 1 Jun 2026: Not the treating dentist.'],
    ];
    for (const [over, outcome] of cases) {
      const s = base();
      s.respondents.push(respondent(DR, 'Dr K. N. Prasad', over));
      notice(s, DR, 1, on('2026-04-15'));
      notice(s, DR, 2, on('2026-05-15'), { hasServiceProof: true });
      const text = build(s).summary.find((x) => x.key === `respondent:${DR}`)!.text;
      expect(text).toBe(`Two notices were sent to Dr K. N. Prasad, the last on 15 May 2026; proof of service is recorded for one. ${outcome}`);
      expect(text).not.toMatch(/did not respond|not served/);
    }
    const none = base();
    none.respondents.push(respondent(DR, 'Dr K. N. Prasad'));
    expect(build(none).summary.find((x) => x.key === `respondent:${DR}`)!.text).toBe('No notice has been sent to Dr K. N. Prasad.');
  });

  it('hold: from and to with the reason; a lifted hold\'s reason is office-only; the current hold\'s is not', () => {
    const s = base({ onHold: true, holdReason: 'Party indisposed', heldSince: on('2026-08-01') });
    s.history.push(
      historyRow('PUT_ON_HOLD', on('2026-04-01'), { reason: 'Before the City Civil Court' }),
      historyRow('RESUME', on('2026-05-01')),
      historyRow('PUT_ON_HOLD', on('2026-08-01'), { reason: 'Party indisposed' }),
    );
    const h = build(s);
    const holds = h.summary.filter((x) => x.key.startsWith('hold:'));
    expect(holds.map((x) => x.text)).toEqual([
      'On hold from 1 Apr 2026 to 1 May 2026: Before the City Civil Court.',
      'On hold since 1 Aug 2026: Party indisposed.',
    ]);
    expect(holds.map((x) => x.committee)).toEqual(['On hold from 1 Apr 2026 to 1 May 2026.', 'On hold since 1 Aug 2026: Party indisposed.']);
  });

  it('closure, and the office-only position and next reminder', () => {
    const s = base({ state: 'closed', closedAt: on('2026-09-01'), closureReason: 'withdrawn' });
    s.milestones.push(milestone('case_closed', on('2026-09-01'), { dateSource: 'estimated_by_officer' }));
    expect(build(s).summary.find((x) => x.key === 'closure')!.text).toBe('Closed on 1 Sep 2026‡: withdrawn.');

    const t = base({ state: 'awaiting_respondent_reply' });
    t.followups.push(reminder('Dr Prasad to send an explanation', '2026-04-15', { dueOn: '2026-04-22' }));
    const h = build(t);
    expect(h.summary.find((x) => x.key === 'position')).toMatchObject({ text: 'It now stands as "Awaiting the dentist".', committee: null });
    expect(h.summary.find((x) => x.key === 'next')).toMatchObject({
      text: 'The next reminder is "Dr Prasad to send an explanation", due 22 Apr 2026.',
      committee: null,
    });
    expect(forCopy(h, 'committee').summary.map((x) => x.key)).not.toContain('next');
  });

  it('every sentence cites the entries it was built from', () => {
    const s = base();
    intakeSteps(s);
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad'));
    notice(s, DR, 1, on('2026-04-15'));
    const h = build(s);
    const ids = new Set(entries(h).map((e) => e.id));
    for (const sentence of h.summary) for (const ref of sentence.refs) if (!ref.startsWith('f:')) expect(ids.has(ref), `${sentence.key} -> ${ref}`).toBe(true);
    expect(h.summary.find((x) => x.key === 'receipt')!.refs).toHaveLength(1);
  });
});

// ─── The committee copy ──────────────────────────────────────────────────────

describe('the committee copy', () => {
  function full() {
    const s = base({ onHold: true, holdReason: 'Party indisposed', heldSince: on('2026-08-01') });
    intakeSteps(s);
    s.parties.push({
      casePartyId: uid(), role: 'informant', fullName: 'Sri Hidden Informant', mobile: '9900990099', email: 'hidden@example.in',
      addressLines: ['5 Secret Lane'], ageYears: null, sex: null, isConfidential: true, note: null,
    });
    s.respondents.push(respondent(DR, 'Dr K. N. Prasad'));
    const l = letter({ kind: 'respondent_explanation_sought', sentAt: on('2026-04-15'), despatchNo: 'OUT/1', despatchDate: '2026-04-15' });
    s.letters.push(l);
    notice(s, DR, 1, on('2026-04-15'), { correspondenceId: l.id });
    s.mail.push(mailRow());
    s.documents.push(paper('scan.pdf', on('2026-04-03')));
    // A title that names the informant: scrubbed in the papers list as on the timeline.
    s.documents.push(
      paper('Statement of Sri Hidden Informant', on('2026-04-04'), { filename: 'stmt.pdf' }),
      paper('Reply about Sri Hidden Informant', on('2026-05-04'), { filename: 'expl.pdf', documentClass: 'respondent_explanation' }),
    );
    s.followups.push(reminder('Ring Sri Hidden Informant', '2026-04-15'));
    s.history.push(
      historyRow('PUT_ON_HOLD', on('2026-05-01'), { reason: 'Old private reason' }),
      historyRow('RESUME', on('2026-06-01'), { reason: 'Officer spoke to the court clerk' }),
      historyRow('PUT_ON_HOLD', on('2026-08-01'), { reason: 'Party indisposed' }),
      historyRow('CANCEL_OPENED_IN_ERROR', on('2026-04-05'), { reason: 'Mistake' }),
      historyRow('RESTORE_CANCELLED_CASE', on('2026-04-06'), { reason: 'Restored' }),
    );
    return build(s);
  }

  it('takes reasons only from tables members may already read, never from the history', () => {
    const c = forCopy(full(), 'committee');
    const json = JSON.stringify(c);
    expect(json).not.toContain('Old private reason');
    expect(json).not.toContain('Officer spoke to the court clerk');
    expect(json).not.toContain('Cancelled - opened in error');
    expect(json).not.toContain('Restored');
    expect(json).toContain('Party indisposed'); // the hold in force, from case_file
  });

  it('carries no contact, letter, email, reminder, remark, filename or confidential name', () => {
    const office = full();
    const c = forCopy(office, 'committee');
    const json = JSON.stringify(c);
    for (const banned of ['9845012345', 'kdevi@example.in', '12 Example Street', 'OUT/1', 'Complaint against my dentist', 'Ring ', 'anxious', 'scan.pdf', 'Sri Hidden Informant', '9900990099', 'Secret Lane']) {
      expect(json, banned).not.toContain(banned);
    }
    expect(json).toContain('Informant (confidential)');
    expect(c.papers.map((p) => p.title)).toContain('Statement of Informant (confidential)');
    expect(c.explanations.papers.map((p) => p.title)).toEqual(['Reply about Informant (confidential)']);
    expect(c.letters).toEqual([]);
    expect(c.reminders).toEqual([]);
    expect(c.header.remarks).toBeNull();
    expect(c.notes.some((n) => n.text.includes('not reproduced'))).toBe(true);
    // The office copy keeps them, behind its own ticks.
    expect(JSON.stringify(office)).toContain('9845012345');
    expect(forCopy(office, 'office').complaint).toBeNull();
    expect(forCopy(office, 'office', { complaint: true }).complaint?.body).toContain('crown came off');
    expect(forCopy(office, 'office').letters.every((l) => l.body === null)).toBe(true);
  });

  it('takes out a confidential name whatever its capitals and spacing, and without its "Sri"', () => {
    const scrub = confidentialScrub(['Sri Hidden Informant', '   ']);
    expect(scrub('Statement of SRI HIDDEN INFORMANT')).toBe('Statement of Informant (confidential)');
    expect(scrub('Statement of Hidden  Informant')).toBe('Statement of Informant (confidential)');
    expect(scrub('hidden informant says the bill was altered')).toBe('Informant (confidential) says the bill was altered');
    expect(scrub('Sri\nHidden Informant and Hidden Informant')).toBe('Informant (confidential) and Informant (confidential)');
    // A blank name matches nothing, and a lone first name is not taken for the whole name.
    expect(scrub('Ring the clinic')).toBe('Ring the clinic');
    expect(confidentialScrub(['Dr. Hidden'])('Hidden costs; Dr. Hidden said so')).toBe('Hidden costs; Informant (confidential) said so');
    // A name with characters a pattern would read as its own.
    expect(confidentialScrub(['K. (Raju) S+n'])('Statement of k. (raju) s+n')).toBe('Statement of Informant (confidential)');

    const s = base();
    s.parties.push({
      casePartyId: uid(), role: 'informant', fullName: 'Sri Hidden Informant', mobile: null, email: null,
      addressLines: [], ageYears: null, sex: null, isConfidential: true, note: null,
    });
    s.documents.push(paper('Statement of SRI HIDDEN INFORMANT', on('2026-04-04'), { filename: 'stmt.pdf' }));
    const json = JSON.stringify(forCopy(build(s), 'committee')).toLowerCase();
    expect(json).not.toContain('hidden informant');
    expect(JSON.stringify(build(s))).toContain('SRI HIDDEN INFORMANT');
  });

  it('says what an unmarked date is; only the office copy is told the entry day is shown beside it', () => {
    const h = full();
    const office = forCopy(h, 'office').notes.map((n) => n.text);
    const committee = forCopy(h, 'committee').notes.map((n) => n.text);
    expect(STANDING_NOTES.unmarked).toMatch(/for a notice or letter, the day the officer gave as the day it went out/);
    expect(office).toEqual(expect.arrayContaining([STANDING_NOTES.unmarked, STANDING_NOTES.enteredLater]));
    expect(committee).toContain(STANDING_NOTES.unmarked);
    expect(committee).not.toContain(STANDING_NOTES.enteredLater);
  });

  it('shows the same gap markers as the office copy', () => {
    const s = base();
    s.milestones.push(milestone('received', on('2026-01-01')), milestone('documents_complete', on('2026-07-01')));
    s.letters.push(letter({ sentAt: on('2026-03-01') }));
    const h = build(s);
    expect(gaps(forCopy(h, 'committee'))).toEqual(gaps(h));
  });
});
