import { redirect } from 'next/navigation';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import { fetchCases, isUnauthorized, type CaseListRow } from '@/lib/api';
import { archivedCases } from '@/lib/case-split';
import { CaseTable } from '../cases/case-table';

export const dynamic = 'force-dynamic';

/**
 * The Archive: every closed case, most recently closed first.
 *
 * Closed cases used to sit under the open ones on Cases; they have their own page so that
 * Cases is the list of what is still being worked. It reads the same list Cases does
 * (GET /v1/cases, which leaves cancelled cases out), so a case is on one page or the other.
 */
export default async function ArchivePage() {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;

  let data: { cases: CaseListRow[] };
  try {
    data = await fetchCases();
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }

  const closed = archivedCases(data.cases);

  return (
    <main className="shell">
      <nav className="crumbs">
        <PendingLink href="/today">Today</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">Archive</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>Archive</h1>
          <p className="case-summary">
            {closed.length} closed {closed.length === 1 ? 'case' : 'cases'}, most recently closed
            first. A case cancelled as opened in error is not listed here; the register keeps it,
            marked cancelled.
          </p>
        </div>
      </header>

      {closed.length > 0 ? (
        <CaseTable title="Closed" rows={closed} archive />
      ) : (
        <div className="empty">
          <strong>No closed cases yet.</strong>
          A case appears here once it is closed.
        </div>
      )}
    </main>
  );
}
