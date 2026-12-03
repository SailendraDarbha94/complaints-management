import {
  CANCELLED_CASE_NOTE,
  CLOSURE_REASON_WORDS,
  COMBINED_MILESTONE_WORDS,
  CONFIDENTIAL_INFORMANT_WORDS,
  DATE_MARK,
  DATE_MARK_NOTES,
  DOCUMENT_CLASS_WORDS,
  ETHICS_RECEIVED_WORDS,
  GAP_MIN_DAYS,
  HISTORY_FORMAT,
  HOLD_WORDS,
  INTAKE_CHANNEL_WORDS,
  INTAKE_SOURCE_WORDS,
  LETTER_WORDS,
  MILESTONES,
  MILESTONE_WORDS,
  NEVER_SUMMARISE,
  NO_PROOF_OF_SERVICE_WORDS,
  PARTY_ROLES,
  PARTY_ROLE_WORDS,
  PAST_EVENT_WORDS,
  PROOF_OF_SERVICE_ON_FILE_WORDS,
  READY_FOR_COMMITTEE_WORDS,
  RTI_STATE_WORDS,
  SERVICE_MODE_SENT_WORDS,
  STANDING_NOTES,
  STATE_WORDS,
  UNCONFIRMED_EMAIL_PAPER_WORDS,
  daysBetweenDays,
  formatDay,
  gapMonths,
  heldWords,
  holdLiftedWords,
  numberWord,
  registerRetiredNote,
  respondentName,
  respondentPositionWords,
  reminderOutcomeWords,
  silenceWords,
  transitionFor,
  withCopyOfWords,
  type CaseEvent,
  type CaseHistory,
  type CaseKind,
  type CaseState,
  type ClosureReason,
  type CorrespondenceKind,
  type DateSource,
  type DocumentClass,
  type HistoryCopy,
  type HistoryCopyOptions,
  type HistoryDetail,
  type HistoryEntry,
  type HistoryEntryKind,
  type HistoryGap,
  type HistoryNote,
  type HistoryPaper,
  type HistoryRespondent,
  type HistorySentence,
  type IntakeSource,
  type MailStatus,
  type Milestone,
  type PartyRole,
  type RtiState,
  type ServiceMode,
  type TimelineItem,
} from '@ksdc/contracts';
import { DomainError } from '../../common/domain-error.js';
import { EVENT_FOR_KIND } from '../correspondence/correspondence.service.js';
import { CANCEL_EVENT, CANCELLATION_NOTE_PREFIX, RESTORE_EVENT } from './case-lifecycle.service.js';
import { CLOSURE_NOTE } from '../followups/followup.service.js';

/**
 * The Case history, built from the register's own rows by fixed rules.
 *
 * PURE: no database, no clock of its own, no randomness. The same rows give the same
 * history, line for line, whatever order they arrive in - which is what lets the case page
 * and the printed history promise to agree, and what lets an issued copy be rebuilt and
 * compared. The rows are read by loadCaseHistorySources (case-history-sources.ts).
 *
 * Every date is a council-local day. Every line says only what the record holds: "no reply
 * logged", never "did not respond"; "proof of service: none recorded in this system", never
 * "not served". No sentence says what a reply, an explanation or a report contained.
 *
 * See docs/case-history-plan.md §2.1 for what each part shows and why.
 */

// ─── What the loader reads ───────────────────────────────────────────────────

/** Timestamps are ISO strings; `date` columns are YYYY-MM-DD. */
type Iso = string;
type Day = string;

export interface HistorySources {
  case: {
    id: string;
    caseNumber: string;
    caseKind: CaseKind;
    fiscalYear: string;
    registerSlNo: number;
    state: CaseState;
    onHold: boolean;
    holdReason: string | null;
    heldSince: Iso | null;
    intakeSource: IntakeSource;
    externalRefNo: string | null;
    externalAuthorityName: string | null;
    externalDueAt: Day | null;
    summary: string;
    remarks: string | null;
    closedAt: Iso | null;
    closureReason: ClosureReason | null;
    closureNote: string | null;
    isBackfilled: boolean;
    legacyRegisterRef: string | null;
    deletedAt: Iso | null;
    deletionReason: string | null;
    deletedByName: string | null;
  };
  council: { name: string; addressLines: string[]; physicalRegisterRetiredAt: Iso | null };
  /** Everyone on the case who is not a respondent (respondents are below). */
  parties: Array<{
    casePartyId: string;
    role: PartyRole;
    fullName: string;
    mobile: string | null;
    email: string | null;
    addressLines: string[];
    ageYears: number | null;
    sex: string | null;
    isConfidential: boolean;
    note: string | null;
  }>;
  respondents: Array<{
    id: string;
    fullName: string;
    isEstablishment: boolean;
    registrationNo: string | null;
    clinicName: string | null;
    partyNote: string | null;
    noticeCount: number;
    noticeState: string;
    firstReplyAt: Iso | null;
    exParteAt: Iso | null;
    exParteReason: string | null;
    droppedAt: Iso | null;
    droppedReason: string | null;
    createdAt: Iso;
  }>;
  notices: Array<{
    id: string;
    caseRespondentId: string;
    seqNo: number;
    correspondenceId: string | null;
    letterKind: CorrespondenceKind | null;
    sentAt: Iso | null;
    serviceMode: ServiceMode | null;
    hasServiceProof: boolean;
    replyReceivedAt: Iso | null;
  }>;
  milestones: Array<{
    id: string;
    milestone: Milestone;
    occurredAt: Iso;
    dateSource: DateSource;
    caseRespondentId: string | null;
    note: string | null;
    recordedAt: Iso;
    recordedBy: string | null;
  }>;
  history: Array<{
    id: string;
    event: string;
    fromState: CaseState | null;
    toState: CaseState;
    reason: string | null;
    actor: string | null;
    isSystem: boolean;
    occurredAt: Iso;
    /**
     * The officer's answer to "How do you know?" (migration 0024). Null on rows written
     * before it, when nobody was asked: those print unmarked.
     */
    dateSource: DateSource | null;
    /**
     * When the row was entered (0024); null on rows written before it, which have no entry
     * time of their own and are placed by occurred_at (until 0024, the moment the button
     * was pressed).
     */
    recordedAt: Iso | null;
  }>;
  /** Sent letters and received ones. Drafts (outgoing, never sent) are left out by the loader. */
  letters: Array<{
    id: string;
    kind: CorrespondenceKind;
    direction: 'in' | 'out';
    subject: string;
    /** Null when the loader was not asked for letter texts (they print only behind a tick box). */
    body: string | null;
    toName: string | null;
    fromEmail: string | null;
    sentAt: Iso | null;
    /**
     * The officer's answer to "How do you know?" on "I have sent this" (migration 0024).
     * Null on a letter received, and on one confirmed before 0024: those print unmarked.
     */
    sentDateSource: DateSource | null;
    receivedAt: Iso | null;
    despatchNo: string | null;
    despatchDate: Day | null;
    createdAt: Iso;
    /** A copy of this (outgoing) letter that reached the intake mailbox. */
    copy: { mailId: string; emailedAt: Iso; status: MailStatus } | null;
  }>;
  /** Mail pointing at this case that is NOT a copy of a Council letter. */
  mail: Array<{
    id: string;
    status: MailStatus;
    subject: string;
    fromName: string | null;
    fromAddress: string;
    originalDate: Iso | null;
    originalDateText: string | null;
    envelopeDate: Iso;
    filedAt: Iso | null;
    correspondenceId: string | null;
    /**
     * Null when not read: the loader reads one body only, the complaint's, and only when the
     * complaint appendix is asked for. A message with no text is '' when read.
     */
    body: string | null;
  }>;
  documents: Array<{
    id: string;
    title: string;
    documentClass: DocumentClass;
    status: string;
    misfiledReason: string | null;
    filename: string;
    createdAt: Iso;
    physicalOriginalHeld: boolean;
    physicalReturnedAt: Iso | null;
    pageCount: number | null;
    /** The attachment that created this paper, if it came by email (never a duplicate's). */
    via: { mailMessageId: string; councilCopy: boolean; letterKind: CorrespondenceKind | null } | null;
  }>;
  followups: Array<{
    id: string;
    stage: string;
    status: string;
    title: string;
    openedOn: Day;
    dueOn: Day;
    escalationLevel: number;
    escalatedFromId: string | null;
    snoozedUntil: Day | null;
    satisfiedAt: Iso | null;
    resolutionNote: string | null;
  }>;
  contacts: Array<{
    id: string;
    channel: string;
    direction: string;
    summary: string;
    outcome: string | null;
    occurredAt: Iso;
    recordedBy: string | null;
  }>;
  notes: Array<{ id: string; body: string; createdAt: Iso; createdBy: string | null; supersedesNoteId: string | null }>;
  rti: Array<{
    id: string;
    rtiNo: string;
    receivedOn: Day;
    dueOn: Day | null;
    state: RtiState;
    decidedOn: Day | null;
    replyDespatchedOn: Day | null;
    thirdPartyNoticeSentOn: Day | null;
    thirdPartyNoticeReceivedOn: Day | null;
    thirdPartyRepresentationOn: Day | null;
  }>;
}

export interface BuildOptions {
  /** The council's calendar, for the day an instant falls on. */
  timezone: string;
  /** The Council's practice before ex parte (respondents.noticesBeforeExParte). */
  noticesBeforeExParte: number;
}

// ─── Small helpers ───────────────────────────────────────────────────────────

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** The council-local day an instant falls on. */
export function dayOf(iso: Iso, timezone: string): Day {
  let f = dayFormatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(timezone, f);
  }
  return f.format(new Date(iso));
}

const ms = (iso: Iso) => Date.parse(iso);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const withMark = (day: Day, mark: string) => `${formatDay(day)}${mark}`;
const FAR_FUTURE = '9999-12-31';

