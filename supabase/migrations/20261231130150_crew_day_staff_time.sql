-- D22. Apply after 20261231130140 and 20261231101900. Backwards compatible:
-- same signatures, callers, grants and lock order. No tables, triggers or data changes.
-- To roll back, restore the two original function definitions with CREATE OR REPLACE
-- from 20261229401020 and 20261231101900 while team scheduling is paused.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The booking trigger asks in a fresh statement after the business lock.
-- Keep whole route windows (including the jobs already counted against capacity).
-- Also count actual staff claims. Never infer travel minutes from today's team settings.
CREATE OR REPLACE FUNCTION public.crew_day_busy(p_business_id uuid, p_from timestamptz, p_to timestamptz, p_user_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  -- A local date is never more than one away from the UTC one.
  first date := (p_from AT TIME ZONE 'UTC')::date - 1;
  last date := (p_to AT TIME ZONE 'UTC')::date + 1;
BEGIN
  IF p_business_id IS NULL OR p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION 'crew_day_busy needs a business and two times' USING ERRCODE = '22004';
  END IF;
  IF p_to <= p_from THEN
    RETURN false;
  END IF;
  p_user_id := nullif(p_user_id, p_business_id);
  RETURN EXISTS (
    SELECT FROM public."BusinessResourceClaim" c
      JOIN public."CrewDay" d ON d.id = c.crew_day_id AND d.business_user_id = c.business_id
      WHERE c.business_id = p_business_id AND c.released_at IS NULL
        AND c.unit_id = ANY (d.assigned_user_ids) AND (p_user_id IS NULL OR p_user_id = c.unit_id)
        AND c.guard_start < p_to AND c.guard_end > p_from
  ) OR EXISTS (
    SELECT FROM (
      SELECT d.service_date + d.window_start AS starts, d.service_date + d.window_end AS ends, d.timezone, d.assigned_user_ids AS team
        FROM public."CrewDay" d
        WHERE d.business_user_id = p_business_id AND d.kind = 'offer' AND d.status IN ('open', 'in_progress') AND d.service_date BETWEEN first AND last
      UNION ALL
      SELECT b.service_date + b.window_start, b.service_date + b.window_end, d.timezone, d.assigned_user_ids
        FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id
        WHERE d.business_user_id = p_business_id AND b.status IN ('booked', 'on_the_way') AND b.service_date BETWEEN first AND last
          AND NOT (b.service_date = d.service_date AND b.window_start >= d.window_start AND b.window_end <= d.window_end)
    ) one
    CROSS JOIN LATERAL (
      -- The hour the clocks go through twice counts both times, the one they skip not at all.
      SELECT min(real.at) AS starts_at, max(real.at) AS ends_at
        FROM (VALUES (one.starts), (one.ends)) wall(clock)
        CROSS JOIN LATERAL (SELECT wall.clock AT TIME ZONE one.timezone AS at) plain
        CROSS JOIN LATERAL (VALUES (plain.at), (plain.at - interval '1 hour'), (plain.at + interval '1 hour')) near(maybe)
        CROSS JOIN LATERAL (SELECT near.maybe AS at WHERE near.maybe = plain.at OR near.maybe AT TIME ZONE one.timezone = wall.clock) real
    ) span
    WHERE (cardinality(one.team) = 0 OR p_user_id IS NULL OR p_user_id = ANY (one.team))
      AND span.starts_at < span.ends_at AND span.starts_at < p_to AND span.ends_at > p_from
  );
END;
$$;

-- What a team's day holds now, written over what it held: its window without the crew's own other jobs, with the minutes to the next street after
-- it, and the hours of every home that stands outside that window. All of it in the transaction of whatever changed the day: one that can't be
-- held undoes that change.
-- What it holds already is never in the way of its own day: when the team says later that it needs longer between streets, and somebody else is there
-- by then, whoever and whatever was on the day keeps the minutes it had. So a day can start, let somebody go or be called off whatever its team says
-- now. `p_new` are the hours that this change brings (null: none); those, and who or what comes on, are held with today's minutes or not at all.
CREATE OR REPLACE FUNCTION public.crew_day_hold_resources(p_day_id uuid, p_new tstzrange DEFAULT NULL)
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
      SELECT u, unnest(range_agg(tstzrange(lower(one), CASE WHEN had.guard_end < whole.ends AND (EXISTS (
          SELECT FROM public."BusinessResourceClaim" c WHERE c.business_id = day.business_user_id AND c.unit_id = u AND c.released_at IS NULL
            AND c.crew_day_id IS DISTINCT FROM day.id AND c.guard_start < whole.ends AND c.guard_end > had.guard_end)
          OR (u = ANY (day.assigned_user_ids) AND EXISTS (
            SELECT FROM public."Booking" b
             WHERE b.owner_type = 'business' AND b.owner_id = day.business_user_id AND b.status IN ('pending', 'confirmed')
               AND (b.host_user_id IS NULL OR b.host_user_id IN (day.business_user_id, u))
               AND coalesce(b.guard_start, b.start_at) < whole.ends AND coalesce(b.guard_end, b.end_at) > had.guard_end)))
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
  -- Both calling triggers hold booking-selection for this business. Read after
  -- waiting, without locking the appointment or waiting on any more route rows.
  -- BP.3: prior appointments inside the original window reduce places. A moved
  -- visit outside it and a new transfer interval must fit in their own right.
  -- Subtract what was already held so a retry or a release cannot be blocked
  -- by an older overlap, even when two stretches split or join.
  IF EXISTS (
    SELECT FROM unnest(who, since, until) w(u, starts, ends)
      CROSS JOIN LATERAL (
        SELECT tstzmultirange(tstzrange(w.starts, w.ends, '[)'))
          - coalesce(tstzmultirange(own), '{}')
          - coalesce(range_agg(tstzrange(c.guard_start, c.guard_end, '[)')), '{}') AS added
          FROM public."BusinessResourceClaim" c
          WHERE c.crew_day_id = day.id AND c.business_id = day.business_user_id
            AND c.unit_id = w.u AND c.released_at IS NULL
      ) delta
      CROSS JOIN LATERAL unnest(delta.added) part
      JOIN public."Booking" b ON b.owner_type = 'business' AND b.owner_id = day.business_user_id
        AND b.status IN ('pending', 'confirmed') AND (b.host_user_id IS NULL OR b.host_user_id IN (day.business_user_id, w.u))
        AND coalesce(b.guard_start, b.start_at) < upper(part) AND coalesce(b.guard_end, b.end_at) > lower(part)
      WHERE w.u = ANY (day.assigned_user_ids)
  ) THEN
    RAISE EXCEPTION 'Crew Day time unavailable' USING ERRCODE = '23P01';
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

COMMIT;
