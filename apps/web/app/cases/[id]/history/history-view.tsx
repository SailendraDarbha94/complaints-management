import type { ReactNode } from 'react';
import {
  DATE_MARK_NOTES,
  formatDay,
  type CaseHistory,
  type IssuedCopyPurpose,
  type HistoryEntry,
  type HistoryPaper,
  type HistoryRespondent,
  type TimelineItem,
} from '@ksdc/contracts';

/**
 * The Case history as a page to read, print or save as PDF.
 *
 * A server component that FETCHES NOTHING. It is handed one copy of the history, already
 * projected for its reader by @ksdc/core (forCopy: the committee copy is built from an
 * allow-list), and only lays it out. So the page that shows a working copy and, in step 4,
 * the page that reprints a frozen issued copy both use it, each fetching its own data after
 * its own officerOnly() check - which website-access.test.ts reads in the page.tsx files.
 *
 * It decides nothing about who may see what: a field the committee copy does not carry is
 * null or empty in what it is given, and simply does not print. The one thing it adds is
 * the furniture of a printed copy - the heading, the section numbers, the footer on every
 * page and the closing line - so that a page that has come loose from the rest can still be
 * placed, and a copy with a page missing can be seen to be incomplete.
 *
 * No letterhead: this is an extract of the register, not a letter. See
 * docs/case-history-plan.md §2.1 for what each section holds and §2.3 for the print rules
 * (history.css).
 */

export interface HistoryViewProps {
  history: CaseHistory;
  /** The audit chain's number for this generation: "Reference R-<n>". */
  reference: number;
  /** The council-local day it was generated (YYYY-MM-DD). */
  generatedOn: string;
  generatedBy: string | null;
  /**
   * Committee copy only: the line "The committee is asked: ...". On a working copy it is
   * typed on the page and kept in the browser (controls.tsx); on an issued copy (step 4)
   * it is the question stored with the copy.
   */
  question?: ReactNode;
  /**
   * Office copy: which appendices the officer ticked. A ticked appendix with nothing to
   * print (no complaint email on the case, no letter text stored) still gets its heading and
   * a plain line saying so, rather than vanishing - an officer filing the PDF must not
   * believe the complaint is attached to a copy that does not carry it.
   */
  ticked?: { complaint: boolean; letters: boolean };
  /**
   * An issued copy (step 4): its number, who it was issued to and why, and its fingerprint,
   * printed in the heading, on every page's footer and in the notes. Absent on a working
   * copy, whose footer says it is not an issued copy.
   */
  issued?: IssuedMark;
}

/** What makes a frozen copy an issued one, as the copy page passes it in. */
export interface IssuedMark {
  copyNo: string;
  purpose: IssuedCopyPurpose;
  recipient: string;
  /** The SHA-256 of the frozen contents, 64 hex digits. */
  fingerprint: string;
  replacesCopyNo: string | null;
  replacementReason: string | null;
}

/** Said under a ticked Appendix A when the case has no complaint email to print. */
export const NO_COMPLAINT_TEXT_WORDS = 'No complaint email is filed on this case, so there is no text to print here.';
/** Said under a ticked Appendix B when no letter on the case has its text stored. */
export const NO_LETTER_TEXT_WORDS = 'No letter text is stored for this case.';

export const OFFICE_FOOTER_WORDS = 'Office working copy - for use inside the Council, not an issued copy';
export const COMMITTEE_FOOTER_WORDS = 'Confidential to the Council - for members of the committee';
/**
 * First on the footer of every issued copy not issued to a member (whose footer already
 * starts with it): Part 1 promises the committee copy carries it on every page, and an
 * office copy that has left the desk is more confidential still.
 */
export const CONFIDENTIAL_WORDS = 'Confidential to the Council';

/** The words of an issued copy's footer, by why it was issued (after CONFIDENTIAL_WORDS but for a member's). */
export const ISSUED_FOOTER_WORDS: Record<IssuedCopyPurpose, string> = {
  committee: COMMITTEE_FOOTER_WORDS,
  office_record: "Issued copy - for the Council's own file",
  outside: 'Issued by the Council to the person named - not to be passed on',
};

