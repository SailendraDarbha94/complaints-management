-- 0027_ethics_notice.sql
--
-- The register of ethics notices: a third book, beside the complaints register and the
-- RTI register.
--
-- The Council writes to a dentist when it finds the dentist breaking the Revised Dentists
-- (Code of Ethics) Regulations, 2014. Nobody complains, nothing is heard, and nothing is
-- chased: the Council finds the violation, finds the dentist's email address (sometimes
-- the hard part), sends the notice, and now and then gets a reply. So this is one row per
-- notice and NO follow-up rows at all - which is why it is not a case kind. Migration 0000
-- reserved 'ethics_notice' as a case_kind, with a reply ladder and a committee stage; no
-- case of that kind was ever opened, and the screens no longer offer one.
--
-- What this file does:
--   1. ethics_notice, the register itself;
--   2. an anchor on correspondence, document and mail_message, so the notice's own letter,
--      the screenshots that prove the violation, and the dentist's reply can hang off it
--      (and a document class for those screenshots);
--   3. the two loops from 0001 again (row-level security, the audit trigger), and grants.
--
-- The lists (source, where it was seen, where the email address came from, how it ended)
-- are text columns with CHECK constraints, not enum types: they are the Council's working
-- vocabulary and will change, and a CHECK is replaced in one statement where an enum value
-- can never be removed.

-- A screenshot of the advertisement is the whole proof of an ethics notice, and it is none
-- of the kinds of paper a complaint has. ADD VALUE is additive and safe inside a
-- transaction in PostgreSQL 12 and later, provided the new value is not used in the same
-- transaction; nothing below files a document.
ALTER TYPE document_class ADD VALUE IF NOT EXISTS 'violation_evidence' BEFORE 'other';

