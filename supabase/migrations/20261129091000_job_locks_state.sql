-- Backwards compatible: yes. One new nullable column; nothing that exists reads or writes it.
--
-- A job's row in job_locks may carry what the job needs to remember between runs. The Pulse search index's catch-up
-- (backend/services/pulse/searchIndex.js) keeps how far it has read here, per kind: it used to work that out from the
-- newest row in the index, which jumps ahead whenever a recent post is indexed and then never returns to what it
-- skipped, and never moves past 500 rows in a row that are not listed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.job_locks ADD COLUMN IF NOT EXISTS state jsonb;

COMMENT ON COLUMN public.job_locks.state IS
  'What the job keeps between runs (for example how far a catch-up has read). Only the server reads it.';

COMMIT;
