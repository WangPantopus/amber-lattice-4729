-- Backwards compatible: yes. One partial unique index on the existing public."BusinessListingReport" table.
--
-- Step 7b of business-catalog-v2 (backend/jobs/verifyFlaggedListings.js): a listing whose own website gives another
-- address has one correction from it (override_source 'website_verified'), waiting for an admin or in force, however
-- many servers run the check at once. Reports from people keep their own rule (business_listing_report_open_once_idx).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS business_listing_report_website_once_idx
  ON public."BusinessListingReport" (pantopus_id)
  WHERE status IN ('open', 'accepted') AND override_source = 'website_verified';

COMMIT;
