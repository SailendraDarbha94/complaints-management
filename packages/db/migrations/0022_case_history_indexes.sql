-- 0022_case_history_indexes.sql
--
-- Two indexes the Case history needs, because it now runs every time a case page opens.
--
-- The history finds, for each paper on the case, the attachment that created it
-- (mail_attachment.document_id), and for each letter the Council sent, the copy of it that
-- reached the intake mailbox (mail_message.correspondence_id). Both are looked up one row
-- at a time inside a LATERAL ... LIMIT 1, which Postgres cannot turn into a join. Neither
-- column had an index - mail_attachment was indexed only by (council_id, mail_message_id),
-- in 0013 - so each paper scanned every attachment the council had ever received, and
-- each letter every message. A case page would then slow down as the mailbox grew,
-- although the case itself had not changed.
--
-- Partial, because most attachments never become a paper (signature logos, refused
-- types) and most mail is not a copy of a Council letter: only the rows that point at
-- something are indexed. Council first, as every query here names the council.
--
-- Expand-only. IF NOT EXISTS makes it safe to run twice. No data changes.

CREATE INDEX IF NOT EXISTS mail_attachment_document_ix
  ON public.mail_attachment (council_id, document_id)
  WHERE document_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS mail_message_correspondence_ix
  ON public.mail_message (council_id, correspondence_id)
  WHERE correspondence_id IS NOT NULL;
