import type { Metadata } from 'next';
import { isUuid } from '@/lib/history-copy-request';
import { redirect, notFound } from 'next/navigation';
import { cache } from 'react';
import type { HistoryCopy } from '@ksdc/contracts';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import {
  ApiError,
  PUBLIC_API_URL,
  fetchCaseHistory,
  fetchHistoryCopies,
  isUnauthorized,
  type HistoryCopiesResponse,
  type HistoryResponse,
} from '@/lib/api';
import { CommitteeQuestion, HistoryWorkbench } from './controls';
import { HistoryView } from './history-view';
import { IssueCopy } from './issue-copy';
import './history.css';

export const dynamic = 'force-dynamic';

type Search = { copy?: string; complaint?: string; letters?: string };

/** What the address asks for. Anything unrecognised is the office copy with nothing ticked. */
function requestOf(search: Search): { copy: HistoryCopy; complaint: boolean; letters: boolean } {
  const copy: HistoryCopy = search.copy === 'committee' ? 'committee' : 'office';
  return {
    copy,
    complaint: copy === 'office' && search.complaint === '1',
    letters: copy === 'office' && search.letters === '1',
  };
}

/**
 * One load per request. The page's title (the case number, which the browser prints at the
 * top of every page) and the page itself need the same history, and every fetch of it is a
 * logged generation with its own reference - so they share one, through React's cache,
 * rather than logging two copies for one page.
 */
const load = cache(
  async (id: string, copy: HistoryCopy, complaint: boolean, letters: boolean): Promise<HistoryResponse | ApiError> => {
    try {
      return await fetchCaseHistory(id, { copy, complaint, letters });
    } catch (err) {
      if (err instanceof ApiError) return err;
      throw err;
    }
  },
);

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}): Promise<Metadata> {
  const gate = await officerOnly();
  if (gate.notice) return {};
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();
  const r = requestOf(await searchParams);
  const data = await load(id, r.copy, r.complaint, r.letters);
  return { title: data instanceof ApiError ? 'Case history' : data.history.header.caseNumber };
}

/**
 * The Case history: one page telling the story of the case, to read, print or save as PDF.
 *
 * The office copy is the officer's own; the committee copy is what members are given, on
 * paper, by the officer - they never see this page (ADR-0003). Printing is the browser's
 * own (decision 2): history.css lays it out for A4.
 */
export default async function CaseHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  // Before anything is asked for: the office copy has every phone number and address.
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();
  const r = requestOf(await searchParams);

  const data = await load(id, r.copy, r.complaint, r.letters);
  if (data instanceof ApiError && isUnauthorized(data)) redirect('/signin');
  if (data instanceof ApiError && data.status >= 500) throw data;
  // For "Issue a numbered copy": the members to tick, and the copies one may replace. Only
  // when the copy itself was made: a refused copy cannot be issued either.
  const issued: HistoryCopiesResponse | null = data instanceof ApiError ? null : await fetchHistoryCopies(id);

  // The copy drawn below, which the officer reads: an issue from this page names it, and is
  // refused if the case has changed since.
  const drawnAt = data instanceof ApiError ? null : data.reference;
  const caseNumber = data instanceof ApiError ? null : data.history.header.caseNumber;
  const cancelled = data instanceof ApiError ? false : data.history.header.cancelled;

  return (
    <main className="shell shell-wide history">
      {/* Noto Sans Kannada for a Kannada name or complaint, on these pages only; the
          browser fetches it only if the page has Kannada text. React puts it in <head>. */}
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
        <span className="here">Case history</span>
      </nav>

      <HistoryWorkbench
        caseId={id}
        copy={r.copy}
        complaint={r.complaint}
        letters={r.letters}
        cancelled={cancelled}
        issue={
          issued &&
          drawnAt !== null && (
            // Starts afresh when the copy is switched: a committee copy's purpose is the committee.
            <IssueCopy
              key={r.copy}
              caseId={id}
              apiUrl={PUBLIC_API_URL}
              copy={r.copy}
              complaint={r.complaint}
              letters={r.letters}
              members={issued.members}
              copies={issued.copies}
              drawnAt={drawnAt}
            />
          )
        }
      >
        {data instanceof ApiError ? (
          // A refusal in the register's own words: a committee copy of a cancelled case,
          // or a case that is not in the register.
          <div className="banner banner-bad history-refused" role="alert">
            <span className="tag">Not printed</span>
            <span>
              {data.message}{' '}
              {r.copy === 'committee' && (
                <PendingLink prefetch={false} href={`/cases/${id}/history?copy=office`}>
                  Open the office copy
                </PendingLink>
              )}
            </span>
          </div>
        ) : (
          <HistoryView
            history={data.history}
            reference={data.reference}
            generatedOn={data.generatedOn}
            generatedBy={data.generatedBy}
            ticked={{ complaint: r.complaint, letters: r.letters }}
            question={data.history.copy === 'committee' ? <CommitteeQuestion /> : undefined}
          />
        )}
      </HistoryWorkbench>
    </main>
  );
}
