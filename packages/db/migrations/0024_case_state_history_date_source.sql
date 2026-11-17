-- 0024_case_state_history_date_source.sql
--
-- Where the date of each step came from, and when the step was entered, for the history
-- rows that stand alone in the Case history; and where the sent date of each letter came
-- from (correspondence.sent_date_source, below).
--
-- Recording a step now asks "When did this happen?" and "How do you know?" (recorded as
-- it happened, from the paper register, or the officer's estimate). A step that writes a
-- milestone already keeps the answer in case_milestone.date_source, and the history line
-- it folds into carries the milestone's mark. But putting a case on hold, lifting the
-- hold, dropping a respondent and the register's own "ready for the committee" write no
-- milestone: case_state_history was their only row, and it had nowhere to keep the
-- answer. So a hold typed in from the paper register printed as though it had been
-- recorded on the day.
--
-- date_source: nullable with NO default, deliberately. Every row written before this
-- migration is NULL, and the history prints NULL unmarked - the truth about those rows is
-- that nobody was asked. A default of 'recorded' would claim, for every old row, an answer
-- nobody gave. Every writer after this migration states it (CaseLifecycleService.apply,
-- the "ready for the committee" row it raises, cancel and restore, and intake).
--
-- recorded_at: when the row was entered, which is not when it says it happened once a
-- date can be typed. A backdated hold is stored at the typed day (06:00 UTC, midday in
-- Bengaluru) with no milestone to lend it an entry time, and the history orders the steps
-- of one day by when they were entered (docs/case-history-plan.md section 2.1.2, rule 3).
-- NOT NULL DEFAULT now(): the transaction's own time, the same instant as the
-- case_milestone.recorded_at its step writes. Adding it fills every existing row with the
-- moment this migration ran, which is not when those rows were entered; the history
-- reads recorded_at only where date_source is set, and falls back to occurred_at for the
-- older rows (until this migration, the moment their button was pressed). No UPDATE
-- back-fills the old rows: it would put one audit row per history row on the chain for a
-- value that says nothing.
--
-- Members' grants are unchanged: 0010 withholds case_state_history from them, and the
-- table-level grants from 0000/0001 cover the new columns for app_rw. The audit trigger
-- already records every insert.
--
-- correspondence.sent_date_source: the same answer for a letter, from "I have sent this".
-- A letter that moves the case (a request for papers, a notice) hands the answer to its
-- step, whose milestone keeps it. But an acknowledgement, a summons, a closure intimation
-- and the rest move nothing: their own sent_at was the only date, and the answer had
-- nowhere to go, so a letter typed in from the dispatch book printed as though it was sent
-- on the day it was recorded. Nullable with no default, for the same reason as above:
-- letters confirmed before this migration were never asked, and print unmarked.
-- CorrespondenceService.markSent writes it for every letter. app_rw's table-level grants
-- cover it; members are already refused the whole table (0010).
--
-- Expand-only. IF NOT EXISTS makes it safe to run twice.

ALTER TABLE public.case_state_history
  ADD COLUMN IF NOT EXISTS date_source public.date_source;

ALTER TABLE public.case_state_history
  ADD COLUMN IF NOT EXISTS recorded_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN public.case_state_history.date_source IS
  'Where the date of this step came from: recorded as it happened, from the physical '
  'register, or estimated by the officer. NULL: written before migration 0024, when the '
  'question was not asked; printed unmarked.';

COMMENT ON COLUMN public.case_state_history.recorded_at IS
  'When this row was entered. Rows written before migration 0024 hold the moment that '
  'migration ran, not their entry time; read it only where date_source is set.';

ALTER TABLE public.correspondence
  ADD COLUMN IF NOT EXISTS sent_date_source public.date_source;

COMMENT ON COLUMN public.correspondence.sent_date_source IS
  'Where the date in sent_at came from: recorded as it happened, from the physical '
  'register (the dispatch book), or estimated by the officer. NULL: unsent, or confirmed '
  'before migration 0024; printed unmarked.';
