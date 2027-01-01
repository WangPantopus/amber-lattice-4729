-- Backwards compatible: yes. Keep existing signatures, result columns and caller privileges.
-- Filter before distance ordering, pagination, remote fallback and activity center selection.
-- A caller can ask about another status, but a draft is never a public result.

SET LOCAL lock_timeout = '5s';

-- find_gigs_by_category_nearby
CREATE OR REPLACE FUNCTION public.find_gigs_by_category_nearby(user_lat double precision, user_lon double precision, gig_category character varying, radius_meters integer DEFAULT 10000)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, deadline timestamp with time zone, user_id uuid, distance_meters integer, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.deadline,
    g.user_id,
    CAST(
      ST_Distance(
        g.exact_location,
        ST_Point(user_lon, user_lat)::GEOGRAPHY
      ) AS INT
    ) as distance_meters,
    g.created_at
  FROM "Gig" g
  WHERE
    g.status = 'open'
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND g.category = gig_category
    AND g.exact_location IS NOT NULL
    AND ST_Distance(
      g.exact_location,
      ST_Point(user_lon, user_lat)::GEOGRAPHY
    ) <= radius_meters
  ORDER BY distance_meters ASC;
END;
$function$;
-- find_gigs_nearby
CREATE OR REPLACE FUNCTION public.find_gigs_nearby(user_lat double precision, user_lon double precision, radius_meters integer DEFAULT 5000, gig_status character varying DEFAULT 'open'::character varying)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, estimated_duration double precision, user_id uuid, status character varying, accepted_by uuid, created_at timestamp with time zone, distance_meters integer, creator_name character varying, creator_username character varying)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    -- As in find_gigs_nearby_v2: the first test only finds them by the index.
    AND ST_DWithin(g.exact_location, v_point, radius_meters::double precision + 1000)
    AND ST_DWithin(s.point, v_point, radius_meters)
  ORDER BY distance_meters ASC;
