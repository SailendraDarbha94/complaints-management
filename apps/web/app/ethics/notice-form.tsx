'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ETHICS_EMAIL_SOURCES,
  ETHICS_MEDIA,
  ETHICS_OTHER_VIOLATION,
  ETHICS_SOURCES,
  type EthicsEmailSource,
  type EthicsMedium,
  type EthicsSource,
} from '@ksdc/contracts';
import type { EthicsNotice, EthicsOptions, KnownDentist } from '@/lib/api';
import { clauseList } from '@/lib/ethics-view';
import {
  ETHICS_EMAIL_SOURCE_LABEL,
  ETHICS_MEDIUM_LABEL,
  ETHICS_SOURCE_LABEL,
} from '@/lib/labels';
import { PUBLIC_API_URL } from '@/lib/public-api';
import { todayInIndia } from '@/lib/today';
import { BusyButton } from '../components/busy-button';
import { PendingLink } from '../components/pending-link';
import { useAction } from '../components/use-action';

/**
 * Entering a notice, and changing one that has not gone yet: the same form.
 *
 * It asks for things in the order the officer knows them. Who the dentist is comes first,
 * and as soon as three letters of a name or a registration number are typed the register
 * says what it already holds - because the commonest way to find a dentist's address is
 * that the Council wrote to them last year. Then how the Council came to know, what was
 * found, and what the notice asks.
 *
 * The email address is optional here, on purpose. A notice is entered the day the
 * violation is found; the address may take a week. It waits on the register until then.
 */

/** How long to wait after the last keystroke before asking the register. */
const LOOKUP_PAUSE_MS = 400;

