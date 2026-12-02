'use client';

import { useState } from 'react';
import { BusyButton } from '@/app/components/busy-button';
import { useAction } from '@/app/components/use-action';
import { PUBLIC_API_URL } from '@/lib/public-api';
import {
  contactFormFrom,
  fromRegisterOf,
  otherCasesNote,
  respondentContactRequestBody,
  type ContactForm,
  type ContactSources,
} from '@/lib/respondent-contact-request';

/**
 * Correcting how to reach a respondent: their phone, email and postal address.
 *
 * Opens under the respondent it belongs to, prefilled with exactly what the panel shows.
 * Two things the officer needs to know before saving, and is told beside the form rather
 * than after:
 *
 *   - Where a value is the Council's register of dentists' rather than the person's own,
 *     the box says so. The register is not changed from here. What each box shows when
 *     Save is pressed is kept on the person, the register's value included, because
 *     notices, letters and the matching of their emails read only the person's own record:
 *     an empty box would leave the notice with nothing, whatever the panel shows.
 *   - One record serves every case that names the same person - that is how a dentist's
 *     complaints join up - so a change here shows on their other cases too.
 *
 * What the form sends is built in lib/respondent-contact-request.ts, where it is tested.
 */
export function EditContact({
  caseId,
  respondent,
}: {
  caseId: string;
  respondent: ContactSources & { id: string; full_name: string; other_cases: number };
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ContactForm>(() => contactFormFrom(respondent));
  const action = useAction();
  const busy = action.pending;
  const register = fromRegisterOf(respondent);
  const shared = otherCasesNote(respondent.full_name, respondent.other_cases);
  const id = (field: string) => `contact-${field}-${respondent.id}`;

  function start() {
    // Afresh from the page each time it opens: a cancelled edit leaves nothing behind.
    setForm(contactFormFrom(respondent));
    action.setError(null);
    setOpen(true);
  }

  function save() {
    action.run(
      async () => {
        const res = await fetch(`${PUBLIC_API_URL}/v1/cases/${caseId}/respondents`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(respondentContactRequestBody(respondent.id, form)),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(payload.message ?? 'That did not go through.');
        }
      },
      (_result, router) => {
        // Closed in the same render as the refreshed panel, so the new details appear as
        // the form goes.
        setOpen(false);
        router.refresh();
      },
    );
  }

  if (!open) {
    return (
      <button type="button" className="link-button contact-edit" onClick={start}>
        Edit contact details
      </button>
    );
  }

  return (
    <form
      className="action-form contact-form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div>
        <label htmlFor={id('phone')}>Phone</label>
        <input
          id={id('phone')}
          value={form.phone}
          inputMode="tel"
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
        />
        <SourceHint
          fromRegister={register.phone}
          registerValue={respondent.register_mobile}
          what="phone number"
        />
      </div>

      <div>
        <label htmlFor={id('email')}>Email</label>
        <input
          id={id('email')}
          value={form.email}
          inputMode="email"
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <SourceHint
          fromRegister={register.email}
          registerValue={respondent.register_email}
          what="email address"
        />
      </div>

      <div>
        <label htmlFor={id('address')}>Address</label>
        <textarea
          id={id('address')}
          rows={4}
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
        <p className="rti-hint">One line of the envelope on each line.</p>
        <SourceHint
          fromRegister={register.address}
          registerValue={(respondent.register_address_lines ?? []).join(', ') || null}
          what="address"
        />
      </div>

      {shared && <p className="rti-hint contact-shared">{shared}</p>}

      {action.error && <p className="rti-error">{action.error}</p>}

      <div className="action-buttons">
        <BusyButton type="submit" busy={busy} busyLabel="Saving…">
          Save contact details
        </BusyButton>
        <button type="button" className="link-button" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Where a box's value comes from, when the register of dentists is in it at all. Nothing is
 * said when the register has nothing: the box is then simply the person's own.
 */
function SourceHint({
  fromRegister,
  registerValue,
  what,
}: {
  fromRegister: boolean;
  registerValue: string | null;
  what: string;
}) {
  if (fromRegister) {
    return (
      <p className="rti-hint">
        This {what} is from the Council&rsquo;s register of dentists. Saving puts it on this
        person&rsquo;s own record, which is what notices and letters use and what their emails
        are recognised by. The register itself is not changed from here.
      </p>
    );
  }
  if (registerValue) {
    return (
      <p className="rti-hint">
        The register of dentists has this {what}: {registerValue}. Only what is in the box is
        kept on this person&rsquo;s own record; the register&rsquo;s is not used for notices,
        letters or emails.
      </p>
    );
  }
  return null;
}
