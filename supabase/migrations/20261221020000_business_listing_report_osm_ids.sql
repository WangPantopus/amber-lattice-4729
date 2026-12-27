-- Backwards compatible: yes. Widens the existing pantopus_id CHECK constraint on
-- public."BusinessListingReport" to also accept read-time OpenStreetMap fallback
-- listing IDs (osm:n<id>, osm:w<id>, osm:r<id>) and future neighbor submission IDs
-- (biz_sub_<id>), and extends the BusinessProfile claim trigger to also announce
-- osm_ref claim changes over sync_changed. Zero new tables.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessListingReport"
  DROP CONSTRAINT IF EXISTS "BusinessListingReport_pantopus_id_check";

ALTER TABLE public."BusinessListingReport"
  ADD CONSTRAINT "BusinessListingReport_pantopus_id_check"
  CHECK (pantopus_id ~ '^(biz_[a-z0-9]{1,40}|osm:[nwr][0-9]{1,20}|biz_sub_[a-z0-9]{1,40})$');

CREATE OR REPLACE FUNCTION public.notify_business_claim_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_old_pid text;
  v_new_pid text;
  v_old_osm text;
  v_new_osm text;
  v_osm_id  text;
BEGIN
  v_old_pid := OLD.attributes->'catalog_ids'->>'pantopus_id';
  v_new_pid := NEW.attributes->'catalog_ids'->>'pantopus_id';
  IF v_old_pid IS NOT NULL AND v_old_pid IS DISTINCT FROM v_new_pid THEN
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_old_pid)::text);
  END IF;
  IF v_new_pid IS NOT NULL AND v_new_pid IS DISTINCT FROM v_old_pid THEN
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_new_pid)::text);
  END IF;

  v_old_osm := OLD.attributes->'catalog_ids'->>'osm_ref';
  v_new_osm := NEW.attributes->'catalog_ids'->>'osm_ref';
  IF v_old_osm IS NOT NULL AND v_old_osm IS DISTINCT FROM v_new_osm THEN
    v_osm_id := CASE
      WHEN v_old_osm ~ '^node/[0-9]+$' THEN 'osm:n' || substring(v_old_osm FROM 6)
      WHEN v_old_osm ~ '^way/[0-9]+$' THEN 'osm:w' || substring(v_old_osm FROM 5)
      WHEN v_old_osm ~ '^relation/[0-9]+$' THEN 'osm:r' || substring(v_old_osm FROM 10)
      ELSE NULL
    END;
    IF v_osm_id IS NOT NULL THEN
      PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_osm_id)::text);
    END IF;
  END IF;
  IF v_new_osm IS NOT NULL AND v_new_osm IS DISTINCT FROM v_old_osm THEN
    v_osm_id := CASE
      WHEN v_new_osm ~ '^node/[0-9]+$' THEN 'osm:n' || substring(v_new_osm FROM 6)
      WHEN v_new_osm ~ '^way/[0-9]+$' THEN 'osm:w' || substring(v_new_osm FROM 5)
      WHEN v_new_osm ~ '^relation/[0-9]+$' THEN 'osm:r' || substring(v_new_osm FROM 10)
      ELSE NULL
    END;
    IF v_osm_id IS NOT NULL THEN
      PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_osm_id)::text);
    END IF;
  END IF;

  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.notify_business_claim_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_changed_business_claim ON public."BusinessProfile";
CREATE TRIGGER sync_changed_business_claim
  AFTER UPDATE ON public."BusinessProfile"
  FOR EACH ROW
  WHEN (
    (OLD.attributes->'catalog_ids'->>'pantopus_id') IS DISTINCT FROM (NEW.attributes->'catalog_ids'->>'pantopus_id')
    OR (OLD.attributes->'catalog_ids'->>'osm_ref') IS DISTINCT FROM (NEW.attributes->'catalog_ids'->>'osm_ref')
  )
  EXECUTE FUNCTION public.notify_business_claim_changed();

COMMIT;
