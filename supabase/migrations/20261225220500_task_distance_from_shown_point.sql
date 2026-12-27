-- Backwards compatible: yes. The functions keep their arguments and columns; a distance can differ by up to 0.5 mile.
--
-- How far a task is, which tasks are within a radius and which is nearest are worked out from the point its privacy
-- setting allows, as for Support Trains (list_support_trains_nearby) and Marketplace items.
BEGIN;
SET LOCAL lock_timeout = '5s';

/*
 * The point a task is measured from (as gigShownPoint in backend/utils/locationPrivacy.js):
 *   - 'none': no point; it counts as a task without a place.
 *   - 'exact_place' shown to everybody (reveal_policy 'public'): the place itself.
 *   - Anything else: each coordinate rounded to two decimals, at most 0.005 of a degree from the place on either axis.
 */
CREATE FUNCTION public.gig_shown_point(p_location public.geography, p_precision public.location_precision, p_reveal public.reveal_policy)
 RETURNS public.geography
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
RETURN CASE
    WHEN p_location IS NULL OR p_precision = 'none' THEN NULL
    WHEN p_precision = 'exact_place' AND p_reveal = 'public' THEN p_location
    ELSE public.ST_SetSRID(public.ST_MakePoint(
      floor(public.ST_X(p_location::public.geometry) * 100 + 0.5) / 100,
      floor(public.ST_Y(p_location::public.geometry) * 100 + 0.5) / 100), 4326)::public.geography END;

-- Only the server calls it.
REVOKE ALL ON FUNCTION public.gig_shown_point(public.geography, public.location_precision, public.reveal_policy) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_shown_point(public.geography, public.location_precision, public.reveal_policy) TO service_role;

-- As before but for the point.
CREATE OR REPLACE FUNCTION public.find_gigs_nearby_v2(user_lat double precision, user_lon double precision, p_radius_meters integer DEFAULT 40234, p_category text DEFAULT NULL::text, p_min_price numeric DEFAULT NULL::numeric, p_max_price numeric DEFAULT NULL::numeric, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_include_remote boolean DEFAULT true, gig_status character varying DEFAULT 'open'::character varying) RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, estimated_duration double precision, user_id uuid, status character varying, accepted_by uuid, created_at timestamp with time zone, distance_meters integer, creator_name character varying, creator_username character varying, profile_picture_url text, exact_city text, exact_state text, approx_latitude double precision, approx_longitude double precision, location_precision public.location_precision, visibility_scope public.visibility_scope, is_urgent boolean, tags text[], items jsonb, scheduled_start timestamp with time zone, attachments text[])
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_point geography;
  v_words text[] := public.typed_words(p_search);
BEGIN
  v_point := ST_SetSRID(ST_MakePoint(user_lon, user_lat), 4326)::geography;

  RETURN QUERY
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.deadline,
    g.estimated_duration,
    g.user_id,
    g.status,
    g.accepted_by,
    g.created_at,
    CAST(ST_Distance(s.point, v_point) AS INT) AS distance_meters,
    u.name AS creator_name,
    u.username AS creator_username,
    u.profile_picture_url,
    g.exact_city,
    g.exact_state,
    CASE
      WHEN g.approx_location IS NOT NULL THEN ST_Y(g.approx_location::geometry)
      ELSE NULL
    END AS approx_latitude,
    CASE
      WHEN g.approx_location IS NOT NULL THEN ST_X(g.approx_location::geometry)
      ELSE NULL
    END AS approx_longitude,
    g.location_precision,
    g.visibility_scope,
    g.is_urgent,
    g.tags,
    g.items,
    g.scheduled_start,
    g.attachments
  FROM "Gig" g
  CROSS JOIN LATERAL (SELECT public.gig_shown_point(g.exact_location, g.location_precision, g.reveal_policy) AS point) s
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    -- Exclude gigs whose deadline has already passed
    AND (g.deadline IS NULL OR g.deadline > now())
    -- Location filter: include remote gigs (no point to show) OR gigs within radius. The first test lets the index find
    -- them and reaches further than a shown point is ever moved, so the shown point alone decides.
    AND (
      v_point IS NULL
      OR (p_include_remote IS TRUE AND s.point IS NULL)
      OR (ST_DWithin(g.exact_location, v_point, p_radius_meters::double precision + 1000) AND ST_DWithin(s.point, v_point, p_radius_meters))
    )
    -- Optional filters
    AND (p_category IS NULL OR g.category = p_category)
    AND (p_min_price IS NULL OR g.price >= p_min_price)
    AND (p_max_price IS NULL OR g.price <= p_max_price)
    AND (p_search IS NULL OR public.holds_words(
      concat_ws(' ', g.title, g.description, replace(g.category, '_', ' '), array_to_string(g.tags, ' ')), v_words))
  ORDER BY
    -- What was typed is in the title first ('relevance'), then the newest.
    CASE WHEN p_sort = 'relevance' AND p_search IS NOT NULL THEN public.holds_words(g.title, v_words) END DESC NULLS LAST,
    CASE WHEN p_sort = 'newest' THEN g.created_at END DESC,
    CASE WHEN p_sort = 'price_asc' THEN g.price END ASC,
    CASE WHEN p_sort = 'price_desc' THEN g.price END DESC,
    CASE WHEN p_sort = 'distance' THEN ST_Distance(s.point, v_point) END ASC NULLS LAST,
    g.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

-- As before but for the point.
CREATE OR REPLACE FUNCTION public.find_gigs_nearby(user_lat double precision, user_lon double precision, radius_meters integer DEFAULT 5000, gig_status character varying DEFAULT 'open'::character varying) RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, estimated_duration double precision, user_id uuid, status character varying, accepted_by uuid, created_at timestamp with time zone, distance_meters integer, creator_name character varying, creator_username character varying)
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_point geography := ST_Point(user_lon, user_lat)::geography;
BEGIN
  RETURN QUERY
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.deadline,
    g.estimated_duration,
    g.user_id,
    g.status,
    g.accepted_by,
    g.created_at,
    CAST(ST_Distance(s.point, v_point) AS INT) AS distance_meters,
    u.name AS creator_name,
    u.username AS creator_username
  FROM "Gig" g
  CROSS JOIN LATERAL (SELECT public.gig_shown_point(g.exact_location, g.location_precision, g.reveal_policy) AS point) s
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    -- As in find_gigs_nearby_v2: the first test only finds them by the index.
    AND ST_DWithin(g.exact_location, v_point, radius_meters::double precision + 1000)
    AND ST_DWithin(s.point, v_point, radius_meters)
  ORDER BY distance_meters ASC;
END;
$$;

COMMIT;