/** Same instant: the rows one transaction writes share their occurred_at exactly. */
const sameInstant = (a: Iso, b: Iso) => ms(a) === ms(b);

/**
 * The order of kinds that can share an instant. Only ever compared between rows of
 * DIFFERENT kinds; ids decide only between rows of one kind (they are random uuids, and
 * would otherwise put "ready for the committee" before the reply that caused it).
 */
const KIND_ORDER: Record<HistoryEntryKind, number> = {
  event: 0,
  state: 1,
  respondent_dropped: 2,
  system: 3,
  respondent_named: 4,
  letter_sent: 5,
  letter_received: 6,
  email_received: 7,
  email_returned: 8,
  paper_added: 9,
  original_returned: 10,
  call: 11,
  note: 12,
  rti: 13,
  reminder: 14,
};

/**
 * Rank within one transaction (docs/case-history-plan.md §2.1.2 rule 4): the human event
 * first, then what the register raised itself, then everything else it touched.
 */
function rankOf(kind: HistoryEntryKind): number {
  if (kind === 'event' || kind === 'state' || kind === 'respondent_dropped') return 0;
  if (kind === 'system') return 1;
  return 2;
}

interface Placed {
  entry: HistoryEntry;
  /**
   * When the entry was MADE, for the order within its day - not the time it says it
   * happened. A typed date is stored at a fixed hour (06:00Z, typed-date.ts), so ordering a
   * day by occurred_at would put a step typed for today ("I have sent this", "Issue a
   * notice") before a button pressed that morning, against the lifecycle's own order. The
   * order things were entered in is the order the lifecycle allowed them in. The DAY is
   * still the day it happened. A history row with no milestone (a hold, a resume, a drop,
   * the cascade) uses its own recorded_at (migration 0024); a row written before 0024 has
   * none and uses its occurred_at, which until then was the moment its button was pressed.
   *
   * Null for date-only entries (reminders, RTI dates), which follow the timed ones of their day.
   */
  at: number | null;
  /**
   * When it says it happened: the next key, for entries made at one moment (a script, or
   * one transaction entering several steps) that still happened at different times.
   */
  occurred: number | null;
  natural: string;
}

function compare(a: Placed, b: Placed): number {
  if (a.entry.day !== b.entry.day) return a.entry.day < b.entry.day ? -1 : 1;
  const aTimed = a.at === null ? 1 : 0;
  const bTimed = b.at === null ? 1 : 0;
  if (aTimed !== bTimed) return aTimed - bTimed;
  if (a.at !== null && b.at !== null && a.at !== b.at) return a.at - b.at;
  if (a.occurred !== null && b.occurred !== null && a.occurred !== b.occurred) return a.occurred - b.occurred;
  const rank = rankOf(a.entry.kind) - rankOf(b.entry.kind);
  if (rank !== 0) return rank;
  const kind = KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind];
  if (kind !== 0) return kind;
  if (a.natural !== b.natural) return a.natural < b.natural ? -1 : 1;
  return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
}

function markOf(sources: readonly DateSource[]): '' | '†' | '‡' {
  // One step writes one date source; if two ever disagree, the weaker claim wins.
  if (sources.includes('estimated_by_officer')) return DATE_MARK.estimated_by_officer;
  if (sources.includes('from_physical_register')) return DATE_MARK.from_physical_register;
  return '';
}

type HistoryRow = HistorySources['history'][number];

/** A history row's own mark (migration 0024). A row written before it was never asked: unmarked. */
const historyMark = (h: HistoryRow): '' | '†' | '‡' => (h.dateSource ? DATE_MARK[h.dateSource] : '');

/** When a history row was entered: its recorded_at, or for a row from before 0024, its occurred_at. */
const historyEnteredAt = (h: HistoryRow): Iso => h.recordedAt ?? h.occurredAt;

const MILESTONE_ORDER = new Map<Milestone, number>(MILESTONES.map((m, i) => [m, i]));

/**
 * A title that is only the file's name. The upload form suggests the filename without its
 * extension as the title ("IMG_20260302_114233" for IMG_20260302_114233.jpg), and mail
 * filing uses the filename itself; either way it names a file, not a paper, and a filename
 * must never reach the committee.
 */
export function isFilenameTitle(title: string, filename: string): boolean {
  const t = title.trim().toLowerCase();
  const f = filename.trim().toLowerCase();
  return t === f || t === f.replace(/\.[^.]+$/, '');
}

function knownTransition(event: string) {
  try {
    return transitionFor(event as CaseEvent);
  } catch {
    return null;
  }
}

// ─── The builder ─────────────────────────────────────────────────────────────

