'use client';

import { useState } from 'react';
import { RTI_DECISIONS, RTI_EXEMPTIONS, requiresExemption, type RtiDecision } from '@ksdc/contracts';
import { BusyButton } from '@/app/components/busy-button';
import { useAction } from '@/app/components/use-action';
import type { RtiClock, RtiRequest } from '@/lib/api';
import { RTI_DECISION_LABEL, formatDate } from '@/lib/labels';
import { PUBLIC_API_URL } from '@/lib/public-api';
import { todayInIndia } from '@/lib/today';

/**
 * Everything on an RTI file that writes.
 *
 * One client module rather than five, because these forms share the same posting and
 * error handling and there is no sense in five copies of it. What they do NOT share is the
 * shape of the decision: each one refuses in its own way, and each refusal is a sentence
 * the officer can act on rather than a red outline round a box.
 */

async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${PUBLIC_API_URL}/v1/rti${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(payload.message ?? 'That did not go through.');
  return payload as Record<string, unknown>;
}

/**
 * useAction(), plus the two things every form here also needs: the warnings a successful
 * write can come back with, and which of a panel's forms is the one in flight.
 *
 * A panel shares one of these across all its forms so that a single error line serves
 * them all. `pending` therefore disables every write button in the panel - two steps of
 * the same file recorded at once is never what was meant - while `busy(which)` puts the
 * spinner only on the button that was actually pressed, not on its neighbours too.
 *
 * With no `then`, a success refreshes the page, inside the transition, so the button stays
 * down until the file on screen shows what was just recorded.
 */
function useRtiAction() {
  const action = useAction();
  const [warnings, setWarnings] = useState<string[]>([]);
  const [doing, setDoing] = useState<string | null>(null);

  function run(
    which: string,
    work: () => Promise<Record<string, unknown>>,
    then?: (out: Record<string, unknown>) => void,
  ) {
    setDoing(which);
    action.run(work, (out, router) => {
      setWarnings(Array.isArray(out.warnings) ? (out.warnings as string[]) : []);
      if (then) then(out);
      else router.refresh();
    });
  }

  return {
    pending: action.pending,
    busy: (which: string) => action.pending && doing === which,
    error: action.error,
    warnings,
    run,
  };
}

function Messages({ error, warnings }: { error: string | null; warnings: string[] }) {
  return (
    <>
      {error && <p className="rti-error">{error}</p>}
      {warnings.map((w) => (
        <div className="rti-warn" key={w}>
          {w}
        </div>
      ))}
    </>
  );
}

// ─── The decision ────────────────────────────────────────────────────────────

interface Ground {
  section: string;
  appliesTo: string;
  reasoning: string;
}

/**
 * The grounds picker offers section 8(1)(a) to (j) and section 9. It does not offer
 * section 11, and could not: the enum behind the column has no such value, so a refusal
 * under it cannot be composed, stored, or sent.
 *
 * The four clauses that actually arise on a dental council's files are listed first, with
 * the rest after a divider. Offering eleven clauses in statutory order to somebody looking
 * for the one about personal information is how the wrong one gets cited.
 */
const COMMON = RTI_EXEMPTIONS.filter((e) => e.commonHere);
const RARE = RTI_EXEMPTIONS.filter((e) => !e.commonHere);

