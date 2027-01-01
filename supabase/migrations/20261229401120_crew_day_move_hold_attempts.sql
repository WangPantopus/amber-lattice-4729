-- Backwards compatible: yes. The function with four values stays callable with the same rights, and answers 'changed': a server from before this moves nothing and says so.
-- DRAFT, without a number. It belongs behind 20261229400820 and 20261229400821, and changes neither.
-- A visit moves to another open day only if nobody was there since the home saw it. 20261229400820 asks that of `updated_at` alone, and two
-- servers can leave the same one: two writes in one millisecond, or a clock that is behind. `hold_attempts` only goes up, by one with every
-- card that takes its turn. So the move asks for both, and a visit whose card is being asked never moves over it. The move takes a turn itself: whoever read the visit on its old
-- day, such as the run that places holds, and asks for that number alone can't claim its card any more.
-- No table, no column and no row is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regprocedure('public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Run 20261229400820 first: this file closes the function it makes.';
  END IF;
END;
$$;

-- Who doesn't say which attempt it read moves nothing. The function isn't dropped: a server that still calls it hears 'changed', which it knows, and no error.
CREATE OR REPLACE FUNCTION public.crew_day_booking_move(p_booking uuid, p_updated_at timestamptz, p_to uuid, p_proposal jsonb)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN 'changed';
END;
$$;

-- `p_updated_at` and `p_hold_attempts`: the visit as the home's page read it. 'moved', 'changed', 'closed' or 'full', as before. It is 20261229400820's function, and besides:
-- it asks for the attempt, a value that is missing is never taken for one that fits, and what it decides by is read after the locks, each with an answer for a row that isn't there.
CREATE FUNCTION public.crew_day_booking_move(p_booking uuid, p_updated_at timestamptz, p_hold_attempts integer, p_to uuid, p_proposal jsonb)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  source uuid;
  b public."CrewDayBooking";
  there public."CrewDay";
  here public."CrewDay";
  taken integer;
BEGIN
  IF p_booking IS NULL OR p_updated_at IS NULL OR p_hold_attempts IS NULL THEN RETURN 'changed'; END IF;
  -- Only to know which day to lock. Nothing is decided by it.
  SELECT crew_day_id INTO source FROM public."CrewDayBooking" WHERE id = p_booking;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  -- Both days in the order of their ids, so that two moves across each other never wait for one another. The visit after them.
  -- NO KEY: a line for the visit's history (a message, a note) holds the visit and then its day for its foreign keys. It goes on beside this, or the two would wait for one another.
  PERFORM 1 FROM public."CrewDay" WHERE id IN (source, p_to) ORDER BY id FOR NO KEY UPDATE;
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  -- It went to a third day while this waited: that day isn't locked, and it isn't the visit the home saw.
  IF b.crew_day_id IS DISTINCT FROM source THEN RETURN 'changed'; END IF;
  IF (b.updated_at, b.hold_attempts) IS DISTINCT FROM (p_updated_at, p_hold_attempts) OR b.status NOT IN ('booked', 'new_dates') OR b.started_at IS NOT NULL THEN RETURN 'changed'; END IF;
  -- Both days as they are now, after the locks.
  SELECT * INTO here FROM public."CrewDay" WHERE id = source;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  SELECT * INTO there FROM public."CrewDay" WHERE id = p_to;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  IF there.id = here.id OR there.kind <> 'offer' OR there.status <> 'open' OR there.business_user_id IS DISTINCT FROM here.business_user_id
    OR there.service IS DISTINCT FROM here.service OR there.booking_closes_at <= now()
    OR (there.confirmed_at IS NULL AND there.decide_by IS NOT NULL AND there.decide_by <= now()) THEN RETURN 'closed'; END IF;
  SELECT count(*) INTO taken FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND status = ANY (committed);
  IF taken + public.crew_day_places_kept(p_to) >= there.capacity
    OR EXISTS (SELECT 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND address_key = b.address_key
      AND status NOT IN ('unverified', 'question', 'cancelled', 'declined', 'refunded')) THEN RETURN 'full'; END IF;
  UPDATE public."CrewDayBooking" SET crew_day_id = p_to, status = 'booked', service_date = there.service_date, window_start = there.window_start,
    window_end = there.window_end, eta_start = NULL, eta_end = NULL, eta_updated_at = NULL, route_position = NULL, reminder_sent_at = NULL,
    missed_at = NULL, cant_get_in_at = NULL, gate_ready_at = NULL, new_date_choice = NULL, proposal = p_proposal,
    hold_attempts = b.hold_attempts + 1, updated_at = clock_timestamp() WHERE id = p_booking;
  -- As a new home would: the one that makes it enough confirms the day. One that is decided by cards that hold waits for them.
  IF there.commitment = 'conditional' AND there.confirmed_at IS NULL AND taken + 1 >= there.min_homes AND there.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = there.id;
  END IF;
  RETURN 'moved';
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb), public.crew_day_booking_move(uuid, timestamptz, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb), public.crew_day_booking_move(uuid, timestamptz, integer, uuid, jsonb) TO service_role;

COMMIT;