END;
$function$;
-- find_gigs_nearby_v2
CREATE OR REPLACE FUNCTION public.find_gigs_nearby_v2(user_lat double precision, user_lon double precision, p_radius_meters integer DEFAULT 40234, p_category text DEFAULT NULL::text, p_min_price numeric DEFAULT NULL::numeric, p_max_price numeric DEFAULT NULL::numeric, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_include_remote boolean DEFAULT true, gig_status character varying DEFAULT 'open'::character varying)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, estimated_duration double precision, user_id uuid, status character varying, accepted_by uuid, created_at timestamp with time zone, distance_meters integer, creator_name character varying, creator_username character varying, profile_picture_url text, exact_city text, exact_state text, approx_latitude double precision, approx_longitude double precision, location_precision location_precision, visibility_scope visibility_scope, is_urgent boolean, tags text[], items jsonb, scheduled_start timestamp with time zone, attachments text[])
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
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
$function$;
-- find_gigs_nearby_v3
CREATE OR REPLACE FUNCTION public.find_gigs_nearby_v3(user_lat double precision, user_lon double precision, p_radius_meters integer DEFAULT 40234, p_category text DEFAULT NULL::text, p_min_price numeric DEFAULT NULL::numeric, p_max_price numeric DEFAULT NULL::numeric, p_search text DEFAULT NULL::text, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_include_remote boolean DEFAULT true, gig_status character varying DEFAULT 'open'::character varying, p_pricing_mode text DEFAULT NULL::text, p_pay_unit text DEFAULT NULL::text, p_schedule_pattern text DEFAULT NULL::text, p_service_type text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT NULL::boolean)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, estimated_duration double precision, user_id uuid, status character varying, accepted_by uuid, created_at timestamp with time zone, distance_meters integer, creator_name character varying, creator_username character varying, profile_picture_url text, exact_city text, exact_state text, approx_latitude double precision, approx_longitude double precision, location_precision location_precision, visibility_scope visibility_scope, is_urgent boolean, tags text[], items jsonb, scheduled_start timestamp with time zone, attachments text[], pricing_mode pricing_mode, pay_unit pay_unit, unit_label text, rate_amount_cents integer, rate_max_amount_cents integer, estimated_units numeric, cap_amount_cents integer, cap_period cap_period, is_negotiable boolean, pricing_notes text, schedule_pattern schedule_pattern, recurrence jsonb, schedule_start_at timestamp with time zone, schedule_end_at timestamp with time zone, service_type text)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_point geography;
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
    CASE
      WHEN g.exact_location IS NOT NULL THEN
        CAST(ST_Distance(g.exact_location, v_point) AS INT)
      ELSE NULL
    END AS distance_meters,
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
    g.attachments,
    g.pricing_mode,
    g.pay_unit,
    g.unit_label,
    g.rate_amount_cents,
    g.rate_max_amount_cents,
    g.estimated_units,
    g.cap_amount_cents,
    g.cap_period,
    g.is_negotiable,
    g.pricing_notes,
    g.schedule_pattern,
    g.recurrence,
    g.schedule_start_at,
    g.schedule_end_at,
    g.service_type
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND (g.deadline IS NULL OR g.deadline > now())
    AND (
      (p_include_remote IS TRUE AND g.exact_location IS NULL)
      OR ST_DWithin(g.exact_location, v_point, p_radius_meters)
    )
    AND (p_category IS NULL OR g.category = p_category)
    -- Price filter prefers the structured rate when the unit is hourly; otherwise
    -- falls back to the legacy g.price (back-filled deterministically in A4).
    AND (
      p_min_price IS NULL
      OR CASE
           WHEN p_pay_unit = 'hour' AND g.rate_amount_cents IS NOT NULL
             THEN (g.rate_amount_cents::numeric / 100.0) >= p_min_price
           ELSE g.price >= p_min_price
         END
    )
    AND (
      p_max_price IS NULL
      OR CASE
           WHEN p_pay_unit = 'hour' AND g.rate_amount_cents IS NOT NULL
             THEN (g.rate_amount_cents::numeric / 100.0) <= p_max_price
           ELSE g.price <= p_max_price
         END
    )
    AND (p_search IS NULL OR g.title ILIKE '%' || p_search || '%' OR g.description ILIKE '%' || p_search || '%')
    -- Structured filters
    AND (p_pricing_mode IS NULL OR g.pricing_mode = p_pricing_mode::"public"."pricing_mode")
    AND (p_pay_unit IS NULL OR g.pay_unit = p_pay_unit::"public"."pay_unit")
    AND (p_schedule_pattern IS NULL OR g.schedule_pattern = p_schedule_pattern::"public"."schedule_pattern")
    AND (p_service_type IS NULL OR g.service_type = p_service_type)
    AND (p_is_negotiable IS NULL OR g.is_negotiable = p_is_negotiable)
  ORDER BY
    CASE WHEN p_sort = 'newest' THEN g.created_at END DESC,
    CASE WHEN p_sort = 'price_asc' THEN g.price END ASC,
    CASE WHEN p_sort = 'price_desc' THEN g.price END DESC,
    CASE WHEN p_sort = 'rate_asc'  THEN g.rate_amount_cents END ASC NULLS LAST,
    CASE WHEN p_sort = 'rate_desc' THEN g.rate_amount_cents END DESC NULLS LAST,
    CASE WHEN p_sort = 'cap_asc'   THEN g.cap_amount_cents END ASC NULLS LAST,
    CASE WHEN p_sort = 'cap_desc'  THEN g.cap_amount_cents END DESC NULLS LAST,
    CASE WHEN p_sort = 'distance' AND g.exact_location IS NOT NULL THEN ST_Distance(g.exact_location, v_point) END ASC NULLS LAST,
    g.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$function$;
-- find_nearest_activity_center
CREATE OR REPLACE FUNCTION public.find_nearest_activity_center(p_center_lat double precision, p_center_lon double precision, p_content_type text DEFAULT 'gig'::text)
 RETURNS TABLE(latitude double precision, longitude double precision)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF p_content_type = 'gig' THEN
    RETURN QUERY
      SELECT
        ST_Y(g.approx_location::geometry)::double precision AS latitude,
        ST_X(g.approx_location::geometry)::double precision AS longitude
      FROM "Gig" g
      WHERE g.approx_location IS NOT NULL
        AND g.status = 'open'
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
      ORDER BY g.approx_location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;

  ELSIF p_content_type = 'business' THEN
    RETURN QUERY
      -- The nearest business the map would show (find_businesses_in_bounds), at the point it shows. The nearest few
      -- by stored point come from the index (idx_bloc_geo); the answer is the nearest of them by shown point.
      SELECT
        ST_Y(c.shown::geometry)::double precision AS latitude,
        ST_X(c.shown::geometry)::double precision AS longitude
      FROM (
        SELECT public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
        FROM "BusinessLocation" bl
        JOIN "User" u ON u.id = bl.business_user_id AND u.account_type = 'business'
        JOIN "BusinessProfile" bp ON bp.business_user_id = bl.business_user_id AND bp.is_published = true
        WHERE bl.location IS NOT NULL
          AND bl.is_primary = true
          AND bl.is_active = true
          AND (bl.location_type IS DISTINCT FROM 'mailing_only' OR bl.show_exact_location IS TRUE)
        ORDER BY bl.location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
        LIMIT 25
      ) c
      WHERE c.shown IS NOT NULL
      ORDER BY c.shown <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;

  ELSIF p_content_type = 'listing' THEN
    RETURN QUERY
      SELECT
        ST_Y(l.location::geometry)::double precision AS latitude,
        ST_X(l.location::geometry)::double precision AS longitude
      FROM "Listing" l
      WHERE l.location IS NOT NULL
        AND l.status = 'active'
      ORDER BY l.location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;
  END IF;
