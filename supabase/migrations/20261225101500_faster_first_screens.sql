-- Backwards compatible: yes. Restates one function with the same arguments, grants and answers, and adds three indexes. No
-- table, column, row or policy changes, and the deployed server uses all of it as it is.
--
-- Slow reads found by measuring the first screens with 88,000 posts and 1,200 businesses (December 25, 2026):
--   * find_businesses_by_text took 1.4 s for a common word, and the suggestions under a search box gave up on it. Two of its
--     steps are now worked out once (MATERIALIZED): written into the steps after them, the folding of every business's name,
--     kinds, town and description ran again at each mention, about ten times a business. 0.11 s, the same rows.
--   * idx_post_unplaced_created: the posts without a place, newest first (the Pulse list's count of them and the Connections
--     map). The read went through every post there is, 53 ms; now 1 ms.
--   * idx_post_studio_passes, idx_post_studio_explore: the newest passes, read with every Pulse list, and Explore's posts,
--     both picked out of every Studio post.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_post_unplaced_created ON public."Post" (created_at DESC, id DESC)
  WHERE archived_at IS NULL AND (latitude IS NULL OR longitude IS NULL OR location_precision = 'none');

CREATE INDEX IF NOT EXISTS idx_post_studio_passes ON public."PostStudio" (created_at DESC)
  WHERE (studio -> 'passed_on' ->> 'from') IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_post_studio_explore ON public."PostStudio" (created_at DESC)
  WHERE (studio -> 'explore') IS NOT NULL;

-- As 20261222090000 made it, with `businesses` and `judged` MATERIALIZED.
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
    LEFT JOIN LATERAL (
      SELECT l.id, l.city, l.state, l.zipcode, l.location, l.display_location, l.location_type, l.show_exact_location
      FROM "BusinessLocation" l
      WHERE l.business_user_id = u.id AND l.is_primary = true AND l.is_active = true
      ORDER BY l.created_at LIMIT 1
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
      AND (p_radius_meters IS NULL OR ST_DWithin(pt.shown, v_center, p_radius_meters))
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
