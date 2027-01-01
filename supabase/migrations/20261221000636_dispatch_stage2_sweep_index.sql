-- Backwards compatible: yes. Additive only: one index on "Dispatch". No table, column, row, function, policy or
-- privilege changes; every backend reads and writes as before.
--
-- Real-World Dispatch, Stage 2: the two five-minute jobs (jobs/dispatchSweep.js, services/dispatch/goods/sweeper.js)
-- read dispatches by status, oldest or newest move first (and, for the closed ones, only those that moved in the last
-- days). No index served that: each read was a scan and a sort of the whole table, which only ever grows.
--
-- The index reads "Dispatch" once under its lock; the table is small and lock_timeout bounds the wait.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_dispatch_status_updated
  ON public."Dispatch" (status, updated_at);

COMMIT;
