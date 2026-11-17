-- 0025_case_history_copy.sql
--
-- Numbered, frozen copies of the Case history (docs/case-history-plan.md section 2.2,
-- "Step 4 additions"; the officer's decisions 4 and 5 of 17 November 2026).
--
-- Anything that leaves the officer's desk goes as a NUMBERED COPY: issued to a named
-- person, for a stated purpose, with a number from its own series (KSDC/CH/2026-27/0001)
-- and the history exactly as it stood, frozen, so that the same copy can be reprinted
-- years later word for word, as long as the page's layout is unchanged (a new layout
-- keeps the old one for copies already issued: plan section 2.7). Before a sitting the
-- officer issues one numbered committee copy per member, each with the member's name in
-- its footer.
--
-- WHY THE WORDING IS FROZEN, NOT ONLY THE FACTS. The snapshot is the projected history
-- the copy printed - its sentences and labels included - not the rows it was built from.
-- Rebuilding a copy from the rows later would print today's wording and today's rules,
-- and a reprint must be the copy that went out, not a new one that resembles it.
--
-- WHAT THE FINGERPRINT IS. content_sha256 is the SHA-256 of the snapshot's canonical JSON.
-- The same record gives the same fingerprint, so it shows which state of the record a copy
-- came from. Reopening a copy re-computes it and checks it, and the recipient, question,
-- issuer and replacement printed beside it, against the hash-chained EXPORT_ISSUED event
-- written when the copy was issued - not against this row alone, which anyone able to
-- rewrite the snapshot could rewrite to agree with itself. It is NOT a seal: it does not prove who made a copy or who wrote anything in it
-- (docs/case-history-plan.md section 2.7). chain_seq_before is the audit chain's head just
-- before the copy was issued, from which "changes since this copy" are counted.
--
-- NEVER CHANGED, NEVER REMOVED. A copy that was wrong is REPLACED by a new copy, with a
-- reason (replaces_copy_id and replacement_reason, both or neither). The table is
-- append-only three times over: no UPDATE or DELETE grant for the application, a trigger
-- that raises for anyone at all (the owner and a superuser included), and the audit
-- trigger, which copies every issued copy whole into the append-only trail.

CREATE TABLE IF NOT EXISTS public.case_history_copy (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  council_id          uuid NOT NULL REFERENCES public.council(id) ON DELETE RESTRICT,
  case_file_id        uuid NOT NULL REFERENCES public.case_file(id) ON DELETE RESTRICT,
  -- KSDC/CH/2026-27/0001: allocated from number_sequence (series CASE_HISTORY) and
  -- recorded in number_allocation, as the RTI register's numbers are.
  copy_no             text NOT NULL,

  -- --- What the copy is ---------------------------------------------------
  copy                text NOT NULL,
  purpose             text NOT NULL,
  recipient           text NOT NULL,
  -- A per-member committee copy: the member's account. NULL for anyone else, including a
  -- member who has no account (their name is typed as the recipient).
  recipient_user_id   uuid REFERENCES public.app_user(id) ON DELETE RESTRICT,
  -- "The committee is asked: ...", committee copies only. Typed on the page and kept
  -- nowhere else: this is the only place it is ever stored.
  question            text,
  -- What the officer ticked: {"complaint": bool, "letters": bool}.
  options             jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- --- Content ------------------------------------------------------------
  snapshot            jsonb NOT NULL,
  content_sha256      text NOT NULL,
  format_version      integer NOT NULL,

  -- --- Record position ----------------------------------------------------
  chain_seq_before    bigint NOT NULL,

  -- --- Replacement --------------------------------------------------------
  replaces_copy_id    uuid REFERENCES public.case_history_copy(id) ON DELETE RESTRICT,
  replacement_reason  text,

  -- --- Issue --------------------------------------------------------------
  issued_at           timestamptz NOT NULL DEFAULT now(),
  issued_by           uuid REFERENCES public.app_user(id) ON DELETE RESTRICT,
  -- The issuer's name as the copy printed it, frozen with it: a later change to the
  -- account's name must not change a reprint of a copy that has already gone out.
  issued_by_name      text,

  CONSTRAINT case_history_copy_copy_ck CHECK (copy IN ('office', 'committee')),
  CONSTRAINT case_history_copy_purpose_ck CHECK (purpose IN ('office_record', 'committee', 'outside')),
  CONSTRAINT case_history_copy_recipient_ck CHECK (btrim(recipient) <> ''),
  -- A member's own copy is a committee copy, issued to them as a member.
  CONSTRAINT case_history_copy_member_ck
    CHECK (recipient_user_id IS NULL OR (copy = 'committee' AND purpose = 'committee')),
  -- The question is put to the committee, so it is printed on the committee copy only.
  CONSTRAINT case_history_copy_question_ck CHECK (question IS NULL OR copy = 'committee'),
  CONSTRAINT case_history_copy_sha256_ck CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT case_history_copy_format_ck CHECK (format_version > 0),
  CONSTRAINT case_history_copy_chain_ck CHECK (chain_seq_before >= 0),
  -- A replacement says what it replaces and why, both or neither.
  CONSTRAINT case_history_copy_replacement_ck
    CHECK ((replaces_copy_id IS NULL) = (replacement_reason IS NULL)),
  CONSTRAINT case_history_copy_reason_ck
    CHECK (replacement_reason IS NULL OR btrim(replacement_reason) <> ''),
  CONSTRAINT case_history_copy_not_itself_ck CHECK (replaces_copy_id IS NULL OR replaces_copy_id <> id),
  CONSTRAINT case_history_copy_issuer_ck
    CHECK ((issued_by IS NULL) = (issued_by_name IS NULL) AND (issued_by_name IS NULL OR btrim(issued_by_name) <> ''))
);