END;
$function$;

-- find_gigs_in_bounds
CREATE OR REPLACE FUNCTION public.find_gigs_in_bounds(min_lat double precision, min_lon double precision, max_lat double precision, max_lon double precision, gig_status character varying DEFAULT 'open'::character varying)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, user_id uuid, status character varying, latitude double precision, longitude double precision, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
AS $function$
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.user_id,
    g.status,
    ST_Y(g.approx_location::geometry) AS latitude,
    ST_X(g.approx_location::geometry) AS longitude,
    g.created_at
  FROM "Gig" g
  WHERE
    g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND g.approx_location IS NOT NULL
    AND ST_Intersects(
      g.approx_location::geometry,
      ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326)
    )
  ORDER BY g.created_at DESC;
$function$;
-- find_gigs_in_bounds_v2
CREATE OR REPLACE FUNCTION public.find_gigs_in_bounds_v2(min_lat double precision, min_lon double precision, max_lat double precision, max_lon double precision, gig_status character varying DEFAULT 'open'::character varying, p_include_remote boolean DEFAULT true, p_category text DEFAULT NULL::text, p_limit integer DEFAULT 100)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, user_id uuid, status character varying, latitude double precision, longitude double precision, created_at timestamp with time zone, creator_name character varying, creator_username character varying, profile_picture_url text, exact_city text, exact_state text, location_precision location_precision, visibility_scope visibility_scope, is_urgent boolean, tags text[], items jsonb, scheduled_start timestamp with time zone, attachments text[], is_remote boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bounds geometry;
BEGIN
  v_bounds := ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326);

  RETURN QUERY
  -- Spatially bounded gigs (have approx_location within viewport)
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.user_id,
    g.status,
    ST_Y(g.approx_location::geometry) AS latitude,
    ST_X(g.approx_location::geometry) AS longitude,
    g.created_at,
    u.name AS creator_name,
    u.username AS creator_username,
    u.profile_picture_url,
    g.exact_city,
    g.exact_state,
    g.location_precision,
    g.visibility_scope,
    g.is_urgent,
    g.tags,
    g.items,
    g.scheduled_start,
    g.attachments,
    false AS is_remote
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND (g.deadline IS NULL OR g.deadline > now())
    AND g.approx_location IS NOT NULL
    AND ST_Intersects(g.approx_location::geometry, v_bounds)
    AND (p_category IS NULL OR g.category = p_category)

  UNION ALL

  -- Remote gigs (no location) — appear in side list only, no map pins
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.user_id,
    g.status,
    NULL::double precision AS latitude,
    NULL::double precision AS longitude,
    g.created_at,
    u.name AS creator_name,
    u.username AS creator_username,
    u.profile_picture_url,
    g.exact_city,
    g.exact_state,
    g.location_precision,
    g.visibility_scope,
    g.is_urgent,
    g.tags,
    g.items,
    g.scheduled_start,
    g.attachments,
    true AS is_remote
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    p_include_remote IS TRUE
    AND g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND (g.deadline IS NULL OR g.deadline > now())
    AND g.approx_location IS NULL
    AND (p_category IS NULL OR g.category = p_category)

  ORDER BY created_at DESC
  LIMIT p_limit;
