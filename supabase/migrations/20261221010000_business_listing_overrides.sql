-- Backwards compatible: yes. Adds nullable override columns, a partial index, and
-- sync_changed NOTIFY triggers on existing public."BusinessListingReport" and
-- public."BusinessProfile" tables (zero new tables, zero new Postgres connections).
--
-- Step 2 of business-catalog-v2 (docs/product/business-catalog-v2/02-data-and-api-contracts.md):
--   - Lets admins attach an address, pin, name, phone, website or serves_area correction
--     when accepting a wrong_place report or directly via admin override endpoints.
--   - Overrides survive monthly catalog rebuilds (pantopus_id follows catalog aliases).
--   - AFTER triggers reuse the existing sync_changed LISTEN/NOTIFY channel so every API
--     instance evicts stale listing cards and map caches in <1 s.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessListingReport"
  ADD COLUMN IF NOT EXISTS override_name        text CHECK (override_name IS NULL OR char_length(override_name) <= 200),
  ADD COLUMN IF NOT EXISTS override_street      text CHECK (override_street IS NULL OR char_length(override_street) <= 200),
  ADD COLUMN IF NOT EXISTS override_city        text CHECK (override_city IS NULL OR char_length(override_city) <= 120),
  ADD COLUMN IF NOT EXISTS override_state       text CHECK (override_state IS NULL OR override_state ~ '^[A-Z]{2}$'),
  ADD COLUMN IF NOT EXISTS override_zipcode     text CHECK (override_zipcode IS NULL OR override_zipcode ~ '^[0-9]{5}$'),
  ADD COLUMN IF NOT EXISTS override_lat         double precision CHECK (override_lat IS NULL OR (override_lat BETWEEN -90 AND 90)),
  ADD COLUMN IF NOT EXISTS override_lng         double precision CHECK (override_lng IS NULL OR (override_lng BETWEEN -180 AND 180)),
  ADD COLUMN IF NOT EXISTS override_serves_area boolean,
  ADD COLUMN IF NOT EXISTS override_phone_e164  text CHECK (override_phone_e164 IS NULL OR override_phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  ADD COLUMN IF NOT EXISTS override_website     text CHECK (override_website IS NULL OR char_length(override_website) <= 500),
  ADD COLUMN IF NOT EXISTS override_source      text CHECK (override_source IS NULL OR override_source IN ('admin', 'report', 'website_verified')),
  ADD COLUMN IF NOT EXISTS override_updated_at  timestamptz;

ALTER TABLE public."BusinessListingReport"
  DROP CONSTRAINT IF EXISTS business_listing_report_override_coords_pair;

ALTER TABLE public."BusinessListingReport"
  ADD CONSTRAINT business_listing_report_override_coords_pair
  CHECK ((override_lat IS NULL) = (override_lng IS NULL));

-- Active accepted overrides, newest first per pantopus_id (read alongside hidden reports by exclusions.js).
CREATE INDEX IF NOT EXISTS business_listing_report_override_idx
  ON public."BusinessListingReport" (pantopus_id, override_updated_at DESC, reviewed_at DESC)
  WHERE status = 'accepted' AND override_source IS NOT NULL;

-- Cross-instance <1 s invalidation over the existing sync_changed LISTEN connection.
DROP TRIGGER IF EXISTS sync_changed_business_listing_report_ins ON public."BusinessListingReport";
CREATE TRIGGER sync_changed_business_listing_report_ins
  AFTER INSERT ON public."BusinessListingReport"
  FOR EACH ROW WHEN (NEW.status = 'accepted')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

DROP TRIGGER IF EXISTS sync_changed_business_listing_report_upd ON public."BusinessListingReport";
CREATE TRIGGER sync_changed_business_listing_report_upd
  AFTER UPDATE ON public."BusinessListingReport"
  FOR EACH ROW WHEN (OLD.status = 'accepted' OR NEW.status = 'accepted')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

DROP TRIGGER IF EXISTS sync_changed_business_listing_report_del ON public."BusinessListingReport";
CREATE TRIGGER sync_changed_business_listing_report_del
  AFTER DELETE ON public."BusinessListingReport"
  FOR EACH ROW WHEN (OLD.status = 'accepted')
  EXECUTE FUNCTION public.notify_sync_changed('b=pantopus_id');

CREATE OR REPLACE FUNCTION public.notify_business_claim_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_old text;
  v_new text;
BEGIN
  v_old := OLD.attributes->'catalog_ids'->>'pantopus_id';
  v_new := NEW.attributes->'catalog_ids'->>'pantopus_id';
  IF v_old IS NOT NULL THEN
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_old)::text);
  END IF;
  IF v_new IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_new)::text);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.notify_business_claim_changed() FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.notify_business_claim_changed() IS
  'Notifies API processes over sync_changed when a business claims or releases a catalog listing id.';

DROP TRIGGER IF EXISTS sync_changed_business_claim ON public."BusinessProfile";
CREATE TRIGGER sync_changed_business_claim
  AFTER UPDATE ON public."BusinessProfile"
  FOR EACH ROW
  WHEN ((OLD.attributes->'catalog_ids'->>'pantopus_id') IS DISTINCT FROM (NEW.attributes->'catalog_ids'->>'pantopus_id'))
  EXECUTE FUNCTION public.notify_business_claim_changed();

COMMIT;
