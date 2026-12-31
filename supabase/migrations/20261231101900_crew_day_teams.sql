-- Crew Day: several independent teams of one crew (docs/product/crew-day/README.md, D18 and D03).
-- Backwards compatible: yes. Three server-only tables, and three columns that are empty on every row that exists. Nothing is claimed, refused or
-- locked for a day without a team, so servers from before it and a business without teams go on as they are. No code reads it while the switch
-- "routes_at_once" is off. After 20261229401010 (S1: "BusinessResourceClaim") and 20261229401020 (crew_day_busy); without the first it can be
-- installed, but no day of a team can open. Way back: drop the two triggers, the four functions, the columns and the tables, in that order,
-- and release the claims that name a crew_day_id.
--
-- One calendar for everything: a day of a team holds its people, its vehicles and equipment and the team itself in S1's "BusinessResourceClaim",
-- beside the appointments. The exclusion there decides, on however many servers: whoever comes second is refused, and everything stays as it was.
-- A vehicle is held by its id here. Where a business has the same one among its bookable units, it is added with that unit's id.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."CrewDayTeam" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  people uuid[] NOT NULL CHECK (cardinality(people) BETWEEN 1 AND 12),
  equipment_ids uuid[] NOT NULL DEFAULT '{}'::uuid[] CHECK (cardinality(equipment_ids) <= 12),
  -- [{ service, until }]: what it is qualified for, and until when. `until` null: no end date.
  work jsonb NOT NULL CHECK (jsonb_typeof(work) = 'array' AND jsonb_array_length(work) BETWEEN 1 AND 20),
  -- { "1": [{ start, end }], … "7" }, 1 is Monday. Null: any day.
  hours jsonb CHECK (hours IS NULL OR jsonb_typeof(hours) = 'object'),
  -- [{ from, to }], both dates included.
  days_off jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(days_off) = 'array' AND jsonb_array_length(days_off) <= 40),
  -- { latitude, longitude, radius_m }. Null: wherever the business works.
  area jsonb CHECK (area IS NULL OR jsonb_typeof(area) = 'object'),
  reach_m integer NOT NULL CHECK (reach_m IN (200, 400, 800)),
  -- Pantopus's own yes to 1,600 m: { at, by, note }. Null: none.
  far jsonb CHECK (far IS NULL OR jsonb_typeof(far) = 'object'),
  -- From the end of one route to the start of the next, as the crew says it.
  minutes_between integer NOT NULL CHECK (minutes_between BETWEEN 0 AND 240),
  archived_at timestamptz,
  created_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crew_day_team_business_idx ON public."CrewDayTeam" (business_user_id) WHERE archived_at IS NULL;

CREATE TABLE public."CrewDayEquipment" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  kind text NOT NULL CHECK (kind IN ('vehicle', 'equipment')),
  -- [{ from, to }], both dates included; `to` null: until further notice.
  out jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(out) = 'array' AND jsonb_array_length(out) <= 20),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crew_day_equipment_business_idx ON public."CrewDayEquipment" (business_user_id) WHERE archived_at IS NULL;

-- What a straight line doesn't know: a river, a rail line, a bridge that is closed.
CREATE TABLE public."CrewDayBarrier" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- [[latitude, longitude], …]
  line jsonb NOT NULL CHECK (jsonb_typeof(line) = 'array' AND jsonb_array_length(line) BETWEEN 2 AND 20),
  minutes integer NOT NULL CHECK (minutes BETWEEN 1 AND 240),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crew_day_barrier_business_idx ON public."CrewDayBarrier" (business_user_id);

ALTER TABLE public."CrewDayTeam" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayEquipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayBarrier" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayTeam", public."CrewDayEquipment", public."CrewDayBarrier" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayTeam", public."CrewDayEquipment", public."CrewDayBarrier" TO service_role;

-- A team is archived, never deleted, while its business is there.
ALTER TABLE public."CrewDay" ADD COLUMN team_id uuid REFERENCES public."CrewDayTeam"(id) ON DELETE SET NULL,
  ADD COLUMN equipment_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];
ALTER TABLE public."CrewDayProposal" ADD COLUMN team_id uuid REFERENCES public."CrewDayTeam"(id) ON DELETE SET NULL;
CREATE INDEX crew_day_team_idx ON public."CrewDay" (team_id, service_date) WHERE team_id IS NOT NULL;