-- ---------------------------------------------------------------------------
-- 1. The register
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ethics_notice (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  council_id                uuid NOT NULL REFERENCES public.council(id) ON DELETE RESTRICT,

  -- KSDC/ETH/2026-27/0007. The ETH series of the same numbering machinery (number_sequence).
  notice_no                 text NOT NULL,
  fiscal_year               text NOT NULL,
  register_sl_no            integer NOT NULL,

  -- How the Council came to know. source_note may name an informant: it stays in the
  -- register and is never printed on the notice.
  found_on                  date NOT NULL,
  source                    text NOT NULL DEFAULT 'council_noticed',
  source_note               text,

  -- The dentist, as the notice is addressed. A snapshot, deliberately: the notice went to
  -- this name at this address, whatever a register of dentists says later.
  dentist_name              text NOT NULL,
  registration_no           text,
  clinic_name               text,
  place                     text,
  address_lines             jsonb NOT NULL DEFAULT '[]'::jsonb,
  email                     text,
  mobile                    text,
  registered_dentist_id     uuid REFERENCES public.registered_dentist(id) ON DELETE SET NULL,

  -- Finding the address is real work. Where it came from is kept, because "how do you
  -- know this is the dentist's address" is the first thing a dentist's lawyer asks.
  email_source              text,
  email_source_note         text,
  search_notes              text,

  -- The violation. `violations` is a snapshot of what was ticked - code, label and clause
  -- numbers as they stood that day - so correcting the list later never rewrites what an
  -- old notice cited.
  violations                jsonb NOT NULL DEFAULT '[]'::jsonb,
  what_was_found            text NOT NULL,
  medium                    text,
  link                      text,

  -- What the notice asks of the dentist.
  asks_to_stop              boolean NOT NULL DEFAULT true,
  asks_for_explanation      boolean NOT NULL DEFAULT false,
  reply_days                integer NOT NULL DEFAULT 7,

  -- The notice itself is a correspondence row; sent_on is the officer's "I have sent this".
  notice_correspondence_id  uuid REFERENCES public.correspondence(id) ON DELETE SET NULL,
  sent_on                   date,
  sent_by                   service_mode,

  -- Afterwards. Recorded when it happens; nothing here is ever chased.
  reply_received_on         date,
  outcome                   text,
  outcome_note              text,
  outcome_on                date,

  -- Opened by mistake. The row and its number stay, as a cancelled case's do.
  cancelled_at              timestamptz,
  cancelled_by              uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  cancellation_reason       text,

  created_at                timestamptz NOT NULL DEFAULT now(),
  created_by                uuid REFERENCES public.app_user(id) ON DELETE SET NULL,
  updated_at                timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ethics_notice_source_ck
    CHECK (source IN ('council_noticed', 'reported_by_dentist', 'reported_by_public',
                      'forwarded_by_authority', 'other')),
  CONSTRAINT ethics_notice_email_source_ck
    CHECK (email_source IS NULL OR email_source IN
           ('registration_records', 'website_or_social', 'phone_call', 'earlier_record', 'other')),
  CONSTRAINT ethics_notice_medium_ck
    CHECK (medium IS NULL OR medium IN
           ('instagram', 'facebook', 'youtube', 'whatsapp', 'website', 'google_listing',
            'newspaper', 'signboard', 'pamphlet', 'clinic_visit', 'other')),
  CONSTRAINT ethics_notice_outcome_ck
    CHECK (outcome IS NULL OR outcome IN
           ('complied', 'explained', 'disputed', 'no_reply', 'withdrawn', 'other')),

  -- A notice that asks for nothing is not a notice.
  CONSTRAINT ethics_notice_asks_something
    CHECK (asks_to_stop OR asks_for_explanation),
  CONSTRAINT ethics_notice_reply_days_ck
    CHECK (reply_days BETWEEN 1 AND 90),

  -- Sent is a date AND a way of sending, together or not at all.
  CONSTRAINT ethics_notice_sent_needs_mode
    CHECK ((sent_on IS NULL) = (sent_by IS NULL)),
  -- "Sent by email" to nobody is the mistake this register exists to prevent.
  CONSTRAINT ethics_notice_email_needs_address
    CHECK (sent_by IS DISTINCT FROM 'email'::service_mode OR email IS NOT NULL),

  -- Nothing can come back from a notice that never went.
  CONSTRAINT ethics_notice_reply_needs_sent
    CHECK (reply_received_on IS NULL OR sent_on IS NOT NULL),
  CONSTRAINT ethics_notice_outcome_needs_sent
    CHECK (outcome IS NULL OR sent_on IS NOT NULL),
  CONSTRAINT ethics_notice_outcome_needs_date
    CHECK ((outcome IS NULL) = (outcome_on IS NULL)),

  -- A cancelled number must always be able to say why, and a notice that went out was not
  -- opened by mistake: the Council withdrawing it afterwards is an outcome, not a cancel.
  CONSTRAINT ethics_notice_cancelled_needs_reason
    CHECK (cancelled_at IS NULL OR cancellation_reason IS NOT NULL),
  CONSTRAINT ethics_notice_cancelled_only_unsent
    CHECK (cancelled_at IS NULL OR sent_on IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS ethics_notice_no_uq
  ON public.ethics_notice (council_id, notice_no);
CREATE UNIQUE INDEX IF NOT EXISTS ethics_notice_sl_uq
  ON public.ethics_notice (council_id, fiscal_year, register_sl_no);
-- "Has this dentist had a notice before?" - by registration number where there is one,
-- by name where there is not.
CREATE INDEX IF NOT EXISTS ethics_notice_reg_ix
  ON public.ethics_notice (council_id, registration_no) WHERE registration_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS ethics_notice_name_ix
  ON public.ethics_notice (council_id, lower(dentist_name));
-- The two working lists: not yet sent.
CREATE INDEX IF NOT EXISTS ethics_notice_unsent_ix
  ON public.ethics_notice (council_id, created_at)
  WHERE sent_on IS NULL AND cancelled_at IS NULL;

COMMENT ON TABLE public.ethics_notice IS
  'One row per notice sent to a dentist for breaking the Code of Ethics. No follow-ups: '
  'the Council sends the notice and records a reply if one comes.';
COMMENT ON COLUMN public.ethics_notice.source_note IS
  'Who told the Council, where somebody did. Never printed on the notice.';
COMMENT ON COLUMN public.ethics_notice.violations IS
  'Snapshot of what was ticked: [{code, label, clauses[]}] as the list stood that day.';

-- ---------------------------------------------------------------------------
-- 2. Anchors on existing tables
-- ---------------------------------------------------------------------------
--
-- Additive, exactly as 0011 did for RTI: every existing row keeps a NULL here and behaves
-- as before.

ALTER TABLE public.correspondence
  ADD COLUMN IF NOT EXISTS ethics_notice_id uuid;
ALTER TABLE public.document
  ADD COLUMN IF NOT EXISTS ethics_notice_id uuid;
-- The notice an email was filed under: a dentist's reply. Which notice an unfiled email
-- might answer is worked out when it is read (its number in the subject, or the address
-- the notice went to), not stored: a suggestion kept from arrival goes stale the day a
-- notice is sent, and nothing files itself under a notice anyway.
ALTER TABLE public.mail_message
  ADD COLUMN IF NOT EXISTS ethics_notice_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'correspondence_ethics_notice_fk') THEN
    ALTER TABLE public.correspondence
      ADD CONSTRAINT correspondence_ethics_notice_fk
      FOREIGN KEY (ethics_notice_id) REFERENCES public.ethics_notice(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_ethics_notice_fk') THEN
    ALTER TABLE public.document
      ADD CONSTRAINT document_ethics_notice_fk
      FOREIGN KEY (ethics_notice_id) REFERENCES public.ethics_notice(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mail_message_ethics_notice_fk') THEN
    ALTER TABLE public.mail_message
      ADD CONSTRAINT mail_message_ethics_notice_fk
      FOREIGN KEY (ethics_notice_id) REFERENCES public.ethics_notice(id) ON DELETE RESTRICT;
  END IF;

  -- A letter, a paper or an email belongs to one book. A notice's rows carry no case and
  -- no RTI application.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'correspondence_ethics_notice_alone') THEN
    ALTER TABLE public.correspondence
      ADD CONSTRAINT correspondence_ethics_notice_alone
      CHECK (ethics_notice_id IS NULL OR (case_file_id IS NULL AND rti_request_id IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_ethics_notice_alone') THEN
    ALTER TABLE public.document
      ADD CONSTRAINT document_ethics_notice_alone
      CHECK (ethics_notice_id IS NULL OR (case_file_id IS NULL AND rti_request_id IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mail_message_ethics_notice_alone') THEN
    ALTER TABLE public.mail_message
      ADD CONSTRAINT mail_message_ethics_notice_alone
      CHECK (ethics_notice_id IS NULL OR case_file_id IS NULL);
  END IF;
END
$$;

-- "Filed" used to mean "filed on a case". It now means filed on a case or on a notice.
-- The constraint is replaced, not loosened: a filed message with neither is still refused.
ALTER TABLE public.mail_message DROP CONSTRAINT IF EXISTS mail_filed_needs_case;
ALTER TABLE public.mail_message
  ADD CONSTRAINT mail_filed_needs_case
  CHECK (status <> 'filed'
         OR ((case_file_id IS NOT NULL OR ethics_notice_id IS NOT NULL) AND filed_at IS NOT NULL));

CREATE INDEX IF NOT EXISTS correspondence_ethics_notice_ix
  ON public.correspondence (council_id, ethics_notice_id, created_at)
  WHERE ethics_notice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS document_ethics_notice_ix
  ON public.document (council_id, ethics_notice_id, created_at)
  WHERE ethics_notice_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS mail_message_ethics_notice_ix
  ON public.mail_message (council_id, ethics_notice_id)
  WHERE ethics_notice_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Row-level security and the audit trigger
-- ---------------------------------------------------------------------------
--
-- The two loops from 0001, re-run exactly as 0011, 0013, 0017 and 0025 do. They are
-- snapshots, not standing rules: a new table carrying council_id has NO tenant isolation
-- and NO audit trail until a migration re-runs them.

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND a.attname = 'council_id'
      AND NOT a.attisdropped
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS council_isolation ON public.%I', r.table_name);
    EXECUTE format($p$
      CREATE POLICY council_isolation ON public.%I
        USING (council_id = public.current_council_id())
        WITH CHECK (council_id = public.current_council_id())
    $p$, r.table_name);
  END LOOP;
END
$$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname AS table_name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND a.attname = 'council_id'
      AND NOT a.attisdropped
      AND c.relname NOT IN ('job_run', 'notification_log')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_row ON public.%I', r.table_name);
    EXECUTE format(
      'CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION audit.row_trigger()',
      r.table_name
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------
--
-- Read, add and amend; never delete. Said out loud for the same reason 0011 says it.
GRANT SELECT, INSERT, UPDATE ON public.ethics_notice TO app_rw;
REVOKE DELETE, TRUNCATE ON public.ethics_notice FROM app_rw;

-- Not for the phone app. A committee member reads a case before a sitting; who the
-- Council has written to about their advertising is not part of that.
REVOKE ALL ON public.ethics_notice FROM anon, authenticated;
