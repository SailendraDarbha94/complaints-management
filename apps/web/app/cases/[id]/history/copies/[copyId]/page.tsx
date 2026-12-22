import type { Metadata } from 'next';
import { isUuid } from '@/lib/history-copy-request';
import { redirect, notFound } from 'next/navigation';
import { cache } from 'react';
import {
  HISTORY_FORMAT,
  ISSUED_COPY_PURPOSE_WORDS,
  caseHistorySchema,
  formatDay,
  type OpenedIssuedCopy,
} from '@ksdc/contracts';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import { ApiError, fetchHistoryCopy, isUnauthorized } from '@/lib/api';
import { changesWords, intactWords } from '@/lib/issued-copy-words';
import { PrintButton } from '../../controls';
import { HistoryView } from '../../history-view';
import '../../history.css';

export const dynamic = 'force-dynamic';

/**
 * One opening per request. The title (the copy's number, which the browser prints at the top
 * of every page) and the page need the same copy, and every opening of an issued copy is
 * logged - so they share one, through React's cache, rather than logging two. Opened under
 * the case in the address: the register refuses a copy of another case before logging it.
 */
const load = cache(async (id: string, copyId: string): Promise<OpenedIssuedCopy | ApiError> => {
  try {
    return await fetchHistoryCopy(id, copyId);
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ id: string; copyId: string }> }): Promise<Metadata> {
  const gate = await officerOnly();
  if (gate.notice) return {};
  const { id, copyId } = await params;
  if (!isUuid(id) || !isUuid(copyId)) notFound();
  const data = await load(id, copyId);
  return { title: data instanceof ApiError ? 'Issued copy' : data.copyNo };
}

/**
 * An issued copy of the Case history, reopened to read or print again (step 4).
 *
 * It prints the copy exactly as it was frozen when it was issued - through the same view
 * as the working copy, with the copy's number, recipient and fingerprint in the heading,
 * the footer of every page and the notes - and, on screen only, whether what is kept is
 * still what was issued and how many changes have been recorded on the case since.
 *
 * A copy that is not intact is not drawn at all, only said to be not intact. Disabling the
 * Print button would not be enough: the browser's own Print (Ctrl+P) prints whatever is on
 * the page, and the warning sits in the controls, which print hides - the paper would be a
 * clean-looking issued copy, number and fingerprint on every page, of altered contents.
 */
export default async function IssuedCopyPage({ params }: { params: Promise<{ id: string; copyId: string }> }) {
  // Before anything is asked for: a frozen office copy has every phone number and address.
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id, copyId } = await params;
  if (!isUuid(id) || !isUuid(copyId)) notFound();

  const data = await load(id, copyId);
  if (data instanceof ApiError && isUnauthorized(data)) redirect('/signin');
  if (data instanceof ApiError && data.status >= 500) throw data;

  // Laid out only if it is a history this version can lay out: one issued by an earlier
  // version, or altered into something that is no longer a history, is kept, not drawn.
  // So raising HISTORY_FORMAT must keep a reader and a layout for every format already
  // issued, or every earlier copy stops printing (plan section 2.7; the reprint is pinned
  // by the golden test in history-view.test.ts).
  const readable =
    !(data instanceof ApiError) &&
    data.formatVersion === HISTORY_FORMAT &&
    caseHistorySchema.safeParse(data.snapshot).success;
  // Drawn only if it is intact as well: see above.
  const shown = readable && !(data instanceof ApiError) && data.intact;
  const caseNumber = data instanceof ApiError || !shown ? null : data.snapshot.header.caseNumber;

  return (
    <main className="shell shell-wide history">
      <link
        rel="stylesheet"
        precedence="default"
        href="https://fonts.googleapis.com/css2?family=Noto+Sans+Kannada:wght@400;600&display=swap"
      />
      <nav className="crumbs">
        <PendingLink href="/today">Today</PendingLink>
        <span aria-hidden="true">/</span>
        <PendingLink href="/cases">Cases</PendingLink>
        <span aria-hidden="true">/</span>
        <PendingLink href={`/cases/${id}`}>{caseNumber ?? 'The case'}</PendingLink>
        <span aria-hidden="true">/</span>
        <PendingLink prefetch={false} href={`/cases/${id}/history`}>
          Case history
        </PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">{data instanceof ApiError ? 'Issued copy' : `Copy ${data.copyNo}`}</span>
      </nav>

      {data instanceof ApiError ? (
        <div className="banner banner-bad history-refused" role="alert">
          <span className="tag">Not opened</span>
          <span>{data.message}</span>
        </div>
      ) : (
        <>
          <div className="history-controls history-issued" aria-label="About this issued copy">
            <div className="history-issued-facts">
              <p>
                <strong>Copy {data.copyNo}</strong> · {ISSUED_COPY_PURPOSE_WORDS[data.purpose]} · for {data.recipient}
              </p>
              <p className="history-hint">
                The {data.copy === 'committee' ? 'committee' : 'office'} copy, issued on {formatDay(data.issuedOn)}
                {data.issuedBy ? ` by ${data.issuedBy}` : ''}.
                {data.replacesCopyNo &&
                  ` It replaces copy ${data.replacesCopyNo}${data.replacementReason ? `: ${data.replacementReason}` : '.'}`}
                {data.replacedByCopyNo && ` It has been replaced by copy ${data.replacedByCopyNo}; print that one instead.`}
              </p>
              <p className={data.intact ? 'history-intact' : 'history-not-intact'}>{intactWords(data.intact)}</p>
              <p>{changesWords(data.changesSince, data.copy)}</p>
            </div>
            <div className="history-print">
              <PrintButton disabled={!shown} />
              <span className="history-hint">Each opening of an issued copy is noted in the register.</span>
            </div>
          </div>

          {!data.intact ? (
            <div className="banner banner-bad history-refused" role="alert">
              <span className="tag">Not shown</span>
              <span>
                What the register keeps of this copy no longer matches what it recorded when the copy was issued, so it is
                not shown and cannot be printed. Tell the Registrar.
              </span>
            </div>
          ) : !readable ? (
            <div className="banner banner-bad history-refused" role="alert">
              <span className="tag">Not shown</span>
              <span>
                {data.formatVersion !== HISTORY_FORMAT
                  ? 'This copy was issued by an earlier version of the register, which laid copies out differently. It is kept unchanged. Ask the Registrar for a printed copy of it.'
                  : 'What the register keeps of this copy can no longer be laid out as a Case history, so it is not shown. Tell the Registrar.'}
              </span>
            </div>
          ) : (
            <HistoryView
              history={data.snapshot}
              reference={data.reference}
              generatedOn={data.issuedOn}
              generatedBy={data.issuedBy}
              ticked={data.options}
              issued={{
                copyNo: data.copyNo,
                purpose: data.purpose,
                recipient: data.recipient,
                fingerprint: data.contentSha256,
                replacesCopyNo: data.replacesCopyNo,
                replacementReason: data.replacementReason,
              }}
              question={
                data.question ? (
                  <p className="history-question">
                    <strong>The committee is asked:</strong> {data.question}
                  </p>
                ) : undefined
              }
            />
          )}
        </>
      )}
    </main>
  );
}
