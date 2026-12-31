-- Backwards compatible: yes, for every server so far: none that is out calls this function. The one that will (#8274) needs this file first.
-- DRAFT, without a number: S0 gives it. It belongs behind 20261229400820 and 20261229400821, and changes neither.
-- A visit moves to another open day only if nobody was there since the home saw it. 20261229400820 asks that of `updated_at` alone, and two
-- servers can leave the same one: two writes in one millisecond, or a clock that is behind. `hold_attempts` only goes up, by one with every
-- card that takes its turn. So the move asks for both, and a visit whose card is being asked never moves over it.
-- This is 20261229400820's function word for word but for that one line and its new value. No table, no column, no row is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regprocedure('public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Run 20261229400820 first: this function takes the place of the one it makes.';
  END IF;
END;
$$;

-- Another list of values is another function: the old one goes, or both could be called.
DROP FUNCTION public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb);

-- `p_updated_at` and `p_hold_attempts`: the visit as the home's page read it. 'moved', 'changed', 'closed' or 'full', as before.
CREATE FUNCTION public.crew_day_booking_move(p_booking uuid, p_updated_at timestamptz, p_hold_attempts integer, p_to uuid, p_proposal jsonb)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  b public."CrewDayBooking";
  there public."CrewDay";
  here public."CrewDay";
  taken integer;
BEGIN
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  -- Both days in the order of their ids, so that two moves across each other never wait for one another.
  PERFORM 1 FROM public."CrewDay" WHERE id IN (b.crew_day_id, p_to) ORDER BY id FOR UPDATE;
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking FOR UPDATE;
  IF (b.updated_at, b.hold_attempts) IS DISTINCT FROM (p_updated_at, p_hold_attempts) OR b.status NOT IN ('booked', 'new_dates') OR b.started_at IS NOT NULL THEN RETURN 'changed'; END IF;
  SELECT * INTO here FROM public."CrewDay" WHERE id = b.crew_day_id;
  SELECT * INTO there FROM public."CrewDay" WHERE id = p_to;
  IF there.id IS NULL OR there.id = here.id OR there.kind <> 'offer' OR there.status <> 'open' OR there.business_user_id <> here.business_user_id
    OR there.service <> here.service OR there.booking_closes_at <= now()
    OR (there.confirmed_at IS NULL AND there.decide_by IS NOT NULL AND there.decide_by <= now()) THEN RETURN 'closed'; END IF;
  SELECT count(*) INTO taken FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND status = ANY (committed);
  IF taken + public.crew_day_places_kept(p_to) >= there.capacity
    OR EXISTS (SELECT 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND address_key = b.address_key
      AND status NOT IN ('unverified', 'question', 'cancelled', 'declined', 'refunded')) THEN RETURN 'full'; END IF;
  UPDATE public."CrewDayBooking" SET crew_day_id = p_to, status = 'booked', service_date = there.service_date, window_start = there.window_start,
    window_end = there.window_end, eta_start = NULL, eta_end = NULL, eta_updated_at = NULL, route_position = NULL, reminder_sent_at = NULL,
    missed_at = NULL, cant_get_in_at = NULL, gate_ready_at = NULL, new_date_choice = NULL, proposal = p_proposal, updated_at = clock_timestamp() WHERE id = p_booking;
  -- As a new home would: the one that makes it enough confirms the day. One that is decided by cards that hold waits for them.
  IF there.commitment = 'conditional' AND there.confirmed_at IS NULL AND taken + 1 >= there.min_homes AND there.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = there.id;
  END IF;
  RETURN 'moved';
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, integer, uuid, jsonb) TO service_role;

COMMIT;