async function send(method: 'POST' | 'PUT', path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${PUBLIC_API_URL}/v1/ethics${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(payload.message ?? 'That did not go through.');
  return payload as Record<string, unknown>;
}

const FROM_WORDS: Record<KnownDentist['from'], string> = {
  notice: 'Earlier notice',
  register: 'Register of dentists',
  case: 'Complaint case',
};

export function NoticeForm({
  options,
  notice,
}: {
  options: EthicsOptions;
  /** The notice being changed. Absent when a new one is being entered. */
  notice?: EthicsNotice;
}) {
  const action = useAction();
  const editing = Boolean(notice);

  const [dentistName, setDentistName] = useState(notice?.dentist_name ?? '');
  const [registrationNo, setRegistrationNo] = useState(notice?.registration_no ?? '');
  const [clinicName, setClinicName] = useState(notice?.clinic_name ?? '');
  const [place, setPlace] = useState(notice?.place ?? '');
  const [address, setAddress] = useState((notice?.address_lines ?? []).join('\n'));
  const [mobile, setMobile] = useState(notice?.mobile ?? '');
  const [email, setEmail] = useState('');
  const [emailSource, setEmailSource] = useState<EthicsEmailSource | ''>('');
  const [emailSourceNote, setEmailSourceNote] = useState('');

  const [foundOn, setFoundOn] = useState(notice?.found_on ?? todayInIndia);
  const [source, setSource] = useState<EthicsSource>(notice?.source ?? 'council_noticed');
  const [sourceNote, setSourceNote] = useState(notice?.source_note ?? '');

  const other = notice?.violations.find((v) => v.code === ETHICS_OTHER_VIOLATION);
  const [ticked, setTicked] = useState<Set<string>>(
    () => new Set((notice?.violations ?? []).map((v) => v.code).filter((c) => c !== ETHICS_OTHER_VIOLATION)),
  );
  const [otherOn, setOtherOn] = useState(Boolean(other));
  const [otherLabel, setOtherLabel] = useState(other?.label ?? '');
  const [otherClauses, setOtherClauses] = useState((other?.clauses ?? []).join(', '));

  const [medium, setMedium] = useState<EthicsMedium | ''>(notice?.medium ?? '');
  const [link, setLink] = useState(notice?.link ?? '');
  const [whatWasFound, setWhatWasFound] = useState(notice?.what_was_found ?? '');
  const [asksToStop, setAsksToStop] = useState(notice?.asks_to_stop ?? true);
  const [asksForExplanation, setAsksForExplanation] = useState(notice?.asks_for_explanation ?? false);
  const [replyDays, setReplyDays] = useState(String(notice?.reply_days ?? options.replyDays));

  // ── What the register already knows ────────────────────────────────────────
  const [lookupText, setLookupText] = useState('');
  const [known, setKnown] = useState<KnownDentist[]>([]);
  const asked = useRef(0);

  useEffect(() => {
    const q = lookupText.trim();
    if (q.length < 3) {
      setKnown([]);
      return;
    }
    const mine = ++asked.current;
    const timer = setTimeout(() => {
      send('POST', '/lookup', { q })
        .then((out) => {
          // Only the answer to the latest question is shown.
          if (mine === asked.current) setKnown((out.known as KnownDentist[]) ?? []);
        })
        // A failed lookup is not worth an error on a form: the officer just types on.
        .catch(() => undefined);
    }, LOOKUP_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [lookupText]);

  function fillFrom(k: KnownDentist) {
    setDentistName(k.name);
    if (k.registrationNo) setRegistrationNo(k.registrationNo);
    if (k.clinicName) setClinicName(k.clinicName);
    if (k.place) setPlace(k.place);
    if (k.addressLines.length > 0) setAddress(k.addressLines.join('\n'));
    if (k.mobile) setMobile(k.mobile);
    if (k.email && !editing) {
      setEmail(k.email);
      setEmailSource(k.from === 'register' ? 'registration_records' : 'earlier_record');
      setEmailSourceNote(k.ref ? `From ${k.ref}` : '');
    }
    // Asked and answered: the suggestions go, and typing the same name again brings them back.
    asked.current++;
    setKnown([]);
  }

  function toggle(code: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  const anyViolation = ticked.size > 0 || (otherOn && otherLabel.trim().length >= 3);
  const complete =
    dentistName.trim() !== '' &&
    whatWasFound.trim() !== '' &&
    anyViolation &&
    (asksToStop || asksForExplanation) &&
    (email.trim() === '' || emailSource !== '');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const violations: Array<{ code: string; label?: string; clauses?: string[] }> = options.violations
      .filter((v) => ticked.has(v.code))
      .map((v) => ({ code: v.code }));
    if (otherOn) {
      violations.push({
        code: ETHICS_OTHER_VIOLATION,
        label: otherLabel,
        clauses: otherClauses.split(',').map((c) => c.trim()).filter(Boolean),
      });
    }
    const details = {
      foundOn,
      source,
      sourceNote: sourceNote || null,
      dentistName,
      registrationNo: registrationNo || null,
      clinicName: clinicName || null,
      place: place || null,
      addressLines: address.split('\n').map((l) => l.trim()).filter(Boolean),
      mobile: mobile || null,
      violations,
      whatWasFound,
      medium: medium || null,
      link: link || null,
      asksToStop,
      asksForExplanation,
      replyDays: Number(replyDays) || options.replyDays,
    };
    action.run(
      async () => {
        if (notice) {
          await send('PUT', `/${notice.id}`, details);
          return notice.id;
        }
        const out = await send('POST', '', {
          ...details,
          email: email || null,
          emailSource: email ? emailSource || null : null,
          emailSourceNote: email ? emailSourceNote || null : null,
        });
        return out.ethicsNoticeId as string;
      },
      // Straight to the notice's own page, where the next step is. The button stays down
      // until that page is on screen: a second press would be a second notice.
      (id, router) => {
        router.push(`/ethics/${id}`);
        router.refresh();
      },
    );
  }

  return (
    <form className="panel" onSubmit={submit}>
      <div className="panel-body">
        <div className="rti-form">
          <h2 className="eth-step">The dentist</h2>
          <div className="two">
            <div>
              <label htmlFor="dentistName">Name, as the notice should address them</label>
              <input
                id="dentistName"
                type="text"
                value={dentistName}
                onChange={(e) => {
                  setDentistName(e.target.value);
                  setLookupText(e.target.value);
                }}
                placeholder="Dr. ..."
                autoComplete="off"
                required
              />
            </div>
            <div>
              <label htmlFor="registrationNo">Registration number, if known</label>
              <input
                id="registrationNo"
                type="text"
                value={registrationNo}
                onChange={(e) => {
                  setRegistrationNo(e.target.value);
                  setLookupText(e.target.value);
                }}
                autoComplete="off"
              />
            </div>
          </div>

          {/* Announced when it appears: it arrives while the officer is typing elsewhere. */}
          <div role="status">
            {known.length > 0 && (
              <div className="eth-known">
                <p className="eth-known-head">Already in the register</p>
                <ul className="plain">
                  {known.map((k, i) => (
                    <li key={`${k.from}-${k.ref ?? k.registrationNo ?? k.name}-${i}`}>
                      <div className="eth-known-row">
                        <div>
                          <strong>{k.name}</strong>
                          <span className="meta">
                            {[
                              k.registrationNo ? `Reg. ${k.registrationNo}` : null,
                              k.clinicName,
                              k.place,
                              k.email ?? 'no email address on file',
                            ]
                              .filter(Boolean)
                              .join(' \u00b7 ')}
                          </span>
                          <span className="meta">
                            {FROM_WORDS[k.from]}
                            {k.ref ? ` ${k.ref}` : ''}
                          </span>
                        </div>
                        <button type="button" className="action" onClick={() => fillFrom(k)}>
                          Use these details
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="two">
            <div>
              <label htmlFor="clinicName">Clinic</label>
              <input id="clinicName" type="text" value={clinicName} onChange={(e) => setClinicName(e.target.value)} />
            </div>
            <div>
              <label htmlFor="place">Town or city</label>
              <input id="place" type="text" value={place} onChange={(e) => setPlace(e.target.value)} />
            </div>
          </div>

          <div className="two">
            <div>
              <label htmlFor="address">Address, one line per line, if known</label>
              <textarea
                id="address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                style={{ minHeight: 84 }}
              />
            </div>
            <div>
              <label htmlFor="mobile">Phone, if known</label>
              <input id="mobile" type="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} />
            </div>
          </div>

          {!editing && (
            <>
              <div className="two">
                <div>
                  <label htmlFor="email">Email address, if you already have it</label>
                  <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  <p className="rti-hint">
                    Leave it empty if you still have to find it. The notice waits on the
                    register until you do.
                  </p>
                </div>
                {email.trim() !== '' && (
                  <div>
                    <label htmlFor="emailSource">Where the address was found</label>
                    <select
                      id="emailSource"
                      value={emailSource}
                      onChange={(e) => setEmailSource(e.target.value as EthicsEmailSource | '')}
                      required
                    >
                      <option value="">Choose&hellip;</option>
                      {ETHICS_EMAIL_SOURCES.map((s) => (
                        <option key={s} value={s}>
                          {ETHICS_EMAIL_SOURCE_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              {email.trim() !== '' && (
                <div>
                  <label htmlFor="emailSourceNote">Anything more about where it was found</label>
                  <input
                    id="emailSourceNote"
                    type="text"
                    value={emailSourceNote}
                    onChange={(e) => setEmailSourceNote(e.target.value)}
                  />
                </div>
              )}
            </>
          )}

          <h2 className="eth-step">How the Council came to know</h2>
          <div className="two">
            <div>
              <label htmlFor="source">How</label>
              <select id="source" value={source} onChange={(e) => setSource(e.target.value as EthicsSource)}>
                {ETHICS_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {ETHICS_SOURCE_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="foundOn">On</label>
              <input
                id="foundOn"
                type="date"
                value={foundOn}
                max={todayInIndia()}
                onChange={(e) => setFoundOn(e.target.value)}
                required
              />
            </div>
          </div>
          <div>
            <label htmlFor="sourceNote">Who told the Council, if anyone</label>
            <input id="sourceNote" type="text" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} />
            <p className="rti-hint">
              Kept in the register only. It is never printed on the notice, so the dentist is
              not told who reported them.
            </p>
          </div>

          <h2 className="eth-step">The violation</h2>
          <fieldset className="eth-violations">
            <legend>Tick every one that applies</legend>
            {options.violations.map((v) => (
              <label className="check" key={v.code}>
                <input type="checkbox" checked={ticked.has(v.code)} onChange={() => toggle(v.code)} />
                <span>
                  {v.label}
                  <span className="meta">{clauseList(v.clauses)}</span>
                </span>
              </label>
            ))}
            <label className="check">
              <input type="checkbox" checked={otherOn} onChange={(e) => setOtherOn(e.target.checked)} />
              <span>Something else, in your own words</span>
            </label>
          </fieldset>
          {otherOn && (
            <div className="two">
              <div>
                <label htmlFor="otherLabel">The other violation</label>
                <input
                  id="otherLabel"
                  type="text"
                  value={otherLabel}
                  onChange={(e) => setOtherLabel(e.target.value)}
                  required
                />
                <p className="rti-hint">Printed in the notice as you write it.</p>
              </div>
              <div>
                <label htmlFor="otherClauses">Clause numbers, if any</label>
                <input
                  id="otherClauses"
                  type="text"
                  value={otherClauses}
                  onChange={(e) => setOtherClauses(e.target.value)}
                  placeholder="8.1.1, 8.2"
                />
              </div>
            </div>
          )}

          <div className="two">
            <div>
              <label htmlFor="medium">Where it was seen</label>
              <select id="medium" value={medium} onChange={(e) => setMedium(e.target.value as EthicsMedium | '')}>
                <option value="">Not recorded</option>
                {ETHICS_MEDIA.map((m) => (
                  <option key={m} value={m}>
                    {ETHICS_MEDIUM_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="link">Link to it, if there is one</label>
              <input
                id="link"
                type="text"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://"
                autoComplete="off"
              />
            </div>
          </div>

          <div>
            <label htmlFor="whatWasFound">What was found</label>
            <textarea
              id="whatWasFound"
              value={whatWasFound}
              onChange={(e) => setWhatWasFound(e.target.value)}
              style={{ minHeight: 140 }}
              required
            />
            <p className="rti-hint">
              Printed in the notice exactly as you write it, after &ldquo;It has come to the
              notice of the Council that:&rdquo;. Say what it was, where, and the date on it.
            </p>
          </div>

          <h2 className="eth-step">What the notice asks</h2>
          <label className="check">
            <input type="checkbox" checked={asksToStop} onChange={(e) => setAsksToStop(e.target.checked)} />
            <span>To stop, and to remove it</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={asksForExplanation}
              onChange={(e) => setAsksForExplanation(e.target.checked)}
            />
            <span>To give a written explanation</span>
          </label>
          {!asksToStop && !asksForExplanation && (
            <p className="rti-hint">Choose at least one: a notice has to ask for something.</p>
          )}
          <div className="two">
            <div>
              <label htmlFor="replyDays">Days the dentist is given</label>
              <input
                id="replyDays"
                type="number"
                min={1}
                max={90}
                value={replyDays}
                onChange={(e) => setReplyDays(e.target.value)}
              />
              <p className="rti-hint">
                Written into the notice. The register does not count them, and sends no
                reminder when they are up.
              </p>
            </div>
          </div>

          {action.error && <p className="rti-error">{action.error}</p>}

          <div className="action-row">
            <BusyButton
              type="submit"
              busy={action.pending}
              busyLabel={editing ? 'Saving\u2026' : 'Entering\u2026'}
              disabled={!complete}
            >
              {editing ? 'Save the changes' : 'Enter in the register'}
            </BusyButton>
            <PendingLink className="link-like" href={notice ? `/ethics/${notice.id}` : '/ethics'}>
              Cancel
            </PendingLink>
          </div>
        </div>
      </div>
    </form>
  );
}
