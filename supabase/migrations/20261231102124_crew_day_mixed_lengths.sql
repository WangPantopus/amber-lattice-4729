-- Backwards compatible: yes. A Crew Day whose homes take different lengths of time can keep which mixes of them fit into its
-- window (pilot.places.mixes), and no home is let in beyond them, nor back in after it moved to another date. Only days that keep this change; every existing day, and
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

-- As in 20261229400670, with one more look where the places are counted. A home that has its place already is looked at again only when its date or its
-- hours change, and only on a day that keeps mixes: whoever moved away gave its time back, so coming back needs it anew.
CREATE OR REPLACE FUNCTION public.crew_day_booking_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  moves constant boolean := TG_OP = 'UPDATE' AND OLD.status = ANY (committed);
  day public."CrewDay";
  taken integer;
  mixes jsonb;
  counts integer[];
  others integer;
  needed integer;
  span interval;
BEGIN
  IF NOT (NEW.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  IF moves AND ((NEW.service_date, NEW.window_start, NEW.window_end) IS NOT DISTINCT FROM (OLD.service_date, OLD.window_start, OLD.window_end)
    OR NOT EXISTS (SELECT 1 FROM public."CrewDay" d WHERE d.id = NEW.crew_day_id AND jsonb_typeof(d.pilot->'places'->'mixes'->'fit') = 'array')) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR UPDATE;
  IF NOT moves THEN
    IF day.id IS NULL OR day.kind <> 'offer' OR day.status NOT IN ('open', 'in_progress')
      OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= now()) THEN
      RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*) INTO taken FROM public."CrewDayBooking"
      WHERE crew_day_id = NEW.crew_day_id AND status = ANY (committed) AND id <> NEW.id;
    IF taken >= day.capacity THEN
      RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  mixes := day.pilot->'places'->'mixes';
  IF jsonb_typeof(mixes->'fit') = 'array' AND jsonb_typeof(mixes->'kinds') = 'array' THEN
    IF NEW.service_date = day.service_date AND NEW.window_start < day.window_end AND NEW.window_end > day.window_start THEN
      -- In the day's own hours: this one and those that are there have to be one of the mixes that fit. A home that moved to another
      -- time keeps its place in the count above and takes no time here.
      SELECT array_agg(homes ORDER BY kind) INTO counts FROM (
        SELECT kind, (SELECT count(*) FROM public."CrewDayBooking" b
            WHERE b.crew_day_id = NEW.crew_day_id AND b.status = ANY (committed) AND b.id <> NEW.id AND b.service_date = day.service_date
              AND b.window_start < day.window_end AND b.window_end > day.window_start
              AND public.crew_day_kind(mixes, b.option_id, b.line_items) = kind)
          + (public.crew_day_kind(mixes, NEW.option_id, NEW.line_items) = kind)::integer AS homes
        FROM generate_series(0, jsonb_array_length(mixes->'kinds') - 1) AS kind) AS each_kind;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(mixes->'fit') AS line
        WHERE NOT EXISTS (SELECT 1 FROM generate_subscripts(counts, 1) AS i WHERE counts[i] > COALESCE((line->>(i - 1))::integer, 0))) THEN
        RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      -- At another time, a rain date above all: beside homes of this day that are there over the same hours, its minutes have to fit
      -- into those hours, or into as many as the day has.
      SELECT count(*), sum((mixes->'kinds'->public.crew_day_kind(mixes, b.option_id, b.line_items)->>'minutes')::integer),
          GREATEST(max(b.window_end), NEW.window_end) - LEAST(min(b.window_start), NEW.window_start) INTO others, needed, span
        FROM public."CrewDayBooking" b WHERE b.crew_day_id = NEW.crew_day_id AND b.status = ANY (committed) AND b.id <> NEW.id
          AND b.service_date = NEW.service_date AND b.window_start < NEW.window_end AND b.window_end > NEW.window_start;
      IF others > 0 AND make_interval(mins => needed + (mixes->'kinds'->public.crew_day_kind(mixes, NEW.option_id, NEW.line_items)->>'minutes')::integer)
        > GREATEST(span, day.window_end - day.window_start) THEN
        RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  IF NOT moves AND day.commitment = 'conditional' AND day.confirmed_at IS NULL AND taken + 1 >= day.min_homes
    AND day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
  END IF;
  RETURN NEW;
END;
$$;

-- The same trigger, that a new date or new hours call as well.
CREATE OR REPLACE TRIGGER crew_day_booking_admit
  BEFORE INSERT OR UPDATE OF status, service_date, window_start, window_end ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_booking_admit();

COMMIT;
