-- Backwards compatible: yes. Private, initially empty consent on the existing
-- helper row. No existing availability, paid work or saved alert opts anyone in.
-- No delivery or client write grant. The service must check the actor and
-- current eligibility before starting, and again before any future claim.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public."HelperPreference"
  ADD COLUMN urgent_revision bigint NOT NULL DEFAULT 0,
  ADD COLUMN urgent_started_at timestamptz,
  ADD COLUMN urgent_until timestamptz,
  ADD COLUMN urgent_occupancy_id uuid REFERENCES public."HomeOccupancy"(id) ON DELETE SET NULL,
  ADD COLUMN urgent_membership_version uuid,
  ADD COLUMN urgent_radius_miles numeric(4,1),
  ADD COLUMN urgent_categories text[] NOT NULL DEFAULT '{}',
  ADD COLUMN urgent_channels text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT helper_urgent_window CHECK (
    urgent_revision >= 0 AND (
      (urgent_started_at IS NULL AND urgent_until IS NULL AND urgent_occupancy_id IS NULL
       AND urgent_membership_version IS NULL AND urgent_radius_miles IS NULL AND cardinality(urgent_categories) = 0
       AND cardinality(urgent_channels) = 0)
      OR
      (NOT paused AND urgent_started_at IS NOT NULL AND urgent_until IS NOT NULL
       AND urgent_until > urgent_started_at AND urgent_until <= urgent_started_at + interval '2 hours'
       AND urgent_occupancy_id IS NOT NULL AND urgent_membership_version IS NOT NULL
       AND urgent_radius_miles IS NOT NULL
       AND urgent_radius_miles BETWEEN 0.5 AND 25
       AND cardinality(urgent_categories) BETWEEN 1 AND 8
       AND urgent_channels IN (ARRAY['in_app'], ARRAY['in_app','push']))
    )
  );

CREATE INDEX helper_urgent_occupancy_idx ON public."HelperPreference" (urgent_occupancy_id)
  WHERE urgent_occupancy_id IS NOT NULL;

-- An old client's general pause must also stop the urgent window. Clearing
-- pause must never resurrect it. Invalidate a pending start even when empty.
CREATE FUNCTION public.stop_urgent_helper_window() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.paused AND NOT OLD.paused)
      OR (OLD.urgent_occupancy_id IS NOT NULL AND NEW.urgent_occupancy_id IS NULL) THEN
    NEW.urgent_revision := OLD.urgent_revision + 1;
    NEW.urgent_started_at := NULL;
    NEW.urgent_until := NULL;
    NEW.urgent_occupancy_id := NULL;
    NEW.urgent_membership_version := NULL;
    NEW.urgent_radius_miles := NULL;
    NEW.urgent_categories := '{}';
    NEW.urgent_channels := '{}';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stop_urgent_helper_window() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER stop_urgent_helper_window_trg
  BEFORE UPDATE OF paused, urgent_occupancy_id ON public."HelperPreference"
  FOR EACH ROW EXECUTE FUNCTION public.stop_urgent_helper_window();

-- One absolute end, never a duration that a retry could extend. NULL means
-- no change was confirmed. Reread before another decision. Stopping needs
-- neither home access nor eligibility, including after consent has expired.
CREATE FUNCTION public.set_urgent_helper_window(
  p_user_id uuid, p_expected_revision bigint, p_enabled boolean,
  p_home_id uuid, p_membership_version uuid, p_until timestamptz, p_radius_miles numeric,
  p_categories text[], p_channels text[]
) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_now timestamptz;
  v_revision bigint;
  v_occupancy_id uuid;
  v_paused boolean;
