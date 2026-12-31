-- Backwards compatible: yes. A home that moved to another date gives its place on a Crew Day back, once that day goes ahead for
-- sure, and needs a free one to come back. Before that every home counts for the minimum, as today. One new function, and the
-- places are counted by it where they were counted before; no table, column, index or row changes. An older backend goes on
-- counting moved homes itself, so it takes fewer homes and never more. Deploy after 20261231102124 (mixed lengths), whose
-- trigger function this is with that one change; without that file it works too, since only a day that keeps mixes asks for more.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- How many of a day's places are taken, without the home p_except. The backend counts by the same rule (moved.js), and gives such
-- a place away only once it finds this function.
CREATE OR REPLACE FUNCTION public.crew_day_places_taken(p_day_id uuid, p_except uuid)
RETURNS integer
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
  SELECT count(*)::integer FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id
    WHERE b.crew_day_id = p_day_id AND b.id IS DISTINCT FROM p_except
      AND b.status = ANY (ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'])
      AND (d.confirmed_at IS NULL OR b.service_date IS NOT DISTINCT FROM d.service_date
        -- A day that moved as a whole, or was called off, keeps the homes that went with it. Whoever had left before stays away.
        OR ((d.proposed_dates IS NOT NULL OR d.pilot->'duty'->(d.service_date::text)->>'off_at' IS NOT NULL)
          AND COALESCE(b.new_date_choice, b.proposal)->>'left_day' IS DISTINCT FROM 'true'));
$$;
REVOKE ALL ON FUNCTION public.crew_day_places_taken(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_places_taken(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.crew_day_booking_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  moves constant boolean := TG_OP = 'UPDATE' AND OLD.status = ANY (committed);
  comes_back boolean := false;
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
  IF moves AND (NEW.service_date, NEW.window_start, NEW.window_end) IS NOT DISTINCT FROM (OLD.service_date, OLD.window_start, OLD.window_end) THEN
    RETURN NEW;
  END IF;
  IF moves AND NOT EXISTS (SELECT 1 FROM public."CrewDay" d WHERE d.id = NEW.crew_day_id
    AND (jsonb_typeof(d.pilot->'places'->'mixes'->'fit') = 'array' OR (NEW.service_date = d.service_date AND OLD.service_date <> d.service_date))) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR UPDATE;
  -- Before the day goes ahead for sure it never gave its place away.
  comes_back := moves AND day.confirmed_at IS NOT NULL AND NEW.service_date = day.service_date AND OLD.service_date <> day.service_date;
  IF NOT moves THEN
    IF day.id IS NULL OR day.kind <> 'offer' OR day.status NOT IN ('open', 'in_progress')
      OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= now()) THEN
      RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF comes_back OR NOT moves THEN
    taken := public.crew_day_places_taken(day.id, NEW.id);
    IF taken >= day.capacity THEN
      RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  mixes := day.pilot->'places'->'mixes';
  IF jsonb_typeof(mixes->'fit') = 'array' AND jsonb_typeof(mixes->'kinds') = 'array' THEN
    IF NEW.service_date = day.service_date AND NEW.window_start < day.window_end AND NEW.window_end > day.window_start THEN
      -- In the day's own hours: this one and those that are there have to be one of the mixes that fit. A home that moved to other hours
      -- of this date keeps its place in the count above and takes no time here.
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
