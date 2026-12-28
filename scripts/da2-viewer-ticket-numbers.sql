-- Apply once before Viewer 1.29.7. Keep message references, receipts and old
-- review URLs on their original keys. Only the ticket table allocates numbers.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE community.web_support_tickets ADD COLUMN ticket_no bigint;

-- Preserve pre-migration numbers (including gaps). Number shared-sequence
-- tickets in creation order, independently for each imported run.
WITH numbered AS (
  SELECT run_id, id,
    coalesce(max(id) FILTER (WHERE id <= 1000000000) OVER (PARTITION BY run_id), 0)
    + count(*) FILTER (WHERE id > 1000000000) OVER (
        PARTITION BY run_id ORDER BY created_at, id
      ) AS next_no
  FROM community.web_support_tickets
)
UPDATE community.web_support_tickets t
SET ticket_no = CASE WHEN t.id <= 1000000000 THEN t.id ELSE n.next_no END
FROM numbered n WHERE (t.run_id, t.id) = (n.run_id, n.id);

ALTER TABLE community.web_support_tickets
  ALTER COLUMN ticket_no SET NOT NULL,
  ADD UNIQUE (run_id, ticket_no),
  ADD CHECK (ticket_no BETWEEN 1 AND 1000000000 AND (id = ticket_no OR id > 1000000000));
ALTER TABLE community.web_support_tickets
  ALTER COLUMN ticket_no ADD GENERATED ALWAYS AS IDENTITY (MAXVALUE 1000000000);
SELECT setval(pg_get_serial_sequence('community.web_support_tickets','ticket_no'),
              coalesce(max(ticket_no), 0) + 1, false)
FROM community.web_support_tickets;
COMMIT;
