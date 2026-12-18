-- Backwards compatible: yes. Adds one server-only overload of public.find_businesses_in_bounds that takes an eighth
-- parameter, p_verified_only; no table, column, index, policy, trigger or existing function changes. The
-- seven-parameter function (20261117231000) stays exactly as it is, so a backend from before this change keeps calling
-- it. The overload has no parameter defaults, so a call with the seven parameters (named or positional) still resolves
-- to the old function, never ambiguously.
--
-- GET /api/businesses/map keeps only businesses Pantopus verified while the map's Verified chip is on. It read at most
-- p_limit businesses and dropped the unverified ones afterwards, so in a view holding more than the limit the verified
-- ones past the cut never arrived. The overload decides it in the query, before the limit. Otherwise its body is the
-- seven-parameter function's, unchanged (same shown point, category and open-now rules, columns and order).
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.find_businesses_in_bounds(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_categories text[], p_open_now_only boolean, p_limit integer, p_verified_only boolean) RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, latitude double precision, longitude double precision, categories text[], business_type text, average_rating numeric, review_count integer, completed_gigs bigint, is_open_now boolean, is_new_business boolean)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_bounds geography;
BEGIN
  -- Build bounding box envelope for spatial query
  v_bounds := ST_SetSRID(
    ST_MakeEnvelope(p_west, p_south, p_east, p_north),
    4326
  )::geography;

  RETURN QUERY
  SELECT
    u.id AS business_user_id,
    u.username,
    u.name,
    u.profile_picture_url,
    ST_Y(pt.shown::geometry) AS latitude,
    ST_X(pt.shown::geometry) AS longitude,
    bp.categories,
    bp.business_type,
    u.average_rating,
    u.review_count,

    -- Completed gigs count (for pin tier: 0=small, 1-9=medium, 10+=large)
    (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') AS completed_gigs,

    -- Open-now check (timezone-aware with special hours override)
    public.business_location_open_now(bl.id, bl.timezone) AS is_open_now,

    -- New business flag (< 3 completed gigs AND profile < 30 days old)
    (
      (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') < 3
      AND bp.created_at > NOW() - INTERVAL '30 days'
    ) AS is_new_business

  FROM "User" u
  JOIN "BusinessProfile" bp ON bp.business_user_id = u.id
  JOIN "BusinessLocation" bl ON bl.business_user_id = u.id
    AND bl.is_primary = true
    AND bl.is_active = true
  -- The point this location shows to people outside the business (the rule of the business page,
  -- businessAddressService.toPublicBusinessLocation): a home-based business that keeps its address private shows its
  -- display point, and no point at all when it has none.
  CROSS JOIN LATERAL (
    SELECT
      (bl.location_type = 'home_based_private' AND bl.show_exact_location IS NOT TRUE) AS address_private,
      CASE WHEN bl.location_type = 'home_based_private' AND bl.show_exact_location IS NOT TRUE
        THEN bl.display_location ELSE bl.location END AS shown
  ) pt
  WHERE u.account_type = 'business'
    AND bp.is_published = true
    AND bl.location IS NOT NULL
    -- Index-assisted pre-filter (idx_bloc_geo): a display point sits a few hundred metres from the stored point, so
    -- everything shown inside the box is stored within a kilometre of it. The stored point itself is not returned.
    AND ST_DWithin(bl.location, v_bounds, 1000)
    AND pt.shown IS NOT NULL
    -- Bounding box filter, on the shown point
    AND ST_Intersects(pt.shown, v_bounds)
    -- Category filter (optional): a saved category matches a wanted one however
    -- either is spelled (business_category_key).
    AND (
      p_categories IS NULL
      OR EXISTS (
        SELECT 1
        FROM unnest(bp.categories) AS saved(category)
        JOIN unnest(p_categories) AS wanted(category)
          ON public.business_category_key(saved.category) = public.business_category_key(wanted.category)
      )
    )
    -- Open-now filter (optional, applied in WHERE for perf). A null time zone
    -- or a day whose hours aren't set is unknown, and unknown isn't filtered out.
    AND (
      NOT p_open_now_only
      OR COALESCE(public.business_location_open_now(bl.id, bl.timezone), TRUE)
    )
    -- Verified filter (optional): only businesses Pantopus verified (a reviewed document or a registry check;
    -- utils/businessConstants.js PANTOPUS_VERIFIED_STATUSES), decided before the limit.
    AND (
      NOT COALESCE(p_verified_only, FALSE)
      OR bp.verification_status IN ('document_verified', 'government_verified')
    )
  LIMIT p_limit;
END;
$$;

-- Server-only, like the seven-parameter function (20261202200200).
REVOKE ALL ON FUNCTION public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer, boolean)
  TO service_role;
