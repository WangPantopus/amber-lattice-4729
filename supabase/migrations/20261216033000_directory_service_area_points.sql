-- Backwards compatible: yes. Additive only: a new body for public_business_directory (same name, arguments and answer). No
-- table, column, policy or privilege changes; the deployed app reads the same answer.
--
-- A business that goes to its customers is listed by city with no point, as the map has it since 20261216032000, whatever
-- is_customer_facing says: only its owner's choice to show the place (show_exact_location) makes it a point.
BEGIN;
SET LOCAL lock_timeout = '5s';

/*
 * One page of the directory: { total, businesses, categories }. Filters are optional; p_categories false leaves the
 * category counts out, p_storefronts_only keeps only businesses with a point.
 */
CREATE OR REPLACE FUNCTION public.public_business_directory(
  p_category text DEFAULT NULL, p_city text DEFAULT NULL, p_state text DEFAULT NULL, p_query text DEFAULT NULL,
  p_south double precision DEFAULT NULL, p_west double precision DEFAULT NULL, p_north double precision DEFAULT NULL, p_east double precision DEFAULT NULL,
  p_open_now boolean DEFAULT false, p_bookable boolean DEFAULT false, p_storefronts_only boolean DEFAULT false, p_categories boolean DEFAULT true,
  p_limit integer DEFAULT 24, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH listed AS (
    SELECT u.id, u.username, coalesce(u.name, u.username) AS name, u.profile_picture_url, u.tagline, u.average_rating, coalesce(u.review_count, 0) AS review_count,
      coalesce(bp.categories, '{}') AS categories, bp.verification_status IN ('document_verified', 'government_verified') AS verified, bp.created_at,
      l.id AS location_id, l.timezone, l.city, l.state, k.kind,
      CASE WHEN k.kind = 'storefront' THEN ST_Y(l.location::geometry) END AS latitude,
      CASE WHEN k.kind = 'storefront' THEN ST_X(l.location::geometry) END AS longitude,
      -- What a box is matched against: the point itself, or for a business with none, its neighborhood-sized square.
      CASE WHEN k.kind = 'storefront' THEN l.location::geometry
        ELSE ST_SnapToGrid(coalesce(l.display_location, l.location)::geometry, 0.1) END AS area
    FROM "User" u
    JOIN "BusinessProfile" bp ON bp.business_user_id = u.id AND bp.is_published
    JOIN LATERAL (
      SELECT b.* FROM "BusinessLocation" b WHERE b.business_user_id = u.id AND b.is_active
      ORDER BY (b.id = bp.primary_location_id) DESC, b.is_primary DESC, b.created_at LIMIT 1) l ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN l.location_type = 'home_based_private' THEN 'home_based'
      WHEN l.location IS NOT NULL AND (l.location_type = 'storefront' OR (l.is_customer_facing AND l.location_type <> 'mailing_only'
        AND (l.location_type <> 'service_area_only' OR l.show_exact_location IS TRUE))) THEN 'storefront'
      ELSE 'service_area' END AS kind) k
    WHERE u.account_type = 'business' AND u.username IS NOT NULL AND btrim(coalesce(l.city, '')) <> ''
      AND (bp.business_type IS DISTINCT FROM 'pop_up_temporary'
        OR (coalesce(bp.active_from, now()) <= now() AND coalesce(bp.active_until, now()) >= now()))
      AND (p_city IS NULL OR public.public_slug(l.city) = public.public_slug(p_city))
      AND (p_state IS NULL OR lower(btrim(l.state)) = lower(btrim(p_state)))
      AND (p_query IS NULL OR position(lower(p_query) IN lower(coalesce(u.name, u.username))) > 0
        OR position(lower(p_query) IN lower(coalesce(u.tagline, ''))) > 0
        OR EXISTS (SELECT 1 FROM unnest(bp.categories) c WHERE position(public.public_slug(p_query) IN public.public_slug(c)) > 0 AND public.public_slug(p_query) <> ''))
      AND (NOT p_bookable OR EXISTS (SELECT 1 FROM "BookingPage" g JOIN "EventType" e ON e.page_id = g.id AND e.is_active AND e.visibility = 'public'
        WHERE g.owner_type = 'business' AND g.owner_id = u.id AND g.is_live AND NOT g.is_paused))
  ), here AS MATERIALIZED (
    SELECT x.* FROM listed x
    WHERE (NOT p_storefronts_only OR x.kind = 'storefront')
      AND (p_south IS NULL OR x.area && ST_MakeEnvelope(
        CASE WHEN x.kind = 'storefront' THEN p_west ELSE floor(p_west * 10) / 10 END, CASE WHEN x.kind = 'storefront' THEN p_south ELSE floor(p_south * 10) / 10 END,
        CASE WHEN x.kind = 'storefront' THEN p_east ELSE ceil(p_east * 10) / 10 END, CASE WHEN x.kind = 'storefront' THEN p_north ELSE ceil(p_north * 10) / 10 END, 4326))
  ), open AS (
    -- Each one's hours are read only when they are asked about; otherwise just those of the page's own businesses, below.
    SELECT * FROM here WHERE CASE WHEN p_open_now THEN public.business_location_open_now(location_id, timezone) ELSE true END
  ), matched AS (
    SELECT * FROM open WHERE p_category IS NULL
      OR EXISTS (SELECT 1 FROM unnest(open.categories) c WHERE public.public_slug(c) = public.public_slug(p_category))
  ), page AS (
    SELECT *, row_number() OVER (ORDER BY verified DESC, coalesce(average_rating, 0) * least(review_count, 20) DESC, review_count DESC, lower(name), id) AS place
    FROM matched ORDER BY place LIMIT greatest(1, least(p_limit, 301)) OFFSET greatest(0, p_offset)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'businesses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'username', g.username, 'name', g.name, 'logo_url', g.profile_picture_url,
        'tagline', g.tagline, 'categories', to_jsonb(g.categories), 'city', btrim(g.city), 'state', btrim(g.state), 'kind', g.kind,
        'latitude', g.latitude, 'longitude', g.longitude, 'verified', g.verified, 'average_rating', CASE WHEN g.review_count > 0 THEN g.average_rating END,
        'review_count', g.review_count, 'paid_review_count', (SELECT count(*) FROM "Review" r WHERE r.reviewee_id = g.id AND r.paid_customer),
        'is_open_now', public.business_location_open_now(g.location_id, g.timezone), 'is_new', g.created_at > now() - interval '30 days') ORDER BY g.place) FROM page g), '[]'::jsonb),
    -- What the place has, whatever category was chosen, so another can be.
    'categories', CASE WHEN p_categories THEN coalesce((SELECT jsonb_agg(jsonb_build_object('key', k.key, 'label', k.label, 'count', k.n) ORDER BY k.n DESC, k.key)
      FROM (SELECT public.public_slug(c) AS key, min(initcap(left(public.business_category_key(c), 1)) || substr(public.business_category_key(c), 2)) AS label, count(DISTINCT o.id) AS n
        FROM open o CROSS JOIN LATERAL unnest(o.categories) c WHERE public.public_slug(c) <> '' GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 40) k), '[]'::jsonb) END)
$function$;

COMMIT;
