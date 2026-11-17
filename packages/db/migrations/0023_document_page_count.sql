-- 0023_document_page_count.sql
--
-- How many pages each paper has, for the Case history.
--
-- The committee copy lists the dentist's explanation and the expert report rather than
-- reproducing them: members still read them in full, from a photocopy or an attachment.
-- "Explanation of Dr X, 14 pages" tells the officer how much to copy and tells a member
-- that the bundle in front of them is whole. Counting pages means opening the file, so it
-- is done once, when the paper is filed (DocumentsService.commit, with pdf-lib, as the
-- mail assistant opens a PDF), and kept here rather than repeated on every print.
--
-- One count per version, because a new version is a different file. A picture is one
-- page. NULL is "not counted": every paper filed before this migration, until the one-off
-- count has been run (pnpm --filter @ksdc/core documents:count-pages, a dry run unless
-- --confirm), and a PDF that would not open, which is still stored exactly as received.
-- The history then prints no count rather than a guess.
--
-- Nullable with no default, so adding it is a catalogue change and rewrites nothing. The
-- CHECK keeps a count a count. Table-level grants from 0000/0001 cover the new column,
-- and the audit trigger already records every change to document_version.
--
-- Expand-only. IF NOT EXISTS and the guarded constraint make it safe to run twice.

ALTER TABLE public.document_version
  ADD COLUMN IF NOT EXISTS page_count integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'document_version_page_count_positive'
      AND conrelid = 'public.document_version'::regclass
  ) THEN
    ALTER TABLE public.document_version
      ADD CONSTRAINT document_version_page_count_positive
      CHECK (page_count IS NULL OR page_count > 0);
  END IF;
END
$$;

COMMENT ON COLUMN public.document_version.page_count IS
  'Pages in this version of the file: counted on filing for a PDF, 1 for a picture. NULL: '
  'filed before migration 0023 and not yet counted, or a PDF that could not be opened.';
