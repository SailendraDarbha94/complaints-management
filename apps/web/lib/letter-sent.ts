import { z } from 'zod';
import { DATE_SOURCES, SERVICE_MODES, type DateSource, type ServiceMode } from '@ksdc/contracts';
import { DomainError } from '@ksdc/core';
import { isInTheFuture, isRealDate, timestampOfTypedDate } from './typed-date';

/**
 * The body of "I have sent this" (POST /v1/letters/[id]/sent), checked before markSent()
 * sees it, the way lib/case-event.ts checks "Record what happened".
 *
 * The composer asks the day it went and how the officer knows the day, and for a notice to
 * a respondent how it went. That last stays optional here because the route cannot know
 * the letter's kind; markSent() refuses a notice without it. "How do you know?" is new with "When did this happen?" on the case page: a letter confirmed
 * weeks later from the dispatch book is a date from the paper register, and the history
 * marks it so (†), as it marks any other step typed in from the book.
 *
 * Here rather than in the route file because a route module may export only its handlers,
 * and this is worth testing on its own (letter-sent.test.ts).
 */

export interface LetterSentInput {
  sentAt: Date;
  serviceMode?: ServiceMode;
  caseRespondentId: string | null;
  dateSource?: DateSource;
}

function letterSentBody(today: string, now: Date) {
  return z
    .object({
      sentAt: z
        .string({
          required_error: 'Give the date the letter went out.',
          invalid_type_error: 'Give the date the letter went out.',
        })
        .refine(isRealDate, 'The date the letter went out is not a date.')
        .refine(
          (s) => !isRealDate(s) || !isInTheFuture(s, today, now),
          'A letter cannot have gone out on a date that has not come yet.',
        ),
      serviceMode: z
        .enum(SERVICE_MODES, {
          errorMap: () => ({
            message:
              'Say how the letter went: by email, registered post, speed post, courier, by hand or WhatsApp.',
          }),
        })
        .optional(),
      caseRespondentId: z.string().uuid('That dentist is not one this register knows.').nullish(),
      dateSource: z
        .enum(DATE_SOURCES, {
          errorMap: () => ({
            message:
              'Say how you know the date: recorded as it happened, from the paper register, or your estimate.',
          }),
        })
        .optional(),
    })
    .strict('That request has a field this form does not send.');
}

/** Checked and converted. Throws a DomainError (400) with every problem in plain words. */
export function letterSentInput(raw: unknown, today: string, now: Date = new Date()): LetterSentInput {
  const parsed = letterSentBody(today, now).safeParse(raw);
  if (!parsed.success) {
    const messages = [...new Set(parsed.error.issues.map((i) => i.message))];
    throw new DomainError(messages.join(' '));
  }
  const body = parsed.data;
  return {
    // A bare date means "that day", read in the council's own calendar rather than the
    // browser's: an officer in Bengaluru confirming at 11pm meant today, not tomorrow. The
    // "Issue a notice" form reads its date through the same function (lib/typed-date.ts).
    sentAt: timestampOfTypedDate(body.sentAt),
    serviceMode: body.serviceMode,
    caseRespondentId: body.caseRespondentId ?? null,
    dateSource: body.dateSource,
  };
}
