-- Backwards compatible: yes. Two columns become nullable and their foreign keys clear the column instead of deleting
-- the row. No column, table, grant or policy changes, and every deployed reader already accepts a missing reporter.
--
-- Business catalog v2 (docs/product/business-catalog-v2). An accepted "BusinessListingReport" is what hides a closed
-- listing or carries its corrected address, and an approved "BusinessListingSubmission" is the listing itself. Both
-- rows were deleted with the account that sent them (ON DELETE CASCADE), so one person closing their account put a
-- hidden listing back on the map, dropped an address correction, or removed an approved business. The decision now
-- outlives the person: the row stays and only who sent it is forgotten.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessListingReport"
  ALTER COLUMN reporter_user_id DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS "BusinessListingReport_reporter_user_id_fkey";
ALTER TABLE public."BusinessListingReport"
  ADD CONSTRAINT "BusinessListingReport_reporter_user_id_fkey"
  FOREIGN KEY (reporter_user_id) REFERENCES public."User"(id) ON DELETE SET NULL;

ALTER TABLE public."BusinessListingSubmission"
  ALTER COLUMN submitter_user_id DROP NOT NULL,
  DROP CONSTRAINT IF EXISTS "BusinessListingSubmission_submitter_user_id_fkey";
ALTER TABLE public."BusinessListingSubmission"
  ADD CONSTRAINT "BusinessListingSubmission_submitter_user_id_fkey"
  FOREIGN KEY (submitter_user_id) REFERENCES public."User"(id) ON DELETE SET NULL;

COMMIT;