export function buildCaseHistory(s: HistorySources, opts: BuildOptions): CaseHistory {
  const tz = opts.timezone;
  const day = (iso: Iso) => dayOf(iso, tz);
  const c = s.case;
  const isEthics = c.caseKind === 'ethics_notice';
  /** "(entered ...)" for a standalone line typed in a day or more after the day it gives. */
  const historyEnteredOn = (h: HistoryRow): Day | null => {
    if (!h.recordedAt) return null;
    const entered = day(h.recordedAt);
    return daysBetweenDays(day(h.occurredAt), entered) >= 1 ? entered : null;
  };

  const respondentById = new Map(s.respondents.map((r) => [r.id, r]));
  const nameOf = (respondentId: string | null): string | null => {
    const r = respondentId ? respondentById.get(respondentId) : undefined;
    return r ? respondentName(r.fullName, r.isEstablishment) : null;
  };

  // Notices by respondent, in order, so the nth "notice sent" milestone is notice n.
  const noticesByRespondent = new Map<string, HistorySources['notices']>();
  for (const n of [...s.notices].sort((a, b) => a.seqNo - b.seqNo)) {
    const list = noticesByRespondent.get(n.caseRespondentId) ?? [];
    list.push(n);
    noticesByRespondent.set(n.caseRespondentId, list);
  }
  const lettersById = new Map(s.letters.map((l) => [l.id, l]));

  const placed: Placed[] = [];
  /** `at` is when the entry was made, `occurred` when it says it happened (see Placed). */
  const place = (entry: HistoryEntry, at: Iso | null, natural = '', occurred: Iso | null = at) =>
    placed.push({ entry, at: at === null ? null : ms(at), occurred: occurred === null ? null : ms(occurred), natural });

  const entry = (
    e: Partial<HistoryEntry> & Pick<HistoryEntry, 'id' | 'kind' | 'day' | 'text' | 'committee'>,
  ): HistoryEntry => ({
    type: 'entry',
    mark: '',
    details: [],
    note: null,
    noteSource: null,
    enteredOn: null,
    by: null,
    respondentId: null,
    ...e,
  });

  // ── Milestones, folded with the history row of the step that wrote them ──
  const sortedMilestones = [...s.milestones].sort(
    (a, b) =>
      ms(a.occurredAt) - ms(b.occurredAt) ||
      MILESTONE_ORDER.get(a.milestone)! - MILESTONE_ORDER.get(b.milestone)! ||
      ms(a.recordedAt) - ms(b.recordedAt) ||
      (a.id < b.id ? -1 : 1),
  );
  const claimed = new Set<string>();

  // Each "notice sent" milestone is paired with its respondent_notice row. apply() writes
  // both from one occurredAt, so the pair is the same respondent at the same instant - not
  // the nth milestone with seq_no n: seq_no is the order notices were ENTERED in, and a
  // notice typed with an earlier date than one already on file would otherwise take the
  // other's number, service mode and letter. Two notices to one respondent at one instant
  // (the same typed day) pair in the order they were entered, which is seq_no order.
  // Counting is the fallback, for a milestone with no notice at its instant.
  const noticeForMilestone = new Map<string, HistorySources['notices'][number]>();
  {
    const noticeMilestones = sortedMilestones.filter((m) => m.milestone === 'respondent_notice_despatched' && m.caseRespondentId);
    const used = new Set<string>();
    const pair = (match: (m: HistorySources['milestones'][number], n: HistorySources['notices'][number]) => boolean) => {
      for (const m of noticeMilestones) {
        if (noticeForMilestone.has(m.id)) continue;
        const notice = noticesByRespondent.get(m.caseRespondentId!)?.find((n) => !used.has(n.id) && match(m, n));
        if (!notice) continue;
        noticeForMilestone.set(m.id, notice);
        used.add(notice.id);
      }
    };
    pair((m, n) => Boolean(n.sentAt && sameInstant(n.sentAt, m.occurredAt)));
    pair(() => true);
  }

  /**
   * The milestones one history row stands for. apply() writes each milestone its rule lists
   * once per event, so a row claims at most one of each kind - never every match at its
   * instant. Typed dates make shared instants common (two notices to two dentists with one
   * "Date it went out" are both 06:00Z), and a row that took both would print one event
   * twice and leave the other row a line that names nobody. Of the candidates, the earliest
   * entered goes first, then notice number, then respondent; the rest of a row's kinds are
   * taken from the same respondent and the same transaction where they can be.
   */
  const claimOrder = (a: HistorySources['milestones'][number], b: HistorySources['milestones'][number]) =>
    ms(a.recordedAt) - ms(b.recordedAt) ||
    (noticeForMilestone.get(a.id)?.seqNo ?? 0) - (noticeForMilestone.get(b.id)?.seqNo ?? 0) ||
    (a.caseRespondentId ?? '').localeCompare(b.caseRespondentId ?? '') ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  function claimFor(kinds: readonly Milestone[], at: Iso): HistorySources['milestones'] {
    const candidates = sortedMilestones
      .filter((m) => !claimed.has(m.id) && sameInstant(m.occurredAt, at) && kinds.includes(m.milestone))
      .sort(claimOrder);
    const group: HistorySources['milestones'] = [];
    for (const kind of kinds) {
      const anchor = group[0];
      const ofKind = candidates.filter((m) => m.milestone === kind);
      const pick =
        (anchor &&
          ofKind.find((m) => m.caseRespondentId === anchor.caseRespondentId && sameInstant(m.recordedAt, anchor.recordedAt))) ??
        ofKind[0];
      if (pick) group.push(pick);
    }
    group.forEach((m) => claimed.add(m.id));
    return group;
  }
  /** When a group of milestones was entered: the transaction that wrote them. */
  const enteredAt = (group: HistorySources['milestones']): Iso =>
    group.map((m) => m.recordedAt).sort((a, b) => ms(a) - ms(b))[0]!;

  /** The entry each milestone ended up in, for the summary's references. */
  const entryOfMilestone = new Map<string, HistoryEntry>();
  /** The notice line each notice's letter belongs on. */
  const letterEntry = new Map<string, HistoryEntry>();
  const isCurrentClosure = (at: Iso) => Boolean(c.closedAt && sameInstant(c.closedAt, at));

  function milestoneWords(ms_: HistorySources['milestones'], event: string | null): string {
    const set = ms_.map((m) => m.milestone);
    const combo = COMBINED_MILESTONE_WORDS.find(
      (cw) => cw.milestones.length === set.length && cw.milestones.every((x) => set.includes(x)),
    );
    if (combo) return isEthics && combo.ethics ? combo.ethics : combo.words;
    return ms_
      .map((m) => {
        const name = nameOf(m.caseRespondentId);
        switch (m.milestone) {
          case 'received':
            if (isEthics) return ETHICS_RECEIVED_WORDS;
            return `${MILESTONE_WORDS.received}${INTAKE_CHANNEL_WORDS[c.intakeSource] ? ` ${INTAKE_CHANNEL_WORDS[c.intakeSource]}` : ''}`;
          case 'respondent_notice_despatched': {
            const notice = noticeForMilestone.get(m.id);
            if (notice?.letterKind === 'ethics_explanation') return `Explanation sought from ${name ?? 'the respondent'}`;
            const n = notice ? ` ${notice.seqNo}` : '';
            return name ? `Notice${n} sent to ${name}` : MILESTONE_WORDS.respondent_notice_despatched;
          }
          case 'respondent_reply_received':
            return name ? `${name} replied` : MILESTONE_WORDS.respondent_reply_received;
          case 'respondent_declared_ex_parte':
            return name ? `${name} declared ex parte` : MILESTONE_WORDS.respondent_declared_ex_parte;
          case 'case_closed': {
            if (event === 'REPORT_SETTLEMENT') return `Closed: ${CLOSURE_REASON_WORDS.amicable_settlement.toLowerCase()}`;
            if (event === 'MARK_COMPLAINANT_UNRESPONSIVE') return `Closed: ${CLOSURE_REASON_WORDS.complainant_unresponsive.toLowerCase()}`;
            // The reason is stored only for the closure in force (reopening clears it).
            if (isCurrentClosure(m.occurredAt) && c.closureReason) {
              if (c.closureReason === 'notice_complied_with') return 'Notice complied with; closed';
              return `Closed: ${CLOSURE_REASON_WORDS[c.closureReason].toLowerCase()}`;
            }
            return MILESTONE_WORDS.case_closed;
          }
          default:
            return MILESTONE_WORDS[m.milestone];
        }
      })
      .join('; ');
  }

  function noticeDetails(m: HistorySources['milestones'][number]): { details: HistoryDetail[]; letterId: string | null } {
    const notice = noticeForMilestone.get(m.id);
    if (!notice) return { details: [], letterId: null };
    const details: HistoryDetail[] = [];
    if (notice.serviceMode) details.push({ text: cap(SERVICE_MODE_SENT_WORDS[notice.serviceMode]), committee: true });
    details.push({ text: cap(notice.hasServiceProof ? PROOF_OF_SERVICE_ON_FILE_WORDS : NO_PROOF_OF_SERVICE_WORDS), committee: true });
    return { details, letterId: notice.correspondenceId };
  }

  function eventEntry(
    group: HistorySources['milestones'],
    row: HistorySources['history'][number] | null,
  ): HistoryEntry {
    const ordered = [...group].sort((a, b) => MILESTONE_ORDER.get(a.milestone)! - MILESTONE_ORDER.get(b.milestone)!);
    const first = ordered[0]!;
    const occurred = day(first.occurredAt);
    const recorded = ordered.map((m) => day(m.recordedAt)).sort().at(-1)!;
    const respondentId = ordered.find((m) => m.caseRespondentId)?.caseRespondentId ?? null;
    const details: HistoryDetail[] = [];
    let letterId: string | null = null;
    for (const m of ordered) {
      if (m.milestone === 'respondent_notice_despatched') {
        const nd = noticeDetails(m);
        details.push(...nd.details);
        letterId = nd.letterId;
      }
    }
    const milestoneNote = ordered.find((m) => m.note?.trim())?.note ?? null;
    const exParte = ordered.some((m) => m.milestone === 'respondent_declared_ex_parte') && respondentId
      ? respondentById.get(respondentId)?.exParteReason ?? null
      : null;
    const note = milestoneNote ?? exParte ?? row?.reason ?? null;
    const noteSource = milestoneNote ? 'milestone' : exParte ? 'respondent' : note ? 'history' : null;
    const e = entry({
      id: `m:${first.id}`,
      kind: 'event',
      day: occurred,
      mark: markOf(ordered.map((m) => m.dateSource)),
      text: milestoneWords(ordered, row?.event ?? null),
      details,
      note,
      noteSource,
      enteredOn: daysBetweenDays(occurred, recorded) >= 1 ? recorded : null,
      by: row?.actor ?? ordered[0]!.recordedBy,
      committee: true,
      respondentId,
    });
    for (const m of ordered) entryOfMilestone.set(m.id, e);
    if (letterId) letterEntry.set(letterId, e);
    return e;
  }

  const historyEntries: Array<{ row: HistorySources['history'][number]; entry: HistoryEntry }> = [];

  const sortedHistory = [...s.history].sort(
    (a, b) =>
      ms(a.occurredAt) - ms(b.occurredAt) ||
      ms(historyEnteredAt(a)) - ms(historyEnteredAt(b)) ||
      (a.id < b.id ? -1 : 1),
  );
  // Hold periods, paired in order, for "Hold lifted after N days" and the gap markers.
  // Paired by day and then by when each was entered, not by the stored time: a hold put on
  // this morning and lifted with today's date typed in is stored at 06:00Z, before the hold
  // it lifts, and pairing by that time would leave the hold open for ever.
  const holdOrder = [...sortedHistory].sort(
    (a, b) =>
      (day(a.occurredAt) < day(b.occurredAt) ? -1 : day(a.occurredAt) > day(b.occurredAt) ? 1 : 0) ||
      ms(historyEnteredAt(a)) - ms(historyEnteredAt(b)) ||
      (a.id < b.id ? -1 : 1),
  );
  const holds: Array<{
    start: Day;
    end: Day | null;
    reason: string | null;
    startId: string;
    current: boolean;
    startMark: string;
    endMark: string;
  }> = [];
  for (const h of holdOrder) {
    if (h.event === 'PUT_ON_HOLD') {
      holds.push({ start: day(h.occurredAt), end: null, reason: h.reason, startId: h.id, current: false, startMark: historyMark(h), endMark: '' });
    }
    if (h.event === 'RESUME') {
      const open = [...holds].reverse().find((x) => x.end === null);
      if (open) {
        open.end = day(h.occurredAt);
        open.endMark = historyMark(h);
      }
    }
  }
  if (c.onHold) {
    const open = [...holds].reverse().find((x) => x.end === null);
    if (open) open.current = true;
    else if (c.heldSince) {
      holds.push({ start: day(c.heldSince), end: null, reason: c.holdReason, startId: 'case', current: true, startMark: '', endMark: '' });
    }
  }

  for (const h of sortedHistory) {
    const rule = knownTransition(h.event);
    const at = h.occurredAt;
    if (rule?.milestones?.length) {
      const group = claimFor(rule.milestones, at);
      if (group.length > 0) {
        const e = eventEntry(group, h);
        historyEntries.push({ row: h, entry: e });
        place(e, enteredAt(group), '', at);
        continue;
      }
    }
    switch (h.event) {
      case 'DROP_RESPONDENT':
        // Said by the respondent's own dropped line below, which can name them.
        continue;
      case 'ALL_RESPONDENTS_RESOLVED': {
        // Written by the transaction of the step that set it off, at that step's instant:
        // it was entered when that step was, so it is placed with it (and after it, by rank).
        // Since 0024 the row says so itself; an older row borrows the time from the step's
        // milestones. Its mark is the step's: it was written with that step's date source.
        const causes = s.milestones.filter((m) => sameInstant(m.occurredAt, at)).map((m) => m.recordedAt);
        const enteredWith = h.recordedAt ?? causes.sort((a, b) => ms(b) - ms(a))[0] ?? at;
        const e = entry({
          id: `h:${h.id}`,
          kind: 'system',
          day: day(at),
          mark: historyMark(h),
          text: READY_FOR_COMMITTEE_WORDS,
          enteredOn: historyEnteredOn(h),
          committee: true,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, enteredWith, '', at);
        continue;
      }
      case 'PUT_ON_HOLD': {
        const hold = holds.find((x) => x.startId === h.id);
        // The committee sees a hold's reason only while it is the hold in force, read from
        // case_file (granted to members by 0010); a lifted hold's reason is only in the
        // history, which 0010 withholds.
        const current = Boolean(hold?.current && c.holdReason);
        const e = entry({
          id: `h:${h.id}`,
          kind: 'state',
          day: day(at),
          mark: historyMark(h),
          text: HOLD_WORDS,
          note: current ? c.holdReason : h.reason,
          noteSource: current ? 'case_file' : h.reason ? 'history' : null,
          enteredOn: historyEnteredOn(h),
          by: h.actor,
          committee: true,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, historyEnteredAt(h), '', at);
        continue;
      }
      case 'RESUME': {
        const hold = holds.find((x) => x.end === day(at) && x.start <= day(at));
        const e = entry({
          id: `h:${h.id}`,
          kind: 'state',
          day: day(at),
          mark: historyMark(h),
          text: holdLiftedWords(hold ? daysBetweenDays(hold.start, day(at)) : null),
          note: h.reason,
          noteSource: h.reason ? 'history' : null,
          enteredOn: historyEnteredOn(h),
          by: h.actor,
          committee: true,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, historyEnteredAt(h), '', at);
        continue;
      }
      case CANCEL_EVENT:
      case RESTORE_EVENT: {
        const e = entry({
          id: `h:${h.id}`,
          kind: 'state',
          day: day(at),
          mark: historyMark(h),
          text: h.event === CANCEL_EVENT ? PAST_EVENT_WORDS.CANCEL_OPENED_IN_ERROR : PAST_EVENT_WORDS.RESTORE_CANCELLED_CASE,
          note: h.reason,
          noteSource: h.reason ? 'history' : null,
          by: h.actor,
          committee: false,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, historyEnteredAt(h), '', at);
        continue;
      }
      case 'LOG_INTAKE': {
        // Its "received" milestone is missing: say the case was opened, with the row's own
        // mark (unmarked on a row from before 0024).
        const e = entry({
          id: `h:${h.id}`,
          kind: 'event',
          day: day(at),
          mark: historyMark(h),
          text: PAST_EVENT_WORDS.LOG_INTAKE,
          enteredOn: historyEnteredOn(h),
          by: h.actor,
          committee: true,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, historyEnteredAt(h), '', at);
        continue;
      }
      default: {
        // A step whose milestones are not there (or an event this version does not know).
        // Printed rather than dropped: a gap in a legal record is worse than a plain line.
        const words = rule?.milestones?.length
          ? rule.milestones.map((m) => MILESTONE_WORDS[m]).join('; ')
          : `Recorded: ${h.event.toLowerCase().replace(/_/g, ' ')}`;
        const e = entry({
          id: `h:${h.id}`,
          kind: 'event',
          day: day(at),
          mark: historyMark(h),
          text: words,
          note: h.reason,
          noteSource: h.reason ? 'history' : null,
          enteredOn: historyEnteredOn(h),
          by: h.actor,
          committee: true,
        });
        historyEntries.push({ row: h, entry: e });
        place(e, historyEnteredAt(h), '', at);
      }
    }
  }

  // Milestones no history row claimed (a backfilled step, or rows older than the history).
  const loose = sortedMilestones.filter((m) => !claimed.has(m.id));
  while (loose.length > 0) {
    const first = loose.shift()!;
    const group = [first];
    // Written together and said together: a combination at one instant.
    for (const combo of COMBINED_MILESTONE_WORDS) {
      if (!combo.milestones.includes(first.milestone)) continue;
      const partners = loose.filter(
        (m) => sameInstant(m.occurredAt, first.occurredAt) && combo.milestones.includes(m.milestone) && m.milestone !== first.milestone,
      );
      if (partners.length === combo.milestones.length - 1) {
        group.push(...partners);
        partners.forEach((p) => loose.splice(loose.indexOf(p), 1));
        break;
      }
    }
    place(eventEntry(group, null), enteredAt(group), '', first.occurredAt);
  }

  // ── Respondents named and dropped ──
  // The drop is said by the respondent's own line, which can name them; the DROP_RESPONDENT
  // history row written with it (same instant, one transaction) lends it its mark and
  // entry time. Each row lends once, so two respondents dropped with one typed date each
  // take their own. The history row names no respondent, and a typed day is always the
  // same instant (06:00Z), so the row is matched by its reason too: apply() writes the one
  // reason to both. Only when no reason matches (two drops given the same reason, whose
  // rows cannot be told apart anyway) does the instant alone decide.
  // Two passes, so a fallback never takes the row another respondent's reason matches.
  const byId = [...s.respondents].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const dropRows = sortedHistory.filter((h) => h.event === 'DROP_RESPONDENT');
  const usedDropRows = new Set<string>();
  const dropRowOf = new Map<string, HistoryRow>();
  for (const byReason of [true, false]) {
    for (const r of byId) {
      if (!r.droppedAt || dropRowOf.has(r.id)) continue;
      const row = dropRows.find(
        (h) => !usedDropRows.has(h.id) && sameInstant(h.occurredAt, r.droppedAt!) && (!byReason || h.reason === r.droppedReason),
      );
      if (row) {
        usedDropRows.add(row.id);
        dropRowOf.set(r.id, row);
      }
    }
  }
  for (const r of byId) {
    const name = respondentName(r.fullName, r.isEstablishment);
    // On a case entered from the book, this would print today's date after the † notices.
    if (!c.isBackfilled) {
      place(
        entry({
          id: `rn:${r.id}`,
          kind: 'respondent_named',
          day: day(r.createdAt),
          text: `${name} named as a respondent on the system`,
          committee: true,
          respondentId: r.id,
        }),
        r.createdAt,
      );
    }
    if (r.droppedAt) {
      const row = dropRowOf.get(r.id) ?? null;
      place(
        entry({
          id: `rd:${r.id}`,
          kind: 'respondent_dropped',
          day: day(r.droppedAt),
          mark: row ? historyMark(row) : '',
          text: `${name} dropped from the case`,
          note: r.droppedReason,
          noteSource: r.droppedReason ? 'respondent' : null,
          enteredOn: row ? historyEnteredOn(row) : null,
          committee: true,
          respondentId: r.id,
        }),
        row ? historyEnteredAt(row) : r.droppedAt,
        '',
        r.droppedAt,
      );
    }
  }

  // ── Letters ──
  const copyWords = (l: HistorySources['letters'][number]): string | null => {
    if (!l.copy) return null;
    return l.copy.status === 'filed'
      ? `Copy on file, emailed ${formatDay(day(l.copy.emailedAt))}`
      : 'A copy was filed and went back to Inward mail';
  };
  const despatchWords = (l: HistorySources['letters'][number]): string | null =>
    l.despatchNo ? `Dispatch no. ${l.despatchNo}${l.despatchDate ? `, ${formatDay(l.despatchDate)}` : ''}` : null;
  const mailByLetter = new Set(s.mail.map((m) => m.correspondenceId).filter(Boolean));

  for (const l of s.letters) {
    if (l.direction === 'out') {
      if (!l.sentAt) continue; // a draft: rewritten in place, never a record of anything
      const letterDetails: HistoryDetail[] = [
        { text: `Letter: ${LETTER_WORDS[l.kind]}${l.toName ? `, to ${l.toName}` : ''}`, committee: false },
        ...[despatchWords(l), copyWords(l)].filter((x): x is string => Boolean(x)).map((text) => ({ text, committee: false })),
      ];
      // Said on the line of the step it moved, rather than as a second line of the same day.
      const onLine =
        letterEntry.get(l.id) ??
        historyEntries.find(
          (h) => sameInstant(h.row.occurredAt, l.sentAt!) && EVENT_FOR_KIND[l.kind] === h.row.event && h.entry.kind === 'event',
        )?.entry;
      if (onLine) {
        onLine.details.push(...letterDetails);
        continue;
      }
      place(
        entry({
          id: `l:${l.id}`,
          kind: 'letter_sent',
          day: day(l.sentAt),
          // A letter that moved no step has no milestone to lend it a mark: its own answer.
          mark: l.sentDateSource ? DATE_MARK[l.sentDateSource] : '',
          text: `Letter sent: ${LETTER_WORDS[l.kind]}${l.toName ? `, to ${l.toName}` : ''}`,
          details: letterDetails.slice(1),
          committee: false,
        }),
        // No column says when "I have sent this" was pressed. A typed sent date is 06:00Z,
        // and the letter cannot have been sent before it was drafted, so the later of the
        // two is the nearest the record comes to when it was entered.
        ms(l.createdAt) > ms(l.sentAt) ? l.createdAt : l.sentAt,
        '',
        l.sentAt,
      );
    } else if (!mailByLetter.has(l.id)) {
      // A letter received that no email on this case stands for (its email went elsewhere).
      const at = l.receivedAt ?? l.createdAt;
      place(
        entry({
          id: `l:${l.id}`,
          kind: 'letter_received',
          day: day(at),
          text: `Letter received${l.fromEmail ? ` from ${l.fromEmail}` : ''}`,
          details: [{ text: `"${l.subject}"`, committee: false }],
          committee: false,
        }),
        l.createdAt,
        '',
        at,
      );
    }
  }

  // ── Email ──
  for (const m of s.mail) {
    const from = m.fromName ?? m.fromAddress;
    if (m.status === 'filed') {
      const at = m.originalDate ?? m.envelopeDate;
      const details: HistoryDetail[] = [{ text: `"${m.subject}"`, committee: false }];
      if (!m.originalDate && m.originalDateText) details.push({ text: `Sent ${m.originalDateText}`, committee: false });
      if (m.filedAt && day(m.filedAt) !== day(at)) details.push({ text: `Filed on the case ${formatDay(day(m.filedAt))}`, committee: false });
      // Dated by the email's own date; placed in its day by when it was filed on the case.
      place(
        entry({ id: `e:${m.id}`, kind: 'email_received', day: day(at), text: `Email received from ${from}`, details, committee: false }),
        m.filedAt ?? m.envelopeDate,
        '',
        at,
      );
    } else {
      const at = m.filedAt ?? m.envelopeDate;
      place(
        entry({
          id: `e:${m.id}`,
          kind: 'email_returned',
          day: day(at),
          text: `Email from ${from} was filed here and went back to Inward mail`,
          details: [{ text: `"${m.subject}"`, committee: false }],
          committee: false,
        }),
        at,
      );
    }
  }

  // ── Papers ──
  const paperOf = (d: HistorySources['documents'][number]): HistoryPaper => {
    const provenance = d.via ? (d.via.councilCopy ? 'council_copy' : 'email') : 'upload';
    const unconfirmed = provenance === 'email' && d.documentClass === 'complaint_material';
    return {
      id: d.id,
      documentClass: d.documentClass,
      kindWords: DOCUMENT_CLASS_WORDS[d.documentClass],
      title: !d.title.trim() || isFilenameTitle(d.title, d.filename) ? null : d.title,
      filename: d.filename,
      addedOn: day(d.createdAt),
      pages: d.pageCount,
      verbatim: NEVER_SUMMARISE.includes(d.documentClass),
      provenance,
      provenanceWords:
        provenance === 'council_copy' ? withCopyOfWords(d.via?.letterKind ?? null) : unconfirmed ? UNCONFIRMED_EMAIL_PAPER_WORDS : null,
      original: d.physicalReturnedAt
        ? `Original returned on ${formatDay(day(d.physicalReturnedAt))}`
        : d.physicalOriginalHeld
          ? 'Original held by the Council'
          : null,
    };
  };
  // Sorted before use: the database returns rows in no promised order, and the same record
  // must give the same history, byte for byte (an issued copy is checked by its hash).
  const byAdded = (a: HistorySources['documents'][number], b: HistorySources['documents'][number]) =>
    ms(a.createdAt) - ms(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const stored = s.documents.filter((d) => d.status === 'stored');
  const papers = [...stored].sort(byAdded).map(paperOf);
  const withdrawn = s.documents.filter((d) => d.status !== 'stored').sort(byAdded);

  for (const p of papers) {
    const d = stored.find((x) => x.id === p.id)!;
    if (!c.isBackfilled) {
      place(
        entry({
          id: `d:${p.id}`,
          kind: 'paper_added',
          day: p.addedOn,
          text: `Added to the file: ${p.title ?? p.kindWords}`,
          details: [
            ...(p.title ? [{ text: p.kindWords, committee: true }] : []),
            ...(p.provenanceWords ? [{ text: p.provenanceWords, committee: p.provenance !== 'council_copy' }] : []),
          ],
          // Letters are withheld from members, and so are the papers that came with one.
          committee: p.provenance !== 'council_copy',
        }),
        d.createdAt,
        p.title ?? p.kindWords,
      );
    }
    if (d.physicalReturnedAt) {
      place(
        entry({
          id: `do:${p.id}`,
          kind: 'original_returned',
          day: day(d.physicalReturnedAt),
          text: `Original returned: ${p.title ?? p.kindWords}`,
          committee: false,
        }),
        d.physicalReturnedAt,
      );
    }
  }

  // ── Reminders: each chain of escalations is one line ──
  const followupById = new Map(s.followups.map((f) => [f.id, f]));
  const children = new Map<string, string>();
  for (const f of s.followups) if (f.escalatedFromId) children.set(f.escalatedFromId, f.id);
  const reminders: CaseHistory['reminders'] = [];
  for (const root of s.followups) {
    if (root.escalatedFromId && followupById.has(root.escalatedFromId)) continue; // not a root
    // A superseded "no next step" flag is the sweep clearing its own note: not an event.
    if (root.stage === 'no_next_step' && root.status === 'superseded' && !children.has(root.id)) continue;
    const chain = [root];
    for (let next = children.get(root.id); next; next = children.get(next)) {
      const f = followupById.get(next);
      if (!f) break;
      chain.push(f);
    }
    const last = chain.at(-1)!;
    const outcome = reminderOutcomeWords({
      status: last.status,
      day: last.satisfiedAt ? day(last.satisfiedAt) : null,
      note: last.resolutionNote,
      stoppedByCancellation: Boolean(last.resolutionNote?.startsWith(CANCELLATION_NOTE_PREFIX)),
      // Exactly the closure's note. Only closing a case, and the nightly job repairing an
      // older closure, write it (FollowupService.stopForClosedCase, stopOnClosedCases).
      stoppedByClosure: last.status === 'superseded' && last.resolutionNote === CLOSURE_NOTE,
      proposalRaised: last.status === 'escalated',
    });
    const text =
      chain.length === 1
        ? `Reminder: ${root.title}, due ${formatDay(root.dueOn)} - ${outcome}`
        : `${root.title}: reminded ${numberWord(chain.length)} times, ${formatDay(root.openedOn)} - ${formatDay(last.openedOn)}; ${outcome}`;
    reminders.push({ id: root.id, openedOn: root.openedOn, text });
    place(entry({ id: `f:${root.id}`, kind: 'reminder', day: root.openedOn, text, committee: false }), null, root.title);
  }
  reminders.sort((a, b) => (a.openedOn < b.openedOn ? -1 : a.openedOn > b.openedOn ? 1 : a.id < b.id ? -1 : 1));

  // ── Calls and notes (nothing writes these yet; wired so they appear when step 6 does) ──
  for (const k of s.contacts) {
    place(
      entry({
        id: `k:${k.id}`,
        kind: 'call',
        day: day(k.occurredAt),
        text: `${cap(k.channel.replace(/_/g, ' '))} ${k.direction === 'in' ? 'received' : 'made'}: ${k.summary}`,
        note: k.outcome,
        noteSource: k.outcome ? 'other' : null,
        by: k.recordedBy,
        committee: false,
      }),
      k.occurredAt,
    );
  }
  const superseded = new Set(s.notes.map((n) => n.supersedesNoteId).filter(Boolean));
  for (const n of s.notes) {
    if (superseded.has(n.id)) continue;
    place(entry({ id: `n:${n.id}`, kind: 'note', day: day(n.createdAt), text: `Note: ${n.body}`, by: n.createdBy, committee: false }), n.createdAt);
  }

  // ── RTI: the number and the dates, never the applicant or the third party ──
  const rtiInOrder = [...s.rti].sort(
    (a, b) =>
      (a.receivedOn < b.receivedOn ? -1 : a.receivedOn > b.receivedOn ? 1 : 0) ||
      a.rtiNo.localeCompare(b.rtiNo) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const rti: CaseHistory['rti'] = rtiInOrder.map((r) => {
    const lines = [
      { day: r.receivedOn, text: `RTI application ${r.rtiNo} received` },
      r.thirdPartyNoticeSentOn && { day: r.thirdPartyNoticeSentOn, text: `RTI ${r.rtiNo}: notice to the third party sent (section 11)` },
      r.thirdPartyNoticeReceivedOn && { day: r.thirdPartyNoticeReceivedOn, text: `RTI ${r.rtiNo}: the third party received the notice` },
      r.thirdPartyRepresentationOn && { day: r.thirdPartyRepresentationOn, text: `RTI ${r.rtiNo}: the third party's representation received` },
      r.decidedOn && { day: r.decidedOn, text: `RTI ${r.rtiNo}: decided` },
      r.replyDespatchedOn && { day: r.replyDespatchedOn, text: `RTI ${r.rtiNo}: reply dispatched` },
    ]
      .filter((x): x is { day: string; text: string } => Boolean(x))
      .map((line, i) => ({ line, i }))
      .sort((a, b) => (a.line.day < b.line.day ? -1 : a.line.day > b.line.day ? 1 : a.i - b.i))
      .map((x) => x.line);
    lines.forEach((line, i) =>
      place(entry({ id: `r:${r.id}:${i}`, kind: 'rti', day: line.day, text: line.text, committee: false }), null, `${r.rtiNo}:${i}`),
    );
    return { rtiNo: r.rtiNo, lines, dueOn: r.dueOn, state: RTI_STATE_WORDS[r.state] };
  });

  // ── Order, then drop "named" lines an earlier line already names ──
  placed.sort(compare);
  const seen = new Set<string>();
  const ordered = placed
    .map((p) => p.entry)
    .filter((e) => {
      if (e.kind === 'respondent_named' && e.respondentId && seen.has(e.respondentId)) return false;
      if (e.respondentId) seen.add(e.respondentId);
      return true;
    });

  // ── Gaps ──
  const closedSpans = spans(sortedHistory, day, (h) => h.toState === 'closed' && h.fromState !== 'closed', (h) => h.fromState === 'closed' && h.toState !== 'closed');
  const cancelledSpans = spans(sortedHistory, day, (h) => h.event === CANCEL_EVENT, (h) => h.event === RESTORE_EVENT);
  if (c.deletedAt && !cancelledSpans.some((x) => x.end === FAR_FUTURE)) {
    cancelledSpans.push({ start: day(c.deletedAt), end: FAR_FUTURE });
  }
  const holdSpans = holds.map((h) => ({ start: h.start, end: h.end ?? FAR_FUTURE }));
  const { timeline, silences } = withGaps(ordered, holdSpans, [...closedSpans, ...cancelledSpans]);

  // ── The parts that are not the timeline ──
  const complainant = s.parties.find((p) => p.role === 'complainant');
  const parties = [...s.parties]
    .sort((a, b) => PARTY_ROLES.indexOf(a.role) - PARTY_ROLES.indexOf(b.role) || a.fullName.localeCompare(b.fullName))
    .map((p) => ({
      role: p.role,
      roleWords: PARTY_ROLE_WORDS[p.role],
      name: p.fullName,
      confidential: p.isConfidential,
      mobile: p.mobile,
      email: p.email,
      addressLines: p.addressLines,
      ageSex:
        p.role === 'patient' && p.fullName !== complainant?.fullName && (p.ageYears || p.sex)
          ? [p.ageYears, p.sex].filter(Boolean).join(' / ')
          : null,
      note: p.note,
    }));

  const respondents: HistoryRespondent[] = [...s.respondents]
    .sort((a, b) => a.fullName.localeCompare(b.fullName) || (a.id < b.id ? -1 : 1))
    .map((r) => {
      const notices = (noticesByRespondent.get(r.id) ?? []).map((n) => {
        const m = [...entryOfMilestone.entries()].find(([id]) => noticeForMilestone.get(id)?.id === n.id)?.[1];
        const letter = n.correspondenceId ? lettersById.get(n.correspondenceId) : undefined;
        return {
          seqNo: n.seqNo,
          day: n.sentAt ? day(n.sentAt) : null,
          mark: m?.mark ?? '',
          how: n.serviceMode ? SERVICE_MODE_SENT_WORDS[n.serviceMode] : null,
          letter: letter ? LETTER_WORDS[letter.kind] : n.letterKind ? LETTER_WORDS[n.letterKind] : null,
          despatchNo: letter?.despatchNo ?? null,
          proof: n.hasServiceProof ? PROOF_OF_SERVICE_ON_FILE_WORDS : NO_PROOF_OF_SERVICE_WORDS,
          repliedOn: n.replyReceivedAt ? day(n.replyReceivedAt) : null,
        };
      });
      const sent = byNoticeDay(notices.filter((n) => n.day));
      const withProof = notices.filter((n) => n.proof === PROOF_OF_SERVICE_ON_FILE_WORDS).length;
      const showThreshold = r.noticeState === 'awaiting_reply' || r.noticeState === 'ex_parte';
      const clinicFromNote = r.partyNote?.match(/Clinic:\s*(.+?)(?:\s+—|$)/)?.[1] ?? null;
      return {
        id: r.id,
        name: respondentName(r.fullName, r.isEstablishment),
        isEstablishment: r.isEstablishment,
        registrationNo: r.isEstablishment ? null : r.registrationNo,
        clinic: r.clinicName ?? clinicFromNote,
        position: respondentPositionWords({
          noticeCount: sent.length,
          firstReplyDay: r.firstReplyAt ? day(r.firstReplyAt) : null,
          exParteDay: r.exParteAt ? day(r.exParteAt) : null,
          droppedDay: r.droppedAt ? day(r.droppedAt) : null,
          lastNoticeDay: sent.at(-1)?.day ?? null,
        }),
        notices,
        threshold: showThreshold
          ? `The Council's practice is ${numberWord(opts.noticesBeforeExParte)} notices before ex parte. ` +
            `${cap(numberWord(sent.length))} ${sent.length === 1 ? 'was' : 'were'} sent; proof of service is recorded for ${numberWord(withProof).replace(/^no$/, 'none')}.`
          : null,
        exParteReason: r.exParteReason,
        droppedReason: r.droppedReason,
      };
    });

  const explanationPapers = papers.filter((p) => p.documentClass === 'respondent_explanation' || p.documentClass === 'expert_report');
  const explanations = {
    papers: explanationPapers,
    noExplanation: !papers.some((p) => p.documentClass === 'respondent_explanation'),
    unconfirmedByEmail: papers.filter((p) => p.provenance === 'email' && p.documentClass === 'complaint_material').length,
  };

  const letters: CaseHistory['letters'] = s.letters
    .filter((l) => l.direction === 'in' || l.sentAt)
    .map((l) => {
      const at = l.direction === 'out' ? l.sentAt! : (l.receivedAt ?? l.createdAt);
      return {
        id: l.id,
        day: day(at),
        direction: l.direction,
        kindWords: l.direction === 'in' ? LETTER_WORDS.inbound : LETTER_WORDS[l.kind],
        subject: l.subject,
        party: l.direction === 'out' ? l.toName : l.fromEmail,
        despatch: despatchWords(l),
        copy: copyWords(l),
        body: l.body,
      };
    })
    .sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : a.id < b.id ? -1 : 1));

  const bands: CaseHistory['bands'] = [];
  if (c.deletedAt) {
    bands.push({
      kind: 'cancelled',
      text: `CANCELLED - OPENED IN ERROR on ${formatDay(day(c.deletedAt))}${c.deletedByName ? ` by ${c.deletedByName}` : ''}${c.deletionReason ? `: ${c.deletionReason}` : ''}`,
      committee: false,
    });
  }
  const currentHold = holds.find((h) => h.current);
  if (c.onHold) {
    bands.push({
      kind: 'on_hold',
      text: `On hold${currentHold ? ` since ${withMark(currentHold.start, currentHold.startMark)}` : ''}: ${c.holdReason ?? ''}`.trim(),
      committee: true,
    });
  }
  if (c.closedAt) {
    bands.push({
      kind: 'closed',
      text: `Closed on ${formatDay(day(c.closedAt))}${c.closureReason ? `: ${CLOSURE_REASON_WORDS[c.closureReason]}` : ''}`,
      committee: true,
    });
  }
  if (c.isBackfilled) {
    bands.push({
      kind: 'backfilled',
      text: `From the book: entered from the physical register${c.legacyRegisterRef ? ` (${c.legacyRegisterRef})` : ''}. Dates marked † are taken from it, dates marked ‡ are the officer's estimate.`,
      committee: true,
    });
  }

  const summary = summarise({
    s,
    opts,
    day,
    timeline,
    silences,
    holds,
    entryOfMilestone,
    historyEntries,
    respondents,
  });

  const usedDecisionWithoutWords = s.milestones.some((m) => m.milestone === 'decision_recorded' && !m.note?.trim());
  const notes: HistoryNote[] = [
    { text: DATE_MARK_NOTES['†'], office: true, committee: true },
    { text: DATE_MARK_NOTES['‡'], office: true, committee: true },
    { text: STANDING_NOTES.unmarked, office: true, committee: true },
    // The committee copy prints no "(entered …)", so it is not told to look for one.
    { text: STANDING_NOTES.enteredLater, office: true, committee: false },
    { text: STANDING_NOTES.entryDays, office: true, committee: true },
    { text: STANDING_NOTES.calls, office: true, committee: false },
    { text: STANDING_NOTES.proof, office: true, committee: true },
    ...(papers.some((p) => p.provenance === 'email') ? [{ text: STANDING_NOTES.emailPapers, office: true, committee: true }] : []),
    ...(usedDecisionWithoutWords ? [{ text: STANDING_NOTES.decisionWording, office: true, committee: true }] : []),
    ...(c.deletedAt ? [{ text: CANCELLED_CASE_NOTE, office: true, committee: false }] : []),
    ...(withdrawn.length ? [{ text: 'Papers withdrawn as misfiled are counted, with the reason, and not named.', office: true, committee: false }] : []),
    { text: STANDING_NOTES.notReproduced, office: false, committee: true },
    {
      text: 'This copy leaves out contact details, reminders, letters, emails, RTI applications and the office\'s own remarks.',
      office: false,
      committee: true,
    },
    {
      text: s.council.physicalRegisterRetiredAt
        ? registerRetiredNote(day(s.council.physicalRegisterRetiredAt))
        : STANDING_NOTES.registerLegal,
      office: true,
      committee: true,
    },
  ];

  // The loader's one-row body query picks the same message by the same order.
  const complaintMail = [...s.mail].sort(
    (a, b) =>
      ms(a.originalDate ?? a.envelopeDate) - ms(b.originalDate ?? b.envelopeDate) ||
      ms(a.envelopeDate) - ms(b.envelopeDate) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];

  return {
    format: HISTORY_FORMAT,
    copy: 'office',
    caseId: c.id,
    header: {
      councilName: s.council.name,
      councilAddress: s.council.addressLines,
      caseNumber: c.caseNumber,
      registerSlNo: c.registerSlNo,
      kindWords: isEthics ? 'Ethics notice' : 'Patient complaint',
      isEthics,
      fiscalYear: c.fiscalYear,
      summary: c.summary,
      noComplainant: complainant ? null : isEthics ? 'Suo motu - no complainant' : 'No complainant recorded',
      intakeSource: INTAKE_SOURCE_WORDS[c.intakeSource],
      referredBy: c.externalAuthorityName,
      referenceNo: c.externalRefNo,
      referrerDueOn: c.externalDueAt,
      state: STATE_WORDS[c.state],
      // Reopening leaves closure_note behind, stale; it is the closure's only while closed.
      closureNote: c.closedAt ? c.closureNote : null,
      remarks: c.remarks,
      cancelled: Boolean(c.deletedAt),
    },
    bands,
    summary,
    parties,
    respondents,
    explanations,
    timeline,
    letters,
    papers,
    withdrawn: { count: withdrawn.length, reasons: withdrawn.map((d) => d.misfiledReason ?? 'No reason recorded') },
    reminders,
    rti,
    notes,
    // A body of null was not read (the appendix was not asked for); '' is a message with no text.
    complaint: complaintMail && complaintMail.body !== null
      ? {
          from: complaintMail.fromName ? `${complaintMail.fromName} <${complaintMail.fromAddress}>` : complaintMail.fromAddress,
          subject: complaintMail.subject,
          sent: complaintMail.originalDateText ?? formatDay(day(complaintMail.originalDate ?? complaintMail.envelopeDate)),
          body: complaintMail.body.trim() || '(the message had no text)',
        }
      : null,
  };
}

/**
 * Notices in the order they went out: by day, then number. A notice's number is the order
 * it was entered in, and one typed with an earlier date than a notice already on file has
 * the higher number - so "the last on" is the latest day, not the highest number.
 */
function byNoticeDay<T extends { day: Day | null; seqNo: number }>(notices: readonly T[]): T[] {
  return [...notices].sort((a, b) => ((a.day ?? '') < (b.day ?? '') ? -1 : (a.day ?? '') > (b.day ?? '') ? 1 : a.seqNo - b.seqNo));
}

// ─── Gaps ────────────────────────────────────────────────────────────────────

interface Span {
  start: Day;
  end: Day;
}

function spans<T extends { occurredAt: Iso }>(
  rows: readonly T[],
  day: (iso: Iso) => Day,
  opens: (r: T) => boolean,
  closes: (r: T) => boolean,
): Span[] {
  const out: Span[] = [];
  let start: Day | null = null;
  for (const r of rows) {
    if (start === null && opens(r)) start = day(r.occurredAt);
    else if (start !== null && closes(r)) {
      out.push({ start, end: day(r.occurredAt) });
      start = null;
    }
  }
  if (start !== null) out.push({ start, end: FAR_FUTURE });
  return out;
}

interface Silence {
  from: Day;
  to: Day;
  days: number;
}

/**
 * Put "· N months with nothing recorded ·" where two entries are 60 days or more apart.
 *
 * Reminders and the register's own system lines do not count as something happening: they
 * are what the register did while it waited, and counting them would let a nightly
 * escalation hide a silence. A gap that runs through a hold is split, and the held part
 * says "on hold", because a hold is a decision, not silence; time while the case was
 * closed or cancelled is neither, and is left unmarked. Both copies are given the same
 * markers, so they make the same claim.
 */
function withGaps(entries: HistoryEntry[], holds: Span[], quiet: Span[]): { timeline: TimelineItem[]; silences: Silence[] } {
  const counted = entries.filter((e) => e.kind !== 'reminder' && e.kind !== 'system');
  const gapsAfterDay = new Map<Day, HistoryGap[]>();
  const silences: Silence[] = [];
  for (let i = 1; i < counted.length; i++) {
    const from = counted[i - 1]!.day;
    const to = counted[i]!.day;
    if (daysBetweenDays(from, to) < GAP_MIN_DAYS) continue;
    const markers: HistoryGap[] = [];
    for (const seg of split(from, to, holds, quiet)) {
      if (seg.kind === 'held') {
        markers.push({ type: 'gap', from: seg.start, to: seg.end, held: true, days: seg.days, text: heldWords(seg.days) });
      } else if (seg.kind === 'silent' && seg.days >= GAP_MIN_DAYS) {
        markers.push({ type: 'gap', from: seg.start, to: seg.end, held: false, days: seg.days, text: silenceWords(gapMonths(seg.start, seg.end)) });
        silences.push({ from: seg.start, to: seg.end, days: seg.days });
      }
    }
    if (markers.length) gapsAfterDay.set(from, [...(gapsAfterDay.get(from) ?? []), ...markers]);
  }

  const timeline: TimelineItem[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    timeline.push(e);
    const next = entries[i + 1];
    // After the last line of the day the gap starts from.
    if (!next || next.day !== e.day) {
      const markers = gapsAfterDay.get(e.day);
      if (markers) {
        timeline.push(...markers);
        gapsAfterDay.delete(e.day);
      }
    }
  }
  return { timeline, silences };
}

function split(from: Day, to: Day, holds: Span[], quiet: Span[]) {
  // Cut points: every hold or quiet boundary inside the gap.
  const cuts = new Set<Day>([from, to]);
  for (const s of [...holds, ...quiet]) {
    if (s.start > from && s.start < to) cuts.add(s.start);
    if (s.end > from && s.end < to) cuts.add(s.end);
  }
  const points = [...cuts].sort();
  const segs: Array<{ kind: 'held' | 'quiet' | 'silent'; start: Day; end: Day; days: number }> = [];
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!;
    const end = points[i]!;
    const inside = (s: Span) => s.start <= start && s.end >= end;
    const kind = quiet.some(inside) ? 'quiet' : holds.some(inside) ? 'held' : 'silent';
    const last = segs.at(-1);
    if (last && last.kind === kind) {
      last.end = end;
      last.days = daysBetweenDays(last.start, end);
    } else {
      segs.push({ kind, start, end, days: daysBetweenDays(start, end) });
    }
  }
  return segs;
}

// ─── Summary of events ───────────────────────────────────────────────────────

function summarise(args: {
  s: HistorySources;
  opts: BuildOptions;
  day: (iso: Iso) => Day;
  timeline: TimelineItem[];
  silences: Silence[];
  holds: Array<{ start: Day; end: Day | null; reason: string | null; startId: string; current: boolean; startMark: string; endMark: string }>;
  entryOfMilestone: Map<string, HistoryEntry>;
  historyEntries: Array<{ row: HistorySources['history'][number]; entry: HistoryEntry }>;
  respondents: HistoryRespondent[];
}): HistorySentence[] {
  const { s, day, entryOfMilestone } = args;
  const c = s.case;
  const isEthics = c.caseKind === 'ethics_notice';
  const out: HistorySentence[] = [];
  const both = (key: string, text: string, refs: string[]) => out.push({ key, text, committee: text, refs });

  const firstMilestone = (m: Milestone, respondentId?: string) =>
    [...s.milestones]
      .filter((x) => x.milestone === m && (respondentId === undefined || x.caseRespondentId === respondentId))
      .sort((a, b) => ms(a.occurredAt) - ms(b.occurredAt))[0];
  const ref = (m: { id: string } | undefined) => (m ? [entryOfMilestone.get(m.id)?.id ?? `m:${m.id}`] : []);
  const dated = (m: HistorySources['milestones'][number]) => withMark(day(m.occurredAt), DATE_MARK[m.dateSource]);

  // Receipt.
  const received = firstMilestone('received');
  if (received) {
    if (isEthics) {
      both('receipt', `The Council opened this notice on ${dated(received)}.`, ref(received));
    } else {
      const channel = INTAKE_CHANNEL_WORDS[c.intakeSource];
      const referred = c.externalAuthorityName
        ? `, referred by ${c.externalAuthorityName}${c.externalRefNo ? ` (their ref. ${c.externalRefNo})` : ''}`
        : '';
      both('receipt', `The complaint was received${channel ? ` ${channel}` : ''} on ${dated(received)}${referred}.`, ref(received));
    }
  }

  // Papers (a complaint's documents; an ethics notice has none to ask for).
  if (!isEthics) {
    const asked = firstMilestone('documents_requested');
    const complete = firstMilestone('documents_complete');
    if (asked && complete) {
      both('papers', `Documents were asked for on ${dated(asked)} and were complete on ${dated(complete)}.`, [...ref(asked), ...ref(complete)]);
    } else if (complete) {
      both('papers', 'The complaint was complete when it arrived.', ref(complete));
    } else if (asked) {
      both('papers', `Documents were asked for on ${dated(asked)}; they are not recorded as complete.`, ref(asked));
    }
  }

  // Each respondent: never "the dentist", so an establishment reads correctly.
  for (const r of args.respondents) {
    const src = s.respondents.find((x) => x.id === r.id)!;
    const notices = byNoticeDay(r.notices.filter((n) => n.day));
    const refs = args.timeline
      .filter((t): t is HistoryEntry => t.type === 'entry' && t.respondentId === r.id && t.kind !== 'respondent_named')
      .map((t) => t.id);
    const k = r.notices.filter((n) => n.proof === PROOF_OF_SERVICE_ON_FILE_WORDS).length;
    const proofWords = k === 0 ? 'none' : k === notices.length ? (notices.length === 1 ? 'it' : 'all of them') : numberWord(k);
    let text: string;
    if (notices.length === 0) {
      text = `No notice has been sent to ${r.name}.`;
    } else if (isEthics) {
      const firstN = notices[0]!;
      const further = notices.length - 1;
      text =
        `An explanation was sought from ${r.name} on ${withMark(firstN.day!, firstN.mark)}` +
        (further > 0 ? `; ${numberWord(further)} further notice${further === 1 ? '' : 's'} followed` : '') +
        `; proof of service is recorded for ${proofWords}.`;
    } else {
      const lastN = notices.at(-1)!;
      text =
        notices.length === 1
          ? `One notice was sent to ${r.name}, on ${withMark(lastN.day!, lastN.mark)}; proof of service is recorded for ${proofWords}.`
          : `${cap(numberWord(notices.length))} notices were sent to ${r.name}, the last on ${withMark(lastN.day!, lastN.mark)}; proof of service is recorded for ${proofWords}.`;
    }
    const reply = firstMilestone('respondent_reply_received', r.id);
    const exParte = firstMilestone('respondent_declared_ex_parte', r.id);
    let outcome: string | null = null;
    if (src.droppedAt) {
      outcome = `${r.name} was dropped on ${formatDay(day(src.droppedAt))}${src.droppedReason ? `: ${src.droppedReason}` : ''}.`;
    } else if (src.exParteAt) {
      const when = exParte ? dated(exParte) : formatDay(day(src.exParteAt));
      outcome = `${r.name} was declared ex parte on ${when}${src.exParteReason ? `: ${src.exParteReason}` : ''}.`;
    } else if (src.firstReplyAt) {
      outcome = `${r.name} replied on ${reply ? dated(reply) : formatDay(day(src.firstReplyAt))}.`;
    } else if (notices.length > 0) {
      outcome = 'No reply is logged.';
    }
    both(`respondent:${r.id}`, outcome ? `${text} ${outcome}` : text, refs);
  }

  // Holds. The committee is given a reason only for the hold in force (see the builder).
  for (const h of args.holds) {
    const startEntry = args.historyEntries.find((x) => x.row.id === h.startId)?.entry;
    const refs = startEntry ? [startEntry.id] : [];
    const from = withMark(h.start, h.startMark);
    if (h.end) {
      const to = withMark(h.end, h.endMark);
      out.push({
        key: `hold:${h.start}`,
        text: `On hold from ${from} to ${to}${h.reason ? `: ${h.reason}` : ''}.`,
        committee: `On hold from ${from} to ${to}.`,
        refs,
      });
    } else {
      const reason = h.current ? c.holdReason : h.reason;
      out.push({
        key: `hold:${h.start}`,
        text: `On hold since ${from}${reason ? `: ${reason}` : ''}.`,
        committee: `On hold since ${from}${h.current && c.holdReason ? `: ${c.holdReason}` : ''}.`,
        refs,
      });
    }
  }

  // The longest silence outside holds and closures, if it is 60 days or more.
  const longest = [...args.silences].sort((a, b) => b.days - a.days || (a.from < b.from ? -1 : 1))[0];
  if (longest) {
    both(
      'silence',
      `Nothing was recorded between ${formatDay(longest.from)} and ${formatDay(longest.to)} (${gapMonths(longest.from, longest.to)} months).`,
      [],
    );
  }

  // Closure, or the cancellation.
  if (c.closedAt) {
    const closed = [...s.milestones]
      .filter((m) => m.milestone === 'case_closed' && sameInstant(m.occurredAt, c.closedAt!))
      .at(0);
    const when = closed ? dated(closed) : formatDay(day(c.closedAt));
    both(
      'closure',
      c.closureReason === 'notice_complied_with'
        ? `The notice was complied with; closed on ${when}.`
        : `Closed on ${when}${c.closureReason ? `: ${CLOSURE_REASON_WORDS[c.closureReason].toLowerCase()}` : ''}.`,
      ref(closed),
    );
  }
  if (c.deletedAt) {
    out.push({
      key: 'cancelled',
      text: `Cancelled as opened in error on ${formatDay(day(c.deletedAt))}${c.deletionReason ? `: ${c.deletionReason}` : ''}.`,
      committee: null,
      refs: [],
    });
  }

  // Office only: where it stands, and what is next.
  if (!c.deletedAt && !c.closedAt) {
    out.push({
      key: 'position',
      text: `It now stands as "${STATE_WORDS[c.state]}"${c.onHold ? ', on hold' : ''}.`,
      committee: null,
      refs: [],
    });
    const next = s.followups
      .filter((f) => f.status === 'open' || f.status === 'snoozed')
      .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.id < b.id ? -1 : 1))[0];
    out.push({
      key: 'next',
      text: next ? `The next reminder is "${next.title}", due ${formatDay(next.dueOn)}.` : 'Nothing is scheduled on it.',
      committee: null,
      refs: next ? [`f:${next.id}`] : [],
    });
  }
  return out;
}

// ─── Copies ──────────────────────────────────────────────────────────────────

/** Note sources the committee copy may print: tables migration 0010 grants to members. */
const COMMITTEE_NOTE_SOURCES = new Set(['milestone', 'respondent', 'case_file']);

/** Titles a name may be written with or without: "Sri Hidden Witness" is also "Hidden Witness". */
const HONORIFIC = /^(?:sri|shri|smt|dr|mr|mrs|ms)\.?\s+/i;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Takes confidential informants' names out of a text, for the committee copy.
 *
 * The officer types a title or a summary by hand, so the name in it is rarely spelt exactly
 * as on the party: "SRI HIDDEN WITNESS", "hidden  witness". Each name matches whatever its
 * capitals and spacing, and also without a leading "Sri", "Dr" and the like - but only when
 * what is left is still two words or more, so a lone first name does not swallow every
 * other use of it. Longer forms are tried first, so the title goes with the name. A blank
 * name matches nothing (split('') would put the words between every letter).
 */
export function confidentialScrub(names: string[]): (text: string) => string {
  const forms = new Set<string>();
  for (const name of names) {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    forms.add(words.join(' '));
    const bare = words.join(' ').replace(HONORIFIC, '').split(' ').filter(Boolean);
    if (bare.length >= 2) forms.add(bare.join(' '));
  }
  if (forms.size === 0) return (text) => text;
  const pattern = new RegExp(
    [...forms]
      .sort((a, b) => b.length - a.length)
      .map((f) => f.split(' ').map(escapeRegExp).join('\\s+'))
      .join('|'),
    'giu',
  );
  return (text) => text.replace(pattern, () => CONFIDENTIAL_INFORMANT_WORDS);
}

/**
 * One copy of the history, for one reader.
 *
 * The office copy is the whole history, less the appendices unless they were asked for.
 * The committee copy is built field by field from an ALLOW-LIST: every field it carries is
 * named below, so a field added to the history later is left out of it until someone
 * decides members may see it - rather than reaching them because nobody thought to remove
 * it. No contact details, no letters, emails, reminders or RTI, no remarks, no filenames,
 * no withdrawn papers, no papers that came with a copy of a Council letter, and a
 * confidential informant as "Informant (confidential)", never by name.
 *
 * The name is also taken out of every free text members see (titles, the summary, the
 * timeline, reasons), whatever its capitals or spacing and with or without "Sri", "Dr" and
 * the like (confidentialScrub). A surname, a first name or initials on their own are NOT
 * caught: the officer should not rely on this for text that names an informant that way.
 */
export function forCopy(history: CaseHistory, copy: HistoryCopy, options: HistoryCopyOptions = {}): CaseHistory {
  if (copy === 'office') {
    return {
      ...history,
      copy: 'office',
      notes: history.notes.filter((n) => n.office),
      letters: history.letters.map((l) => ({ ...l, body: options.letters ? l.body : null })),
      complaint: options.complaint ? history.complaint : null,
    };
  }

  if (history.header.cancelled) {
    // It was never before the committee (apps/mobile/src/lib/cases.ts says the same).
    throw new DomainError(
      'A committee copy cannot be made of a cancelled case: it was opened in error and was never before the committee.',
    );
  }
  const h = history.header;
  const scrub = confidentialScrub(history.parties.filter((p) => p.confidential).map((p) => p.name));
  // Every free text that reaches members is scrubbed, not only the timeline's: a paper
  // titled "Statement of <informant>" would otherwise name them in the papers list.
  const paper = (p: HistoryPaper): HistoryPaper => ({
    id: p.id,
    documentClass: p.documentClass,
    kindWords: scrub(p.kindWords),
    title: p.title ? scrub(p.title) : null,
    filename: '',
    addedOn: p.addedOn,
    pages: p.pages,
    verbatim: p.verbatim,
    provenance: p.provenance,
    provenanceWords: p.provenanceWords ? scrub(p.provenanceWords) : null,
    original: null,
  });
  const forMembers = (p: HistoryPaper) => p.provenance !== 'council_copy';

  return {
    format: history.format,
    copy: 'committee',
    caseId: history.caseId,
    header: {
      councilName: h.councilName,
      councilAddress: h.councilAddress,
      caseNumber: h.caseNumber,
      registerSlNo: h.registerSlNo,
      kindWords: h.kindWords,
      isEthics: h.isEthics,
      fiscalYear: h.fiscalYear,
      summary: scrub(h.summary),
      noComplainant: h.noComplainant,
      intakeSource: h.intakeSource,
      referredBy: h.referredBy ? scrub(h.referredBy) : null,
      referenceNo: h.referenceNo,
      referrerDueOn: null,
      state: h.state,
      closureNote: h.closureNote ? scrub(h.closureNote) : null,
      remarks: null,
      cancelled: false,
    },
    bands: history.bands.filter((b) => b.committee).map((b) => ({ kind: b.kind, text: scrub(b.text), committee: true })),
    summary: history.summary
      .filter((s) => s.committee !== null)
      .map((s) => ({ key: s.key, text: scrub(s.committee!), committee: scrub(s.committee!), refs: s.refs })),
    parties: history.parties.map((p) => ({
      role: p.role,
      roleWords: p.roleWords,
      name: p.confidential ? CONFIDENTIAL_INFORMANT_WORDS : p.name,
      confidential: p.confidential,
      mobile: null,
      email: null,
      addressLines: [],
      ageSex: p.ageSex,
      note: null,
    })),
    respondents: history.respondents.map((r) => ({
      id: r.id,
      name: r.name,
      isEstablishment: r.isEstablishment,
      registrationNo: r.registrationNo,
      clinic: r.clinic ? scrub(r.clinic) : null,
      position: r.position,
      notices: r.notices.map((n) => ({
        seqNo: n.seqNo,
        day: n.day,
        mark: n.mark,
        how: n.how,
        letter: null,
        despatchNo: null,
        proof: n.proof,
        repliedOn: n.repliedOn,
      })),
      threshold: r.threshold,
      exParteReason: r.exParteReason ? scrub(r.exParteReason) : null,
      droppedReason: r.droppedReason ? scrub(r.droppedReason) : null,
    })),
    explanations: {
      papers: history.explanations.papers.filter(forMembers).map(paper),
      noExplanation: history.explanations.noExplanation,
      unconfirmedByEmail: history.explanations.unconfirmedByEmail,
    },
    timeline: history.timeline.flatMap((t): TimelineItem[] => {
      if (t.type === 'gap') return [{ type: 'gap', from: t.from, to: t.to, held: t.held, days: t.days, text: t.text }];
      if (!t.committee) return [];
      const note = t.note && t.noteSource && COMMITTEE_NOTE_SOURCES.has(t.noteSource) ? scrub(t.note) : null;
      return [
        {
          type: 'entry',
          id: t.id,
          kind: t.kind,
          day: t.day,
          mark: t.mark,
          text: scrub(t.text),
          details: t.details.filter((d) => d.committee).map((d) => ({ text: scrub(d.text), committee: true })),
          note,
          noteSource: note ? t.noteSource : null,
          enteredOn: null,
          by: null,
          committee: true,
          respondentId: t.respondentId,
        },
      ];
    }),
    letters: [],
    papers: history.papers.filter(forMembers).map(paper),
    withdrawn: { count: 0, reasons: [] },
    reminders: [],
    rti: [],
    notes: history.notes.filter((n) => n.committee).map((n) => ({ text: scrub(n.text), office: false, committee: true })),
    complaint: null,
  };
}
