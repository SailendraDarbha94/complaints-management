-- 0026_rti_due_on_safe_side.sql
--
-- Two RTI deadlines the register showed LATER than the Act allows. The module's own rule
-- (0011, rti-clock.ts) is that every imprecision falls on the safe side - the date shown
-- is never later than the true one - and both of these broke it.
--
-- 1. FORTY-EIGHT HOURS WAS STORED AS TWO DAYS. An application received at 16:00 on the
--    22nd is due by 16:00 on the 24th; "due on the 24th" let a despatch at 18:00 that day
--    be recorded as on time. A date column cannot hold an hour, so the safe date is the
--    day after receipt, which is never later than the true deadline whatever the hour.
--
-- 2. FORTY DAYS STARTED WITH THE INTENTION, NOT THE NOTICE. s.11(3) allows forty days
--    "if the third party has been given an opportunity to make representation" - that is,
--    once the s.11(1) notice has gone. Keyed on the intention, the officer's "I intend to
--    disclose this" moved the deadline to forty days on its own, with no notice ever sent,
--    and even when pressed after the thirty days had already run out it cleared a deemed
--    refusal and its penalty from the screen. Now forty days applies only when the notice
--    is recorded as sent, and sent while the thirty days (plus any excluded fee period)
--    were still running. The service also refuses the intention after expiry.
--
-- The fee exclusion is unchanged. PostgreSQL 17 changes a generated column's expression
-- in place (SET EXPRESSION), recomputing every row; there were no RTI applications in the
-- live register when this was written.

ALTER TABLE public.rti_request
  ALTER COLUMN due_on SET EXPRESSION AS (
    received_on
    + (CASE WHEN life_or_liberty THEN 1
            WHEN third_party_notice_sent_on IS NOT NULL
                 AND third_party_notice_sent_on
                     <= received_on + 30 + COALESCE(further_fee_paid_on - further_fee_intimated_on, 0)
              THEN 40
            ELSE 30 END)
    + COALESCE(further_fee_paid_on - further_fee_intimated_on, 0)
  );

COMMENT ON COLUMN public.rti_request.due_on IS
  'Derived. receipt + 30; or + 40 once the s.11(1) notice is sent within those 30 days; '
  'or + 1 for life or liberty (48 hours, never later than the true deadline); plus any '
  'period excluded under s.7(3)(a) while a further fee was outstanding.';
