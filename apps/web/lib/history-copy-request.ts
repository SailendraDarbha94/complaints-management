import { z } from 'zod';
import { historyCopySchema, issuedCopyPurposeSchema } from '@ksdc/contracts';
import { COPY_MESSAGES, DomainError, type IssueCopyInput, type IssueForMembersInput } from '@ksdc/core';

/**
 * The request body of "Issue a numbered copy" (POST /v1/cases/[id]/history/copies),
 * checked and sorted before it reaches CaseHistoryCopyService: one copy for one recipient,
 * or one copy each for the committee members ticked.
 *
 * Here rather than in the route file because a route module may export only its handlers,
 * and this is worth testing on its own (history-copy-request.test.ts).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a uuid: an id in an address that is anything else is refused before the register is asked. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** Said when the form sent something it never sends: the officer can only reload and retry. */
export const ISSUE_FORM_NOT_UNDERSTOOD =
  'The copy was not issued: the form was not filled in as expected. Reload the page and try again.';

/**
 * Every field the form sends. Strict, so a misspelt field is refused rather than quietly
 * dropped. The lengths are only a ceiling against a body nobody typed: the limits the
 * officer is told about are the service's, in its own words.
 */
export const issueCopyBody = z
  .object({
    copy: historyCopySchema,
    purpose: issuedCopyPurposeSchema,
    recipient: z.string().max(2000).nullish(),
    /** One copy for each member ticked. */
    memberIds: z.array(z.string().regex(UUID)).max(100).optional(),
    /** One member's own copy: how a replacement for a member is issued, one at a time. */
    recipientUserId: z.string().regex(UUID).nullish(),
    question: z.string().max(5000).nullish(),
    complaint: z.boolean().optional(),
    letters: z.boolean().optional(),
    replacesCopyId: z.string().regex(UUID).nullish(),
    replacementReason: z.string().max(10000).nullish(),
    /** "Send the office copy, with phone numbers, addresses and my remarks, to someone outside." */
    outsideOfficeCopyConfirmed: z.boolean().optional(),
    /**
     * The reference (R-<n>) of the copy the page drew, which the officer read. Always sent:
     * the register refuses the issue if the case has changed since (CaseHistoryCopyService).
     */
    drawnAt: z.number().int().positive(),
  })
  .strict();

export type IssueRequest =
  | { kind: 'members'; input: IssueForMembersInput }
  | { kind: 'one'; input: IssueCopyInput };

export function issueRequestOf(body: unknown): IssueRequest {
  const parsed = issueCopyBody.safeParse(body);
  if (!parsed.success) throw new DomainError(ISSUE_FORM_NOT_UNDERSTOOD);
  const b = parsed.data;

  if (b.memberIds && b.memberIds.length > 0) {
    if (b.copy !== 'committee' || b.purpose !== 'committee') throw new DomainError(COPY_MESSAGES.memberCopyIsCommittee);
    if (b.replacesCopyId || b.replacementReason?.trim()) throw new DomainError(COPY_MESSAGES.replacementOneAtATime);
    if (b.recipientUserId) throw new DomainError(ISSUE_FORM_NOT_UNDERSTOOD);
    return { kind: 'members', input: { memberIds: b.memberIds, question: b.question ?? null, drawnAt: b.drawnAt } };
  }

  return {
    kind: 'one',
    input: {
      copy: b.copy,
      purpose: b.purpose,
      recipient: b.recipient ?? null,
      recipientUserId: b.recipientUserId ?? null,
      question: b.question ?? null,
      complaint: b.complaint ?? false,
      letters: b.letters ?? false,
      replacesCopyId: b.replacesCopyId ?? null,
      replacementReason: b.replacementReason ?? null,
      outsideOfficeCopyConfirmed: b.outsideOfficeCopyConfirmed ?? false,
      drawnAt: b.drawnAt,
    },
  };
}
