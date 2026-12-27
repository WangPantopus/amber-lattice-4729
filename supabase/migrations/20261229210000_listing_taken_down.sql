BEGIN;

-- Backwards compatible: yes. Pantopus takes an item off sale after a report (Admin > Reports): since when. It is put away then (status
-- archived, unless it was sold), its page opens only for its seller and whoever bought it, and its seller can't put it back on sale.
-- Nothing is taken down by this step, and the released apps read a listing that is put away as they do now.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS taken_down_at timestamptz;
COMMENT ON COLUMN public."Listing".taken_down_at IS 'When a Pantopus admin took it off sale after a report; its seller can''t put it back.';

NOTIFY pgrst, 'reload schema';
COMMIT;
