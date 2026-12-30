-- Backwards compatible: yes. Keep existing arguments, grants and results.
-- 640 already filters drafts and posts awaiting Undo. After 880, apply the
-- invitation and series exclusions at the same point, before LIMIT, totals,
-- distance ordering, remote fallback and the nearest-activity calculation.
-- A removed series clears its foreign key but leaves the visit number.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target record;
  definition text;
  published constant text := $prior$g.status <> 'draft' AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())$prior$;
  ordinary constant text := $filter$
    AND g.direct_invite_status IS NULL
    AND g.direct_invite_expires_at IS NULL
    AND g.direct_invite_counter IS NULL
    AND g.series_id IS NULL
    AND g.series_occurrence_index IS NULL$filter$;
BEGIN
  -- Resolve the columns now, even for PL/pgSQL readers first called later.
  PERFORM g.direct_invite_status, g.direct_invite_expires_at, g.direct_invite_counter,
          g.series_id, g.series_occurrence_index
  FROM public."Gig" g WHERE false;

  -- Reuse the existing definitions, including each reader's own location and
  -- pricing rules. Abort the entire change if any expected filter has moved.
  FOR target IN SELECT * FROM (VALUES
    ('public.find_gigs_by_category_nearby(float8,float8,varchar,integer)'::regprocedure, 1),
    ('public.find_gigs_nearby(float8,float8,integer,varchar)'::regprocedure, 1),
    ('public.find_gigs_nearby_v2(float8,float8,integer,text,numeric,numeric,text,text,integer,integer,boolean,varchar)'::regprocedure, 1),
    ('public.find_gigs_nearby_v3(float8,float8,integer,text,numeric,numeric,text,text,integer,integer,boolean,varchar,text,text,text,text,boolean)'::regprocedure, 1),
    ('public.find_nearest_activity_center(float8,float8,text)'::regprocedure, 1),
    ('public.find_gigs_in_bounds(float8,float8,float8,float8,varchar)'::regprocedure, 1),
    ('public.find_gigs_in_bounds_v2(float8,float8,float8,float8,varchar,boolean,text,integer)'::regprocedure, 2),
    ('public.find_gigs_in_bounds_v3(float8,float8,float8,float8,varchar,boolean,text,integer,text,text,text,text,boolean)'::regprocedure, 2),
    ('public.get_gigs_by_distance(float8,float8,integer)'::regprocedure, 1)
  ) AS readers(fn, sites)
  LOOP
    definition := pg_get_functiondef(target.fn);
    IF cardinality(string_to_array(definition, published)) IS DISTINCT FROM target.sites + 1
       OR position('g.direct_invite_status' IN definition) > 0 THEN
      RAISE EXCEPTION 'Review the publication filters in % before updating Task discovery', target.fn;
    END IF;
    EXECUTE replace(definition, published, published || ordinary);
  END LOOP;
END;
$migration$;

COMMIT;
