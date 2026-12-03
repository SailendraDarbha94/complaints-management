import { redirect } from 'next/navigation';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import { fetchCases, isUnauthorized, type CaseListRow } from '@/lib/api';
import { archivedCases, openCases } from '@/lib/case-split';
import { CaseTable } from './case-table';

export const dynamic = 'force-dynamic';

/**
 * The open cases, newest first.
 *
 * Distinct from the register at /register: that one is the formal book, laid out as it
 * would be printed or filed. This is the working list — what the officer scans to find a
 * case, so it is the open cases and the columns that help you recognise one. Closed cases
 * are on their own page, the Archive (/archive).
 */
export default async function CasesPage() {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;

  let data: { cases: CaseListRow[] };
  try {
    data = await fetchCases();
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }

  const open = openCases(data.cases);
  const closed = archivedCases(data.cases);

  return (
    <main className="shell">
      <nav className="crumbs">
        <PendingLink href="/today">Today</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">Cases</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>Cases</h1>
          <p className="case-summary">
            {open.length} open.{' '}
            <PendingLink href="/register">The formal register</PendingLink> has every column and exports
            to CSV. <PendingLink href="/rti">RTI applications</PendingLink> are kept in their own book.
            {/* The API leaves cancelled cases out of this list (deleted_at IS NULL), so
                nothing here filters them. This sentence is for the officer who has just
                cancelled one and comes looking: it has not vanished, it has moved. */}{' '}
            A case cancelled as opened in error is not listed here; the register keeps it,
            marked cancelled. Closed cases are in the{' '}
            <PendingLink href="/archive">Archive</PendingLink> ({closed.length}).
          </p>
        </div>
      </header>

      {open.length > 0 && <CaseTable title="Open" rows={open} />}

      {/* Every case is closed: without this the page would be a title and nothing else. */}
      {open.length === 0 && closed.length > 0 && (
        <div className="empty">
          <strong>No open cases.</strong>
          Closed cases are in the <PendingLink href="/archive">Archive</PendingLink>.
        </div>
      )}

      {data.cases.length === 0 && (
        <div className="empty">
          <strong>No cases yet.</strong>
          Complaints entered into the register will appear here.
        </div>
      )}
    </main>
  );
}
