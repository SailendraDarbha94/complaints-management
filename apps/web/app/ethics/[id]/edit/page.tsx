import { notFound, redirect } from 'next/navigation';
import { fetchEthicsNotice, isNotFound, isUnauthorized, type EthicsNoticeFile } from '@/lib/api';
import { isUuid } from '@/lib/history-copy-request';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import { NoticeForm } from '../../notice-form';

export const dynamic = 'force-dynamic';

/**
 * Changing a notice that has not gone yet. Once it is sent the register keeps it as it
 * went, so a sent or cancelled notice is sent back to its own page, which says why.
 */
export default async function EditEthicsNoticePage({ params }: { params: Promise<{ id: string }> }) {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  if (!isUuid(id)) notFound();

  let file: EthicsNoticeFile;
  try {
    file = await fetchEthicsNotice(id);
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    if (isNotFound(err)) notFound();
    throw err;
  }
  const n = file.notice;
  if (n.sent_on || n.cancelled_at) redirect(`/ethics/${n.id}`);

  return (
    <main className="shell">
      <nav className="crumbs">
        <PendingLink href="/ethics">Ethics notices</PendingLink>
        <span aria-hidden="true">/</span>
        <PendingLink href={`/ethics/${n.id}`}>{n.notice_no}</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">Change the details</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>Change the details of {n.notice_no}</h1>
          <p className="case-summary">
            The wording of the notice follows these details, unless you have edited the
            wording by hand. The email address is changed on the notice&rsquo;s own page.
          </p>
        </div>
      </header>

      <NoticeForm options={file.options} notice={n} />
    </main>
  );
}
