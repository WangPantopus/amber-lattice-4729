-- Backwards compatible: yes. Additive only: new bodies for two service_role-only functions (same names, arguments and
-- answers) and a repair of "BusinessProfile".primary_location_id. No table, column, policy or privilege changes; every
-- week of hours the deployed apps send (one row per day) is taken as before.
--
--   * replace_business_weekly_hours takes up to three open times a day (21 rows), so a restaurant's lunch and dinner can
--     both be kept, and refuses open times of one day that run into each other.
--   * business_location_open_now: a special day with no times filled in only names the day. It said "open" around the
--     clock; now the day's weekly hours stand, as they already do for booking.
--   * A business's main location moved when another was marked main or it was removed, but its profile kept pointing at
--     the old one.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Weekly hours: split days ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.replace_business_weekly_hours(p_business_id uuid, p_location_id uuid, p_hours jsonb)
 RETURNS SETOF "BusinessHours"
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  requested_hours jsonb;
  saved_hours jsonb;
BEGIN
  -- The backend checks hours.edit before calling this service-only function.
  -- Lock the parent so concurrent replacements cannot combine two schedules.
  PERFORM 1 FROM public."BusinessLocation"
  WHERE id = p_location_id AND business_user_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Location not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'array' THEN
    RAISE EXCEPTION 'Invalid weekly hours' USING ERRCODE = '22023';
  END IF;
  -- Up to three open times a day (lunch and dinner, say) for seven days.
  IF jsonb_array_length(p_hours) NOT BETWEEN 1 AND 21 THEN
    RAISE EXCEPTION 'Invalid weekly hours' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_hours) AS incoming(day_of_week smallint)
    GROUP BY day_of_week HAVING count(*) > 3
  ) THEN
    RAISE EXCEPTION 'Too many open times in one day' USING ERRCODE = '22023';
  END IF;

  -- Parse times before changing rows. Normalize the same fields as the API,
  -- retaining multiple intervals per day and optional notes.
  SELECT jsonb_agg(to_jsonb(h) ORDER BY day_of_week, open_time, close_time, is_closed, notes)
  INTO requested_hours
  FROM (
    SELECT day_of_week,
      CASE WHEN is_closed THEN NULL ELSE open_time END AS open_time,
      CASE WHEN is_closed THEN NULL ELSE close_time END AS close_time,
      is_closed, nullif(notes, '') AS notes
    FROM jsonb_to_recordset(p_hours) AS incoming(
      day_of_week smallint, open_time time, close_time time, is_closed boolean, notes text
    )
  ) h;

  -- One day's open times can't run into each other. A close before the open is after midnight, so nothing can open
  -- later that day; one that only touches the next (close 14:00, open 14:00) is fine.
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT open_time, close_time,
        lead(open_time) OVER (PARTITION BY day_of_week ORDER BY open_time, close_time) AS next_open
      FROM jsonb_to_recordset(requested_hours) AS incoming(
        day_of_week smallint, open_time time, close_time time, is_closed boolean
      )
      WHERE NOT is_closed AND open_time IS NOT NULL AND close_time IS NOT NULL
    ) AS day_times
    WHERE next_open IS NOT NULL AND (close_time < open_time OR close_time > next_open)
  ) THEN
    RAISE EXCEPTION 'Open times overlap' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(to_jsonb(h) ORDER BY day_of_week, open_time, close_time, is_closed, notes)
  INTO saved_hours
  FROM (
    SELECT day_of_week, open_time, close_time, is_closed, notes
    FROM public."BusinessHours" WHERE location_id = p_location_id
  ) h;

  -- A retry after a lost successful response must not regenerate row IDs or
  -- timestamps. Input order and HH:MM versus HH:MM:SS do not change the week.
  IF requested_hours IS DISTINCT FROM saved_hours THEN
    DELETE FROM public."BusinessHours" WHERE location_id = p_location_id;
    INSERT INTO public."BusinessHours"
      (location_id, day_of_week, open_time, close_time, is_closed, notes)
    SELECT p_location_id, day_of_week, open_time, close_time, is_closed, notes
    FROM jsonb_to_recordset(requested_hours) AS incoming(
      day_of_week smallint, open_time time, close_time time, is_closed boolean, notes text
    );
    -- Any insert failure rolls the deletion back with this transaction.
  END IF;

  RETURN QUERY SELECT h.* FROM public."BusinessHours" h
    WHERE h.location_id = p_location_id ORDER BY h.day_of_week, h.open_time, h.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.replace_business_weekly_hours(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_business_weekly_hours(uuid, uuid, jsonb) TO service_role;

-- ── 2. Open now: a day that is only named keeps its weekly hours ────────────

CREATE OR REPLACE FUNCTION public.business_location_open_now(p_location_id uuid, p_timezone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_local timestamp := now() AT TIME ZONE p_timezone;
  v_today date := v_local::date;
  v_time time := v_local::time;
  v_weekday integer := EXTRACT(DOW FROM v_local)::integer;
  v_special boolean;
BEGIN
  IF p_timezone IS NULL THEN
    RETURN NULL;
  END IF;

  -- Today's special hours are the whole answer for today. A special day with no times filled in only names the day
  -- ("Christmas Eve"): its weekly hours stand, as they do for booking (services/scheduling/businessHours.js).
  SELECT
    CASE WHEN bsh.is_closed THEN FALSE
      WHEN bsh.close_time < bsh.open_time THEN
        v_time >= bsh.open_time
        OR v_time <= bsh.close_time
      ELSE
        v_time >= bsh.open_time
        AND v_time <= bsh.close_time
    END
  INTO v_special
  FROM public."BusinessSpecialHours" bsh
  WHERE bsh.location_id = p_location_id
    AND bsh.date = v_today
    AND (bsh.is_closed OR (bsh.open_time IS NOT NULL AND bsh.close_time IS NOT NULL));
  IF FOUND THEN
    RETURN v_special;
  END IF;

  -- Any interval today covers the time. close_time < open_time is overnight: it
  -- runs from open_time to midnight today, and the rest is tomorrow's morning.
  -- 00:00-23:59 is the whole day; 00:00-24:00 already is.
  IF EXISTS (
    SELECT 1
    FROM public."BusinessHours" bh
    WHERE bh.location_id = p_location_id
      AND bh.day_of_week = v_weekday
      AND NOT bh.is_closed
      AND v_time >= bh.open_time
      AND (
        v_time < bh.close_time
        OR bh.close_time < bh.open_time
        OR (bh.open_time = '00:00' AND bh.close_time >= '23:59')
      )
  ) THEN
    RETURN TRUE;
  END IF;

  -- Or yesterday's overnight interval is still running. A special row replaces
  -- its date's regular hours here too (unless it only names the day): closed yesterday means no overnight.
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT bsh.open_time, bsh.close_time, bsh.is_closed
      FROM public."BusinessSpecialHours" bsh
      WHERE bsh.location_id = p_location_id
        AND bsh.date = v_today - 1
      UNION ALL
      SELECT bh.open_time, bh.close_time, bh.is_closed
      FROM public."BusinessHours" bh
      WHERE bh.location_id = p_location_id
        AND bh.day_of_week = (v_weekday + 6) % 7
        AND NOT EXISTS (
          SELECT 1
          FROM public."BusinessSpecialHours" bsh
          WHERE bsh.location_id = p_location_id
            AND bsh.date = v_today - 1
            AND (bsh.is_closed OR (bsh.open_time IS NOT NULL AND bsh.close_time IS NOT NULL))
        )
    ) AS yesterday
    WHERE NOT yesterday.is_closed
      AND yesterday.close_time < yesterday.open_time
      AND v_time < yesterday.close_time
  ) THEN
    RETURN TRUE;
  END IF;

  -- Today's hours are set and none covers the time.
  IF EXISTS (
    SELECT 1
    FROM public."BusinessHours" bh
    WHERE bh.location_id = p_location_id
      AND bh.day_of_week = v_weekday
      AND (bh.is_closed OR (bh.open_time IS NOT NULL AND bh.close_time IS NOT NULL))
  ) THEN
    RETURN FALSE;
  END IF;

  -- No rows today, or only rows with no times, which the editors show as "Not
  -- set". That's unknown, not closed.
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.business_location_open_now(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_location_open_now(uuid, text) TO service_role;

-- ── 3. The profile points at the main location ──────────────────────────────

-- The active location marked main; with none marked, only a pointer to a removed location moves (to the first active one,
-- or to none).
UPDATE public."BusinessProfile" p
SET primary_location_id = chosen.id, updated_at = now()
FROM (
  SELECT bp.business_user_id, best.id, coalesce(best.is_primary, false) AS marked,
    EXISTS (SELECT 1 FROM public."BusinessLocation" l
      WHERE l.id = bp.primary_location_id AND l.business_user_id = bp.business_user_id AND l.is_active) AS points_at_active
  FROM public."BusinessProfile" bp
  LEFT JOIN LATERAL (
    SELECT l.id, l.is_primary FROM public."BusinessLocation" l
    WHERE l.business_user_id = bp.business_user_id AND l.is_active
    ORDER BY l.is_primary DESC, (l.id = bp.primary_location_id) DESC, l.sort_order NULLS LAST, l.created_at, l.id
    LIMIT 1
  ) best ON true
) chosen
WHERE p.business_user_id = chosen.business_user_id
  AND p.primary_location_id IS DISTINCT FROM chosen.id
  AND (chosen.marked OR NOT chosen.points_at_active);

COMMIT;
