-- Backwards compatible: yes. One new read-only function for the server, and three functions/triggers replaced in place;
-- no table or column changes. The server that calls business_map_claims() is released after this.
--
-- A claimed shop used to leave the map and every search as soon as it was claimed, even when its business had nothing of
-- its own there: a draft, an unpublished page, one with no point yet, a deleted business. And a deleted business kept its
-- claim, so nobody could claim the shop again.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Which catalog and OpenStreetMap listings businesses have claimed, for services/businessMap/exclusions.js:
--   live             it is still a business (a deleted one keeps its row)
--   on_map           its own marker stands on the map: the conditions of find_businesses_in_bounds
--   address_private  it keeps an address private, so the listing's street and pin must not come back
CREATE FUNCTION public.business_map_claims()
RETURNS TABLE(business_user_id uuid, pantopus_id text, osm_ref text, live boolean, on_map boolean, address_private boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.business_user_id,
    p.attributes->'catalog_ids'->>'pantopus_id',
    p.attributes->'catalog_ids'->>'osm_ref',
    u.account_type = 'business',
    u.account_type = 'business' AND p.is_published IS TRUE AND EXISTS (
      SELECT 1 FROM public."BusinessLocation" l
      WHERE l.business_user_id = p.business_user_id AND l.is_primary AND l.is_active AND l.location IS NOT NULL
        AND (l.location_type IS DISTINCT FROM 'mailing_only' OR l.show_exact_location IS TRUE)
        AND public.business_shown_point(l.id, l.location_type, l.show_exact_location, l.location, l.display_location) IS NOT NULL),
    EXISTS (
      SELECT 1 FROM public."BusinessLocation" l
      WHERE l.business_user_id = p.business_user_id AND l.is_active
        AND l.location_type IN ('home_based_private', 'service_area_only', 'mailing_only')
        AND l.show_exact_location IS NOT TRUE)
  FROM public."BusinessProfile" p
  JOIN public."User" u ON u.id = p.business_user_id
  WHERE p.attributes ? 'claim'
    AND (p.attributes->'catalog_ids'->>'pantopus_id' IS NOT NULL OR p.attributes->'catalog_ids'->>'osm_ref' IS NOT NULL)
  -- A business that is still there comes before a deleted one that held the same listing.
  ORDER BY (u.account_type = 'business') DESC, p.business_user_id
$$;
REVOKE ALL ON FUNCTION public.business_map_claims() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_map_claims() TO service_role;

-- Publishing or unpublishing a claimed business changes who stands on the map, so it is announced like a claim.
CREATE OR REPLACE FUNCTION public.notify_business_claim_changed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_published boolean := OLD.is_published IS DISTINCT FROM NEW.is_published AND NEW.attributes ? 'claim';
  v_old_pid text := OLD.attributes->'catalog_ids'->>'pantopus_id';
  v_new_pid text := NEW.attributes->'catalog_ids'->>'pantopus_id';
  v_old_osm text := OLD.attributes->'catalog_ids'->>'osm_ref';
  v_new_osm text := NEW.attributes->'catalog_ids'->>'osm_ref';
  v_id text;
BEGIN
  FOR v_id IN
    SELECT DISTINCT CASE
        WHEN ref.osm ~ '^node/[0-9]+$' THEN 'osm:n' || substring(ref.osm FROM 6)
        WHEN ref.osm ~ '^way/[0-9]+$' THEN 'osm:w' || substring(ref.osm FROM 5)
        WHEN ref.osm ~ '^relation/[0-9]+$' THEN 'osm:r' || substring(ref.osm FROM 10)
        ELSE ref.pid
      END
    FROM (VALUES
      (v_old_pid, NULL::text, v_old_pid IS DISTINCT FROM v_new_pid),
      (v_new_pid, NULL, v_old_pid IS DISTINCT FROM v_new_pid OR v_published),
      (NULL, v_old_osm, v_old_osm IS DISTINCT FROM v_new_osm),
      (NULL, v_new_osm, v_old_osm IS DISTINCT FROM v_new_osm OR v_published)
    ) AS ref(pid, osm, changed)
    WHERE ref.changed
  LOOP
    IF v_id IS NOT NULL THEN
      PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', v_id)::text);
    END IF;
  END LOOP;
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
    OR (OLD.is_published IS DISTINCT FROM NEW.is_published AND NEW.attributes ? 'claim')
  )
  EXECUTE FUNCTION public.notify_business_claim_changed();

-- Deleting a business lets go of the official record it proved, so its next owner can prove it.
CREATE OR REPLACE FUNCTION public.retire_business_account(p_business_id uuid, p_actor_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
  PERFORM 1 FROM public."User"
    WHERE id = p_business_id AND account_type = 'business' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the owner can delete a business' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public."BusinessTeam"
    WHERE business_user_id = p_business_id AND user_id = p_actor_id
      AND is_active AND role_base = 'owner' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the owner can delete a business' USING ERRCODE = '42501';
  END IF;

  UPDATE public."BusinessProfile" SET is_published = false, updated_at = now()
    WHERE business_user_id = p_business_id;
  UPDATE public."PublicBusinessRecord" SET business_user_id = NULL, linked_at = NULL, link_method = NULL
    WHERE business_user_id = p_business_id;
  UPDATE public."BusinessSeat"
    SET is_active = false, deactivated_at = now(), deactivated_reason = 'Business deleted'
    WHERE business_user_id = p_business_id;
  DELETE FROM public."SeatBinding" binding USING public."BusinessSeat" seat
    WHERE binding.seat_id = seat.id AND seat.business_user_id = p_business_id;
  UPDATE public."BusinessTeam" SET is_active = false, left_at = now()
    WHERE business_user_id = p_business_id;
  UPDATE public."User" SET account_type = 'individual', updated_at = now()
    WHERE id = p_business_id;
  -- The listing it had claimed is anybody's again: every server hears it now, also when its page wasn't public.
  PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'BusinessClaim', 'b', attributes->'catalog_ids'->>'pantopus_id')::text)
    FROM public."BusinessProfile" WHERE business_user_id = p_business_id AND attributes ? 'claim';
END $$;
REVOKE ALL ON FUNCTION public.retire_business_account(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retire_business_account(uuid, uuid) TO service_role;

-- Records still held by businesses deleted before this.
UPDATE public."PublicBusinessRecord" r SET business_user_id = NULL, linked_at = NULL, link_method = NULL
  FROM public."User" u
  WHERE r.business_user_id IS NOT NULL AND u.id = r.business_user_id AND u.account_type <> 'business';

COMMIT;
