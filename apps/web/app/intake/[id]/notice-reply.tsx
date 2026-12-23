'use client';

import { useState } from 'react';
import { BusyButton } from '@/app/components/busy-button';
import { PendingLink } from '@/app/components/pending-link';
import { useAction } from '@/app/components/use-action';
import type { NoticeCandidate, NoticeChoice } from '@/lib/api';
import { formatDate } from '@/lib/labels';
import { PUBLIC_API_URL } from '@/lib/public-api';

/**
 * A message that may be a dentist's reply to an ethics notice.
 *
 * Shown when the message quotes a notice's number or comes from the address a notice went
 * to - and, folded away, whenever there is any sent notice at all, for the reply that does
 * neither. It only offers: nothing is filed under a notice without the officer's press,
 * because a subject line and a From line can be written by anybody.
 *
 * Filing here files the message as that dentist's reply, puts its files on the notice, and
 * takes it out of the tray. It opens no reminder and closes none.
 */
export function NoticeReply({
  messageId,
  candidates,
  sent,
  setAside,
}: {
  messageId: string;
  candidates: NoticeCandidate[];
  /** Every notice a reply could be on, newest first. */
  sent: NoticeChoice[];
  /** The message is under "Set aside": said, so filing from there is not a surprise. */
  setAside: boolean;
}) {
  const action = useAction();
  const [doing, setDoing] = useState<string | null>(null);
  const [chosen, setChosen] = useState('');

  if (candidates.length === 0 && sent.length === 0) return null;

  function file(ethicsNoticeId: string) {
    setDoing(ethicsNoticeId);
    action.run(
      async () => {
        const res = await fetch(`${PUBLIC_API_URL}/v1/intake/${messageId}/file-notice`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ ethicsNoticeId }),
        });
        const payload = (await res.json().catch(() => ({}))) as { message?: string };
        if (!res.ok) throw new Error(payload.message ?? 'That did not go through.');
        return ethicsNoticeId;
      },
      // To the notice, where the reply now is and where "how it ended" is recorded. The
      // button stays down until that page is on screen.
      (id, router) => {
        router.push(`/ethics/${id}#afterwards`);
        router.refresh();
      },
    );
  }

  const others = sent.filter((s) => !candidates.some((c) => c.ethicsNoticeId === s.ethicsNoticeId));

  return (
    <section className={`panel${candidates.length > 0 ? ' panel-consequential' : ''}`} id="notice-reply">
      <div className="panel-head">
        <h2>{candidates.length > 0 ? 'A reply to an ethics notice?' : 'Ethics notices'}</h2>
      </div>
      <div className="panel-body">
        {candidates.length > 0 && (
          <ul className="plain">
            {candidates.map((c) => (
              <li key={c.ethicsNoticeId}>
                <PendingLink className="case-link" href={`/ethics/${c.ethicsNoticeId}`}>
                  {c.noticeNo}
                </PendingLink>
                <span className="meta">
                  {c.dentistName} &middot; sent {formatDate(c.sentOn)} &middot; {c.statusWords}
                </span>
                <span className="meta">{c.because}</span>
                <div className="action-row">
                  <BusyButton
                    type="button"
                    className="action"
                    disabled={action.pending}
                    busy={action.pending && doing === c.ethicsNoticeId}
                    busyLabel={'Filing\u2026'}
                    onClick={() => file(c.ethicsNoticeId)}
                  >
                    File as the reply to this notice
                  </BusyButton>
                </div>
              </li>
            ))}
          </ul>
        )}

        {candidates.length > 0 && (
          <p className="rti-hint">
            The message and its files go on the notice, and it leaves{' '}
            {setAside ? '\u201cSet aside\u201d' : 'the tray'}. Check it is from the dentist first: a
            subject line can be written by anybody.
          </p>
        )}

        {others.length > 0 && (
          <details className="eth-other-notice">
            <summary>
              {candidates.length > 0 ? 'It is a reply to a different notice' : 'This is a reply to an ethics notice'}
            </summary>
            <form
              className="rti-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (chosen) file(chosen);
              }}
            >
              <div>
                <label htmlFor="notice-reply-choice">Which notice</label>
                <select
                  id="notice-reply-choice"
                  value={chosen}
                  onChange={(e) => setChosen(e.target.value)}
                  disabled={action.pending}
                  required
                >
                  <option value="">Choose&hellip;</option>
                  {others.map((s) => (
                    <option key={s.ethicsNoticeId} value={s.ethicsNoticeId}>
                      {s.noticeNo} &middot; {s.dentistName} &middot; sent {formatDate(s.sentOn)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="action-row">
                <BusyButton
                  type="submit"
                  disabled={action.pending || !chosen}
                  busy={action.pending && doing === chosen}
                  busyLabel={'Filing\u2026'}
                >
                  File as the reply to this notice
                </BusyButton>
              </div>
            </form>
          </details>
        )}

        {action.error && <p className="rti-error">{action.error}</p>}
      </div>
    </section>
  );
}
