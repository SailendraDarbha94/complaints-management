/**
 * What the case page's "Edit contact details" form starts from and sends
 * (PATCH /v1/cases/[id]/respondents), built from what the officer filled in.
 *
 * Here, not in the component, so the rules can be tested against the route's own check
 * (respondent-contact-request.test.ts runs the result through respondentContactInput). Like
 * case-event-request.ts, it must not load @ksdc/core: the form is a browser component.
 *
 * A respondent's phone, email and address each come from one of two places: the person's
 * own record, kept by the officer, or the Council's register of dentists, shown on the case
 * page when the person's own is empty. Only the case page falls back like that: notices
 * and letters, and the matching of a dentist's emails to their case, read the person's
 * own record alone (merge-context.ts, mail/matching.ts). So the form saves exactly what
 * each box shows - a box left showing the register's value puts that value on the
 * person's own record - and what the officer saw on the form is what the notice is
 * addressed to. The register itself is never written from here.
 */

/** The two sources apart, as GET /v1/cases/[id] returns them for each respondent. */
export interface ContactSources {
  own_mobile: string | null;
  own_email: string | null;
  own_address_lines: string[] | null;
  register_mobile: string | null;
  register_email: string | null;
  register_address_lines: string[] | null;
}

/** The form's three boxes, as typed. The address is one line per line of the envelope. */
export interface ContactForm {
  phone: string;
  email: string;
  address: string;
}

export interface ContactRequestBody {
  caseRespondentId: string;
  mobile: string | null;
  email: string | null;
  addressLines: string[];
}

/** Which of the values the panel shows are the register's rather than the person's own. */
export interface FromRegister {
  phone: boolean;
  email: boolean;
  address: boolean;
}

function lines(value: string[] | null | undefined): string[] {
  return Array.isArray(value) ? value.filter((l) => typeof l === 'string') : [];
}

/** By the case page's own rule (GET /v1/cases/[id]): the person's own value, else the register's. */
export function fromRegisterOf(r: ContactSources): FromRegister {
  return {
    phone: !r.own_mobile && Boolean(r.register_mobile),
    email: !r.own_email && Boolean(r.register_email),
    address: lines(r.own_address_lines).length === 0 && lines(r.register_address_lines).length > 0,
  };
}

/** The form as it opens: exactly what the panel shows. */
export function contactFormFrom(r: ContactSources): ContactForm {
  const own = lines(r.own_address_lines);
  return {
    phone: r.own_mobile || r.register_mobile || '',
    email: r.own_email || r.register_email || '',
    address: (own.length > 0 ? own : lines(r.register_address_lines)).join('\n'),
  };
}

/** The address box, one line per line: each trimmed, blank lines dropped. */
export function addressLinesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/** What the form sends: what each box shows, tidied, an empty box as nothing. */
export function respondentContactRequestBody(caseRespondentId: string, form: ContactForm): ContactRequestBody {
  return {
    caseRespondentId,
    mobile: form.phone.trim() || null,
    email: form.email.trim() || null,
    addressLines: addressLinesOf(form.address),
  };
}

/**
 * Said above the Save button when the same person is named on other cases: one record
 * serves them all, so a change here is a change there too. Null when there are none.
 */
export function otherCasesNote(name: string, otherCases: number): string | null {
  if (!otherCases || otherCases < 1) return null;
  const which = otherCases === 1 ? 'one other case' : `${otherCases} other cases`;
  return `${name} is also named on ${which}. The change will show on every case they are named on, not only this one.`;
}
