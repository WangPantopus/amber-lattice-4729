-- Backwards compatible: yes. Restates two server-only functions with the same arguments, columns, owner and grants, and adds
-- two server-only functions. No table, column, index, policy or data changes; the deployed server uses it as it is.
--
-- find_businesses_nearby looked only at a business's main location: one whose second branch is round the corner wasn't
-- found, and a request in Camas was told of the shop in Vancouver. Now every active location that is shown counts:
--   * find_businesses_nearby: still one row per business, now of its nearest location (location_id, town, address, time
--     zone, distance and opening hours are all that one's). p_limit counts businesses, as before.
--     A second form of it, with p_main_only, keeps to main locations for a caller whose own rules go by those (Crew Days).
--   * find_businesses_by_text, asked for a radius: a business whose main location is outside is found by its nearest one
--     inside. With the main one inside, or asked for no radius, its answers are the same as before.
-- What may be shown doesn't change: a private address stays unsaid, and its distance is from the point it shows, to the
-- nearest 100 m, for a branch as for a main location.
BEGIN;
SET LOCAL lock_timeout = '5s';

/*
 * Whether a location that isn't the main one counts as a place of its business near somebody. Not a mailing address, where
 * there is nothing to find, nor a warehouse customers don't come to. (The main location always counts, as it did.)
 */
CREATE FUNCTION public.business_branch_shown(p_type public.business_location_type, p_show_exact boolean, p_customer_facing boolean)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 RETURN CASE p_type
    WHEN 'mailing_only' THEN p_show_exact IS TRUE
    WHEN 'warehouse' THEN p_customer_facing IS TRUE
    ELSE true END;

REVOKE ALL ON FUNCTION public.business_branch_shown(public.business_location_type, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_branch_shown(public.business_location_type, boolean, boolean) TO service_role;

-- As 20261216034000 made it, from the nearest location instead of the main one; from the main one alone with p_main_only.
CREATE FUNCTION public.find_businesses_nearby(p_center_lat double precision, p_center_lon double precision, p_radius_meters integer, p_viewer_home_id uuid, p_categories text[], p_rating_min numeric, p_limit integer, p_entity_types text[], p_main_only boolean)
 RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, average_rating numeric, review_count integer, categories text[], description text, business_type text, logo_file_id uuid, banner_file_id uuid, avg_response_minutes integer, profile_created_at timestamp with time zone, location_id uuid, primary_address text, primary_city text, primary_state text, location_timezone text, distance_meters integer, neighbor_count bigint, completed_gigs bigint, profile_completeness integer, last_activity_at timestamp with time zone, is_open_now boolean, accepts_gigs boolean, verification_status character varying, founding_badge boolean, founding_benefit_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_center geography;
  v_viewer_location geography;
BEGIN
  -- Build center point for distance calculation
  v_center := ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography;

  -- Resolve viewer home location for neighbor trust count
  IF p_viewer_home_id IS NOT NULL THEN
    SELECT h.location INTO v_viewer_location
    FROM "Home" h
    WHERE h.id = p_viewer_home_id;
  END IF;

  RETURN QUERY
  -- One row per business: of its locations inside the radius, the one whose shown point is nearest. MATERIALIZED: read with
  -- the rest in one step, the cost of measuring hid the cost of looking up the businesses, and every one there is was read.
  WITH nearest AS MATERIALIZED (
    SELECT DISTINCT ON (l.business_user_id)
      l.business_user_id AS owner_id, l.id, l.address, l.city, l.state, l.timezone, pt.address_private,
      ST_Distance(pt.shown, v_center) AS metres
    FROM "BusinessLocation" l
    -- The point this location shows to people outside the business (business_shown_point).
    CROSS JOIN LATERAL (
      SELECT
        (l.location_type IN ('home_based_private', 'service_area_only', 'mailing_only') AND l.show_exact_location IS NOT TRUE) AS address_private,
        public.business_shown_point(l.id, l.location_type, l.show_exact_location, l.location, l.display_location) AS shown
    ) pt
    WHERE l.is_active = true
      AND l.location IS NOT NULL
      AND (l.is_primary = true OR (p_main_only IS NOT TRUE
        AND public.business_branch_shown(l.location_type, l.show_exact_location, l.is_customer_facing)))
      -- Index-assisted pre-filter (idx_bloc_geo), wider than the radius by the furthest a shown point can be from the
      -- stored one; the radius itself is applied to the shown point.
      AND ST_DWithin(l.location, v_center, p_radius_meters + 6000)
      AND pt.shown IS NOT NULL
      AND ST_DWithin(pt.shown, v_center, p_radius_meters)
    -- Two equally near: the main one, then always the same one.
    ORDER BY l.business_user_id, ST_Distance(pt.shown, v_center), l.is_primary DESC, l.id
  )
  SELECT
    u.id AS business_user_id,
    u.username,
    u.name,
    u.profile_picture_url,
    u.average_rating,
    u.review_count,
    bp.categories,
    bp.description,
    bp.business_type,
    bp.logo_file_id,
    bp.banner_file_id,
    bp.avg_response_minutes,
    bp.created_at AS profile_created_at,
    bl.id AS location_id,
    CASE WHEN bl.address_private THEN NULL ELSE bl.address END AS primary_address,
    bl.city AS primary_city,
    bl.state AS primary_state,
    bl.timezone AS location_timezone,
    -- From the shown point; to the nearest 100 m when the address is private.
    CASE WHEN bl.address_private
      THEN CAST(round(bl.metres / 100.0) * 100 AS INT)
      ELSE CAST(bl.metres AS INT)
    END AS distance_meters,

    -- Neighbor trust count (with gaming protections)
    CASE WHEN v_viewer_location IS NOT NULL THEN
      (
        SELECT COUNT(DISTINCT g.origin_home_id)
        FROM "Gig" g
        JOIN "Home" oh ON oh.id = g.origin_home_id
        JOIN "HomeOccupancy" ho ON ho.home_id = oh.id
          AND ho.is_active = true
          AND (ho.role_base IS NULL OR ho.role_base != 'guest')
        WHERE g.accepted_by = u.id
          AND g.status = 'completed'
          AND g.price >= 10
          AND g.payment_status IN ('captured_hold','transfer_scheduled','transfer_pending','transferred')
          AND g.origin_home_id IS NOT NULL
          AND oh.location IS NOT NULL
          AND ST_DWithin(oh.location, v_viewer_location, p_radius_meters)
          AND (
            EXISTS (SELECT 1 FROM "HomeOwnershipClaim" hoc WHERE hoc.home_id = oh.id AND hoc.state = 'approved')
            OR EXISTS (SELECT 1 FROM "HomeResidencyClaim" hrc WHERE hrc.home_id = oh.id AND hrc.status = 'verified')
          )
          AND NOT EXISTS (
            SELECT 1 FROM "Payment" p
            WHERE p.gig_id = g.id
              AND p.payment_status IN ('disputed','refunded','refunded_full','refunded_partial')
          )
      )
    ELSE 0
    END AS neighbor_count,

    -- Completed gigs (for new-business check)
    (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') AS completed_gigs,

    -- Profile completeness: read from stored column instead of computing inline
    bp.profile_completeness,

    -- Last activity: most recent completed gig or post
    GREATEST(
      (SELECT MAX(g2.created_at) FROM "Gig" g2 WHERE g2.accepted_by = u.id AND g2.status = 'completed'),
      (SELECT MAX(po.created_at) FROM "Post" po WHERE po.user_id = u.id)
    ) AS last_activity_at,

    -- Open-now: checks special hours override, then regular hours, handles overnight
    public.business_location_open_now(bl.id, bl.timezone) AS is_open_now,

    -- Accepts gig requests: has active team member with gig-capable role
    EXISTS (
      SELECT 1 FROM "BusinessTeam" bt
      WHERE bt.business_user_id = u.id
        AND bt.is_active = true
        AND bt.role_base IN ('owner', 'admin', 'editor', 'staff')
    ) AS accepts_gigs,

    -- Verification status from stored column
    bp.verification_status,

    -- Founding badge fields
    bp.founding_badge,
    bp.founding_benefit_expires_at

  FROM nearest bl
  JOIN "User" u ON u.id = bl.owner_id
  JOIN "BusinessProfile" bp ON bp.business_user_id = bl.owner_id
  WHERE u.account_type = 'business'
    AND bp.is_published = true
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
    -- Rating minimum filter
    AND (p_rating_min IS NULL OR COALESCE(u.average_rating, 0) >= p_rating_min)
    -- Entity type filter
    AND (p_entity_types IS NULL OR bp.business_type = ANY(p_entity_types))
  ORDER BY bl.metres ASC, u.id
  LIMIT p_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.find_businesses_nearby(double precision, double precision, integer, uuid, text[], numeric, integer, text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_businesses_nearby(double precision, double precision, integer, uuid, text[], numeric, integer, text[], boolean) TO service_role;

-- The one every caller has: of the nearest location.
CREATE OR REPLACE FUNCTION public.find_businesses_nearby(p_center_lat double precision, p_center_lon double precision, p_radius_meters integer DEFAULT 8047, p_viewer_home_id uuid DEFAULT NULL::uuid, p_categories text[] DEFAULT NULL::text[], p_rating_min numeric DEFAULT NULL::numeric, p_limit integer DEFAULT 200, p_entity_types text[] DEFAULT NULL::text[])
 RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, average_rating numeric, review_count integer, categories text[], description text, business_type text, logo_file_id uuid, banner_file_id uuid, avg_response_minutes integer, profile_created_at timestamp with time zone, location_id uuid, primary_address text, primary_city text, primary_state text, location_timezone text, distance_meters integer, neighbor_count bigint, completed_gigs bigint, profile_completeness integer, last_activity_at timestamp with time zone, is_open_now boolean, accepts_gigs boolean, verification_status character varying, founding_badge boolean, founding_benefit_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY SELECT * FROM public.find_businesses_nearby(p_center_lat, p_center_lon, p_radius_meters, p_viewer_home_id,
    p_categories, p_rating_min, p_limit, p_entity_types, false);
END;
$function$;

-- As 20261225101500 made it, but for which location it reads.
CREATE OR REPLACE FUNCTION public.find_businesses_by_text(
  p_terms jsonb DEFAULT NULL,
  p_words text[] DEFAULT NULL,
  p_text text DEFAULT NULL,
  p_items text DEFAULT NULL,
  p_center_lat double precision DEFAULT NULL,
  p_center_lon double precision DEFAULT NULL,
  p_radius_meters integer DEFAULT NULL,
  p_limit integer DEFAULT 40,
  p_towns boolean DEFAULT false,
  p_categories text[] DEFAULT NULL,
  p_rating_min numeric DEFAULT NULL,
  p_entity_types text[] DEFAULT NULL
)
RETURNS TABLE (
  business_user_id uuid,
  username character varying,
  name character varying,
  profile_picture_url text,
  average_rating numeric,
  review_count integer,
  categories text[],
  description text,
  business_type text,
  logo_file_id uuid,
  banner_file_id uuid,
  avg_response_minutes integer,
  profile_created_at timestamp with time zone,
  public_phone text,
  website text,
  location_id uuid,
  primary_address text,
  primary_city text,
  primary_state text,
  location_timezone text,
  address_private boolean,
  shown_lat double precision,
  shown_lng double precision,
  distance_meters integer,
  completed_gigs bigint,
  profile_completeness integer,
  last_activity_at timestamp with time zone,
  is_open_now boolean,
  accepts_gigs boolean,
  verification_status character varying,
  founding_badge boolean,
  founding_benefit_expires_at timestamp with time zone,
  active_from timestamp with time zone,
  active_until timestamp with time zone,
  matched_by text
)
LANGUAGE plpgsql
SET search_path = public, extensions, pg_temp
SET statement_timeout = '3s'
AS $$
DECLARE
  v_center geography;
  v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 1000);
  v_text text := nullif(public.business_search_fold(p_text), '');
  v_items tsquery;
  v_in_name text[] := '{}';
  v_in_about text[] := '{}';
  v_longest text;
  -- How long a word must be to count as mistyped: a shorter one alone is too many other words.
  v_least integer := CASE WHEN cardinality(p_words) > 1 THEN 4 ELSE 5 END;
  v_ids uuid[];
  v_by_item uuid[] := '{}';
BEGIN
  IF p_center_lat IS NOT NULL AND p_center_lon IS NOT NULL THEN
    v_center := ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography;
  ELSIF p_radius_meters IS NOT NULL THEN
    RETURN;
  END IF;

  IF p_words IS NOT NULL THEN
    -- The first line makes sure pg_trgm is loaded, so the setting is one the database knows.
    PERFORM word_similarity('a', 'a');
    PERFORM set_config('pg_trgm.word_similarity_threshold', '0.4', true);
    SELECT w INTO v_longest FROM unnest(p_words) AS w ORDER BY char_length(w) DESC LIMIT 1;
    IF coalesce(char_length(v_longest), 0) < v_least THEN
      RETURN;
    END IF;
    SELECT array_agg(u.id) INTO v_ids
      FROM "User" u
      WHERE u.account_type = 'business'
        AND v_longest <% public.business_search_name(u.name, u.username);
  ELSE
    SELECT coalesce(array_agg('% ' || f.form || '%'), '{}') INTO v_in_about
      FROM jsonb_array_elements(p_terms) AS t(term), jsonb_array_elements_text(t.term -> 'forms') AS f(form);
    SELECT v_in_about || coalesce(array_agg('%' || (t.term ->> 'inside') || '%'), '{}') INTO v_in_name
      FROM jsonb_array_elements(p_terms) AS t(term) WHERE t.term ->> 'inside' IS NOT NULL;
    IF cardinality(v_in_name) = 0 THEN
      RETURN;
    END IF;
    v_items := websearch_to_tsquery('english', coalesce(p_items, ''));
    IF numnode(v_items) > 0 THEN
      SELECT coalesce(array_agg(DISTINCT i.business_user_id), '{}') INTO v_by_item
        FROM "BusinessCatalogItem" i WHERE i.status = 'active' AND i.search_tsv @@ v_items;
    END IF;
    SELECT array_agg(found.id) INTO v_ids FROM (
      SELECT u.id FROM "User" u
        WHERE u.account_type = 'business' AND public.business_search_name(u.name, u.username) LIKE ANY (v_in_name)
      UNION
      SELECT bp.business_user_id FROM "BusinessProfile" bp
        WHERE bp.is_published = true AND public.business_search_about(bp.categories, bp.description) LIKE ANY (v_in_about)
      UNION
      SELECT unnest(v_by_item)
      UNION
      SELECT l.business_user_id FROM "BusinessLocation" l
        WHERE p_towns AND l.is_primary = true AND l.is_active = true
          AND ' ' || public.business_search_fold(concat_ws(' ', l.city, l.state, l.zipcode)) || ' ' LIKE ANY (v_in_about)
    ) AS found;
  END IF;

  RETURN QUERY
  WITH terms AS MATERIALIZED (
    SELECT
      ARRAY(SELECT '% ' || f.form || '%' FROM jsonb_array_elements_text(t.term -> 'forms') AS f(form)) AS forms,
      ARRAY(SELECT '% ' || f.form || '%' FROM jsonb_array_elements_text(t.term -> 'own') AS f(form)) AS own,
      coalesce('%' || (t.term ->> 'inside') || '%', '') AS inside,
      count(*) OVER () AS how_many
    FROM jsonb_array_elements(CASE WHEN p_words IS NULL THEN p_terms ELSE '[]'::jsonb END) AS t(term)
  ),
  businesses AS MATERIALIZED (
    SELECT
      u.id, u.name AS u_name, u.username AS u_username,
      bl.id AS bl_id, pt.address_private AS is_private, pt.shown,
      public.business_search_name(u.name, u.username) AS in_name,
      ' ' || public.business_search_fold(array_to_string(bp.categories, ' ')) || ' ' AS in_kinds,
      ' ' || public.business_search_fold(bp.description) || ' ' AS in_description,
      ' ' || public.business_search_fold(concat_ws(' ', coalesce(bl.city, u.city), coalesce(bl.state, u.state),
        CASE WHEN pt.address_private THEN NULL ELSE bl.zipcode END)) || ' ' AS in_town,
      CASE WHEN pt.shown IS NULL OR v_center IS NULL THEN NULL
        WHEN pt.address_private THEN round(ST_Distance(pt.shown, v_center) / 100.0) * 100
        ELSE ST_Distance(pt.shown, v_center)
      END AS metres
    FROM "User" u
    JOIN "BusinessProfile" bp ON bp.business_user_id = u.id
    -- The main location. Asked for a radius it is outside of, the nearest other one inside.
    LEFT JOIN LATERAL (
      SELECT l.id, l.city, l.state, l.zipcode, l.location, l.display_location, l.location_type, l.show_exact_location
      FROM "BusinessLocation" l
      CROSS JOIN LATERAL (
        SELECT public.business_shown_point(l.id, l.location_type, l.show_exact_location, l.location, l.display_location) AS point
      ) s
      WHERE l.business_user_id = u.id AND l.is_active = true
        AND (l.is_primary = true OR (p_radius_meters IS NOT NULL
          AND public.business_branch_shown(l.location_type, l.show_exact_location, l.is_customer_facing)))
        AND (p_radius_meters IS NULL OR ST_DWithin(s.point, v_center, p_radius_meters))
      ORDER BY l.is_primary DESC,
        CASE WHEN l.is_primary OR p_radius_meters IS NULL THEN NULL ELSE ST_Distance(s.point, v_center) END,
        l.created_at, l.id LIMIT 1
    ) bl ON true
    -- The point this location shows to people outside the business (business_shown_point).
    CROSS JOIN LATERAL (
      SELECT
        coalesce(bl.location_type IN ('home_based_private', 'service_area_only', 'mailing_only')
          AND bl.show_exact_location IS NOT TRUE, false) AS address_private,
        public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
    ) pt
    WHERE u.id = ANY (v_ids)
      AND u.account_type = 'business'
      AND bp.is_published = true
      -- A pop-up is shown only inside its own dates.
      AND (bp.business_type <> 'pop_up_temporary'
        OR ((bp.active_from IS NULL OR bp.active_from <= now()) AND (bp.active_until IS NULL OR bp.active_until >= now())))
      -- Measured above: no location means none inside the radius.
      AND (p_radius_meters IS NULL OR bl.id IS NOT NULL)
      AND (p_categories IS NULL OR EXISTS (
        SELECT 1 FROM unnest(bp.categories) AS saved(category)
        JOIN unnest(p_categories) AS wanted(category)
          ON public.business_category_key(saved.category) = public.business_category_key(wanted.category)))
      AND (p_rating_min IS NULL OR coalesce(u.average_rating, 0) >= p_rating_min)
      AND (p_entity_types IS NULL OR bp.business_type = ANY (p_entity_types))
  ),
  judged AS MATERIALIZED (
    SELECT b.*,
      CASE
        WHEN p_words IS NOT NULL THEN CASE WHEN (
          SELECT bool_and(b.in_name LIKE '% ' || w || '%' OR b.in_kinds LIKE '% ' || w || '%' OR b.in_town LIKE '% ' || w || '%'
            OR (char_length(w) >= v_least AND word_similarity(w, b.in_name) >= 0.4)) FROM unnest(p_words) AS w) THEN 'typo' END
        -- With more than one term, one may be the town the business is in ("pizza camas").
        WHEN (SELECT bool_and(b.in_name LIKE ANY (t.forms) OR b.in_name LIKE t.inside OR (t.how_many > 1 AND b.in_town LIKE ANY (t.forms)))
                AND bool_or(b.in_name LIKE ANY (t.forms) OR b.in_name LIKE t.inside) FROM terms t) THEN 'name'
        WHEN (SELECT bool_and(b.in_name LIKE ANY (t.forms) OR b.in_kinds LIKE ANY (t.forms) OR (t.how_many > 1 AND b.in_town LIKE ANY (t.forms)))
                AND bool_or(b.in_name LIKE ANY (t.forms) OR b.in_kinds LIKE ANY (t.forms)) FROM terms t) THEN 'kind'
        WHEN b.id = ANY (v_by_item) THEN 'item'
        WHEN (SELECT bool_and(b.in_name LIKE ANY (t.forms) OR b.in_kinds LIKE ANY (t.forms) OR b.in_description LIKE ANY (t.own)
                OR (t.how_many > 1 AND b.in_town LIKE ANY (t.forms)))
                AND bool_or(b.in_name LIKE ANY (t.forms) OR b.in_kinds LIKE ANY (t.forms) OR b.in_description LIKE ANY (t.own))
              FROM terms t) THEN 'about'
        WHEN p_towns AND (SELECT bool_and(b.in_town LIKE ANY (t.forms)) FROM terms t) THEN 'town'
      END AS found_by
    FROM businesses b
  ),
  best AS (
    SELECT j.*,
      CASE
        WHEN j.found_by = 'typo' THEN 40 * word_similarity(v_longest, j.in_name)
        WHEN v_text IS NOT NULL AND j.in_name LIKE ' ' || v_text || ' | %' THEN 100
        WHEN v_text IS NOT NULL AND j.in_name LIKE ' ' || v_text || '%' THEN 88
        WHEN j.found_by = 'name' THEN 72
        WHEN j.found_by = 'kind' THEN 56
        WHEN j.found_by = 'item' THEN 46
        WHEN j.found_by = 'about' THEN 34
        ELSE 20
      END + 42 / (1 + coalesce(j.metres, 200000) / 5000) AS points
    FROM judged j
    WHERE j.found_by IS NOT NULL
    ORDER BY points DESC, j.id
    LIMIT v_limit
  )
  SELECT
    u.id,
    u.username,
    u.name,
    u.profile_picture_url,
    u.average_rating,
    u.review_count,
    bp.categories,
    bp.description,
    bp.business_type,
    bp.logo_file_id,
    bp.banner_file_id,
    bp.avg_response_minutes,
    bp.created_at,
    bp.public_phone,
    bp.website,
    bl.id,
    CASE WHEN best.is_private THEN NULL ELSE bl.address END,
    coalesce(bl.city, u.city::text),
    coalesce(bl.state, u.state::text),
    bl.timezone,
    best.is_private,
    CASE WHEN best.is_private THEN NULL ELSE ST_Y(best.shown::geometry) END,
    CASE WHEN best.is_private THEN NULL ELSE ST_X(best.shown::geometry) END,
    best.metres::integer,
    (SELECT count(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed'),
    bp.profile_completeness,
    greatest(
      (SELECT max(g.created_at) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed'),
      (SELECT max(po.created_at) FROM "Post" po WHERE po.user_id = u.id)
    ),
    CASE WHEN bl.id IS NULL THEN NULL ELSE public.business_location_open_now(bl.id, bl.timezone) END,
    EXISTS (
      SELECT 1 FROM "BusinessTeam" bt
      WHERE bt.business_user_id = u.id AND bt.is_active = true AND bt.role_base IN ('owner', 'admin', 'editor', 'staff')
    ),
    bp.verification_status,
    bp.founding_badge,
    bp.founding_benefit_expires_at,
    bp.active_from,
    bp.active_until,
    best.found_by
  FROM best
  JOIN "User" u ON u.id = best.id
  JOIN "BusinessProfile" bp ON bp.business_user_id = best.id
  LEFT JOIN "BusinessLocation" bl ON bl.id = best.bl_id
  ORDER BY best.points DESC, best.id;
END;
$$;

COMMIT;