-- A date's window in its own timezone. The hour the clocks go through twice counts both times, as crew_day_busy and busy.js do.
CREATE FUNCTION public.crew_day_span(p_date date, p_start time, p_end time, p_zone text)
RETURNS tstzrange
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN min(real.at) < max(real.at) THEN tstzrange(min(real.at), max(real.at), '[)') ELSE 'empty'::tstzrange END
    FROM (VALUES (p_date + p_start), (p_date + p_end)) wall(clock)
    CROSS JOIN LATERAL (SELECT wall.clock AT TIME ZONE p_zone AS at) plain
    CROSS JOIN LATERAL (VALUES (plain.at), (plain.at - interval '1 hour'), (plain.at + interval '1 hour')) near(maybe)
    CROSS JOIN LATERAL (SELECT near.maybe AS at WHERE near.maybe = plain.at OR near.maybe AT TIME ZONE p_zone = wall.clock) real
$$;
REVOKE ALL ON FUNCTION public.crew_day_span(date, time, time, text) FROM PUBLIC, anon, authenticated;

-- What a team's day holds now, written over what it held: its window without the crew's own other jobs, with the minutes to the next street after
-- it, and the hours of every home that stands outside that window. All of it in the transaction of whatever changed the day: one that can't be
-- held undoes that change.
-- What it holds already is never in the way of its own day: when the team says later that it needs longer between streets, and somebody else is there
-- by then, whoever and whatever was on the day keeps the minutes it had. So a day can start, let somebody go or be called off whatever its team says
-- now. `p_new` are the hours that this change brings (null: none); those, and who or what comes on, are held with today's minutes or not at all.
CREATE FUNCTION public.crew_day_hold_resources(p_day_id uuid, p_new tstzrange DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  day public."CrewDay"%rowtype;
  between_streets interval := '0';
  own tstzrange;
  held tstzmultirange := '{}';
  units uuid[] := '{}';
  who uuid[] := '{}';
  since timestamptz[] := '{}';
  until timestamptz[] := '{}';
BEGIN
  -- Without a lock on the row: whoever comes here holds the common lock, and waits for no row.
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id;
  IF day.team_id IS NOT NULL THEN
    SELECT make_interval(mins => t.minutes_between) INTO between_streets FROM public."CrewDayTeam" t WHERE t.id = day.team_id;
    IF day.kind = 'offer' AND day.status IN ('open', 'in_progress') THEN
      own := public.crew_day_span(day.service_date, day.window_start, day.window_end, day.timezone);
      SELECT tstzmultirange(own) - coalesce(range_agg(public.crew_day_span(day.service_date, (job->>'start')::time, (job->>'end')::time, day.timezone)), '{}')
        INTO held FROM jsonb_array_elements(coalesce(day.busy, '[]'::jsonb)) job;
    END IF;
    -- Also of a day that is over or called off: a home that moved away from it still has its visit (busy.js).
    SELECT held + coalesce(range_agg(public.crew_day_span(b.service_date, b.window_start, b.window_end, day.timezone)), '{}') INTO held
      FROM public."CrewDayBooking" b
      WHERE b.crew_day_id = day.id AND b.status IN ('booked', 'on_the_way')
        AND NOT (b.service_date = day.service_date AND b.window_start >= day.window_start AND b.window_end <= day.window_end);
    SELECT array_agg(DISTINCT u) INTO units FROM unnest(array_append(day.assigned_user_ids || day.equipment_ids, day.team_id)) u;
    -- The minutes to the next street come after each stretch; over the crew's own job in between they are its own affair.
    SELECT array_agg(w.u), array_agg(lower(w.one)), array_agg(upper(w.one)) INTO who, since, until FROM (
      SELECT u, unnest(range_agg(tstzrange(lower(one), CASE WHEN had.guard_end < whole.ends AND EXISTS (
          SELECT FROM public."BusinessResourceClaim" c WHERE c.business_id = day.business_user_id AND c.unit_id = u AND c.released_at IS NULL
            AND c.crew_day_id IS DISTINCT FROM day.id AND c.guard_start < whole.ends AND c.guard_end > had.guard_end)
          THEN had.guard_end ELSE whole.ends END, '[)'))) AS one
        FROM unnest(units) u CROSS JOIN unnest(held) one
        CROSS JOIN LATERAL (SELECT upper(one) + CASE WHEN upper(one) >= upper(own) OR NOT one && coalesce(own, 'empty'::tstzrange)
          THEN between_streets ELSE interval '0' END AS ends) whole
        LEFT JOIN LATERAL (SELECT c.guard_end FROM public."BusinessResourceClaim" c WHERE c.crew_day_id = day.id AND c.unit_id = u AND c.released_at IS NULL
          AND c.guard_start < upper(one) AND c.guard_end >= upper(one) AND NOT coalesce(one && p_new, false)) had ON true
        GROUP BY u) w;
  END IF;
  IF day.team_id IS NULL AND NOT EXISTS (SELECT FROM public."BusinessResourceClaim" c WHERE c.crew_day_id = p_day_id AND c.released_at IS NULL) THEN
    RETURN;
  END IF;
  UPDATE public."BusinessResourceClaim" c SET released_at = transaction_timestamp()
    WHERE c.crew_day_id = p_day_id AND c.released_at IS NULL
      AND NOT EXISTS (SELECT FROM unnest(who, since, until) w(u, starts, ends) WHERE w.u = c.unit_id AND w.starts = c.guard_start AND w.ends = c.guard_end);
  INSERT INTO public."BusinessResourceClaim" AS c (crew_day_id, unit_id, business_id, guard_start, guard_end)
    SELECT day.id, w.u, day.business_user_id, w.starts, w.ends FROM unnest(who, since, until) w(u, starts, ends) ORDER BY w.u, w.starts
    ON CONFLICT (crew_day_id, unit_id, guard_start) DO UPDATE SET guard_end = excluded.guard_end, released_at = NULL
      WHERE c.guard_end IS DISTINCT FROM excluded.guard_end OR c.released_at IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_hold_resources(uuid, tstzrange) FROM PUBLIC, anon, authenticated, service_role;

-- Rows first, the common lock last, as in 20261229401020. The name comes after its trigger's, so that one has the lock already.
CREATE FUNCTION public.crew_day_team_held()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.team_id IS NULL AND (TG_OP = 'INSERT' OR OLD.team_id IS NULL) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' OR (OLD.status, OLD.kind, OLD.service_date, OLD.window_start, OLD.window_end, OLD.timezone, OLD.busy, OLD.team_id, OLD.assigned_user_ids, OLD.equipment_ids)
    IS DISTINCT FROM (NEW.status, NEW.kind, NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone, NEW.busy, NEW.team_id, NEW.assigned_user_ids, NEW.equipment_ids) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('booking-selection:' || NEW.business_user_id, 0));
    PERFORM public.crew_day_hold_resources(NEW.id, CASE WHEN TG_OP = 'INSERT' OR (OLD.service_date, OLD.window_start, OLD.window_end, OLD.timezone)
      IS DISTINCT FROM (NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone) THEN public.crew_day_span(NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone) END);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_team_held() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER crew_day_zz_team_held
  AFTER INSERT OR UPDATE OF status, kind, service_date, window_start, window_end, timezone, busy, team_id, assigned_user_ids, equipment_ids ON public."CrewDay"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_team_held();

