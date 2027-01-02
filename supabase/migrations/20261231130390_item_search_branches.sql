-- Backwards compatible: yes. Existing apps keep the same directory RPC.
-- Item search can start at a public storefront even when the main location
-- is farther away. Keep the directory's primary-only searches unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.item_search_locations(
  p_center_lat double precision,
  p_center_lon double precision,
  p_radius_meters integer,
  p_excluded uuid[] DEFAULT '{}',
  p_limit integer DEFAULT 1000
)
RETURNS TABLE (business_user_id uuid, location_ids uuid[])
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = ''
AS $$
  WITH center AS (
    SELECT public.ST_SetSRID(public.ST_MakePoint(p_center_lon, p_center_lat), 4326)::public.geography AS pt
    WHERE p_center_lat BETWEEN -90 AND 90 AND p_center_lon BETWEEN -180 AND 180
      AND p_radius_meters BETWEEN 1 AND 48281
  ), nearby AS (
    SELECT l.business_user_id, l.id, public.ST_Distance(point.shown, c.pt) AS meters
    FROM center c
    JOIN public."BusinessLocation" l
      ON l.is_active AND l.location IS NOT NULL
      -- Use the location index, then apply the radius to the point shown to customers.
      AND public.ST_DWithin(l.location, c.pt, p_radius_meters + 6000)
    JOIN public."BusinessProfile" b ON b.business_user_id = l.business_user_id AND b.is_published
    JOIN public."User" u ON u.id = l.business_user_id AND u.account_type = 'business'
    CROSS JOIN LATERAL (
      SELECT public.business_shown_point(l.id, l.location_type, l.show_exact_location, l.location, l.display_location) AS shown
    ) point
    WHERE (l.is_primary OR (
      l.is_primary IS FALSE AND l.is_customer_facing AND l.location_type = 'storefront'
      AND nullif(btrim(l.address), '') IS NOT NULL
    ))
      AND NOT (l.business_user_id = ANY(p_excluded))
      AND (b.business_type IS DISTINCT FROM 'pop_up_temporary' OR (
        (b.active_from IS NULL OR b.active_from <= now())
        AND (b.active_until IS NULL OR b.active_until >= now())
      ))
      AND point.shown IS NOT NULL AND public.ST_DWithin(point.shown, c.pt, p_radius_meters)
  )
  -- All matching branches for each business share one place in the limit.
  SELECT n.business_user_id, array_agg(n.id ORDER BY n.meters, n.id)
  FROM nearby n
  GROUP BY n.business_user_id
  ORDER BY min(n.meters), n.business_user_id
  LIMIT greatest(0, least(p_limit, 1000));
$$;

REVOKE ALL ON FUNCTION public.item_search_locations(double precision, double precision, integer, uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_search_locations(double precision, double precision, integer, uuid[], integer) TO service_role;
COMMIT;
