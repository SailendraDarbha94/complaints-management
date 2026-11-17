import { describe, expect, it } from 'vitest';
import { caseEventInput } from './case-event';
import { caseEventRequestBody, noteTooLong, type CaseEventForm } from './case-event-request';
import { REASON_TOO_LONG } from './form-limits';

/**
 * What the case page's "Record what happened" form sends.
 *
 * The route tests post bodies written by hand, so they would not notice the form starting
 * to send something different: a date with a notice (refused as "one date"), or today's
 * date on every step (stored at midday, so a hold lifted this afternoon sorts before the
 * hold it lifts). These hold the form's rules, and run what it builds through the route's
 * own check, so the two cannot drift apart.
 */

const TODAY = '2026-11-17';
const NOW = new Date('2026-11-17T09:30:00Z'); // 3pm in Bengaluru
const RESPONDENT_ID = '0b6c3f6e-2222-4222-8222-222222222222';

const form = (over: Partial<CaseEventForm> = {}): CaseEventForm => ({
  event: 'PUT_ON_HOLD',
  requiresReason: true,
  takesNote: false,
  needsRespondent: false,
  needsClosureReason: false,
  reason: 'Matter before the City Civil Court',
  respondentId: RESPONDENT_ID,
  closureReason: 'withdrawn',
  dateSource: 'recorded',
  happenedOn: TODAY,
  sentOn: TODAY,
  serviceMode: '',
  ...over,
});

describe('the date a step is sent with', () => {
  it('today, recorded as it happened, sends no date: the register keeps the moment', () => {
    const body = caseEventRequestBody(form(), TODAY);
    expect(body).not.toHaveProperty('occurredAt');
    expect(caseEventInput('PUT_ON_HOLD', body, TODAY, NOW).occurredAt).toBeUndefined();
  });

  it('another day, or another answer, sends the day typed, which the route reads as midday', () => {
    const earlier = caseEventRequestBody(form({ happenedOn: '2026-11-03' }), TODAY);
    expect(earlier).toMatchObject({ occurredAt: '2026-11-03', dateSource: 'recorded' });

    const fromBook = caseEventRequestBody(form({ dateSource: 'from_physical_register' }), TODAY);
    expect(fromBook).toMatchObject({ occurredAt: TODAY, dateSource: 'from_physical_register' });
    expect(caseEventInput('PUT_ON_HOLD', fromBook, TODAY, NOW).occurredAt?.toISOString()).toBe(
      '2026-11-17T06:00:00.000Z',
    );

    const guessed = caseEventRequestBody(form({ happenedOn: '2026-10-01', dateSource: 'estimated_by_officer' }), TODAY);
    expect(caseEventInput('PUT_ON_HOLD', guessed, TODAY, NOW)).toMatchObject({
      occurredAt: new Date('2026-10-01T06:00:00Z'),
      dateSource: 'estimated_by_officer',
    });
  });

  it('a notice sends its "Date it went out" and how it went, and no second date', () => {
    const body = caseEventRequestBody(
      form({
        event: 'ISSUE_RESPONDENT_NOTICE',
        requiresReason: false,
        needsRespondent: true,
        reason: '',
        happenedOn: '2026-11-01', // left over from another step: not sent
        sentOn: '2026-11-10',
        serviceMode: 'speed_post',
        dateSource: 'from_physical_register',
      }),
      TODAY,
    );
    expect(body).toEqual({
      caseRespondentId: RESPONDENT_ID,
      dateSource: 'from_physical_register',
      notice: { serviceMode: 'speed_post', sentAt: '2026-11-10' },
    });
    const input = caseEventInput('ISSUE_RESPONDENT_NOTICE', body, TODAY, NOW);
    expect(input.occurredAt?.toISOString()).toBe('2026-11-10T06:00:00.000Z');
    expect(input.notice?.sentAt.toISOString()).toBe('2026-11-10T06:00:00.000Z');
  });
});

describe('the words a step is sent with', () => {
  it('an optional note is trimmed, and left out when blank', () => {
    const note = { event: 'RECORD_DECISION', requiresReason: false, takesNote: true };
    expect(caseEventRequestBody(form({ ...note, reason: '  Warned; fee to be refunded.  ' }), TODAY).reason).toBe(
      'Warned; fee to be refunded.',
    );
    expect(caseEventRequestBody(form({ ...note, reason: '   ' }), TODAY)).not.toHaveProperty('reason');
    expect(caseEventRequestBody(form({ ...note, reason: '' }), TODAY)).not.toHaveProperty('reason');
  });

  it('a step that takes no note sends none, whatever is in the box', () => {
    const body = caseEventRequestBody(form({ event: 'MARK_COMPLETE_ON_ARRIVAL', requiresReason: false, reason: 'stale' }), TODAY);
    expect(body).not.toHaveProperty('reason');
  });

  it('a required reason is sent as typed, with the dentist and the closure reason where asked', () => {
    const body = caseEventRequestBody(
      form({ event: 'CLOSE', needsClosureReason: true, closureReason: 'withdrawn', reason: 'Letter of withdrawal on file' }),
      TODAY,
    );
    expect(body).toEqual({ reason: 'Letter of withdrawal on file', closureReason: 'withdrawn', dateSource: 'recorded' });
    const dropped = caseEventRequestBody(form({ event: 'DROP_RESPONDENT', needsRespondent: true, reason: 'Wrong clinic' }), TODAY);
    expect(caseEventInput('DROP_RESPONDENT', dropped, TODAY, NOW)).toMatchObject({
      caseRespondentId: RESPONDENT_ID,
      reason: 'Wrong clinic',
    });
  });

  it('a note over 1,000 characters is refused before sending, in the route\'s own words', () => {
    const decision = { event: 'RECORD_DECISION', requiresReason: false, takesNote: true };
    const ok = caseEventRequestBody(form({ ...decision, reason: 'a'.repeat(1000) }), TODAY);
    expect(noteTooLong(ok)).toBeNull();

    const long = caseEventRequestBody(form({ ...decision, reason: 'a'.repeat(1400) }), TODAY);
    // Sent whole, never cut: the form refuses it, and so would the route.
    expect((long.reason as string).length).toBe(1400);
    expect(noteTooLong(long)).toBe(REASON_TOO_LONG);
    expect(() => caseEventInput('RECORD_DECISION', long, TODAY, NOW)).toThrow(REASON_TOO_LONG);

    const hold = caseEventRequestBody(form({ reason: 'b'.repeat(1001) }), TODAY);
    expect(noteTooLong(hold)).toBe(REASON_TOO_LONG);
    expect(noteTooLong(caseEventRequestBody(form({ event: 'MARK_COMPLETE_ON_ARRIVAL', requiresReason: false }), TODAY))).toBeNull();
  });
});