BEGIN
  IF p_user_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0
      OR p_enabled IS NULL THEN RETURN NULL; END IF;

  IF p_enabled THEN
    IF p_home_id IS NULL OR p_membership_version IS NULL OR p_until IS NULL OR NOT isfinite(p_until)
       OR p_radius_miles IS NULL OR p_radius_miles NOT BETWEEN 0.5 AND 25
       OR round(p_radius_miles, 1) <> p_radius_miles
       OR p_channels IS NULL OR p_channels NOT IN (ARRAY['in_app'], ARRAY['in_app','push'])
       OR p_categories IS NULL OR cardinality(p_categories) NOT BETWEEN 1 AND 8
       OR array_ndims(p_categories) <> 1 OR array_lower(p_categories, 1) <> 1
       OR cardinality(p_categories) <> (
         SELECT count(DISTINCT category) FROM unnest(p_categories) AS t(category)
         WHERE category IN ('pet_care','tutoring','moving','yard_snow','house_watching','errands','tech_setup')
       ) THEN RETURN NULL; END IF;
  ELSIF p_home_id IS NOT NULL OR p_membership_version IS NOT NULL OR p_until IS NOT NULL OR p_radius_miles IS NOT NULL
      OR p_categories IS NOT NULL OR p_channels IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- A helper row already exists for the person's private preferences.
  -- Writing an urgent window must not create an enrolment in any other pool.
  SELECT h.urgent_revision, h.paused INTO v_revision, v_paused
    FROM public."HelperPreference" AS h WHERE h.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_revision <> p_expected_revision THEN RETURN NULL; END IF;

  v_now := clock_timestamp();
  IF p_enabled THEN
    IF v_paused OR p_until <= v_now OR p_until > v_now + interval '2 hours' THEN RETURN NULL; END IF;
    -- Bind only the consenting resident's grant. No independent reference to
    -- the home survives deletion of this occupancy. Never wait behind a
    -- grant change while holding the preference row.
    SELECT ho.id INTO v_occupancy_id FROM public."HomeOccupancy" AS ho
      WHERE ho.user_id = p_user_id AND ho.home_id = p_home_id AND ho.is_active
        AND ho.membership_version = p_membership_version
        AND ho.verification_status = 'verified'
        AND coalesce(ho.verification_source, '') NOT IN ('household','claim')
        AND coalesce(ho.age_band::text, 'adult') = 'adult'
        AND coalesce(ho.role_base::text, ho.role::text) IN
          ('owner','admin','property_manager','manager','tenant','renter','lease_resident','roommate','family','member')
        AND (ho.start_at IS NULL OR ho.start_at <= v_now)
        AND (ho.access_start_at IS NULL OR ho.access_start_at <= v_now)
        AND (ho.end_at IS NULL OR ho.end_at >= p_until)
        AND (ho.access_end_at IS NULL OR ho.access_end_at >= p_until)
        AND (ho.verification_expires_at IS NULL OR ho.verification_expires_at >= p_until)
      FOR SHARE OF ho NOWAIT;
    IF NOT FOUND OR p_until <= clock_timestamp() THEN RETURN NULL; END IF;
  END IF;

  UPDATE public."HelperPreference" AS h
    SET urgent_revision = v_revision + 1,
        urgent_started_at = CASE WHEN p_enabled THEN v_now END,
        urgent_until = p_until, urgent_occupancy_id = v_occupancy_id,
        urgent_membership_version = p_membership_version,
        urgent_radius_miles = p_radius_miles,
        urgent_categories = coalesce(p_categories, '{}'),
        urgent_channels = coalesce(p_channels, '{}'),
        updated_at = v_now
    WHERE h.user_id = p_user_id AND h.urgent_revision = v_revision
    RETURNING h.urgent_revision INTO v_revision;
  RETURN v_revision;
END;
$$;
REVOKE ALL ON FUNCTION public.set_urgent_helper_window(uuid,bigint,boolean,uuid,uuid,timestamptz,numeric,text[],text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_urgent_helper_window(uuid,bigint,boolean,uuid,uuid,timestamptz,numeric,text[],text[]) TO service_role;
COMMIT;
