'use client';

import { useState } from 'react';
import {
  ISSUED_COPY_PURPOSE_WORDS,
  formatDay,
  sameRecipient,
  type CommitteeMemberChoice,
  type HistoryCopy,
  type IssuedCopyPurpose,
  type IssuedCopySummary,
} from '@ksdc/contracts';
import { BusyButton } from '@/app/components/busy-button';
import { PendingLink } from '@/app/components/pending-link';
import { useAction } from '@/app/components/use-action';
import { useCommitteeQuestionText } from './controls';

/**
 * "Issue a numbered copy", on the Case history page (step 4; decisions 4 and 5).
 *
 * Anything that leaves the officer's desk goes as a numbered copy: the register keeps it
 * exactly as issued, with who it went to and why, so it can be printed again word for
 * word. The copy issued is the one on the page below - office or committee, with the
 * complaint and letters if ticked, and the question typed above - so what the officer has
 * read is what goes out. The form sends the page's reference with the issue, and the
 * register refuses it if anything the copy prints has been recorded on the case since the
 * page was drawn: the officer reloads and reads the copy again.
 *
 * For the committee, the officer ticks the members and each gets a numbered copy with
 * their own name on it. Only current members with an active account are listed; a member
 * without one is issued an ordinary copy with their name typed.
 *
 * For someone outside the Council the committee copy is the default (plan section 2.2):
 * the office copy goes outside only when the officer ticks a box saying it should, phone
 * numbers, addresses and remarks and all.
 *
 * Issuing does not refresh the page: the Case history page logs a generation each time it
 * is drawn, and the officer asked for none. The list of copies is read again instead, from
 * a route that logs nothing.
 *
 * The rules (who, why, what a replacement needs) are the service's, refused in its own
 * words; this form only keeps the officer from sending what it knows will be refused.
 */

const REASON_MAX = 1000;

interface Issued {
  id: string;
  copyNo: string;
  recipient: string;
}

/** The copies issued of the case, read again after an issue. Logs nothing. */
async function listCopies(url: string): Promise<IssuedCopySummary[] | null> {
  const res = await fetch(url, { credentials: 'include' }).catch(() => null);
  if (!res?.ok) return null;
  const payload = (await res.json().catch(() => null)) as { copies?: IssuedCopySummary[] } | null;
  return payload?.copies ?? null;
}

/** POST some JSON; throw the API's own message, which is written for the officer. */
async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(payload.message ?? 'The copy was not issued. Try again.');
  return payload as T;
}

const PURPOSE_HINTS: Record<IssuedCopyPurpose, string> = {
  office_record: 'Kept in the case file, for example when the case closes.',
  committee: 'One numbered copy for each member, with their name on it.',
  outside: 'An expert, another authority, or anyone else outside the Council.',
};

