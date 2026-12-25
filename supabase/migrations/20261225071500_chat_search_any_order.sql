-- Backwards compatible: yes. The function keeps its arguments and its answer; only which messages match changes.
--
-- A message is found by the words typed in any order: "code garage" finds "the garage code is on the fridge". Before, only
-- the exact phrase counted. As in the other searches, words like "the" don't count beside others, any apostrophe is any
-- other, and an accented letter also finds its plain one.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.search_chat_messages(
  p_user_id uuid, p_room_ids uuid[], p_query text,
  p_before_at timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 51
) RETURNS SETOF public."ChatMessage"
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_like text[];
BEGIN
  IF length(trim(p_query)) NOT BETWEEN 1 AND 200 OR p_query IS NULL THEN RETURN; END IF;

  -- One pattern a word, the longest first: it narrows the most. Only marks (":)", "?") are looked for as typed.
  WITH typed AS (
    SELECT DISTINCT btrim(w, '.,;:!?"()') AS word FROM regexp_split_to_table(lower(normalize(p_query, NFC)), '\s+') w
  ), told AS (
    SELECT word, numnode(plainto_tsquery('english', word)) = 0 AS filler FROM typed WHERE word <> ''
  ), chosen AS (
    SELECT word FROM told WHERE NOT filler OR NOT EXISTS (SELECT 1 FROM told WHERE NOT filler)
    UNION ALL SELECT trim(p_query) WHERE NOT EXISTS (SELECT 1 FROM told)
  )
  SELECT array_agg('%' || regexp_replace(
      replace(replace(replace(word, '\', '\\'), '%', '\%'), '_', '\_'), U&'[''`\00B4\00C0-\017F\2018\2019\02BC]', '_', 'g') || '%'
      ORDER BY length(word) DESC, word)
    INTO v_like FROM chosen;

  RETURN QUERY
  SELECT m.* FROM public."ChatMessage" m
  JOIN public."ChatParticipant" p ON p.room_id = m.room_id AND p.user_id = p_user_id
  WHERE m.room_id = ANY(p_room_ids) AND m.deleted = false
    AND (p.is_active = true OR (p.left_at IS NOT NULL AND m.created_at <= p.left_at))
    AND (p.history_from IS NULL OR m.created_at >= p.history_from)
    -- The first on its own, so the trigram index can serve it.
    AND m.message ILIKE v_like[1] AND m.message ILIKE ALL (v_like[2:])
    AND (p_before_at IS NULL OR m.created_at < p_before_at
      OR (m.created_at = p_before_at AND p_before_id IS NOT NULL AND m.id < p_before_id))
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 101);
END;
$$;

REVOKE ALL ON FUNCTION public.search_chat_messages(uuid, uuid[], text, timestamptz, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_chat_messages(uuid, uuid[], text, timestamptz, uuid, integer) TO service_role;
COMMIT;
