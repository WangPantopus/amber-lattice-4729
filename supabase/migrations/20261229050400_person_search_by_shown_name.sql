-- Backwards compatible: yes. Adds four columns to public."PersonSearch" and three small functions, and replaces the bodies of
-- person_search_refresh and person_search (20261128010000_person_search.sql) with the same signatures, owner and grants. The
-- deployed API calls person_search with the same four arguments and reads the same rows back.
--
-- Somebody who is neither a connection nor lives with a person reads "Lena H." for Lena Hart (founder, December 26, 2026;
-- backend/utils/shownNames.js). The people search has to know that too: found by "Lena Ha", or listed by the whole name, her last
-- name could be read out letter by letter. So each row also keeps what a stranger may find the person by: the short name (or the
-- name they wrote for themself), the first name, the username they chose, their tagline and the place they show; and the whole
-- names, which find them only typed whole. For connections and the people they live with everything stays as it was.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."PersonSearch"
  ADD COLUMN seen_name text COLLATE "C",
  ADD COLUMN seen_words text,
  ADD COLUMN seen_lexemes tsvector,
  ADD COLUMN whole_names text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public."PersonSearch".seen_name IS 'The name a stranger reads, folded: "lena h", or the one the person wrote for themself.';
COMMENT ON COLUMN public."PersonSearch".seen_words IS 'Everything a stranger may find them by, folded; never a last name.';
COMMENT ON COLUMN public."PersonSearch".whole_names IS 'Whole names that find them only when typed whole, folded.';

-- The words of a folded name without "jr" and the like at its end.
CREATE FUNCTION public.person_search_name_words(p_name text)
RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN cardinality(w) > 2 AND w[cardinality(w)] ~ '^(jr|sr|ii|iii|iv)[.]?$' THEN w[1:cardinality(w) - 1] ELSE w END
  FROM (SELECT string_to_array(p_name, ' ') AS w) x;
$$;