END;
$function$;
-- find_gigs_in_bounds_v3
CREATE OR REPLACE FUNCTION public.find_gigs_in_bounds_v3(min_lat double precision, min_lon double precision, max_lat double precision, max_lon double precision, gig_status character varying DEFAULT 'open'::character varying, p_include_remote boolean DEFAULT true, p_category text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_pricing_mode text DEFAULT NULL::text, p_pay_unit text DEFAULT NULL::text, p_schedule_pattern text DEFAULT NULL::text, p_service_type text DEFAULT NULL::text, p_is_negotiable boolean DEFAULT NULL::boolean)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, user_id uuid, status character varying, latitude double precision, longitude double precision, created_at timestamp with time zone, creator_name character varying, creator_username character varying, profile_picture_url text, exact_city text, exact_state text, location_precision location_precision, visibility_scope visibility_scope, is_urgent boolean, tags text[], items jsonb, scheduled_start timestamp with time zone, attachments text[], is_remote boolean, pricing_mode pricing_mode, pay_unit pay_unit, unit_label text, rate_amount_cents integer, rate_max_amount_cents integer, estimated_units numeric, cap_amount_cents integer, cap_period cap_period, is_negotiable boolean, pricing_notes text, schedule_pattern schedule_pattern, recurrence jsonb, schedule_start_at timestamp with time zone, schedule_end_at timestamp with time zone, service_type text)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bounds geometry;
BEGIN
  v_bounds := ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326);

  RETURN QUERY
  -- Spatially bounded gigs
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.user_id,
    g.status,
    ST_Y(g.approx_location::geometry) AS latitude,
    ST_X(g.approx_location::geometry) AS longitude,
    g.created_at,
    u.name AS creator_name,
    u.username AS creator_username,
    u.profile_picture_url,
    g.exact_city,
    g.exact_state,
    g.location_precision,
    g.visibility_scope,
    g.is_urgent,
    g.tags,
    g.items,
    g.scheduled_start,
    g.attachments,
    false AS is_remote,
    g.pricing_mode,
    g.pay_unit,
    g.unit_label,
    g.rate_amount_cents,
    g.rate_max_amount_cents,
    g.estimated_units,
    g.cap_amount_cents,
    g.cap_period,
    g.is_negotiable,
    g.pricing_notes,
    g.schedule_pattern,
    g.recurrence,
    g.schedule_start_at,
    g.schedule_end_at,
    g.service_type
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND (g.deadline IS NULL OR g.deadline > now())
    AND g.approx_location IS NOT NULL
    AND ST_Intersects(g.approx_location::geometry, v_bounds)
    AND (p_category IS NULL OR g.category = p_category)
    AND (p_pricing_mode IS NULL OR g.pricing_mode = p_pricing_mode::"public"."pricing_mode")
    AND (p_pay_unit IS NULL OR g.pay_unit = p_pay_unit::"public"."pay_unit")
    AND (p_schedule_pattern IS NULL OR g.schedule_pattern = p_schedule_pattern::"public"."schedule_pattern")
    AND (p_service_type IS NULL OR g.service_type = p_service_type)
    AND (p_is_negotiable IS NULL OR g.is_negotiable = p_is_negotiable)

  UNION ALL

  -- Remote gigs (no location) — appear in side list only, no map pins
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.user_id,
    g.status,
    NULL::double precision AS latitude,
    NULL::double precision AS longitude,
    g.created_at,
    u.name AS creator_name,
    u.username AS creator_username,
    u.profile_picture_url,
    g.exact_city,
    g.exact_state,
    g.location_precision,
    g.visibility_scope,
    g.is_urgent,
    g.tags,
    g.items,
    g.scheduled_start,
    g.attachments,
    true AS is_remote,
    g.pricing_mode,
    g.pay_unit,
    g.unit_label,
    g.rate_amount_cents,
    g.rate_max_amount_cents,
    g.estimated_units,
    g.cap_amount_cents,
    g.cap_period,
    g.is_negotiable,
    g.pricing_notes,
    g.schedule_pattern,
    g.recurrence,
    g.schedule_start_at,
    g.schedule_end_at,
    g.service_type
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    p_include_remote IS TRUE
    AND g.status = gig_status
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
    AND (g.deadline IS NULL OR g.deadline > now())
    AND g.approx_location IS NULL
    AND (p_category IS NULL OR g.category = p_category)
    AND (p_pricing_mode IS NULL OR g.pricing_mode = p_pricing_mode::"public"."pricing_mode")
    AND (p_pay_unit IS NULL OR g.pay_unit = p_pay_unit::"public"."pay_unit")
    AND (p_schedule_pattern IS NULL OR g.schedule_pattern = p_schedule_pattern::"public"."schedule_pattern")
    AND (p_service_type IS NULL OR g.service_type = p_service_type)
    AND (p_is_negotiable IS NULL OR g.is_negotiable = p_is_negotiable)

  ORDER BY created_at DESC
  LIMIT p_limit;
END;
$function$;
-- get_gigs_by_distance
CREATE OR REPLACE FUNCTION public.get_gigs_by_distance(user_lat double precision, user_lon double precision, limit_count integer DEFAULT 20)
 RETURNS TABLE(id uuid, title character varying, description text, price numeric, category character varying, deadline timestamp with time zone, user_id uuid, status character varying, created_at timestamp with time zone, distance_meters integer)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    g.id,
    g.title,
    g.description,
    g.price,
    g.category,
    g.deadline,
    g.user_id,
    g.status,
    g.created_at,
    CAST(
      ST_Distance(
        g.exact_location,
        ST_Point(user_lon, user_lat)::GEOGRAPHY
      ) AS INT
    ) as distance_meters
  FROM "Gig" g
  WHERE g.status = 'open'
    AND g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp()) AND g.exact_location IS NOT NULL
  ORDER BY distance_meters ASC
  LIMIT limit_count;
END;
$function$;
