-- D22. Apply after 20261231130140 and 20261231101900. Backwards compatible: yes. The existing signatures, callers, grants and lock order stand. No table or data changes.
-- Roll back the reader first. With team scheduling paused, restore crew_day_busy from
-- 20261229401020 and crew_day_team_held and crew_day_hold_resources from 20261231101900.
-- Then drop crew_day_staff_snapshot, crew_day_staff_time and crew_day_apply_claims in that order.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One snapshot for the anonymous availability read and the locked booking decision.
-- A null selector means the whole business. Team and equipment units are never staff.
CREATE FUNCTION public.crew_day_staff_time(p_business_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz, user_ids uuid[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  first date := (p_from AT TIME ZONE 'UTC')::date - 1;
  last date := (p_to AT TIME ZONE 'UTC')::date + 1;
BEGIN
  IF p_business_id IS NULL OR p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION 'crew_day_busy needs a business and two times' USING ERRCODE = '22004';
  END IF;
  IF p_to <= p_from THEN
    RETURN;
  END IF;

  RETURN QUERY
    WITH windows AS (
      SELECT public.crew_day_span(d.service_date, d.window_start, d.window_end, d.timezone) AS span, d.assigned_user_ids AS people
        FROM public."CrewDay" d
        WHERE d.business_user_id = p_business_id AND d.kind = 'offer' AND d.status IN ('open', 'in_progress') AND d.service_date BETWEEN first AND last
      UNION ALL
      SELECT public.crew_day_span(b.service_date, b.window_start, b.window_end, d.timezone), d.assigned_user_ids
        FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id
        WHERE d.business_user_id = p_business_id AND b.status IN ('booked', 'on_the_way') AND b.service_date BETWEEN first AND last
          AND NOT (b.service_date = d.service_date AND b.window_start >= d.window_start AND b.window_end <= d.window_end)
      UNION ALL
      -- Keep actual claims only. A team changing its travel estimate grants no extra time.
      SELECT tstzrange(c.guard_start, c.guard_end, '[)'), ARRAY[c.unit_id]
        FROM public."BusinessResourceClaim" c JOIN public."CrewDay" d ON d.id = c.crew_day_id AND d.business_user_id = c.business_id
        WHERE c.business_id = p_business_id AND c.released_at IS NULL AND c.unit_id = ANY (d.assigned_user_ids)
          AND c.guard_start < p_to AND c.guard_end > p_from
    ), held AS (
      SELECT worker, range_agg(span) AS occupied
        FROM windows LEFT JOIN LATERAL unnest(people) worker ON true
        WHERE span && tstzrange(p_from, p_to, '[)')
        GROUP BY worker
    ), distinct_times AS (
      SELECT worker, unnest(CASE WHEN worker IS NULL THEN occupied
        ELSE occupied - coalesce((SELECT occupied FROM held WHERE worker IS NULL), '{}') END) AS part
        FROM held
    )
    SELECT lower(part), upper(part), CASE WHEN count(worker) = 0 THEN NULL ELSE array_agg(worker ORDER BY worker) END
      FROM distinct_times WHERE part && tstzrange(p_from, p_to, '[)')
      GROUP BY part;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_staff_time(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_staff_time(uuid, timestamptz, timestamptz) TO service_role;

-- A change between pages can hide a worker even if the total stays the same.
-- Send one value so the count and every interval come from the same statement.
CREATE FUNCTION public.crew_day_staff_snapshot(p_business_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object(
    'count', count(*),
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'starts_at', t.starts_at, 'ends_at', t.ends_at, 'user_ids', t.user_ids
    ) ORDER BY t.starts_at, t.ends_at), '[]'::jsonb)
  )
  FROM public.crew_day_staff_time(p_business_id, p_from, p_to) t
$$;
REVOKE ALL ON FUNCTION public.crew_day_staff_snapshot(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_staff_snapshot(uuid, timestamptz, timestamptz) TO service_role;

-- The booking trigger asks in a fresh statement after the business lock.
CREATE OR REPLACE FUNCTION public.crew_day_busy(p_business_id uuid, p_from timestamptz, p_to timestamptz, p_user_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT FROM public.crew_day_staff_time(p_business_id, p_from, p_to) h
      WHERE h.user_ids IS NULL OR nullif(p_user_id, p_business_id) IS NULL OR p_user_id = ANY (h.user_ids)
  )
$$;

-- What a team's day holds now, written over what it held: its window without the crew's own other jobs, with the minutes to the next street after
-- it, and the hours of every home that stands outside that window. All of it in the transaction of whatever changed the day: one that can't be
-- held undoes that change.
-- What it holds already is never in the way of its own day: when the team says later that it needs longer between streets, and somebody else is there
-- by then, whoever and whatever was on the day keeps the minutes it had. So a day can start, let somebody go or be called off whatever its team says
-- now. `p_new` are the hours that this change brings (null: none); those, and who or what comes on, are held with today's minutes or not at all.
CREATE FUNCTION public.crew_day_apply_claims(p_day_id uuid, p_new tstzrange, p_opening boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  day public."CrewDay"%rowtype;
  between_streets interval := '0';
  own tstzrange;
  opening tstzmultirange := '{}';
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
  -- BP.3: only at initial opening can existing work inside the original window
  -- reduce places. A new assignment, extension or move must fit in its own right.
  IF p_opening AND day.status = 'open' AND own IS NOT NULL
    AND NOT EXISTS (SELECT FROM public."BusinessResourceClaim" c WHERE c.crew_day_id = day.id)
    AND NOT EXISTS (SELECT FROM public."CrewDayBooking" b WHERE b.crew_day_id = day.id
      AND b.status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')) THEN
    opening := tstzmultirange(own);
  END IF;

  -- Subtract what was already held so a retry or a release cannot be blocked
  -- by an older overlap, even when two stretches split or join.
  IF EXISTS (
    SELECT FROM unnest(who, since, until) w(u, starts, ends)
      CROSS JOIN LATERAL (
        SELECT tstzmultirange(tstzrange(w.starts, w.ends, '[)'))
          - opening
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
REVOKE ALL ON FUNCTION public.crew_day_apply_claims(uuid, tstzrange, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- The visit trigger and prior callers cannot opt into the opening exception.
CREATE OR REPLACE FUNCTION public.crew_day_hold_resources(p_day_id uuid, p_new tstzrange DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.crew_day_apply_claims(p_day_id, p_new, false)
$$;

-- Only the day trigger sees the actual transition. A first team on an already
-- open day is a new assignment, even when it has never had any claims.
CREATE OR REPLACE FUNCTION public.crew_day_team_held()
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
    PERFORM public.crew_day_apply_claims(NEW.id, CASE WHEN TG_OP = 'INSERT' OR (OLD.service_date, OLD.window_start, OLD.window_end, OLD.timezone)
      IS DISTINCT FROM (NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone) THEN public.crew_day_span(NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone) END,
      NEW.status = 'open' AND (TG_OP = 'INSERT' OR OLD.status IN ('draft', 'declined', 'awaiting_crew', 'pending_review')));
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_hold_resources(uuid, tstzrange) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.crew_day_team_held() FROM PUBLIC, anon, authenticated;

COMMIT;
