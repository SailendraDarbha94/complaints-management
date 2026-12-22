import { describe, expect, it } from 'vitest';
import { predictDueOn, rtiClock, statutoryPeriodDays } from './rti-clock.js';

/**
 * The clock, on its own, with no database.
 *
 * These are the sums that decide whether a named officer loses Rs 250 a day out of their
 * salary, so they are tested against the section numbers rather than against what the code
 * currently does.
 */

const base = {
  receivedOn: '2026-04-01',
  dueOn: '2026-05-01', // 1 April + 30 days
};

describe('the statutory period', () => {
  it('is thirty days on an ordinary application (s.7(1))', () => {
    expect(statutoryPeriodDays({ receivedOn: '2026-04-01' })).toBe(30);
    expect(predictDueOn({ receivedOn: '2026-04-01' })).toBe('2026-05-01');
  });

  it('is forty days once the s.11(1) notice has gone, within the thirty days', () => {
    // s.11(3): forty days "if the third party has been given an opportunity to make
    // representation". A net gain of ten days only - and the third party may use ten of them.
    expect(statutoryPeriodDays({ receivedOn: '2026-04-01', thirdPartyNoticeSentOn: '2026-04-05' })).toBe(40);
    expect(predictDueOn({ receivedOn: '2026-04-01', thirdPartyNoticeSentOn: '2026-04-05' })).toBe('2026-05-11');
    // On the thirtieth day itself, still in time.
    expect(statutoryPeriodDays({ receivedOn: '2026-04-01', thirdPartyNoticeSentOn: '2026-05-01' })).toBe(40);
  });

  it('stays thirty days on the intention alone, or with a notice sent after the thirty ran out', () => {
    // The intention used to lengthen the period by itself, notice or no notice.
    expect(statutoryPeriodDays({ receivedOn: '2026-04-01' })).toBe(30);
    expect(statutoryPeriodDays({ receivedOn: '2026-04-01', thirdPartyNoticeSentOn: '2026-05-02' })).toBe(30);
    // An excluded fee period counts towards "within the thirty days".
    expect(
      statutoryPeriodDays({
        receivedOn: '2026-04-01',
        furtherFeeIntimatedOn: '2026-04-05',
        furtherFeePaidOn: '2026-04-12',
        thirdPartyNoticeSentOn: '2026-05-05',
      }),
    ).toBe(40);
  });

  it('is the day after receipt where life or liberty is accepted - never later than 48 hours - and beats the forty', () => {
    // Received at 16:00 on 1 April, due by 16:00 on the 3rd: "the 3rd" would let an evening
    // despatch on the 3rd count as on time. The 2nd never can be late.
    expect(
      statutoryPeriodDays({ receivedOn: '2026-04-01', lifeOrLiberty: true, thirdPartyNoticeSentOn: '2026-04-01' }),
    ).toBe(1);
    expect(predictDueOn({ receivedOn: '2026-04-01', lifeOrLiberty: true })).toBe('2026-04-02');
  });

  it('excludes the period a further fee was outstanding, and nothing else (s.7(3)(a))', () => {
    expect(
      predictDueOn({
        receivedOn: '2026-04-01',
        furtherFeeIntimatedOn: '2026-04-05',
        furtherFeePaidOn: '2026-04-12',
      }),
    ).toBe('2026-05-08'); // 30 + the seven days it was outstanding
  });

  it('excludes nothing while the fee is intimated and unpaid', () => {
    // Deliberate, and stated in the migration: the date shown is EARLIER than the true
    // one. An officer who sees a nearer deadline acts sooner, and the alternative is a
    // deadline that recedes indefinitely while an unpaid fee sits there.
    expect(predictDueOn({ receivedOn: '2026-04-01', furtherFeeIntimatedOn: '2026-04-05' })).toBe(
      '2026-05-01',
    );
  });
});

describe('a stopped clock, and a transfer', () => {
  it('is not a deemed refusal, and accrues nothing, while a further fee is unpaid past the date shown', () => {
    // The date shown is the thirty days with nothing excluded yet - earlier than the true
    // deadline, which is not known until they pay.
    const clock = rtiClock({ ...base, furtherFeeIntimatedOn: '2026-04-20' }, '2026-05-22');
    expect(clock.onFeeHold).toBe(true);
    expect(clock.deemedRefusal).toBe(false);
    expect(clock.penaltyExposureRupees).toBe(0);
    expect(clock.warnings.join(' ')).not.toMatch(/deemed refusal|days? left/);
    expect(clock.warnings.join(' ')).toMatch(/excluded under s\.7\(3\)\(a\)/);
  });

  it('stops the s.20(1) exposure on the day of a transfer, not on the letter after it', () => {
    // Transferred on day three; today is three weeks past the date.
    const onTime = rtiClock({ ...base, transferredOn: '2026-04-04' }, '2026-05-22');
    expect(onTime.deemedRefusal).toBe(false);
    expect(onTime.penaltyExposureRupees).toBe(0);
    // The letter telling the applicant, sent late, changes nothing.
    expect(rtiClock({ ...base, transferredOn: '2026-04-04', replyDespatchedOn: '2026-05-20' }, '2026-05-22').penaltyExposureRupees).toBe(0);
    // A transfer made after the date carries the days up to it, and no more.
    expect(rtiClock({ ...base, transferredOn: '2026-05-05' }, '2026-05-22').penaltyExposureRupees).toBe(4 * 250);
  });
});

