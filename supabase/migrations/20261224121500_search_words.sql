-- Backwards compatible: yes. The functions keep their arguments and answers; only which rows match changes.
--
-- Search finds what people mean by the words they type:
--   * tasks: every word, in any order, in the title, the description, the category or the tags, as part of a word or by
--     its stem ("mow lawn" finds "Lawn mowing for a small yard"). Before, only the exact phrase counted. With no place
--     given, tasks are found wherever they are, so the one function serves both ways of searching.
--   * chats: iPhones type ’ and keyboards '. Either finds the other, and a person is found without their accents and with
--     their names in any order. Message text is still found as typed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The words to look for, read once a search; "the garage" is any garage. As backend/utils/typedWords.js.
CREATE FUNCTION public.typed_words(p_typed text) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_catalog, pg_temp AS $$
  WITH words AS (
    SELECT DISTINCT btrim(w, '.,;:!?"()''') AS word
      FROM regexp_split_to_table(translate(public.person_search_fold(left(p_typed, 100)), U&'\2018\2019\02BC`', ''''''''''), '\s+') w
  ), told AS (
    SELECT word, numnode(plainto_tsquery('english', word)) = 0 AS filler FROM words WHERE word <> ''
  )
  SELECT coalesce(array_agg(word) FILTER (WHERE NOT filler), array_agg(word), '{}') FROM told;
$$;

-- Whether a text holds every one of those words, as part of a word or, for a word that isn't there, by its stem.
CREATE FUNCTION public.holds_words(p_text text, p_words text[]) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = public, pg_catalog, pg_temp AS $$
DECLARE
  v_said text := translate(lower(coalesce(p_text, '')), U&'\2018\2019\02BC`', '''''''''');
  v_stems tsvector;
  v_word text;
BEGIN
  IF octet_length(v_said) <> length(v_said) THEN v_said := public.person_search_fold(v_said); END IF;
  FOREACH v_word IN ARRAY p_words LOOP
    CONTINUE WHEN strpos(v_said, v_word) > 0;
    v_stems := coalesce(v_stems, to_tsvector('english', v_said));
    IF NOT v_stems @@ plainto_tsquery('english', v_word) THEN RETURN false; END IF;
  END LOOP;
  RETURN cardinality(p_words) > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.typed_words(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.holds_words(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.typed_words(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.holds_words(text, text[]) TO service_role;

-- As before but for p_search, 'relevance' and a missing point (see above).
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
    g.attachments
  FROM "Gig" g
  LEFT JOIN "User" u ON g.user_id = u.id
  WHERE
    g.status = gig_status
    -- Exclude gigs whose deadline has already passed
    AND (g.deadline IS NULL OR g.deadline > now())
    -- Location filter: include remote gigs (NULL location) OR gigs within radius
    AND (
      v_point IS NULL
      OR (p_include_remote IS TRUE AND g.exact_location IS NULL)
      OR ST_DWithin(g.exact_location, v_point, p_radius_meters)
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
    CASE WHEN p_sort = 'distance' AND g.exact_location IS NOT NULL THEN ST_Distance(g.exact_location, v_point) END ASC NULLS LAST,
    g.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

-- As before, with any apostrophe for any other.
CREATE OR REPLACE FUNCTION public.search_chat_messages(
  p_user_id uuid, p_room_ids uuid[], p_query text,
  p_before_at timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 51
) RETURNS SETOF public."ChatMessage"
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.* FROM public."ChatMessage" m
  JOIN public."ChatParticipant" p ON p.room_id = m.room_id AND p.user_id = p_user_id
  WHERE m.room_id = ANY(p_room_ids) AND m.deleted = false
    AND (p.is_active = true OR (p.left_at IS NOT NULL AND m.created_at <= p.left_at))
    AND length(trim(p_query)) BETWEEN 1 AND 200
    AND m.message ILIKE '%' || translate(
      replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_'), U&'''\2018\2019\02BC', '____') || '%'
    AND (p_before_at IS NULL OR m.created_at < p_before_at
      OR (m.created_at = p_before_at AND p_before_id IS NOT NULL AND m.id < p_before_id))
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 101);
$$;

-- As before, with the names read as people type them. backend/routes/chats.js checks each by the name they show.
CREATE OR REPLACE FUNCTION public.get_chat_inbox_search_candidates(p_user_id uuid, p_query text, p_after uuid DEFAULT NULL)
RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT other.user_id
    FROM public."ChatParticipant" mine
    JOIN public."ChatRoom" r ON r.id = mine.room_id AND r.type IN ('direct', 'gig')
    JOIN public."ChatParticipant" other ON other.room_id = r.id AND other.is_active AND other.user_id <> p_user_id
    JOIN public."User" u ON u.id = other.user_id
    LEFT JOIN public."LocalProfile" lp ON lp.user_id = u.id
    LEFT JOIN public."Gig" g ON r.type = 'gig' AND g.id = r.gig_id
   WHERE mine.user_id = p_user_id AND mine.is_active
     AND (p_after IS NULL OR other.user_id > p_after)
     AND (r.type <> 'gig' OR g.accepted_by IS NULL OR p_user_id IN (g.user_id, g.accepted_by)
       OR EXISTS (SELECT 1 FROM public."User" owner WHERE owner.id = g.user_id AND owner.account_type = 'business'
         AND public.business_can_reply(g.user_id, p_user_id)))
     AND (r.type <> 'gig' OR g.accepted_by IS NULL OR other.user_id IN (g.user_id, g.accepted_by))
     AND NOT EXISTS (
       SELECT 1 FROM regexp_split_to_table(translate(public.person_search_fold(p_query), U&'''\2018\2019\02BC`', ''), '[\s-]+') w
        WHERE strpos(translate(public.person_search_fold(concat_ws(' ', lp.display_name, '@' || lp.handle, u.name, '@' || u.username,
          u.first_name, u.middle_name, u.last_name)), U&'''\2018\2019\02BC`', ''), w) = 0)
   ORDER BY other.user_id LIMIT 200;
$$;

REVOKE ALL ON FUNCTION public.search_chat_messages(uuid, uuid[], text, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_chat_inbox_search_candidates(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_chat_messages(uuid, uuid[], text, timestamptz, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_chat_inbox_search_candidates(uuid, text, uuid) TO service_role;
COMMIT;
