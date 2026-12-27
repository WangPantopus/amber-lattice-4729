-- Backwards compatible: yes. One more partial index on a server-only table; no column, row, function or policy changes. A
-- backend that doesn't know it reads and writes imports as before.
--
-- The daily cleanup of catalog imports (backend/jobs/catalogImportCleanup.js) clears what was read a week after it was.
-- idx_bcij_expires covers the imports still waiting or failed. This covers the rest of what it looks for: an import left
-- running by a server that went away, and a published one whose items are still kept. A cleared import leaves the index, so
-- it stays the size of one week's imports however many there have been.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_bcij_expires_kept ON public."BusinessCatalogImportJob" (expires_at)
  WHERE status = 'running' OR extracted_items <> '[]'::jsonb;

COMMIT;