/** The fingerprint as a footer prints it: its first twelve digits, in threes of four. */
export function shortFingerprint(sha256: string): string {
  return (sha256.slice(0, 12).match(/.{1,4}/g) ?? []).join(' ');
}

/**
 * What the fingerprint is, on the copy itself. It must claim no more than it can
 * (docs/case-history-plan.md section 2.7): it shows which state of the register a copy came
 * from, and lets the register check that what it keeps is unchanged. It is not a seal, and
 * says nothing about who wrote anything.
 */
export function fingerprintNote(issued: IssuedMark): string {
  return (
    `Fingerprint of copy ${issued.copyNo}: ${issued.fingerprint}. It is worked out from the ` +
    'contents of this copy when it was issued, so it shows which state of the register the ' +
    'copy came from, and the register can check that the copy it keeps still gives it. It is ' +
    'not a seal or a signature: it does not show who wrote any entry, or that a paper copy has ' +
    'not been altered.'
  );
}

/** The line at the foot of every printed page. */
export function footerText(args: {
  history: CaseHistory;
  reference: number;
  generatedOn: string;
  generatedBy: string | null;
  issued?: IssuedMark;
}): string {
  const h = args.history;
  const ref = `R-${args.reference}`;
  const i = args.issued;
  const parts = i
    ? [
        ...(i.purpose === 'committee' ? [] : [CONFIDENTIAL_WORDS]),
        ISSUED_FOOTER_WORDS[i.purpose],
        h.header.caseNumber,
        `Copy ${i.copyNo} for ${i.recipient}`,
        `fingerprint ${shortFingerprint(i.fingerprint)}`,
        ref,
      ]
    : h.copy === 'committee'
      ? [COMMITTEE_FOOTER_WORDS, h.header.caseNumber, ref]
      : [
          OFFICE_FOOTER_WORDS,
          h.header.caseNumber,
          `printed on ${formatDay(args.generatedOn)}${args.generatedBy ? ` by ${args.generatedBy}` : ''}`,
          ref,
        ];
  // Every footer says so: a page of a cancelled case must never pass for a live one.
  return (h.header.cancelled ? ['CANCELLED', ...parts] : parts).join(' · ');
}

export function pagesWords(pages: number | null): string {
  if (pages === null) return 'pages not counted';
  return pages === 1 ? '1 page' : `${pages} pages`;
}

interface Section {
  key: string;
  title: string;
  body: ReactNode;
}

