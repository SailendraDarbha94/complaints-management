import { redirect } from 'next/navigation';
import { fetchEthicsRegister, isUnauthorized, type EthicsOptions } from '@/lib/api';
import { officerOnly } from '../../components/officer-only';
import { PendingLink } from '../../components/pending-link';
import { NoticeForm } from '../notice-form';

export const dynamic = 'force-dynamic';

/**
 * Entering a notice.
 *
 * Entered the day the violation is found, whether or not the dentist's email address is
 * known yet: the notice takes its number here and waits on the register for the address.
 */
export default async function NewEthicsNoticePage() {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;

  // The list a notice is ticked from comes with the register, so the two read one catalogue.
  let options: EthicsOptions;
  try {
    options = (await fetchEthicsRegister()).options;
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }

  return (
    <main className="shell">
      <nav className="crumbs">
        <PendingLink href="/ethics">Ethics notices</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">New</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>New ethics notice</h1>
          <p className="case-summary">
            Enter it now, even if you still have to find the dentist&rsquo;s email address. It
            takes its number here, and the wording is written for you from what you enter.
          </p>
        </div>
      </header>

      <NoticeForm options={options} />
    </main>
  );
}
