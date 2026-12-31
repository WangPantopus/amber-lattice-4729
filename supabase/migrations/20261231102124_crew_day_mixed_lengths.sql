-- Backwards compatible: yes. A Crew Day whose homes take different lengths of time can keep which mixes of them fit into its
-- window (pilot.places.mixes), and no home is let in beyond them. Only days that keep this change; every existing day, and
-- every day an older backend makes, is counted as today. No table, column, index or row changes. Deploy before the switch
-- CREW_DAY_MIXED_LENGTHS is set: the backend keeps no mixes until it finds crew_day_kind here.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Which kind of the day a home counts as, from 0 for the shortest. A private price goes by the minutes its crew said: the
-- shortest kind that is as long. Whatever can't be told counts as the longest. The backend has the same rule (lengths.js).
CREATE OR REPLACE FUNCTION public.crew_day_kind(p_mixes jsonb, p_option text, p_lines jsonb)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  WITH kinds AS (SELECT (k.at - 1)::integer AS at, k.kind FROM jsonb_array_elements(p_mixes->'kinds') WITH ORDINALITY AS k(kind, at)),
  said AS (SELECT (line->>'minutes')::integer AS minutes FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) AS line
    WHERE line->>'kind' = 'quote' AND jsonb_typeof(line->'minutes') = 'number' LIMIT 1)
  SELECT COALESCE(
    CASE WHEN EXISTS (SELECT 1 FROM said) THEN (SELECT min(at) FROM kinds WHERE (kind->>'minutes')::integer >= (SELECT minutes FROM said))
      ELSE (SELECT min(at) FROM kinds WHERE kind->'options' ? p_option) END,
    (SELECT max(at) FROM kinds));
$$;
REVOKE ALL ON FUNCTION public.crew_day_kind(jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_kind(jsonb, text, jsonb) TO service_role;

-- As in 20261229400670, with one more look where the places are counted.
CREATE OR REPLACE FUNCTION public.crew_day_booking_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  day public."CrewDay";
  taken integer;
  mixes jsonb;
  counts integer[];
BEGIN
  IF NOT (NEW.status = ANY (committed)) OR (TG_OP = 'UPDATE' AND OLD.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status NOT IN ('open', 'in_progress')
    OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= now()) THEN
    RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO taken FROM public."CrewDayBooking"
    WHERE crew_day_id = NEW.crew_day_id AND status = ANY (committed) AND id <> NEW.id;
  IF taken >= day.capacity THEN
    RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
  END IF;
  -- Homes of different lengths: this one and those that are there have to be one of the mixes that fit. A home that moved to
  -- another date keeps its place in the count above and takes no time here.
  mixes := day.pilot->'places'->'mixes';
  IF jsonb_typeof(mixes->'fit') = 'array' AND jsonb_typeof(mixes->'kinds') = 'array' THEN
    SELECT array_agg(homes ORDER BY kind) INTO counts FROM (
      SELECT kind, (SELECT count(*) FROM public."CrewDayBooking" b
          WHERE b.crew_day_id = NEW.crew_day_id AND b.status = ANY (committed) AND b.id <> NEW.id AND b.service_date = day.service_date
            AND public.crew_day_kind(mixes, b.option_id, b.line_items) = kind)
        + (public.crew_day_kind(mixes, NEW.option_id, NEW.line_items) = kind)::integer AS homes
      FROM generate_series(0, jsonb_array_length(mixes->'kinds') - 1) AS kind) AS each_kind;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(mixes->'fit') AS line
      WHERE NOT EXISTS (SELECT 1 FROM generate_subscripts(counts, 1) AS i WHERE counts[i] > COALESCE((line->>(i - 1))::integer, 0))) THEN
      RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF day.commitment = 'conditional' AND day.confirmed_at IS NULL AND taken + 1 >= day.min_homes
    AND day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