export function HistoryView({ history: h, reference, generatedOn, generatedBy, question, ticked, issued }: HistoryViewProps) {
  const office = h.copy === 'office';
  const head = h.header;
  const footer = footerText({ history: h, reference, generatedOn, generatedBy, issued });
  const hasLetterTexts = h.letters.some((l) => l.body !== null);

  const sections: Section[] = [
    { key: 'summary', title: 'Summary of events', body: <SummaryOfEvents history={h} /> },
    { key: 'parties', title: 'Who is involved', body: <WhoIsInvolved history={h} /> },
    { key: 'respondents', title: 'Respondents and notices', body: <Respondents history={h} /> },
    { key: 'explanations', title: 'What the dentist says · Expert opinion', body: <Explanations history={h} /> },
    { key: 'timeline', title: 'What happened, date by date', body: <Timeline items={h.timeline} office={office} /> },
    ...(office ? [{ key: 'letters', title: 'Letters', body: <Letters history={h} /> }] : []),
    { key: 'papers', title: 'Papers on file', body: <Papers history={h} /> },
    ...(office
      ? [
          { key: 'reminders', title: 'Reminders', body: <Reminders history={h} /> },
          { key: 'rti', title: 'RTI applications', body: <Rti history={h} /> },
        ]
      : []),
    { key: 'notes', title: 'Notes on this copy', body: <NotesOnThisCopy history={h} issued={issued} /> },
    ...(office && (h.complaint || ticked?.complaint)
      ? [
          {
            key: 'complaint',
            title: 'Appendix A: the complaint as received',
            body: h.complaint ? <ComplaintAppendix complaint={h.complaint} /> : <None>{NO_COMPLAINT_TEXT_WORDS}</None>,
          },
        ]
      : []),
    ...(office && (hasLetterTexts || ticked?.letters)
      ? [
          {
            key: 'letter-texts',
            title: 'Appendix B: the letters in full',
            body: hasLetterTexts ? <LetterTexts history={h} /> : <None>{NO_LETTER_TEXT_WORDS}</None>,
          },
        ]
      : []),
  ];

  return (
    <article className={`history-doc history-${h.copy}`} aria-label={`Case history of ${head.caseNumber}`}>
      {/* A table only in print: its footer row repeats on every page and keeps the space
          the fixed footer is drawn in, so the last lines of a page are never under it. */}
      <table className="history-frame">
        <tbody>
          <tr>
            <td>
              <header className="history-head">
                <p className="history-council">
                  <strong>{head.councilName.toUpperCase()}</strong>
                  {' · Case history · '}
                  {office ? 'Office copy' : 'Committee copy'}
                </p>
                {head.councilAddress.length > 0 && <p className="history-address">{head.councilAddress.join(', ')}</p>}
                <h1 className="history-number">
                  <span className={head.cancelled ? 'is-cancelled' : undefined}>{head.caseNumber}</span>
                  {' · '}Sl. No. {head.registerSlNo}
                  {' · '}
                  {head.kindWords}
                </h1>
                {issued ? (
                  <>
                    {/* The issuer's name on the office copy only, as on a working copy: names of
                        the Council's staff are not committee content (plan section 2.4). */}
                    <p className="history-reference">
                      Copy {issued.copyNo} · for {issued.recipient} · issued on {formatDay(generatedOn)}
                      {office && generatedBy ? ` by ${generatedBy}` : ''} · Reference R-{reference}
                    </p>
                    {issued.replacesCopyNo && (
                      <p className="history-reference">
                        Replaces copy {issued.replacesCopyNo}
                        {issued.replacementReason ? `: ${issued.replacementReason}` : ''}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="history-reference">
                    Reference R-{reference}
                    {office && ` · printed on ${formatDay(generatedOn)}${generatedBy ? ` by ${generatedBy}` : ''}`}
                  </p>
                )}

                {h.bands.map((b) => (
                  <p key={b.kind} className={`history-band history-band-${b.kind}`}>
                    {b.text}
                  </p>
                ))}

                {question}

                <dl className="history-facts">
                  <Fact label="About">{head.summary || '-'}</Fact>
                  {head.noComplainant && <Fact label="Complainant">{head.noComplainant}</Fact>}
                  <Fact label="Financial year">{head.fiscalYear}</Fact>
                  <Fact label="How it came">{head.intakeSource}</Fact>
                  {head.referredBy && <Fact label="Referred by">{head.referredBy}</Fact>}
                  {head.referenceNo && <Fact label="Their reference">{head.referenceNo}</Fact>}
                  {head.referrerDueOn && <Fact label="Their reply due">{formatDay(head.referrerDueOn)}</Fact>}
                  <Fact label="Where it stands">{head.state}</Fact>
                  {head.closureNote && <Fact label="On closing">{head.closureNote}</Fact>}
                  {head.remarks && <Fact label="Office remarks">{head.remarks}</Fact>}
                </dl>
              </header>

              {sections.map((s, i) => (
                <section key={s.key} className={`history-section history-section-${s.key}`}>
                  <h2>
                    <span className="history-section-no">{i + 1}.</span> {s.title}
                  </h2>
                  {s.body}
                </section>
              ))}

              <p className="history-end">
                {head.caseNumber} {'·'} {issued && `Copy ${issued.copyNo} · `}End of copy - {sections.length} sections {'·'}{' '}
                Reference R-{reference}
              </p>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td>
              <div className="history-footer-space" aria-hidden="true" />
            </td>
          </tr>
        </tfoot>
      </table>
      <footer className="history-footer">{footer}</footer>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function None({ children }: { children: ReactNode }) {
  return <p className="history-none">{children}</p>;
}

// ─── 1. Summary of events ────────────────────────────────────────────────────

function SummaryOfEvents({ history }: { history: CaseHistory }) {
  if (history.summary.length === 0) return <None>Nothing has been recorded on this case yet.</None>;
  return (
    <div className="history-summary">
      {history.summary.map((s) => (
        <p key={s.key}>{s.text}</p>
      ))}
    </div>
  );
}

// ─── 2. Who is involved ──────────────────────────────────────────────────────

function WhoIsInvolved({ history }: { history: CaseHistory }) {
  const office = history.copy === 'office';
  if (history.parties.length === 0) return <None>{history.header.noComplainant ?? 'No one is recorded on this case.'}</None>;
  return (
    <table className="history-table">
      <thead>
        <tr>
          <th>Role</th>
          <th>Name</th>
          {office && <th>Phone</th>}
          {office && <th>Email</th>}
          {office && <th>Address</th>}
          <th>Age / sex</th>
        </tr>
      </thead>
      <tbody>
        {history.parties.map((p, i) => (
          <tr key={`${p.role}-${i}`}>
            <td>{p.roleWords}</td>
            <td>
              {office && p.confidential && <span className="history-tag">CONFIDENTIAL</span>}
              {p.name}
              {office && p.note && <span className="history-meta">{p.note}</span>}
            </td>
            {office && <td className="mono">{p.mobile ? <a href={`tel:${p.mobile.replace(/\s/g, '')}`}>{p.mobile}</a> : '-'}</td>}
            {office && <td className="history-wrap">{p.email ?? '-'}</td>}
            {office && <td>{p.addressLines.length ? p.addressLines.join(', ') : '-'}</td>}
            <td>{p.ageSex ?? '-'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── 3. Respondents and notices ──────────────────────────────────────────────

function Respondents({ history }: { history: CaseHistory }) {
  if (history.respondents.length === 0) return <None>No respondent has been named on this case.</None>;
  return (
    <>
      {history.respondents.map((r) => (
        <Respondent key={r.id} respondent={r} office={history.copy === 'office'} />
      ))}
    </>
  );
}

function Respondent({ respondent: r, office }: { respondent: HistoryRespondent; office: boolean }) {
  return (
    <div className="history-respondent">
      <p className="history-respondent-name">
        <strong>{r.name}</strong>
        {r.registrationNo && <span className="history-meta-inline">Reg. No. {r.registrationNo}</span>}
        {r.clinic && <span className="history-meta-inline">{r.clinic}</span>}
      </p>
      <p>{r.position}</p>
      {r.threshold && <p className="history-meta">{r.threshold}</p>}
      {r.exParteReason && <p className="history-meta">Ex parte: {r.exParteReason}</p>}
      {r.droppedReason && <p className="history-meta">Dropped: {r.droppedReason}</p>}
      {r.notices.length > 0 && (
        <table className="history-table">
          <thead>
            <tr>
              <th>Notice</th>
              <th>Sent</th>
              <th>How</th>
              {office && <th>Letter</th>}
              {office && <th>Dispatch no.</th>}
              <th>Proof of service</th>
              <th>Reply</th>
            </tr>
          </thead>
          <tbody>
            {r.notices.map((n) => (
              <tr key={n.seqNo}>
                <td className="mono">{n.seqNo}</td>
                <td className="mono">
                  {formatDay(n.day)}
                  {n.mark && <span className="history-mark">{n.mark}</span>}
                </td>
                <td>{n.how ?? '-'}</td>
                {office && <td>{n.letter ?? '-'}</td>}
                {office && <td className="mono">{n.despatchNo ?? '-'}</td>}
                <td>{n.proof}</td>
                <td className="mono">{n.repliedOn ? formatDay(n.repliedOn) : 'no reply logged'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ─── 4. What the dentist says, the expert's opinion ──────────────────────────

function paperName(p: HistoryPaper): string {
  return p.title ? `${p.kindWords}: ${p.title}` : p.kindWords;
}

function Explanations({ history }: { history: CaseHistory }) {
  const e = history.explanations;
  const unconfirmed = e.unconfirmedByEmail;
  return (
    <>
      {e.noExplanation && <None>No dentist&apos;s explanation on file.</None>}
      {e.papers.length > 0 && (
        <ul className="history-list">
          {e.papers.map((p) => (
            <li key={p.id}>
              <strong>{paperName(p)}</strong>
              <span className="history-meta-inline">added {formatDay(p.addedOn)}</span>
              <span className="history-meta-inline">{pagesWords(p.pages)}</span>
            </li>
          ))}
        </ul>
      )}
      {/* Until a paper's kind can be corrected (step 5), an explanation sent by email is
          among these: counted here, so the gap is visible rather than silent. */}
      {unconfirmed > 0 && (
        <p className="history-meta">
          Also {unconfirmed === 1 ? 'one paper' : `${unconfirmed} papers`} received by email whose type is not confirmed.
        </p>
      )}
    </>
  );
}

// ─── 5. What happened, date by date ──────────────────────────────────────────

function Timeline({ items, office }: { items: TimelineItem[]; office: boolean }) {
  if (items.length === 0) return <None>Nothing recorded yet.</None>;
  const marks = [...new Set(items.flatMap((i) => (i.type === 'entry' && i.mark ? [i.mark] : [])))].sort();
  return (
    <>
      <ol className="history-timeline">
        {items.map((item) =>
          item.type === 'gap' ? (
            <li key={`gap-${item.from}-${item.to}-${item.held}`} className="history-gap">
              &middot; {item.text} &middot;
            </li>
          ) : (
            <TimelineEntry key={item.id} entry={item} office={office} />
          ),
        )}
      </ol>
      {marks.length > 0 && (
        <p className="history-meta">{marks.map((m) => DATE_MARK_NOTES[m as keyof typeof DATE_MARK_NOTES]).join(' ')}</p>
      )}
    </>
  );
}

function TimelineEntry({ entry: e, office }: { entry: HistoryEntry; office: boolean }) {
  const quiet = e.kind === 'system' || e.kind === 'reminder';
  return (
    <li className={quiet ? 'history-entry history-entry-quiet' : 'history-entry'}>
      <span className="history-when mono">
        {formatDay(e.day)}
        {e.mark && <span className="history-mark">{e.mark}</span>}
      </span>
      <span className="history-what">
        {e.text}
        {e.details.map((d, i) => (
          <span key={i} className="history-meta">
            {d.text}
          </span>
        ))}
        {e.note && <span className="history-meta">{e.note}</span>}
        {office && (e.by || e.enteredOn) && (
          <span className="history-meta">
            {[e.by && `by ${e.by}`, e.enteredOn && `entered ${formatDay(e.enteredOn)}`].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
    </li>
  );
}

// ─── Letters (office copy) ───────────────────────────────────────────────────

function Letters({ history }: { history: CaseHistory }) {
  if (history.letters.length === 0) return <None>No letter sent or received.</None>;
  return (
    <table className="history-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Letter</th>
          <th>To / from</th>
          <th>Subject</th>
          <th>Dispatch</th>
        </tr>
      </thead>
      <tbody>
        {history.letters.map((l) => (
          <tr key={l.id}>
            <td className="mono">{formatDay(l.day)}</td>
            <td>
              {l.kindWords}
              <span className="history-meta">{l.direction === 'out' ? 'sent' : 'received'}</span>
            </td>
            <td className="history-wrap">{l.party ?? '-'}</td>
            <td>
              {l.subject}
              {l.copy && <span className="history-meta">{l.copy}</span>}
            </td>
            <td className="mono">{l.despatch ?? '-'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ─── Papers on file ──────────────────────────────────────────────────────────

function Papers({ history }: { history: CaseHistory }) {
  const office = history.copy === 'office';
  const w = history.withdrawn;
  return (
    <>
      {history.papers.length === 0 ? (
        <None>No papers on file.</None>
      ) : (
        <table className="history-table">
          <thead>
            <tr>
              <th>Paper</th>
              <th>Kind</th>
              <th>Added</th>
              <th>Pages</th>
            </tr>
          </thead>
          <tbody>
            {history.papers.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.title ?? p.kindWords}
                  {p.provenanceWords && <span className="history-meta">{p.provenanceWords}</span>}
                  {p.verbatim && <span className="history-meta">Kept as received - not summarised</span>}
                  {office && p.original && <span className="history-meta">{p.original}</span>}
                </td>
                <td>{p.kindWords}</td>
                <td className="mono">{formatDay(p.addedOn)}</td>
                <td className="mono">{p.pages ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {office && w.count > 0 && (
        <p className="history-meta">
          {w.count === 1 ? 'One paper was' : `${w.count} papers were`} withdrawn as misfiled: {w.reasons.join('; ')}.
        </p>
      )}
    </>
  );
}

// ─── Reminders, RTI (office copy) ────────────────────────────────────────────

function Reminders({ history }: { history: CaseHistory }) {
  if (history.reminders.length === 0) return <None>No reminder has been raised on this case.</None>;
  return (
    <ul className="history-list">
      {history.reminders.map((r) => (
        <li key={r.id}>
          <span className="history-when mono">{formatDay(r.openedOn)}</span> {r.text}
        </li>
      ))}
    </ul>
  );
}

function Rti({ history }: { history: CaseHistory }) {
  if (history.rti.length === 0) return <None>No RTI application has asked about this case.</None>;
  return (
    <>
      {history.rti.map((r) => (
        <div key={r.rtiNo} className="history-respondent">
          <p>
            <strong>{r.rtiNo}</strong>
            <span className="history-meta-inline">{r.state}</span>
            {r.dueOn && <span className="history-meta-inline">reply due {formatDay(r.dueOn)}</span>}
          </p>
          <ul className="history-list">
            {r.lines.map((line, i) => (
              <li key={i}>
                <span className="history-when mono">{formatDay(line.day)}</span> {line.text}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// ─── Notes, appendices ───────────────────────────────────────────────────────

function NotesOnThisCopy({ history, issued }: { history: CaseHistory; issued?: IssuedMark }) {
  return (
    <ul className="history-notes">
      {history.notes.map((n, i) => (
        <li key={i}>{n.text}</li>
      ))}
      {issued && <li className="history-fingerprint">{fingerprintNote(issued)}</li>}
    </ul>
  );
}

function ComplaintAppendix({ complaint }: { complaint: NonNullable<CaseHistory['complaint']> }) {
  return (
    <>
      <dl className="history-facts">
        <Fact label="From">{complaint.from}</Fact>
        <Fact label="Subject">{complaint.subject || '-'}</Fact>
        <Fact label="Sent">{complaint.sent}</Fact>
      </dl>
      <div className="history-text">{complaint.body}</div>
    </>
  );
}

function LetterTexts({ history }: { history: CaseHistory }) {
  return (
    <>
      {history.letters
        .filter((l) => l.body !== null)
        .map((l) => (
          <div key={l.id} className="history-letter">
            <p className="history-letter-head">
              <strong>{l.kindWords}</strong>
              <span className="history-meta-inline">{formatDay(l.day)}</span>
              <span className="history-meta-inline">{l.subject}</span>
            </p>
            <div className="history-text">{l.body?.trim() || '(no text)'}</div>
          </div>
        ))}
    </>
  );
}