describe('where the file stands today', () => {
  it('counts the days left', () => {
    expect(rtiClock(base, '2026-04-20').daysRemaining).toBe(11);
    expect(rtiClock(base, '2026-05-01').daysRemaining).toBe(0);
  });

  it('is not a deemed refusal on the due date itself', () => {
    const c = rtiClock(base, '2026-05-01');
    expect(c.deemedRefusal).toBe(false);
    expect(c.penaltyExposureRupees).toBe(0);
  });

  it('becomes a deemed refusal the day after, and starts counting the penalty', () => {
    const c = rtiClock(base, '2026-05-02');
    expect(c.deemedRefusal).toBe(true);
    expect(c.penaltyExposureRupees).toBe(250);
    expect(c.warnings[0]).toMatch(/deemed refusal/i);
    expect(c.warnings[0]).toMatch(/free of any further charge|free/i);
  });

  it('caps the penalty at Rs 25,000, which arrives at a hundred days', () => {
    expect(rtiClock(base, '2026-08-09').penaltyExposureRupees).toBe(25_000); // 99 days
    expect(rtiClock(base, '2026-08-10').penaltyExposureRupees).toBe(25_000); // 100
    expect(rtiClock(base, '2027-08-10').penaltyExposureRupees).toBe(25_000); // a year on
  });

  it('measures lateness by the DESPATCH, not by the day the decision was taken', () => {
    // A reply decided on the 29th and posted on the 6th is five days late. The Commission
    // asks for the despatch particulars, not for the file note.
    const c = rtiClock({ ...base, replyDespatchedOn: '2026-05-06' }, '2026-06-01');
    expect(c.deemedRefusal).toBe(false);
    expect(c.penaltyExposureRupees).toBe(5 * 250);
  });

  it('has no exposure at all where the reply went out in time', () => {
    const c = rtiClock({ ...base, replyDespatchedOn: '2026-04-28' }, '2026-06-01');
    expect(c.penaltyExposureRupees).toBe(0);
    expect(c.deemedRefusal).toBe(false);
  });
});

describe('the two clocks colliding', () => {
  // The trap. The forty days runs from the council's receipt of the APPLICATION; the third
  // party's ten days runs from THEIR receipt of the NOTICE, which the council does not
  // control and does not learn until the acknowledgement card comes back.
  const withS11 = {
    receivedOn: '2026-04-01',
    dueOn: '2026-05-11',
    intendsToDiscloseThirdPartyOn: '2026-04-03',
    thirdPartyNoticeSentOn: '2026-04-04',
  };

  it('says nothing while the windows do not overlap', () => {
    const c = rtiClock({ ...withS11, thirdPartyNoticeReceivedOn: '2026-04-08' }, '2026-04-09');
    // Their window closes 18 April, three weeks before the deadline.
    expect(c.thirdPartyRepresentationDueOn).toBe('2026-04-18');
    expect(c.warnings.join(' ')).not.toMatch(/representation window/i);
  });

  it('warns when their window closes within three days of the deadline', () => {
    const c = rtiClock({ ...withS11, thirdPartyNoticeReceivedOn: '2026-04-29' }, '2026-04-30');
    expect(c.thirdPartyRepresentationDueOn).toBe('2026-05-09');
    expect(c.warnings.join(' ')).toMatch(/leaving 2 days to decide and dispatch/i);
  });

  it('raises the alarm when their window closes AFTER the statutory deadline', () => {
    const c = rtiClock({ ...withS11, thirdPartyNoticeReceivedOn: '2026-05-04' }, '2026-05-05');
    expect(c.thirdPartyRepresentationDueOn).toBe('2026-05-14'); // after 11 May
    const said = c.warnings.join(' ');
    expect(said).toMatch(/AFTER the statutory deadline/);
    expect(said).toMatch(/cannot be shortened/);
    expect(said).toMatch(/Registrar/);
  });

  it('chases the s.11 notice itself while it has not gone out', () => {
    const c = rtiClock(
      {
        receivedOn: '2026-04-01',
        dueOn: '2026-05-11',
        intendsToDiscloseThirdPartyOn: '2026-04-03',
      },
      '2026-04-04',
    );
    expect(c.thirdPartyNoticeDueOn).toBe('2026-04-06');
    expect(c.warnings.join(' ')).toMatch(/s\.11\(1\) notice/);
  });
});

describe('what it refuses to warn about', () => {
  it('says nothing at all about a healthy application mid-clock', () => {
    // The regression this guards: a warning that the five-day s.6(3) transfer window had
    // closed used to fire on every open application older than five days, which is almost
    // every application for almost all of its life. On a file with nothing whatever the
    // matter with it, that was the only line shown. A healthy file that displays a warning
    // teaches the officer that warnings mean nothing - and this module is nothing but
    // warnings.
    const c = rtiClock({ receivedOn: '2026-04-01', dueOn: '2026-05-01' }, '2026-04-17');
    expect(c.daysRemaining).toBe(14);
    expect(c.warnings).toEqual([]);
    // The date is still computed and still offered to the screens; it is the unprompted
    // nagging that is gone.
    expect(c.transferDueOn).toBe('2026-04-06');
  });
});

describe('the fee', () => {
  it('says the deadline shown is earlier than the true one while the fee is unpaid', () => {
    const c = rtiClock({ ...base, furtherFeeIntimatedOn: '2026-04-10' }, '2026-04-20');
    expect(c.onFeeHold).toBe(true);
    expect(c.warnings.join(' ')).toMatch(/excluded under s\.7\(3\)\(a\)/);
    expect(c.warnings.join(' ')).toMatch(/void under s\.7\(6\)/);
  });

  it('reports the excluded days once it is paid', () => {
    const c = rtiClock(
      {
        receivedOn: '2026-04-01',
        dueOn: '2026-05-08',
        furtherFeeIntimatedOn: '2026-04-05',
        furtherFeePaidOn: '2026-04-12',
      },
      '2026-04-20',
    );
    expect(c.excludedDays).toBe(7);
    expect(c.onFeeHold).toBe(false);
  });
});
