'use client';

import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, useTransition, type ReactNode } from 'react';
import type { HistoryCopy } from '@ksdc/contracts';
import { Spinner } from '@/app/components/spinner';

/**
 * What the officer chooses before printing: which copy, whether the complaint and the
 * letters are printed in full, and - on the committee copy - the question put to the
 * committee. Hidden when printing (history.css).
 *
 * The copy and the two tick boxes are in the address, so the page that prints is the page
 * the server built for them, and every load is logged as its own reference. The tick boxes
 * start unticked and exist only on the office copy (decision 7).
 *
 * The question is NOT in the address. It is typed here and kept in this browser tab's
 * memory only - never in a URL, so it reaches no server log and no browser history - and
 * printed on the committee copy by <CommitteeQuestion />. It is stored only inside an
 * issued copy: "Issue a numbered copy" (issue-copy.tsx) sends it in the body of its POST.
 */

const QuestionContext = createContext<string>('');

/** The question typed in the box above, for the form that issues a numbered copy. */
export function useCommitteeQuestionText(): string {
  return useContext(QuestionContext).trim();
}

/** "The committee is asked: ..." on the committee copy, from the box above it. */
export function CommitteeQuestion() {
  const question = useCommitteeQuestionText();
  if (!question) return null;
  return (
    <p className="history-question">
      <strong>The committee is asked:</strong> {question}
    </p>
  );
}

const QUESTION_MAX = 600;

/**
 * Print, or save as PDF from the print dialog. Shared by the working copy and by an issued
 * copy reopened to print again.
 */
export function PrintButton({ disabled = false }: { disabled?: boolean }) {
  const [printing, setPrinting] = useState(false);

  async function print() {
    setPrinting(true);
    try {
      // A Kannada name or complaint is drawn in Noto Sans Kannada, which the browser
      // fetches only when it first meets Kannada text. Printing before it arrives would
      // print boxes or a substitute font; wait for it.
      await document.fonts.ready;
      window.print();
    } finally {
      setPrinting(false);
    }
  }

  return (
    <button type="button" className="action" onClick={print} disabled={disabled || printing} aria-busy={printing || undefined}>
      {printing && <Spinner />}
      Print or save as PDF
    </button>
  );
}

export function HistoryWorkbench({
  caseId,
  copy,
  complaint,
  letters,
  cancelled,
  issue,
  children,
}: {
  caseId: string;
  copy: HistoryCopy;
  complaint: boolean;
  letters: boolean;
  /** A cancelled case has no committee copy: it was never before the committee. */
  cancelled: boolean;
  /** "Issue a numbered copy", which reads the question typed here. Absent when refused. */
  issue?: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [question, setQuestion] = useState('');

  function go(next: { copy: HistoryCopy; complaint: boolean; letters: boolean }) {
    const q = new URLSearchParams({ copy: next.copy });
    if (next.copy === 'office' && next.complaint) q.set('complaint', '1');
    if (next.copy === 'office' && next.letters) q.set('letters', '1');
    startTransition(() => {
      router.replace(`/cases/${caseId}/history?${q.toString()}` as Route, { scroll: false });
    });
  }

  return (
    <QuestionContext.Provider value={question}>
      <div className="history-controls" aria-label="Choose what to print">
        <fieldset className="history-choice">
          <legend>Which copy</legend>
          <label>
            <input
              type="radio"
              name="copy"
              checked={copy === 'office'}
              disabled={pending}
              onChange={() => go({ copy: 'office', complaint: false, letters: false })}
            />
            Office copy
            <span className="history-hint">Everything, with phone numbers, reminders and your remarks. For the office only.</span>
          </label>
          <label>
            <input
              type="radio"
              name="copy"
              checked={copy === 'committee'}
              disabled={pending || cancelled}
              onChange={() => go({ copy: 'committee', complaint: false, letters: false })}
            />
            Committee copy
            <span className="history-hint">
              {cancelled
                ? 'Not for a cancelled case: it was opened in error and was never before the committee.'
                : 'Names only: no contact details, letters, reminders or your remarks.'}
            </span>
          </label>
        </fieldset>

        {copy === 'office' ? (
          <fieldset className="history-choice">
            <legend>Print in full (office copy only)</legend>
            <label>
              <input
                type="checkbox"
                checked={complaint}
                disabled={pending}
                onChange={(e) => go({ copy, complaint: e.target.checked, letters })}
              />
              The complaint as received
            </label>
            <label>
              <input
                type="checkbox"
                checked={letters}
                disabled={pending}
                onChange={(e) => go({ copy, complaint, letters: e.target.checked })}
              />
              The letters sent and received
            </label>
          </fieldset>
        ) : (
          <label className="history-question-box">
            The committee is asked (optional)
            <textarea
              value={question}
              maxLength={QUESTION_MAX}
              rows={2}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="For example: whether the treatment given was below the accepted standard."
            />
            <span className="history-hint">
              Printed as the first line of this copy. It is not saved unless you issue a numbered
              copy below, which keeps it with that copy.
            </span>
          </label>
        )}

        <div className="history-print">
          <PrintButton disabled={pending} />
          {pending && (
            <span className="history-hint">
              <Spinner /> Preparing the copy...
            </span>
          )}
          <span className="history-hint">
            Each time this page is opened the register notes it, and the reference printed on the copy points to that note.
            A working copy is for the office: anything that leaves your desk goes as a numbered copy.
          </span>
        </div>
      </div>
      {issue}
      {children}
    </QuestionContext.Provider>
  );
}
