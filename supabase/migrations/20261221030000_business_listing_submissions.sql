-- Backwards compatible: yes. Adds new table public."BusinessListingSubmission" (founder-approved
-- Step 6a of docs/product/business-catalog-v2/02-data-and-api-contracts.md §1.3) with RLS,
-- service_role grants, geospatial partial index, and AFTER triggers on the shared sync_changed
-- LISTEN/NOTIFY channel for <1 s cross-instance invalidation.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public."BusinessListingSubmission" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pantopus_id       text UNIQUE NOT NULL CHECK (pantopus_id ~ '^biz_sub_[a-z0-9]{1,32}$'),
  submitter_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 160),
  category_group    text NOT NULL CHECK (category_group IN (
                      'food_drink','coffee','shops','groceries','home_services','health',
                      'beauty','auto','fitness','pets','kids','professional','other'
                    )),
  category          text CHECK (category IS NULL OR char_length(category) <= 80),
  street            text NOT NULL CHECK (char_length(trim(street)) BETWEEN 3 AND 200),
  city              text NOT NULL CHECK (char_length(trim(city)) BETWEEN 2 AND 120),
  state             text NOT NULL CHECK (state ~ '^[A-Z]{2}$'),
  zipcode           text NOT NULL CHECK (zipcode ~ '^[0-9]{5}$'),
  address_hash      text NOT NULL,
  lat               double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng               double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  geohash6          text NOT NULL CHECK (char_length(geohash6) = 6),
  phone_e164        text CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  website           text CHECK (website IS NULL OR char_length(website) <= 500),
  note              text CHECK (note IS NULL OR char_length(note) <= 500),
  status            text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'approved', 'rejected', 'superseded')),
  superseded_by_id  text CHECK (superseded_by_id IS NULL OR superseded_by_id ~ '^biz_[a-z0-9]{1,40}$'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  reviewed_at       timestamptz,
  reviewed_by       uuid REFERENCES public."User"(id) ON DELETE SET NULL
);

ALTER TABLE public."BusinessListingSubmission" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessListingSubmission" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessListingSubmission" TO service_role;

CREATE INDEX IF NOT EXISTS business_listing_submission_status_idx
  ON public."BusinessListingSubmission" (status, created_at);

CREATE INDEX IF NOT EXISTS business_listing_submission_approved_geo_idx
  ON public."BusinessListingSubmission" (geohash6)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS business_listing_submission_address_hash_idx
  ON public."BusinessListingSubmission" (address_hash)
  WHERE status IN ('open', 'approved');

-- Cross-instance <1 s invalidation over the shared sync_changed LISTEN/NOTIFY connection.
DROP TRIGGER IF EXISTS sync_changed_business_listing_submission_ins ON public."BusinessListingSubmission";
CREATE TRIGGER sync_changed_business_listing_submission_ins
  AFTER INSERT ON public."BusinessListingSubmission"
  FOR EACH ROW WHEN (NEW.status = 'approved')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

DROP TRIGGER IF EXISTS sync_changed_business_listing_submission_upd ON public."BusinessListingSubmission";
CREATE TRIGGER sync_changed_business_listing_submission_upd
  AFTER UPDATE ON public."BusinessListingSubmission"
  FOR EACH ROW WHEN (OLD.status = 'approved' OR NEW.status = 'approved')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

DROP TRIGGER IF EXISTS sync_changed_business_listing_submission_del ON public."BusinessListingSubmission";
CREATE TRIGGER sync_changed_business_listing_submission_del
  AFTER DELETE ON public."BusinessListingSubmission"
  FOR EACH ROW WHEN (OLD.status = 'approved')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

COMMIT;