export function DecisionForm({
  rtiRequestId,
  current,
}: {
  rtiRequestId: string;
  current: string | null;
}) {
  const { pending, busy, error, warnings, run } = useRtiAction();
  const [open, setOpen] = useState(!current);
  const [decision, setDecision] = useState<RtiDecision>((current as RtiDecision) ?? 'refused');
  const [decidedOn, setDecidedOn] = useState(todayInIndia);
  const [reasons, setReasons] = useState('');
  const [grounds, setGrounds] = useState<Ground[]>([]);

  const needsGround = requiresExemption(decision);
  const chosen = RTI_EXEMPTIONS.find((e) => e.section === grounds[grounds.length - 1]?.section);

  if (!open) {
    return (
      <button type="button" className="link-like" onClick={() => setOpen(true)}>
        {current ? 'Change the decision' : 'Record the decision'}
      </button>
    );
  }

  return (
    <form
      className="rti-form"
      onSubmit={(e) => {
        e.preventDefault();
        run('decide', () =>
          post(`/${rtiRequestId}/decide`, {
            decision,
            decidedOn,
            reasons: reasons || null,
            exemptions: needsGround ? grounds : [],
          }),
        );
      }}
    >
      <div className="two">
        <div>
          <label htmlFor="decision">Decision</label>
          <select
            id="decision"
            value={decision}
            onChange={(e) => setDecision(e.target.value as RtiDecision)}
          >
            {RTI_DECISIONS.map((d) => (
              <option value={d} key={d}>
                {RTI_DECISION_LABEL[d] ?? d}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="decidedOn">Decided on</label>
          <input
            id="decidedOn"
            type="date"
            value={decidedOn}
            onChange={(e) => setDecidedOn(e.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="reasons">
          {needsGround ? 'The decision, in your own words' : 'The substance of the answer'}
        </label>
        <textarea id="reasons" value={reasons} onChange={(e) => setReasons(e.target.value)} />
      </div>

      {needsGround && (
        <>
          <p className="rti-hint">
            Information may be withheld only under section 8(1) or section 9. Section 11 is
            not on this list because it is not a ground: it is the procedure to follow before
            disclosing a third party&rsquo;s information, and a refusal resting on it is
            defective on its face.
          </p>

          {grounds.map((g, i) => (
            <div className="rti-ground" key={i}>
              <div>
                <label htmlFor={`section-${i}`}>Ground</label>
                <select
                  id={`section-${i}`}
                  value={g.section}
                  onChange={(e) => setGrounds(patch(grounds, i, { section: e.target.value }))}
                >
                  <optgroup label="Usually the ones that apply here">
                    {COMMON.map((e) => (
                      <option value={e.section} key={e.section}>
                        {e.cite} - {short(e.text)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="The rest of section 8(1), and section 9">
                    {RARE.map((e) => (
                      <option value={e.section} key={e.section}>
                        {e.cite} - {short(e.text)}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
              <Caution section={g.section} />
              <div>
                <label htmlFor={`applies-${i}`}>Which part of the request it answers</label>
                <input
                  id={`applies-${i}`}
                  type="text"
                  value={g.appliesTo}
                  onChange={(e) => setGrounds(patch(grounds, i, { appliesTo: e.target.value }))}
                  placeholder="Point 2, the treatment records"
                />
              </div>
              <div>
                <label htmlFor={`why-${i}`}>Why, on these facts</label>
                <textarea
                  id={`why-${i}`}
                  value={g.reasoning}
                  onChange={(e) => setGrounds(patch(grounds, i, { reasoning: e.target.value }))}
                  style={{ minHeight: 84 }}
                />
                <p className="rti-hint">
                  Section 7(8)(i) requires the reasons for the rejection. Naming the clause is
                  not a reason, and a refusal that gives none is set aside on appeal.
                </p>
              </div>
              <button
                type="button"
                className="link-like"
                onClick={() => setGrounds(grounds.filter((_, j) => j !== i))}
              >
                Remove this ground
              </button>
            </div>
          ))}

          <button
            type="button"
            className="link-like"
            onClick={() =>
              setGrounds([...grounds, { section: 's8_1_j', appliesTo: '', reasoning: '' }])
            }
          >
            Add a ground
          </button>
        </>
      )}

      <Messages error={error} warnings={warnings} />

      <div className="action-row">
        <BusyButton type="submit" busy={busy('decide')} busyLabel={'Recording\u2026'}>
          Record the decision
        </BusyButton>
        {current && (
          <button
            type="button"
            className="link-like"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            Cancel
          </button>
        )}
      </div>
      {chosen ? null : null}
    </form>
  );
}

function Caution({ section }: { section: string }) {
  const clause = RTI_EXEMPTIONS.find((e) => e.section === section);
  if (!clause) return null;
  return (
    <>
      <p className="statute">&ldquo;{clause.text}&rdquo;</p>
      {clause.caution && <div className="rti-warn">{clause.caution}</div>}
    </>
  );
}

function patch(list: Ground[], i: number, change: Partial<Ground>): Ground[] {
  return list.map((g, j) => (i === j ? { ...g, ...change } : g));
}

function short(text: string): string {
  return text.length <= 64 ? text : `${text.slice(0, 63)}\u2026`;
}

// ─── The reply ───────────────────────────────────────────────────────────────

interface Draft {
  subject: string;
  body: string;
  defects: string[];
  correspondenceId: string;
}

/**
 * Compose, read, send.
 *
 * The defect list is deliberately the loudest thing here. Every item on it is something
 * the officer can fix in a minute, and every one of them is a ground of appeal if it goes
 * out unfixed - so it is shown above the letter rather than behind a validation error the
 * officer meets only at the moment they press send.
 */
export function ReplyPanel({
  rtiRequestId,
  despatchedOn,
  hasDecision,
}: {
  rtiRequestId: string;
  despatchedOn: string | null;
  hasDecision: boolean;
}) {
  const { pending, busy, error, warnings, run } = useRtiAction();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [despatchOn, setDespatchOn] = useState(todayInIndia);
  const [despatchNo, setDespatchNo] = useState('');
  const [forceReason, setForceReason] = useState('');

  if (despatchedOn) {
    return (
      <section className="panel">
        <div className="panel-head">
          <h2>The reply</h2>
          <span className="n">sent {formatDate(despatchedOn)}</span>
        </div>
        <div className="panel-body">
          <p className="rti-hint">
            Dispatched on {formatDate(despatchedOn)}. An appeal under s.19(1) lies within
            thirty days of the applicant&rsquo;s receipt, and that period is condonable, so
            this file stays open to being reopened well past it.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel panel-consequential">
      <div className="panel-head">
        <h2>The reply</h2>
      </div>
      <div className="panel-body">
        {!hasDecision && (
          <p className="rti-hint">
            Record the decision first. The letter is assembled from it.
          </p>
        )}

        <div className="action-row">
          <BusyButton
            type="button"
            disabled={pending || !hasDecision}
            busy={busy('compose')}
            busyLabel={'Composing\u2026'}
            onClick={() => {
              // The letter is shown from the response, not the page, so no refresh: the button
              // stays down until the letter itself is on screen.
              run(
                'compose',
                () => post(`/${rtiRequestId}/reply`, {}),
                (out) => setDraft(out as unknown as Draft),
              );
            }}
          >
            {draft ? 'Compose again' : 'Compose the reply'}
          </BusyButton>
        </div>

        {draft && (
          <>
            {draft.defects.length > 0 ? (
              <div className="rti-defects">
                <h3>
                  This letter is defective as it stands, and cannot be recorded as sent until
                  it is fixed.
                </h3>
                <ul>
                  {draft.defects.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="rti-clean">
                The letter carries all three things section 7(8) requires: the reasons, the
                thirty days for an appeal, and the particulars of the First Appellate
                Authority.
              </div>
            )}

            <p className="meta">{draft.subject}</p>
            <div className="rti-letter">{draft.body}</div>

            <form
              className="rti-form"
              onSubmit={(e) => {
                e.preventDefault();
                run('despatch', () =>
                  post(`/${rtiRequestId}/despatch`, {
                    despatchedOn: despatchOn,
                    correspondenceId: draft.correspondenceId,
                    despatchNo: despatchNo || null,
                    forceReason: forceReason || null,
                  }),
                );
              }}
            >
              <div className="two">
                <div>
                  <label htmlFor="despatchOn">Dispatched on</label>
                  <input
                    id="despatchOn"
                    type="date"
                    value={despatchOn}
                    onChange={(e) => setDespatchOn(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="despatchNo">Outward dispatch number, once stamped</label>
                  <input
                    id="despatchNo"
                    type="text"
                    value={despatchNo}
                    onChange={(e) => setDespatchNo(e.target.value)}
                    placeholder="From the office register"
                  />
                </div>
              </div>

              {draft.defects.length > 0 && (
                <div>
                  <label htmlFor="forceReason">
                    Sending it as it stands anyway? Say why.
                  </label>
                  <input
                    id="forceReason"
                    type="text"
                    value={forceReason}
                    onChange={(e) => setForceReason(e.target.value)}
                    placeholder="The Registrar directed that it go out today"
                  />
                  <p className="rti-hint">
                    The reason goes on the file and into the audit trail beside the letter.
                  </p>
                </div>
              )}

              <Messages error={error} warnings={warnings} />

              <div className="action-row">
                <BusyButton
                  type="submit"
                  disabled={pending}
                  busy={busy('despatch')}
                  busyLabel="Recording…"
                >
                  I have sent this
                </BusyButton>
              </div>
            </form>
          </>
        )}

        {!draft && <Messages error={error} warnings={warnings} />}
      </div>
    </section>
  );
}

// ─── Section 11, in the order the Act puts the steps ─────────────────────────

export function ThirdPartySteps({
  rtiRequestId,
  request,
  clock,
}: {
  rtiRequestId: string;
  request: RtiRequest;
  clock: RtiClock;
}) {
  const { pending, busy, error, warnings, run } = useRtiAction();
  const [name, setName] = useState('');
  const [sentOn, setSentOn] = useState(todayInIndia);
  const [receivedOn, setReceivedOn] = useState('');
  const [repOn, setRepOn] = useState(todayInIndia);
  const [objected, setObjected] = useState(true);
  const [note, setNote] = useState('');

  const intended = request.intends_to_disclose_third_party_on;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Third party (s.11)</h2>
      </div>
      <div className="panel-body">
        {!intended ? (
          <>
            <p className="rti-hint">
              Section 11 is engaged when this office <em>intends to disclose</em> information
              that relates to or was supplied by a third party and treated by them as
              confidential - not merely because a third party appears in the file. On these
              files a third party appears in every one, so recording the intention is a
              decision with a date on it, and it is what makes the forty-day period
              available at all.
            </p>
            <form
              className="rti-form"
              onSubmit={(e) => {
                e.preventDefault();
                run('intend', () =>
                  post(`/${rtiRequestId}/third-party`, {
                    action: 'intend',
                    thirdPartyName: name,
                    decidedOn: todayInIndia(),
                  }),
                );
              }}
            >
              <div>
                <label htmlFor="tpName">Whose information</label>
                <input
                  id="tpName"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Dr A. N. Other"
                />
              </div>
              <Messages error={error} warnings={warnings} />
              <div className="action-row">
                <BusyButton
                  type="submit"
                  disabled={pending || !name.trim()}
                  busy={busy('intend')}
                  busyLabel="Recording…"
                >
                  I intend to disclose this
                </BusyButton>
              </div>
            </form>
          </>
        ) : (
          <>
            <div className="rti-step">
              <div className="what">Intention to disclose recorded</div>
              <div className="when">
                {formatDate(intended)} &middot; {request.third_party_name}.{' '}
                {request.third_party_notice_sent_on
                  ? `The deadline is ${formatDate(clock.dueOn)}.`
                  : 'The deadline becomes forty days from receipt once the notice is recorded as sent, within the thirty days.'}
              </div>
            </div>

            <div className="rti-step">
              <div className="what">Notice under s.11(1)</div>
              {request.third_party_notice_sent_on ? (
                <div className="when">
                  Sent {formatDate(request.third_party_notice_sent_on)}
                  {request.third_party_notice_received_on
                    ? `, received by them ${formatDate(request.third_party_notice_received_on)}`
                    : ', receipt not yet recorded'}
                </div>
              ) : (
                <div className="undone">
                  Due within five days of receipt, by {formatDate(clock.thirdPartyNoticeDueOn)}
                </div>
              )}
              {/* Once the notice is recorded, its sent date stays: the form only adds the
                  date they received it. "Sent on", filled in as today, used to stay on screen
                  and rewrite the day the notice went when the acknowledgement was added. */}
              {!(request.third_party_notice_sent_on && request.third_party_notice_received_on) && (
              <form
                className="rti-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  run('notice', () =>
                    post(`/${rtiRequestId}/third-party`, {
                      action: 'notice',
                      sentOn: request.third_party_notice_sent_on ?? sentOn,
                      receivedOn: receivedOn || null,
                    }),
                  );
                }}
              >
                <div className="two">
                  {!request.third_party_notice_sent_on && (
                    <div>
                      <label htmlFor="tpSent">Sent on</label>
                      <input
                        id="tpSent"
                        type="date"
                        value={sentOn}
                        max={todayInIndia()}
                        onChange={(e) => setSentOn(e.target.value)}
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor="tpRecd">They received it on</label>
                    <input
                      id="tpRecd"
                      type="date"
                      value={receivedOn}
                      min={request.third_party_notice_sent_on ?? sentOn}
                      max={todayInIndia()}
                      required={Boolean(request.third_party_notice_sent_on)}
                      onChange={(e) => setReceivedOn(e.target.value)}
                    />
                  </div>
                </div>
                <p className="rti-hint">
                  Their ten days runs from <em>their</em> receipt, which this office learns
                  from the acknowledgement card. Until that date is entered there is no way
                  to know whether their window closes before or after the statutory deadline.
                </p>
                <div className="action-row">
                  <BusyButton
                    type="submit"
                    disabled={pending}
                    busy={busy('notice')}
                    busyLabel="Recording…"
                  >
                    {request.third_party_notice_sent_on ? 'Record when they received it' : 'Record the notice'}
                  </BusyButton>
                </div>
              </form>
              )}
            </div>

            {request.third_party_notice_sent_on && (
              <div className="rti-step">
                <div className="what">Representation under s.11(2)</div>
                {request.third_party_representation_on ? (
                  <div className="when">
                    {formatDate(request.third_party_representation_on)} &middot;{' '}
                    {request.third_party_objected ? 'objected' : 'no objection'}
                    {request.third_party_representation_note
                      ? ` - ${request.third_party_representation_note}`
                      : ''}
                  </div>
                ) : (
                  <>
                    <div className="undone">
                      {clock.thirdPartyRepresentationDueOn
                        ? `They may reply until ${formatDate(clock.thirdPartyRepresentationDueOn)}`
                        : 'Cannot be computed until their date of receipt is recorded'}
                    </div>
                    <form
                      className="rti-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run('representation', () =>
                          post(`/${rtiRequestId}/third-party`, {
                            action: 'representation',
                            receivedOn: repOn,
                            objected,
                            note: note || null,
                          }),
                        );
                      }}
                    >
                      <div className="two">
                        <div>
                          <label htmlFor="repOn">Received on</label>
                          <input
                            id="repOn"
                            type="date"
                            value={repOn}
                            onChange={(e) => setRepOn(e.target.value)}
                          />
                        </div>
                        <div>
                          <label htmlFor="objected">Their position</label>
                          <select
                            id="objected"
                            value={objected ? 'yes' : 'no'}
                            onChange={(e) => setObjected(e.target.value === 'yes')}
                          >
                            <option value="yes">Objects to disclosure</option>
                            <option value="no">No objection</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label htmlFor="repNote">What they said</label>
                        <textarea
                          id="repNote"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          style={{ minHeight: 84 }}
                        />
                      </div>
                      <div className="action-row">
                        <BusyButton
                          type="submit"
                          disabled={pending}
                          busy={busy('representation')}
                          busyLabel="Recording…"
                        >
                          Record it
                        </BusyButton>
                      </div>
                    </form>
                  </>
                )}
              </div>
            )}

            <Messages error={error} warnings={warnings} />
          </>
        )}
      </div>
    </section>
  );
}

// ─── The fee, and the transfer ───────────────────────────────────────────────

export function FeeAndTransfer({
  rtiRequestId,
  request,
}: {
  rtiRequestId: string;
  request: RtiRequest;
}) {
  const { pending, busy, error, warnings, run } = useRtiAction();
  const [amount, setAmount] = useState('');
  const [intimatedOn, setIntimatedOn] = useState(todayInIndia);
  const [paidOn, setPaidOn] = useState(todayInIndia);
  const [authority, setAuthority] = useState('');
  const [transferredOn, setTransferredOn] = useState(todayInIndia);
  const [showTransfer, setShowTransfer] = useState(false);

  const done = Boolean(request.reply_despatched_on || request.transferred_on);

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Fee and transfer</h2>
      </div>
      <div className="panel-body">
        {request.transferred_on ? (
          <p className="rti-hint">
            Transferred to {request.transferred_to} on {formatDate(request.transferred_on)}.
            That authority answers within thirty days of its own receipt.
          </p>
        ) : request.further_fee_intimated_on && !request.further_fee_paid_on ? (
          <form
            className="rti-form"
            onSubmit={(e) => {
              e.preventDefault();
              run('paid', () => post(`/${rtiRequestId}/fee`, { action: 'paid', paidOn }));
            }}
          >
            <p className="rti-hint">
              Rs {request.further_fee_amount} intimated on{' '}
              {formatDate(request.further_fee_intimated_on)}. The clock is excluded under
              s.7(3)(a) until it is paid, so the deadline shown on this file is earlier than
              the true one.
            </p>
            <div>
              <label htmlFor="paidOn">Paid on</label>
              <input
                id="paidOn"
                type="date"
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            </div>
            <div className="action-row">
              <BusyButton
                type="submit"
                disabled={pending}
                busy={busy('paid')}
                busyLabel="Recording…"
              >
                Record the payment
              </BusyButton>
            </div>
          </form>
        ) : request.further_fee_paid_on ? (
          <p className="rti-hint">
            Rs {request.further_fee_amount} intimated{' '}
            {formatDate(request.further_fee_intimated_on)} and paid{' '}
            {formatDate(request.further_fee_paid_on)}. That period is excluded from the thirty
            days.
          </p>
        ) : (
          !done && (
            <form
              className="rti-form"
              onSubmit={(e) => {
                e.preventDefault();
                run('intimate', () =>
                  post(`/${rtiRequestId}/fee`, {
                    action: 'intimate',
                    amount: Number(amount),
                    intimatedOn,
                  }),
                );
              }}
            >
              <p className="rti-hint">
                A further fee under s.7(3) is the only thing in the Act that stops the clock.
                A demand sent after the period has already expired is void under s.7(6) and is
                itself a ground of complaint, so this will refuse one.
              </p>
              <div className="two">
                <div>
                  <label htmlFor="amount">Amount, in rupees</label>
                  <input
                    id="amount"
                    type="number"
                    min="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="intimatedOn">Intimation dispatched on</label>
                  <input
                    id="intimatedOn"
                    type="date"
                    value={intimatedOn}
                    onChange={(e) => setIntimatedOn(e.target.value)}
                  />
                </div>
              </div>
              <div className="action-row">
                <BusyButton
                  type="submit"
                  disabled={pending || !amount}
                  busy={busy('intimate')}
                  busyLabel="Recording…"
                >
                  Record the fee intimation
                </BusyButton>
              </div>
            </form>
          )
        )}

        {!done && !showTransfer && (
          <button type="button" className="link-like" onClick={() => setShowTransfer(true)}>
            This belongs to another public authority (s.6(3))
          </button>
        )}

        {!done && showTransfer && (
          <form
            className="rti-form"
            onSubmit={(e) => {
              e.preventDefault();
              run('transfer', () =>
                post(`/${rtiRequestId}/transfer`, {
                  toAuthority: authority,
                  transferredOn,
                }),
              );
            }}
          >
            <p className="rti-hint">
              Section 6(3) allows five days from receipt. A later transfer is still lawful,
              but the delay up to the date of transfer stays with this office.
            </p>
            <div>
              <label htmlFor="authority">Transferred to</label>
              <input
                id="authority"
                type="text"
                value={authority}
                onChange={(e) => setAuthority(e.target.value)}
                placeholder="Dental Council of India"
              />
            </div>
            <div>
              <label htmlFor="transferredOn">On</label>
              <input
                id="transferredOn"
                type="date"
                value={transferredOn}
                onChange={(e) => setTransferredOn(e.target.value)}
              />
            </div>
            <div className="action-row">
              <BusyButton
                type="submit"
                disabled={pending || !authority.trim()}
                busy={busy('transfer')}
                busyLabel="Recording…"
              >
                Record the transfer
              </BusyButton>
              <button
                type="button"
                className="link-like"
                disabled={pending}
                onClick={() => setShowTransfer(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <Messages error={error} warnings={warnings} />
      </div>
    </section>
  );
}

// ─── Closing the file ────────────────────────────────────────────────────────

/**
 * Close the file: withdrawn, a duplicate, a fee never paid, or simply finished.
 *
 * The service could always close one; the website could not, so a withdrawn application
 * sat open with its legal deadline on every list. A note is required - it is the register's
 * only account of why the file stopped - and closing stops every reminder on it.
 */
export function CloseFile({ rtiRequestId, closedAt, closureNote }: {
  rtiRequestId: string;
  closedAt: string | null;
  closureNote: string | null;
}) {
  const { pending, busy, error, warnings, run } = useRtiAction();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Close the file</h2>
      </div>
      <div className="panel-body">
        {closedAt ? (
          <p className="rti-hint">
            Closed {formatDate(closedAt)}
            {closureNote ? `: ${closureNote}` : '.'}
          </p>
        ) : !open ? (
          <>
            <p className="rti-hint">
              For an application withdrawn, a duplicate, a further fee never paid, or one that is
              finished. Closing it stops every reminder on it, the legal deadline included.
            </p>
            <div className="action-row">
              <button type="button" className="action action-grave" onClick={() => setOpen(true)}>
                Close this file
              </button>
            </div>
          </>
        ) : (
          <form
            className="rti-form"
            onSubmit={(e) => {
              e.preventDefault();
              run('close', () => post(`/${rtiRequestId}/close`, { note }));
            }}
          >
            <div>
              <label htmlFor="closeNote">Why it is finished</label>
              <textarea
                id="closeNote"
                value={note}
                required
                onChange={(e) => setNote(e.target.value)}
                placeholder="For example: withdrawn by the applicant by letter of 20 December."
                style={{ minHeight: 84 }}
              />
            </div>
            <Messages error={error} warnings={warnings} />
            <div className="action-row">
              <BusyButton type="submit" disabled={pending || !note.trim()} busy={busy('close')} busyLabel="Closing…">
                Close this file
              </BusyButton>
              <button type="button" className="link-button" disabled={pending} onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