-- One number, one copy, per council: the series is the council's.
CREATE UNIQUE INDEX IF NOT EXISTS case_history_copy_no_uq
  ON public.case_history_copy (council_id, copy_no);

-- A copy is replaced at most once; a later correction replaces the replacement.
CREATE UNIQUE INDEX IF NOT EXISTS case_history_copy_replaces_uq
  ON public.case_history_copy (replaces_copy_id) WHERE replaces_copy_id IS NOT NULL;

-- The case page's "Issued copies" list.
CREATE INDEX IF NOT EXISTS case_history_copy_case_ix
  ON public.case_history_copy (council_id, case_file_id, issued_at);

COMMENT ON TABLE public.case_history_copy IS
  'Numbered, frozen copies of the Case history, each issued to a named person for a stated '
  'purpose. Append-only: a wrong copy is replaced, with a reason, never changed.';
COMMENT ON COLUMN public.case_history_copy.content_sha256 IS
  'SHA-256 of the snapshot as canonical JSON. Shows which state of the record the copy came '
  'from; checked on reopening against the EXPORT_ISSUED audit event. Not a seal: it proves '
  'nothing about who wrote it.';
COMMENT ON COLUMN public.case_history_copy.chain_seq_before IS
  'The audit chain head just before the copy was issued; later case events are counted from it.';

-- ---------------------------------------------------------------------------
-- Never changed, never removed - for anyone
-- ---------------------------------------------------------------------------
--
-- The grants below withhold UPDATE and DELETE from the application. This raises for
-- everyone else too - the owner running a migration, a superuser in psql - as the audit
-- trail's own trigger does (0001_rls_and_audit.sql). TRUNCATE is refused the same way.

CREATE OR REPLACE FUNCTION public.case_history_copy_reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION
    'case_history_copy is append-only (attempted %). An issued copy is never changed: issue a replacement, with a reason.',
    TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS case_history_copy_immutable ON public.case_history_copy;
CREATE TRIGGER case_history_copy_immutable
  BEFORE UPDATE OR DELETE ON public.case_history_copy
  FOR EACH ROW EXECUTE FUNCTION public.case_history_copy_reject_mutation();

DROP TRIGGER IF EXISTS case_history_copy_no_truncate ON public.case_history_copy;
CREATE TRIGGER case_history_copy_no_truncate
  BEFORE TRUNCATE ON public.case_history_copy
  FOR EACH STATEMENT EXECUTE FUNCTION public.case_history_copy_reject_mutation();

-- ---------------------------------------------------------------------------
-- Row-level security and the audit trigger
-- ---------------------------------------------------------------------------
--
-- The two loops from 0001, re-run exactly as 0011, 0013 and 0017 do. They are snapshots,
-- not standing rules: a new table carrying council_id has NO tenant isolation and NO audit
-- trail until a migration re-runs them. 0017 was the last migration to add a table.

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
-- Grants
-- ---------------------------------------------------------------------------
--
-- Read and add, nothing else. The REVOKE is required, not tidiness: 0001's default
-- privileges grant UPDATE on every new table to app_rw, and 0001 revoked DELETE only from
-- the tables that existed then.
GRANT SELECT, INSERT ON public.case_history_copy TO app_rw;
REVOKE UPDATE, DELETE, TRUNCATE ON public.case_history_copy FROM app_rw;

-- Not for the phone app. A committee member's copy is given to them on paper by the
-- officer; the frozen office copies carry every phone number and the officer's remarks.
REVOKE ALL ON public.case_history_copy FROM anon, authenticated;