-- "lena hart" as a stranger reads it: "lena h". One word stays.
CREATE FUNCTION public.person_search_short(p_name text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN cardinality(w) < 2 THEN p_name
    ELSE btrim(w[1] || ' ' || left(regexp_replace(w[cardinality(w)], '[^[:alnum:]]', '', 'g'), 1)) END
  FROM (SELECT public.person_search_name_words(public.person_search_fold(p_name)) AS w) x;
$$;

-- Whether what was typed is this whole name: its first and its last word, and nothing that isn't in it, in any order.
CREATE FUNCTION public.person_search_typed_whole(p_name text, p_typed text)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT cardinality(w) > 1 AND t <@ w AND ARRAY[w[1], w[cardinality(w)]] <@ t
  FROM (SELECT public.person_search_name_words(p_name) AS w, public.person_search_name_words(p_typed) AS t) x;
$$;

-- As before, and also what a stranger may find them by.
CREATE OR REPLACE FUNCTION public.person_search_refresh(p_user_id uuid, p_one_at_a_time boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  u record;
  l record;
  v_has_profile boolean;
  v_search_visibility text;
  v_findable_by_name boolean := false;
  v_has_business boolean;
  v_published boolean;
  v_kind text;
  v_audience text := 'everyone';
  v_handle text;
  v_name text;
  v_words text;
  -- What a stranger may find them by, and the whole names that find them typed whole.
  v_account text;
  v_first text;
  v_written boolean := false;
  v_wholes text[];
  v_seen_name text;
  v_seen_words text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  -- One at a time per account, so two changes made at once (a new name and a new privacy choice) can't leave the row
  -- made from only one of them. The first fill below runs while nothing else can write, and skips the lock: one lock
  -- per account, all held to the end of that one transaction, would not fit.
  IF p_one_at_a_time THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('person_search:' || p_user_id::text, 0));
  END IF;

  SELECT x.email, x.username, x.name, x.first_name, x.middle_name, x.last_name, x.account_type, x.profile_visibility
    INTO u
    FROM "User" x WHERE x.id = p_user_id;
  IF NOT FOUND THEN
    DELETE FROM "PersonSearch" s WHERE s.user_id = p_user_id;
    RETURN;
  END IF;

  SELECT x.handle, x.display_name, x.tagline, x.public_city, x.public_state, x.public_neighborhood,
         x.show_neighborhood, x.profile_visibility, x.search_visibility
    INTO l
    FROM "LocalProfile" x WHERE x.user_id = p_user_id;
  v_has_profile := FOUND;

  SELECT x.search_visibility::text, x.findable_by_name
    INTO v_search_visibility, v_findable_by_name
    FROM "UserPrivacySettings" x WHERE x.user_id = p_user_id;

  SELECT x.is_published INTO v_published FROM "BusinessProfile" x WHERE x.business_user_id = p_user_id;
  v_has_business := FOUND;

  IF coalesce(u.account_type, 'individual') = 'system'
    OR coalesce(u.profile_visibility, 'public') = 'private'
    OR coalesce(v_search_visibility, 'everyone') = 'nobody'
    OR (coalesce(u.account_type, 'individual') = 'business' AND v_published IS NOT TRUE)
    OR (coalesce(u.account_type, 'individual') <> 'business' AND v_has_business)
    OR (v_has_profile AND (coalesce(l.search_visibility, 'everyone') = 'nobody'
      OR coalesce(l.profile_visibility, 'public') = 'private'))
  THEN
    DELETE FROM "PersonSearch" s WHERE s.user_id = p_user_id;
    RETURN;
  END IF;

  v_kind := CASE coalesce(u.account_type, 'individual')
    WHEN 'business' THEN 'business' WHEN 'curator' THEN 'curator' ELSE 'person' END;
  IF coalesce(v_search_visibility, 'everyone') = 'mutuals'
    OR (v_has_profile AND (coalesce(l.search_visibility, 'everyone') = 'mutuals'
      OR coalesce(l.profile_visibility, 'public') IN ('connections', 'followers')))
  THEN
    v_audience := 'connections';
  END IF;

  IF v_has_profile THEN
    -- The Local Profile is what everyone sees, so it is what they are found by.
    v_handle := CASE WHEN person_search_made_up(l.handle, u.email) THEN NULL ELSE nullif(btrim(l.handle), '') END;
    v_name := CASE
      WHEN person_search_made_up(l.display_name, u.email) OR btrim(l.display_name) = 'Pantopus member' THEN NULL
      ELSE nullif(btrim(l.display_name), '') END;
    v_words := concat_ws(' ', v_name, v_handle, l.tagline,
      CASE WHEN l.show_neighborhood IS TRUE
        THEN concat_ws(' ', l.public_city, l.public_state, l.public_neighborhood) END,
      -- The account's own name only when the person turned on "findable by name".
      CASE WHEN v_findable_by_name IS TRUE
        THEN concat_ws(' ', u.name, u.first_name, u.middle_name, u.last_name) END);
  ELSE
    -- No Local Profile yet: every screen shows the account's name (identityProfiles.displayNameFromUser).
    v_handle := CASE WHEN person_search_made_up(u.username, u.email) THEN NULL ELSE nullif(btrim(u.username), '') END;
    v_name := coalesce(nullif(btrim(u.name), ''),
      nullif(btrim(concat_ws(' ', nullif(btrim(u.first_name), ''), nullif(btrim(u.middle_name), ''),
        nullif(btrim(u.last_name), ''))), ''));
    v_words := concat_ws(' ', v_name, v_handle);
  END IF;

  v_words := person_search_fold(v_words);
  IF v_words = '' THEN
    DELETE FROM "PersonSearch" s WHERE s.user_id = p_user_id;
    RETURN;
  END IF;
  v_handle := nullif(person_search_fold(v_handle), '');
  v_name := nullif(person_search_fold(v_name), '');

  -- A stranger reads "Lena H." and finds her by that, never by a part of "Hart" (backend/utils/shownNames.js mayFind).
  -- A name they wrote for themself, not the copy of the account's, stays whole; so does a business's.
  v_account := person_search_fold(coalesce(nullif(btrim(u.name), ''),
    concat_ws(' ', nullif(btrim(u.first_name), ''), nullif(btrim(u.middle_name), ''), nullif(btrim(u.last_name), ''))));
  v_first := person_search_fold(u.first_name);
  v_written := v_name IS NOT NULL AND v_name <> ALL (ARRAY[v_account, v_first,
    person_search_fold(concat_ws(' ', u.first_name, u.last_name)),
    person_search_fold(concat_ws(' ', u.first_name, nullif(btrim(u.middle_name), ''), u.last_name))]);
  IF v_kind <> 'person' THEN
    v_seen_name := v_name;
    v_seen_words := v_words;
    v_wholes := '{}';
  ELSE
    v_seen_name := CASE WHEN v_written THEN v_name ELSE person_search_short(v_name) END;
    v_wholes := array_remove(array_remove(ARRAY[CASE WHEN NOT v_written THEN v_name END,
      CASE WHEN v_findable_by_name IS TRUE THEN v_account END], NULL), '');
    -- "Mary Ann" of Mary Ann Lee; not where the whole name was put into the first name's field.
    IF v_first = '' OR v_account = '' OR v_first = v_account OR (v_written AND v_findable_by_name IS NOT TRUE)
      OR string_to_array(v_first, ' ') @> (string_to_array(v_account, ' '))[cardinality(string_to_array(v_account, ' ')):] THEN
      v_first := NULL;
    END IF;
    v_seen_words := person_search_fold(concat_ws(' ', v_seen_name, v_first, v_handle,
      CASE WHEN v_written AND v_findable_by_name IS TRUE THEN person_search_short(v_account) END,
      CASE WHEN v_has_profile THEN l.tagline END,
      CASE WHEN v_has_profile AND l.show_neighborhood IS TRUE
        THEN concat_ws(' ', l.public_city, l.public_state, l.public_neighborhood) END));
  END IF;

  INSERT INTO "PersonSearch" AS s (user_id, kind, audience, handle, name, words, lexemes, refreshed_at,
    seen_name, seen_words, seen_lexemes, whole_names)
  VALUES (p_user_id, v_kind, v_audience, v_handle, v_name, v_words, to_tsvector('simple', v_words), now(),
    v_seen_name, v_seen_words, to_tsvector('simple', v_seen_words), v_wholes)
  ON CONFLICT (user_id) DO UPDATE SET
    kind = excluded.kind, audience = excluded.audience, handle = excluded.handle, name = excluded.name,
    words = excluded.words, lexemes = excluded.lexemes, refreshed_at = excluded.refreshed_at,
    seen_name = excluded.seen_name, seen_words = excluded.seen_words, seen_lexemes = excluded.seen_lexemes,
    whole_names = excluded.whole_names
  WHERE (s.kind, s.audience, s.handle, s.name, s.words, s.seen_name, s.seen_words, s.whole_names)
    IS DISTINCT FROM (excluded.kind, excluded.audience, excluded.handle, excluded.name, excluded.words,
      excluded.seen_name, excluded.seen_words, excluded.whole_names);
END;
$$;

-- As before for the searcher's connections; everybody else is matched, ranked and ordered by what a stranger sees.
CREATE OR REPLACE FUNCTION public.person_search(
  p_viewer uuid,
  p_query text,
  p_kind text DEFAULT 'all',
  p_limit integer DEFAULT 20)
RETURNS TABLE (person_id uuid, tier integer, is_connected boolean, ord integer)
LANGUAGE plpgsql
-- pg_trgm's functions and operators are found in whichever of these it is installed in.
SET search_path = public, extensions, pg_temp
-- PostgREST gives a call this long (it applies a function's own statement_timeout to the call's transaction).
SET statement_timeout = '3s'
AS $$
DECLARE
  v_q text := public.person_search_fold(regexp_replace(coalesce(p_query, ''), '^[\s@]+', ''));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 60);
  v_tokens text[];
  v_tok text;
  v_one text;
  v_connected uuid[] := '{}'::uuid[];
  v_hidden uuid[] := '{}'::uuid[];
  v_found uuid[] := '{}'::uuid[];
  v_kind_sql text := '';
  v_prefix text;
  v_tsq tsquery;
  v_substring text := 'true';
  v_fuzzy text := 'true';
  v_plain text;
  v_substring_plain text := 'true';
  v_fuzzy_plain text := 'true';
  v_has_long boolean := false;
  v_preds text[];
  v_orders text[];
  v_tiers integer[];
  v_caps integer[];
  v_sql text;
  v_conn_ids uuid[] := '{}'::uuid[];
  v_conn_tiers integer[] := '{}'::integer[];
  v_n integer := 0;
  v_id uuid;
  v_house uuid[] := '{}'::uuid[];
  v_pred text;
