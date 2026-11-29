-- Backwards compatible: yes. One new function; the function that exists stays as it is, and servers that call it go on working.
--
-- Ask the map for "Today" or "This week" (backend/services/pulse/search.js, askMap) read the 200 best matches of all
-- time in the box and only then kept the ones inside the window: where more than 200 older posts matched, it answered
-- nothing though today's posts matched. pulse_search_candidates_since is pulse_search_candidates with one more optional
-- filter, "shown at or after" (p_since), so the window is applied before the 200 are picked. A new name, not a second
-- function of the same name: two functions that differ by one optional argument cannot be told apart by a call that
-- leaves it out.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.pulse_search_candidates_since(
  p_viewer uuid,
  p_groups text[],
  p_south double precision DEFAULT NULL, p_west double precision DEFAULT NULL,
  p_north double precision DEFAULT NULL, p_east double precision DEFAULT NULL,
  p_user_ids uuid[] DEFAULT NULL, p_post_ids uuid[] DEFAULT NULL,
  p_before timestamp with time zone DEFAULT NULL,
  p_order text DEFAULT 'matched', p_limit integer DEFAULT 200,
  p_since timestamp with time zone DEFAULT NULL)
RETURNS TABLE (post_id uuid, kind text, at timestamp with time zone, groups integer[])
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  WITH q AS (
    SELECT i::integer AS i, to_tsquery('english', g) AS tq FROM unnest(p_groups) WITH ORDINALITY AS u(g, i)
  ), anyq AS (
    SELECT to_tsquery('english', string_agg('(' || g || ')', ' | ')) AS tq FROM unnest(p_groups) AS u(g)
  )
  SELECT s.post_id, s.kind, s.at, m.groups
  FROM public."PulseSearch" s
  CROSS JOIN anyq
  CROSS JOIN LATERAL (SELECT array_agg(q.i ORDER BY q.i) AS groups FROM q WHERE s.words @@ q.tq) m
  WHERE s.words @@ anyq.tq
    AND (s.stays OR s.ends_at IS NULL OR s.ends_at > now() OR s.user_id = p_viewer)
    AND (p_south IS NULL OR (s.shown_lat BETWEEN p_south AND p_north AND s.shown_lng BETWEEN p_west AND p_east))
    AND (p_user_ids IS NULL OR s.user_id = ANY (p_user_ids))
    AND (p_post_ids IS NULL OR s.post_id = ANY (p_post_ids))
    AND (p_before IS NULL OR s.at < p_before)
    AND (p_since IS NULL OR s.at >= p_since)
  ORDER BY CASE WHEN p_order = 'newest' THEN 0 ELSE coalesce(cardinality(m.groups), 0) END DESC, s.at DESC
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 500);
$$;

REVOKE ALL ON FUNCTION public.pulse_search_candidates_since(uuid, text[], double precision, double precision, double precision,
  double precision, uuid[], uuid[], timestamp with time zone, text, integer, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pulse_search_candidates_since(uuid, text[], double precision, double precision, double precision,
  double precision, uuid[], uuid[], timestamp with time zone, text, integer, timestamp with time zone) TO service_role;

COMMIT;