-- A home that moves away from its day's hours, comes back to them, or whose visit there is over.
CREATE FUNCTION public.crew_day_visit_team_held()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  day public."CrewDay"%rowtype;
  now_apart boolean;
  was_apart boolean := false;
BEGIN
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id;
  IF day.team_id IS NULL THEN
    RETURN NULL;
  END IF;
  now_apart := NEW.status IN ('booked', 'on_the_way') AND NOT (NEW.service_date = day.service_date AND NEW.window_start >= day.window_start AND NEW.window_end <= day.window_end);
  IF TG_OP = 'UPDATE' THEN
    was_apart := OLD.status IN ('booked', 'on_the_way') AND NOT (OLD.service_date = day.service_date AND OLD.window_start >= day.window_start AND OLD.window_end <= day.window_end);
    IF was_apart AND now_apart AND (OLD.service_date, OLD.window_start, OLD.window_end) = (NEW.service_date, NEW.window_start, NEW.window_end) THEN
      RETURN NULL;
    END IF;
  END IF;
  IF now_apart OR was_apart THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('booking-selection:' || day.business_user_id, 0));
    PERFORM public.crew_day_hold_resources(day.id, CASE WHEN now_apart THEN public.crew_day_span(NEW.service_date, NEW.window_start, NEW.window_end, day.timezone) END);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_visit_team_held() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER crew_day_visit_zz_team_held
  AFTER INSERT OR UPDATE OF status, service_date, window_start, window_end ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_visit_team_held();

COMMIT;