BEGIN
  IF p_viewer IS NULL OR char_length(v_q) < 2 THEN
    RETURN;
  END IF;
  v_tokens := (string_to_array(v_q, ' '))[1:6];
  IF p_kind = 'people' THEN
    v_kind_sql := ' AND s.kind = ''person''';
  ELSIF p_kind = 'business' THEN
    v_kind_sql := ' AND s.kind = ''business''';
  ELSIF p_kind = 'profiles' THEN
    v_kind_sql := '';
  ELSE
    v_kind_sql := ' AND s.kind <> ''curator''';
  END IF;

  -- The searcher's connections, and everyone hidden from them: a block either way (utils/visibilityPolicy.js
  -- loadUserSearchAccess), and themself.
  SELECT coalesce(array_agg(x.peer) FILTER (WHERE x.status = 'accepted'), '{}'),
         coalesce(array_agg(x.peer) FILTER (WHERE x.status = 'blocked'), '{}')
    INTO v_connected, v_hidden
    FROM (
      SELECT CASE WHEN r.requester_id = p_viewer THEN r.addressee_id ELSE r.requester_id END AS peer,
             r.status::text AS status
      FROM "Relationship" r
      WHERE r.requester_id = p_viewer OR r.addressee_id = p_viewer
    ) x;
  v_hidden := v_hidden || p_viewer
    || coalesce((SELECT array_agg(b.blocked_user_id) FROM "UserProfileBlock" b
        WHERE b.user_id = p_viewer AND b.block_scope IN ('full', 'search_only')), '{}')
    || coalesce((SELECT array_agg(b.user_id) FROM "UserProfileBlock" b
        WHERE b.blocked_user_id = p_viewer AND b.block_scope IN ('full', 'search_only')), '{}')
    || coalesce((SELECT array_agg(b.blocker_user_id) FROM "UserBlock" b WHERE b.blocked_user_id = p_viewer), '{}');

  -- The people they live with find each other as connections do: the rule of group_chat_people and
  -- backend/utils/visibilityPolicy.js (liveTogether). A guest doesn't live there, nor does an owner with their tenant.
  WITH places AS (
    SELECT o.home_id, o.user_id, coalesce(o.role_base, public.home_invite_role(o.role))::text AS role,
           coalesce(o.role_base, public.home_invite_role(o.role)) IS NOT DISTINCT FROM 'owner' OR h.owner_id IS NOT DISTINCT FROM o.user_id
             OR EXISTS (SELECT FROM "HomeOwner" w WHERE w.home_id = o.home_id AND w.subject_type = 'user'
               AND w.subject_id = o.user_id AND w.owner_status = 'verified') AS owns,
           coalesce(h.tenure_mode::text, 'unknown') IN ('rental', 'managed_property') AS rented_out
      FROM "HomeOccupancy" o JOIN "Home" h ON h.id = o.home_id
     WHERE o.home_id IN (SELECT m.home_id FROM "HomeOccupancy" m WHERE m.user_id = p_viewer AND m.is_active)
       AND o.is_active AND o.end_at IS NULL AND (o.access_end_at IS NULL OR o.access_end_at > now())
       AND o.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND o.verification_source <> 'probation'
       AND NOT (o.verification_source = 'address' AND public.home_newcomer_unanswered(o.home_id, o.user_id))
       AND coalesce(o.role_base, public.home_invite_role(o.role)) IS DISTINCT FROM 'guest'
       AND coalesce(o.role_base, public.home_invite_role(o.role)) IS DISTINCT FROM 'service_provider'
  )
  SELECT coalesce(array_agg(DISTINCT theirs.user_id), '{}') INTO v_house
    FROM places mine JOIN places theirs ON theirs.home_id = mine.home_id AND theirs.user_id <> mine.user_id
   WHERE mine.user_id = p_viewer
     AND ((NOT mine.owns AND NOT theirs.owns)
       OR (NOT mine.rented_out
         AND NOT (mine.owns AND theirs.role IS NOT DISTINCT FROM 'lease_resident')
         AND NOT (theirs.owns AND mine.role IS NOT DISTINCT FROM 'lease_resident')));

  v_prefix := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  -- The words as the word index splits them, each as "starts with".
  BEGIN
    SELECT to_tsquery('simple', string_agg(
        '''' || replace(replace(x.lexeme, '\', '\\'), '''', '''''') || ''':*', ' & '))
      INTO v_tsq
      FROM unnest(to_tsvector('simple', v_q)) AS x;
  EXCEPTION WHEN OTHERS THEN
    v_tsq := NULL;
  END;

  FOREACH v_tok IN ARRAY v_tokens LOOP
    IF char_length(v_tok) >= 3 THEN
      v_one := format('s.words LIKE %L',
        '%' || replace(replace(replace(v_tok, '\', '\\'), '%', '\%'), '_', '\_') || '%');
    ELSIF char_length(v_tok) = 2 THEN
      v_one := format('public.person_search_bigrams(s.words) @> ARRAY[%L]::text[]', v_tok);
    ELSE
      v_one := format('position(%L IN s.words) > 0', v_tok);
    END IF;
    -- The same test without an index, for the searcher's own connections: they are read by id, a few hundred at most.
    v_plain := format('position(%L IN s.words) > 0', v_tok);
    v_substring := v_substring || ' AND ' || v_one;
    v_substring_plain := v_substring_plain || ' AND ' || v_plain;
    IF char_length(v_tok) >= 4 THEN
      v_has_long := true;
      v_fuzzy := v_fuzzy || format(' AND (%s OR %L <%% s.words)', v_one, v_tok);
      v_fuzzy_plain := v_fuzzy_plain || format(' AND (%s OR %L <%% s.words)', v_plain, v_tok);
    ELSE
      v_fuzzy := v_fuzzy || ' AND ' || v_one;
      v_fuzzy_plain := v_fuzzy_plain || ' AND ' || v_plain;
    END IF;
  END LOOP;

  IF v_has_long THEN
    -- How close a "close spelling" is, for this search only (the setting lasts until this transaction ends). The
    -- first line makes sure pg_trgm is loaded, so the setting is one the database knows.
    PERFORM word_similarity('a', 'a');
    PERFORM set_config('pg_trgm.word_similarity_threshold', '0.5', true);
  END IF;

  v_preds := ARRAY[
    format('(s.name = %L OR s.handle = %L)', v_q, v_q),
    format('s.name LIKE %L', v_prefix),
    format('s.handle LIKE %L', v_prefix),
    CASE WHEN v_tsq IS NULL THEN 'false' ELSE format('s.lexemes @@ %L::tsquery', v_tsq::text) END,
    v_substring,
    CASE WHEN v_has_long THEN v_fuzzy ELSE 'false' END];
  v_tiers := ARRAY[0, 1, 1, 2, 3, 4];
  -- "Is exactly" and "starts with" read their index in name order and stop at the limit. The other tiers have no
  -- such order, so each looks at no more than this many matches before sorting them: the work per search stays
  -- bounded however common the word is.
  v_caps := ARRAY[0, 0, 0, 2000, 2000, 400];
  -- By what a stranger sees: an order by the whole name would tell where it stands among others.
  v_orders := ARRAY[
    's.seen_name NULLS LAST, s.user_id',
    's.seen_name, s.user_id',
    's.handle, s.user_id',
    's.seen_name NULLS LAST, s.user_id',
    's.seen_name NULLS LAST, s.user_id',
    format('word_similarity(%L, s.seen_words) DESC, s.seen_name NULLS LAST, s.user_id', v_q)];

  -- The searcher's own connections who match, each with its tier. They may be found whatever their audience.
  IF cardinality(v_connected) > 0 THEN
    EXECUTE format(
      'SELECT coalesce(array_agg(m.user_id ORDER BY m.t, m.name NULLS LAST, m.user_id), ''{}''),
              coalesce(array_agg(m.t ORDER BY m.t, m.name NULLS LAST, m.user_id), ''{}'')
       FROM (
         SELECT s.user_id, s.name,
           CASE WHEN %1$s THEN 0 WHEN %2$s OR %3$s THEN 1 WHEN %4$s THEN 2 WHEN %5$s THEN 3 WHEN %6$s THEN 4 END AS t
         FROM "PersonSearch" s
         WHERE s.user_id = ANY ($1) AND s.user_id <> ALL ($2)%7$s
       ) m
       WHERE m.t IS NOT NULL',
      v_preds[1], v_preds[2], v_preds[3], v_preds[4], v_substring_plain,
      CASE WHEN v_has_long THEN v_fuzzy_plain ELSE 'false' END, v_kind_sql)
      INTO v_conn_ids, v_conn_tiers
      USING v_connected, v_hidden;
  END IF;

  v_hidden := v_hidden || v_connected;
  FOR v_i IN 1..6 LOOP
    EXIT WHEN v_n >= v_limit;
    CONTINUE WHEN v_preds[v_i] = 'false';
    -- Close spellings only when nothing else matched (a typo), so they never crowd a real match.
    CONTINUE WHEN v_i = 6 AND v_n > 0;

    -- Connections of this tier first (once per tier: the username step of tier 1 has none left).
    IF v_i <> 3 THEN
      FOR v_j IN 1..cardinality(v_conn_ids) LOOP
        EXIT WHEN v_n >= v_limit;
        IF v_conn_tiers[v_j] = v_tiers[v_i] THEN
          v_n := v_n + 1;
          person_id := v_conn_ids[v_j]; tier := v_tiers[v_i]; is_connected := true; ord := v_n;
          RETURN NEXT;
        END IF;
      END LOOP;
    END IF;
    EXIT WHEN v_n >= v_limit;

    -- Everybody else is matched by what a stranger sees: the first name, the last initial, a name they wrote, a username
    -- they chose, their tagline and place; or by the whole name typed whole. So neither who is found, nor how high, nor
    -- whether close spellings are looked at, tells a letter of a last name.
    v_pred := replace(replace(replace(v_preds[v_i], 's.name', 's.seen_name'), 's.words', 's.seen_words'), 's.lexemes', 's.seen_lexemes');
    IF v_i = 1 AND v_tsq IS NOT NULL THEN
      v_pred := format('(%s OR (s.lexemes @@ %L::tsquery AND EXISTS (SELECT 1 FROM unnest(s.whole_names) w
        WHERE public.person_search_typed_whole(w, %L))))', v_pred, v_tsq::text, v_q);
    END IF;
    IF cardinality(v_house) > 0 THEN
      v_pred := format('(%s OR (s.user_id = ANY ($4) AND %s))', v_pred, v_preds[v_i]);
    END IF;
    v_sql := format(
      'FROM "PersonSearch" s
       WHERE %s AND s.audience = ''everyone'' AND s.user_id <> ALL ($1) AND s.user_id <> ALL ($2)%s',
      v_pred, v_kind_sql);
    IF v_caps[v_i] > 0 THEN
      v_sql := format('SELECT s.user_id FROM (SELECT s.user_id, s.seen_name, s.handle, s.seen_words %s LIMIT %s) s ORDER BY %s LIMIT $3',
        v_sql, v_caps[v_i], v_orders[v_i]);
    ELSE
      v_sql := format('SELECT s.user_id %s ORDER BY %s LIMIT $3', v_sql, v_orders[v_i]);
    END IF;
    FOR v_id IN EXECUTE v_sql USING v_hidden, v_found, v_limit - v_n, v_house
    LOOP
      v_found := v_found || v_id;
      v_n := v_n + 1;
      person_id := v_id; tier := v_tiers[v_i]; is_connected := false; ord := v_n;
      RETURN NEXT;
    END LOOP;
  END LOOP;
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.person_search_name_words(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.person_search_short(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.person_search_typed_whole(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.person_search_name_words(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.person_search_short(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.person_search_typed_whole(text, text) TO service_role;

-- Every row that exists today, then the indexes a stranger's search reads.
SELECT public.person_search_refill();

CREATE INDEX person_search_seen_name ON public."PersonSearch" (seen_name, user_id);
CREATE INDEX person_search_seen_lexemes ON public."PersonSearch" USING gin (seen_lexemes);
CREATE INDEX person_search_seen_words ON public."PersonSearch" USING gin (seen_words gin_trgm_ops);
CREATE INDEX person_search_seen_bigrams ON public."PersonSearch" USING gin (public.person_search_bigrams(seen_words));

COMMIT;