export function IssueCopy({
  caseId,
  apiUrl,
  copy,
  complaint,
  letters,
  members,
  copies,
  drawnAt,
}: {
  caseId: string;
  apiUrl: string;
  /** The reference (R-<n>) of the copy drawn on the page, which the officer has read. */
  drawnAt: number;
  /** The copy shown on the page, which is the copy issued. */
  copy: HistoryCopy;
  complaint: boolean;
  letters: boolean;
  members: CommitteeMemberChoice[];
  /** Copies already issued, any of which this one may replace. */
  copies: IssuedCopySummary[];
}) {
  const question = useCommitteeQuestionText();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState<IssuedCopyPurpose>(copy === 'committee' ? 'committee' : 'office_record');
  const [recipient, setRecipient] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const [replaces, setReplaces] = useState('');
  const [reason, setReason] = useState('');
  const [officeOutside, setOfficeOutside] = useState(false);
  const [issued, setIssued] = useState<Issued[]>([]);
  // The copies as last read: from the page at first, then after each issue.
  const [known, setKnown] = useState<IssuedCopySummary[]>(copies);

  const committeeCopy = copy === 'committee';
  const forMembers = purpose === 'committee' && committeeCopy && ticked.length > 0;
  const outsideOffice = purpose === 'outside' && copy === 'office';
  const memberId = forMembers && ticked.length === 1 ? ticked[0]! : null;
  const current = (userId: string) => members.some((m) => m.userId === userId);
  // What this copy may replace (the service's rules, offered rather than refused): never a
  // committee copy with the office copy; only a copy issued for the same purpose; an office
  // copy only with one that adds neither the complaint nor the letters; a current member's
  // own copy only with a copy to them. A former member's copy (their term has ended) is
  // offered when no one is ticked, and goes to them again; a copy to a typed name is
  // offered when no one is ticked, and the name must be typed as before (said below).
  const replaceable = known.filter(
    (c) =>
      !c.replacedByCopyNo &&
      !(c.copy === 'committee' && !committeeCopy) &&
      c.purpose === purpose &&
      !(c.copy === 'office' && !committeeCopy && ((complaint && !c.complaint) || (letters && !c.letters))) &&
      (c.recipientUserId === null
        ? !forMembers
        : current(c.recipientUserId)
          ? c.recipientUserId === memberId
          : ticked.length === 0),
  );
  const replacing = replaceable.some((c) => c.id === replaces) ? replaces : '';
  const replaced = known.find((c) => c.id === replacing) ?? null;
  // A former member's copy is replaced by a copy to the same member, by their account.
  const formerMember =
    replaced?.recipientUserId && !current(replaced.recipientUserId) ? replaced.recipientUserId : null;
  const tooLong = reason.length > REASON_MAX;

  // Said before the button is pressed, rather than refused after.
  let blocked: string | null = null;
  if (purpose === 'committee' && !committeeCopy) {
    blocked = 'Members are given the committee copy. Choose "Committee copy" at the top of the page first.';
  } else if (outsideOffice && !officeOutside) {
    blocked =
      'For someone outside the Council, choose "Committee copy" at the top of the page first, or tick the box above to send the office copy.';
  } else if (!forMembers && !formerMember && !recipient.trim()) {
    blocked = purpose === 'committee' ? 'Tick the members, or type the name of a member who has no account.' : 'Say who this copy is for.';
  } else if (replaced && replaced.recipientUserId === null && !sameRecipient(replaced.recipient, recipient)) {
    blocked = `Copy ${replaced.copyNo} was issued to ${replaced.recipient}, so its replacement goes to ${replaced.recipient} too: type the name as before. A copy for someone else is issued as a new copy, not as a replacement.`;
  } else if (replacing && ticked.length > 1) {
    blocked = 'A replacement is issued one copy at a time. Tick one member only.';
  } else if (replacing && !reason.trim()) {
    blocked = 'Say why this copy replaces the earlier one.';
  } else if (tooLong) {
    blocked = `The reason is ${reason.length.toLocaleString('en-IN')} characters; ${REASON_MAX.toLocaleString('en-IN')} at most.`;
  }

  function toggle(userId: string, on: boolean) {
    setTicked((t) => (on ? [...t, userId] : t.filter((x) => x !== userId)));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked) return;
    const body: Record<string, unknown> = {
      copy,
      purpose,
      question: committeeCopy && question ? question : null,
      complaint: copy === 'office' && complaint,
      letters: copy === 'office' && letters,
      replacesCopyId: replacing || null,
      replacementReason: replacing ? reason.trim() : null,
      outsideOfficeCopyConfirmed: outsideOffice && officeOutside,
      drawnAt,
    };
    if (formerMember) body.recipientUserId = formerMember;
    else if (memberId) body.recipientUserId = memberId;
    else if (forMembers) body.memberIds = ticked;
    else body.recipient = recipient.trim();

    const url = `${apiUrl}/v1/cases/${caseId}/history/copies`;
    action.run(
      async () => {
        const result = await post<{ copies: Issued[] }>(url, body);
        return { issuedNow: result.copies, listed: await listCopies(url) };
      },
      ({ issuedNow, listed }) => {
        setIssued(issuedNow);
        if (listed) setKnown(listed);
        setTicked([]);
        setRecipient('');
        setReplaces('');
        setReason('');
        setOfficeOutside(false);
        // No page refresh: drawing the Case history again would log a generation nobody
        // asked for. The case page's "Issued copies" is read afresh when it is next opened.
      },
    );
  }

  const count = forMembers ? ticked.length : 1;

  return (
    <section className="history-controls history-issue" aria-label="Issue a numbered copy">
      <div className="history-issue-head">
        <h2>Issue a numbered copy</h2>
        <p className="history-hint">
          Anything that leaves your desk goes as a numbered copy. The register keeps it exactly as it is issued, with who it
          went to and why, so it can be printed again word for word.
        </p>
      </div>

      {issued.length > 0 && (
        <div className="history-issued-now" role="status">
          <p>
            <strong>{issued.length === 1 ? 'Copy issued.' : `${issued.length} copies issued.`}</strong> Open each to print it.
          </p>
          <ul className="history-list">
            {issued.map((c) => (
              <li key={c.id}>
                {/* prefetch off: opening a copy is logged, as every opening is. */}
                <PendingLink prefetch={false} href={`/cases/${caseId}/history/copies/${c.id}`}>
                  {c.copyNo}
                </PendingLink>{' '}
                for {c.recipient}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!open ? (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            action.setError(null);
            setOpen(true);
          }}
        >
          Issue a numbered copy of the {committeeCopy ? 'committee' : 'office'} copy below&hellip;
        </button>
      ) : (
        <form className="history-issue-form" onSubmit={submit}>
          <p className="history-issue-what">
            <strong>{committeeCopy ? 'The committee copy' : 'The office copy'}</strong> shown below
            {committeeCopy && question && ', with the question to the committee'}
            {copy === 'office' && complaint && ', with the complaint in full'}
            {copy === 'office' && letters && ', with the letters in full'}.
            {copy === 'office' && ' It has every phone number, address and your remarks.'}
          </p>

          <fieldset className="history-choice">
            <legend>Why it is issued</legend>
            {(Object.keys(ISSUED_COPY_PURPOSE_WORDS) as IssuedCopyPurpose[]).map((p) => (
              <label key={p}>
                <input type="radio" name="purpose" checked={purpose === p} disabled={action.pending} onChange={() => setPurpose(p)} />
                {ISSUED_COPY_PURPOSE_WORDS[p]}
                <span className="history-hint">{PURPOSE_HINTS[p]}</span>
              </label>
            ))}
          </fieldset>

          {purpose === 'committee' && committeeCopy && (
            <fieldset className="history-choice history-members">
              <legend>Members of the committee</legend>
              {members.length === 0 ? (
                <span className="history-hint">No current member of the committee has an account. Type the member&apos;s name below.</span>
              ) : (
                members.map((m) => (
                  <label key={m.userId}>
                    <input
                      type="checkbox"
                      checked={ticked.includes(m.userId)}
                      disabled={action.pending}
                      onChange={(e) => toggle(m.userId, e.target.checked)}
                    />
                    {m.name}
                  </label>
                ))
              )}
              {members.length > 0 && (
                <span className="history-hint">Each member ticked gets a copy of their own, with its own number and their name on it.</span>
              )}
            </fieldset>
          )}

          {!forMembers && !formerMember && (
            <label className="history-question-box">
              {purpose === 'committee' ? 'Or a member who has no account' : 'Who it is for'}
              <input
                type="text"
                value={recipient}
                maxLength={200}
                disabled={action.pending}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={
                  purpose === 'office_record'
                    ? 'For example: the case file'
                    : purpose === 'outside'
                      ? 'For example: Dr. S. Kumar, expert, Government Dental College'
                      : 'For example: Dr. R. Iyer'
                }
              />
            </label>
          )}

          {outsideOffice && (
            <label className="history-caution">
              <input
                type="checkbox"
                checked={officeOutside}
                disabled={action.pending}
                onChange={(e) => setOfficeOutside(e.target.checked)}
              />
              <span>Send the office copy, with phone numbers, addresses and my remarks, to someone outside the Council</span>
              <span className="history-hint">
                For someone outside the Council the committee copy is the one to send: choose &quot;Committee copy&quot; at the
                top of the page.
              </span>
            </label>
          )}

          {replaceable.length > 0 && (
            <label className="history-question-box">
              Does it replace a copy issued earlier?
              <select
                value={replacing}
                disabled={action.pending}
                onChange={(e) => {
                  setReplaces(e.target.value);
                  // A copy to a typed name is replaced by a copy to the same name: start from it.
                  const chosen = known.find((c) => c.id === e.target.value);
                  if (chosen && chosen.recipientUserId === null && !recipient.trim()) setRecipient(chosen.recipient);
                }}
              >
                <option value="">No</option>
                {replaceable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.copyNo}, for {c.recipient}, issued {formatDay(c.issuedOn)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {formerMember && replaced && (
            <p className="history-hint">
              Issued to {replaced.recipient} again, as copy {replaced.copyNo} was. They are no longer a current member of the
              committee with an account, so they are not in the list above.
            </p>
          )}
          {replacing && (
            <label className="history-question-box">
              Why it replaces that copy (kept with both copies)
              <textarea
                value={reason}
                rows={2}
                disabled={action.pending}
                onChange={(e) => setReason(e.target.value)}
                placeholder="For example: the first copy had the wrong question to the committee."
              />
              <span className={tooLong ? 'form-error' : 'history-hint'}>
                {reason.length.toLocaleString('en-IN')} of {REASON_MAX.toLocaleString('en-IN')} characters
              </span>
            </label>
          )}

          {blocked && <p className="history-hint">{blocked}</p>}
          {action.error && <p className="form-error">{action.error}</p>}

          <div className="action-buttons">
            <BusyButton type="submit" className="action" busy={action.pending} busyLabel="Issuing..." disabled={Boolean(blocked)}>
              {count === 1 ? 'Issue a numbered copy' : `Issue ${count} numbered copies`}
            </BusyButton>
            <button type="button" className="link-button" disabled={action.pending} onClick={() => setOpen(false)}>
              Not now
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
