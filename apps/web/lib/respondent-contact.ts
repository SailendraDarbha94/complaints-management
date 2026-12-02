import { z } from 'zod';
import { CONTACT_MESSAGES, DomainError, type UpdateContactInput } from '@ksdc/core';
import { isUuid } from './history-copy-request';

/**
 * The request body of "Edit contact details" (PATCH /v1/cases/[id]/respondents), checked
 * before it reaches RespondentService.updateContact.
 *
 * Here rather than in the route file because a route module may export only its handlers,
 * and this is worth testing on its own (respondent-contact-route.test.ts), and against what
 * the form builds (respondent-contact-request.test.ts).
 *
 * Only the shape is checked here. Whether a phone number or an email address could be
 * right, and how long an address may be, are the service's rules, said in its words: the
 * ceilings below are only against a body nobody typed.
 */

/** Said when the form sent something it never sends: the officer can only reload and retry. */
export const CONTACT_FORM_NOT_UNDERSTOOD =
  'The contact details were not saved: the form was not filled in as expected. Reload the page and try again.';

/**
 * Every field the form sends, every time: a missing field must not quietly clear what is on
 * the record. Strict, so a misspelt field is refused rather than dropped.
 */
export const respondentContactBody = z
  .object({
    caseRespondentId: z.string(),
    mobile: z.string().max(1000).nullable(),
    email: z.string().max(1000).nullable(),
    addressLines: z.array(z.string().max(5000)).max(100),
  })
  .strict();

export function respondentContactInput(caseFileId: string, body: unknown): UpdateContactInput {
  if (!isUuid(caseFileId)) throw new DomainError('That is not a case in this register.');
  const parsed = respondentContactBody.safeParse(body);
  if (!parsed.success) throw new DomainError(CONTACT_FORM_NOT_UNDERSTOOD);
  const b = parsed.data;
  // Not a uuid is not a dentist on this case, and is said in the same words the service
  // uses for one who is not, rather than letting the database choke on it.
  if (!isUuid(b.caseRespondentId)) throw new DomainError(CONTACT_MESSAGES.notOnCase, 404);
  return {
    caseFileId,
    caseRespondentId: b.caseRespondentId,
    mobile: b.mobile,
    email: b.email,
    addressLines: b.addressLines,
  };
}
