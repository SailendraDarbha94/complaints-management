import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/history-copy-request';
import { LETTER_STEP, isEthicsNoticeLetter, letterCanBeRecorded, type CorrespondenceKind } from '@ksdc/contracts';
import { officerOnly } from '@/app/components/officer-only';
import { PendingLink } from '@/app/components/pending-link';
import { PUBLIC_API_URL, fetchCase, fetchTemplates, isUnauthorized } from '@/lib/api';
import { CANCELLED_LABEL, LETTER_LABEL, label } from '@/lib/labels';
import { Composer } from './composer';

export const dynamic = 'force-dynamic';

/**
 * Drafting a letter.
 *
 * Phase 1 sends nothing. The officer copies the draft into council webmail and comes back
 * to confirm it went — and that confirmation is the click that starts the five-to-seven
 * day clock, so it is the most consequential button on the screen.
 */
export default async function ComposePage({ params }: { params: Promise<{ id: string }> }) {
  const gate = await officerOnly();
  if (gate.notice) return gate.notice;
  const { id } = await params;
  // A cut-short or mistyped link: "not found", not the database refusing the id.
  if (!isUuid(id)) notFound();

  let data, templates;
  try {
    [data, templates] = await Promise.all([fetchCase(id), fetchTemplates()]);
  } catch (err) {
    if (isUnauthorized(err)) redirect('/signin');
    throw err;
  }
  if (!data.case) notFound();

  const c = data.case;

  // Only letters that make sense for this case. Offering a hearing summons before Phase 4
  // exists is an invitation to send something the register cannot then explain. And never
  // an ethics notice: that is not a letter on a case - it is written under Ethics notices -
  // though the database may still hold a template for one from before that register existed.
  const relevant = templates.templates.filter((t) => {
    if (t.kind === 'inbound' || t.kind === 'other') return false;
    if (isEthicsNoticeLetter(t.kind)) return false;
    if (t.kind.startsWith('summons_') || t.kind === 'member_intimation') return false;
    if (t.kind.startsWith('order_') || t.kind === 'expert_report_share') return false;
    if (t.kind === 'rti_reply_cover' || t.kind === 'reply_to_referring_authority') return false;
    return true;
  });

  // Of those, only letters whose step the case can record now. A notice to the dentist on a
  // case still at "Received" was offered, drafted and sent - and then "I have sent this"
  // was refused, because the case could not take that step yet, and the letter stayed a
  // draft. The ones held back are named below the composer, with what to do first.
  const available: ReadonlySet<string> = new Set(data.availableEvents.map((e) => e.event));
  const offered = relevant.filter((t) => letterCanBeRecorded(t.kind as CorrespondenceKind, available));
  const heldBack = relevant.filter((t) => !letterCanBeRecorded(t.kind as CorrespondenceKind, available));
  const heldBackNotice = heldBack.some((t) => LETTER_STEP[t.kind as CorrespondenceKind] === 'ISSUE_RESPONDENT_NOTICE');
  const firstStep =
    heldBackNotice && c.state === 'intake_received'
      ? ' To write to the dentist, press \u201cMark documents complete\u201d on the case first, if the papers are complete.'
      : heldBackNotice && c.state === 'awaiting_complainant_documents'
        ? ' To write to the dentist, press \u201cDocuments received\u201d on the case first, once they are in.'
        : '';

  return (
    <main className="shell">
      <nav className="crumbs">
        {/* As on the case page: a closed case is listed in the Archive, not on Cases. */}
        {!c.deleted_at && c.state === 'closed' ? (
          <PendingLink href="/archive">Archive</PendingLink>
        ) : (
          <PendingLink href="/cases">Cases</PendingLink>
        )}
        <span aria-hidden="true">/</span>
        <PendingLink href={`/cases/${c.id}`}>{c.case_number}</PendingLink>
        <span aria-hidden="true">/</span>
        <span className="here">Draft a letter</span>
      </nav>

      <header className="case-head">
        <div>
          <h1>Draft a letter</h1>
          <p className="case-summary">
            {c.case_number} — {c.summary}
          </p>
        </div>
      </header>

      {c.deleted_at ? (
        // The case page hides "Draft a letter" on a cancelled case, but this page is still
        // one bookmark or back-button away. The API refuses the draft; saying so here first
        // spares the officer writing a letter only to be told no at the end.
        <div className="banner banner-void">
          <span className="tag">{CANCELLED_LABEL}</span>
          <span>
            This case was cancelled as opened in error, so no letter can be drafted on it. If
            it is needed after all, restore it from{' '}
            <PendingLink href={`/cases/${c.id}`}>the case</PendingLink> first.
          </span>
        </div>
      ) : (
        <>
        <Composer
          caseId={c.id}
          apiUrl={PUBLIC_API_URL}
          templates={offered.map((t) => ({
            kind: t.kind,
            name: label(LETTER_LABEL, t.kind),
            requiresRegistrarSignature: t.requires_registrar_signature,
          }))}
          respondents={data.respondents
            .filter((r) => !r.dropped_at)
            .map((r) => ({ id: r.id, name: r.full_name, noticeCount: r.notice_count }))}
        />
        {heldBack.length > 0 && (
          <p className="form-note">
            Not offered yet, because this case is not at their step:{' '}
            {heldBack.map((t) => label(LETTER_LABEL, t.kind)).join(', ')}.{firstStep}
          </p>
        )}
        </>
      )}
    </main>
  );
}
