-- Backwards compatible: yes. Existing callers, roles and tables stay the same.
-- After paid matching, the guarded move, mixed lengths and moved places. No row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regprocedure('public.crew_day_booking_move(uuid, timestamptz, integer, uuid, jsonb)') IS NULL
    OR to_regprocedure('public.crew_day_places_taken(uuid, uuid)') IS NULL
    OR to_regprocedure('public.crew_day_kind(jsonb, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Install the guarded move, mixed lengths and moved places first';
  END IF;
END;
$$;

-- A place waits for its assignment until the visit takes over. The server can be interrupted
-- between committing the booking and recording the reservation as a visit. Count it only once.

CREATE OR REPLACE FUNCTION public.crew_day_places_kept(p_day uuid)
RETURNS bigint
LANGUAGE sql VOLATILE
SET search_path = public, pg_temp
AS $$
  SELECT count(*) FROM public."CrewDayProposal" p JOIN public."CrewDayReservationOption" o ON o.proposal_id = p.id
    JOIN public."CrewDayReservation" r ON r.assigned_option_id = o.id AND r.status = 'assigned'
    WHERE p.crew_day_id = p_day AND NOT EXISTS (
      SELECT 1 FROM public."CrewDayBooking" b WHERE b.reservation_id = r.id
        AND b.status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'));
$$;

CREATE OR REPLACE FUNCTION public.crew_day_reservation_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  offer public."CrewDayProposal";
  day public."CrewDay";
  taken integer;
BEGIN
  -- The rest of what stands: still the same trip.
  IF TG_OP = 'UPDATE' AND OLD.status IN ('assigned', 'visit') AND NEW.status IN ('assigned', 'visit') THEN
    IF (NEW.assigned_option_id = OLD.assigned_option_id OR (NEW.status = 'visit' AND NEW.assigned_option_id IS NULL)) AND NOT (OLD.status = 'visit' AND NEW.status = 'assigned') THEN RETURN NEW; END IF;
    -- Never straight from one trip into another.
    RAISE EXCEPTION 'CREW_DAY_ALREADY_ASSIGNED' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status NOT IN ('assigned', 'visit') THEN RETURN NEW; END IF;
  -- A visit only ever comes of an assignment.
  IF NEW.status = 'visit' THEN RAISE EXCEPTION 'CREW_DAY_NOT_ASSIGNED' USING ERRCODE = 'P0001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crew_day_home:' || NEW.service || ':' || NEW.address_key, 0));
  IF EXISTS (SELECT 1 FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id
      WHERE b.address_key = NEW.address_key AND d.service = NEW.service AND b.status IN ('booked', 'new_dates', 'on_the_way', 'done', 'payment_failed')) THEN
    RAISE EXCEPTION 'CREW_DAY_HOME_COUNTED' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.* INTO offer FROM public."CrewDayReservationOption" o JOIN public."CrewDayProposal" p ON p.id = o.proposal_id
    WHERE o.id = NEW.assigned_option_id AND o.reservation_id = NEW.id FOR UPDATE OF p;
  IF NOT FOUND OR NOT (offer.status = 'opened' OR (offer.status = 'pending' AND offer.expires_at > clock_timestamp()) OR (offer.status = 'chosen' AND offer.confirm_by > clock_timestamp())) THEN
    RAISE EXCEPTION 'CREW_DAY_OFFER_OVER' USING ERRCODE = 'P0001';
  END IF;
  IF offer.status = 'opened' THEN
    -- Once open, respect both the original offer and any reduction in the day's capacity.
    -- Count all the day's assignments after waiting for the day, not just this offer's.
    SELECT * INTO day FROM public."CrewDay" WHERE id = offer.crew_day_id FOR NO KEY UPDATE;
    IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.booking_closes_at <= clock_timestamp()
      OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= clock_timestamp()) THEN
      RAISE EXCEPTION 'CREW_DAY_OFFER_OVER' USING ERRCODE = 'P0001';
    END IF;
    taken := public.crew_day_places_taken(day.id, NULL) + public.crew_day_places_kept(day.id);
    -- When the minimum pads capacity above the calendar's room, no new home fits (places.leftOf).
    IF day.pilot->'places'->>'none' = 'true' OR taken >= day.capacity THEN RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001'; END IF;
  ELSE
    SELECT count(*) INTO taken FROM public."CrewDayReservation" r JOIN public."CrewDayReservationOption" o ON o.id = r.assigned_option_id
      WHERE o.proposal_id = offer.id AND r.status = 'assigned' AND r.id <> NEW.id;
  END IF;
  IF taken >= offer.capacity THEN RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.crew_day_booking_accept()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  work text;
BEGIN
  IF NOT (NEW.status = ANY (committed)) OR (TG_OP = 'UPDATE' AND OLD.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  -- Which home it is can only be compared by its address.
  IF NEW.address_key IS NOT NULL THEN
    SELECT service INTO work FROM public."CrewDay" WHERE id = NEW.crew_day_id;
    PERFORM pg_advisory_xact_lock(hashtextextended('crew_day_home:' || work || ':' || NEW.address_key, 0));
    IF EXISTS (SELECT 1 FROM public."CrewDayReservation" r WHERE r.address_key = NEW.address_key AND r.service = work
        AND r.status IN ('assigned', 'visit') AND r.id IS DISTINCT FROM NEW.reservation_id) THEN
      RAISE EXCEPTION 'CREW_DAY_HOME_COUNTED' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.reservation_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public."CrewDayReservation" r JOIN public."CrewDayReservationOption" o ON o.id = r.assigned_option_id
        JOIN public."CrewDayProposal" p ON p.id = o.proposal_id
        WHERE r.id = NEW.reservation_id AND r.status IN ('assigned', 'visit') AND r.address_key = NEW.address_key AND p.crew_day_id = NEW.crew_day_id
          AND o.option_id = NEW.option_id AND o.add_on_ids = NEW.add_on_ids AND o.price_cents = NEW.price_cents
          AND o.consent_text = NEW.consent_text AND o.consent_at = NEW.consent_at) THEN
    RAISE EXCEPTION 'CREW_DAY_NOT_AGREED' USING ERRCODE = 'P0001';
  END IF;
  -- crew_day_booking_admit follows this trigger. It checks the places for every home.
  RETURN NEW;
END;
$$;

-- Only a confirmed day entering rain or a day off for the first time can tell
-- which unmarked homes had already left. Keep that distinction on this write.
-- A day already in rain keeps its old, unmarked participants. Never rewrite homes,
-- wait for booking locks or refuse a day off to resolve an uncertain history.
CREATE OR REPLACE FUNCTION public.crew_day_rain_places()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Once open, the original date anchors both places taken and duty. Moving
  -- visits uses proposals instead. A date edit would make every home look away.
  IF TG_OP = 'UPDATE' AND OLD.kind = 'offer' AND OLD.status IN ('open', 'in_progress')
    AND NEW.service_date IS DISTINCT FROM OLD.service_date THEN
    RAISE EXCEPTION 'CREW_DAY_DATE_FIXED' USING ERRCODE = 'P0001';
  END IF;
  -- Only cancellation or completion clears rain. A stale write must not free a
  -- participant's place for a refill, then count it again on the next proposal.
  -- Calling off duty is final too. Keep that date, without losing other updates.
  IF TG_OP = 'UPDATE' AND OLD.kind = 'offer' AND NEW.status NOT IN ('cancelled', 'done') THEN
    NEW.proposed_dates := COALESCE(NEW.proposed_dates, OLD.proposed_dates);
    IF OLD.pilot->'duty'->(OLD.service_date::text)->>'off_at' IS NOT NULL
      AND NEW.pilot->'duty'->(OLD.service_date::text)->>'off_at' IS NULL THEN
      NEW.pilot := NEW.pilot || jsonb_build_object('duty',
        (CASE WHEN jsonb_typeof(NEW.pilot->'duty') = 'object' THEN NEW.pilot->'duty' ELSE '{}'::jsonb END)
        || jsonb_build_object(OLD.service_date::text, OLD.pilot->'duty'->(OLD.service_date::text)));
    END IF;
  END IF;
  NEW.pilot := NEW.pilot - 'explicit_rain_places';
  IF TG_OP = 'UPDATE' AND (OLD.pilot->>'explicit_rain_places' = 'true' OR (
    OLD.confirmed_at IS NOT NULL AND OLD.proposed_dates IS NULL
    AND OLD.pilot->'duty'->(OLD.service_date::text)->>'off_at' IS NULL
    AND (NEW.proposed_dates IS NOT NULL OR NEW.pilot->'duty'->(NEW.service_date::text)->>'off_at' IS NOT NULL))) THEN
    NEW.pilot := NEW.pilot || '{"explicit_rain_places":true}'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_rain_places() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER crew_day_rain_places
  BEFORE INSERT OR UPDATE OF pilot, proposed_dates, service_date ON public."CrewDay"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_rain_places();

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
          AND COALESCE(COALESCE(b.new_date_choice, b.proposal)->>'left_day', d.pilot->>'explicit_rain_places') IS DISTINCT FROM 'true'));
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
  was_left text := COALESCE(OLD.new_date_choice, OLD.proposal)->>'left_day';
  now_left text := COALESCE(NEW.new_date_choice, NEW.proposal)->>'left_day';
  whole boolean;
  comes_back boolean := false;
  day public."CrewDay";
  taken integer;
  kept integer;
  mixes jsonb;
  counts integer[];
  others integer;
  needed integer;
  span interval;
BEGIN
  IF NOT (NEW.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  IF moves AND NEW.crew_day_id = OLD.crew_day_id AND was_left IS NOT DISTINCT FROM now_left
    AND (NEW.service_date, NEW.window_start, NEW.window_end) IS NOT DISTINCT FROM (OLD.service_date, OLD.window_start, OLD.window_end) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR NO KEY UPDATE;
  whole := day.proposed_dates IS NOT NULL OR day.pilot->'duty'->(day.service_date::text)->>'off_at' IS NOT NULL;
  -- An older caller can choose a date or replace a proposal without a marker.
  -- Keep a known departure, and positively identify whoever leaves WITH the day.
  IF NEW.service_date <> day.service_date AND ((now_left IS NULL AND whole)
      OR (NOT whole AND day.confirmed_at IS NOT NULL AND now_left = 'false')) THEN
    IF NOT whole THEN
      now_left := 'true';
    ELSIF NOT moves OR NEW.crew_day_id <> OLD.crew_day_id OR OLD.service_date = day.service_date THEN
      now_left := 'false';
    ELSE
      now_left := COALESCE(was_left, day.pilot->>'explicit_rain_places');
    END IF;
    IF now_left IS NOT NULL THEN
      IF NEW.new_date_choice IS NOT NULL THEN
        NEW.new_date_choice := NEW.new_date_choice || jsonb_build_object('left_day', now_left = 'true');
      ELSE
        NEW.proposal := COALESCE(NEW.proposal, '{}'::jsonb) || jsonb_build_object('left_day', now_left = 'true');
      END IF;
    END IF;
  END IF;

  -- A marker alone can restore a place. On older whole days we cannot distinguish
  -- unmarked arrivals from prior departures, so prove capacity on re-entry too.
  comes_back := moves AND (NEW.crew_day_id <> OLD.crew_day_id OR
    (day.confirmed_at IS NOT NULL AND OLD.service_date <> day.service_date AND
      ((NEW.service_date = day.service_date AND (NOT whole OR was_left IS DISTINCT FROM 'false'))
        OR (whole AND was_left IS DISTINCT FROM 'false' AND now_left IS NOT NULL AND now_left <> 'true'))));
  IF NOT moves THEN
    IF day.id IS NULL OR day.kind <> 'offer' OR day.status NOT IN ('open', 'in_progress')
      OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= clock_timestamp()) THEN
      RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF comes_back OR NOT moves THEN
    taken := public.crew_day_places_taken(day.id, NEW.id);
    kept := public.crew_day_places_kept(day.id);
    -- Only an assignment becoming its own visit can spend its kept place. The preceding
    -- acceptance trigger has already verified its option, day, address, price and consent.
    IF NOT moves AND NEW.reservation_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public."CrewDayReservation" WHERE id = NEW.reservation_id AND status = 'assigned') THEN
      kept := kept - 1;
    END IF;
    IF day.pilot->'places'->>'none' = 'true' OR taken + kept >= day.capacity THEN
      RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  -- A proposal replacement alone doesn't change how many minutes have to fit.
  IF moves AND NEW.crew_day_id = OLD.crew_day_id
    AND (NEW.service_date, NEW.window_start, NEW.window_end) IS NOT DISTINCT FROM (OLD.service_date, OLD.window_start, OLD.window_end) THEN
    RETURN NEW;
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

CREATE OR REPLACE TRIGGER crew_day_booking_admit
  BEFORE INSERT OR UPDATE OF status, crew_day_id, service_date, window_start, window_end, new_date_choice, proposal ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_booking_admit();

-- Keep the four-argument refusal and the five-argument stamp and attempt guards.
CREATE OR REPLACE FUNCTION public.crew_day_booking_move(p_booking uuid, p_updated_at timestamptz, p_hold_attempts integer, p_to uuid, p_proposal jsonb)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  source uuid;
  b public."CrewDayBooking";
  there public."CrewDay";
  here public."CrewDay";
  moved_at timestamptz;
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
    OR there.service IS DISTINCT FROM here.service OR there.booking_closes_at <= clock_timestamp()
    OR (there.confirmed_at IS NULL AND there.decide_by IS NOT NULL AND there.decide_by <= clock_timestamp()) THEN RETURN 'closed'; END IF;
  -- Even a quote at the same total needs fresh terms for a package or a tax basis.
  -- Check every line and both locked days, including moves from an older caller.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(here.price_options) AS item WHERE item ? 'package')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(there.price_options) AS item WHERE item ? 'package')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(b.line_items) AS item WHERE item ?| ARRAY['scope', 'tax_basis']) THEN
    RETURN 'closed';
  END IF;
  taken := public.crew_day_places_taken(p_to, NULL);
  IF there.pilot->'places'->>'none' = 'true' OR taken + public.crew_day_places_kept(p_to) >= there.capacity
    OR EXISTS (SELECT 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND address_key = b.address_key
      AND status NOT IN ('unverified', 'question', 'cancelled', 'declined', 'refunded')) THEN RETURN 'full'; END IF;
  -- A transaction may have started before closing and waited past it. Check again at the write.
  -- A mark that the home left its old date does not follow it to the destination.
  WITH decision AS (SELECT clock_timestamp() AS at)
  UPDATE public."CrewDayBooking" SET crew_day_id = p_to, status = 'booked', service_date = there.service_date, window_start = there.window_start,
    window_end = there.window_end, eta_start = NULL, eta_end = NULL, eta_updated_at = NULL, route_position = NULL, reminder_sent_at = NULL,
    missed_at = NULL, cant_get_in_at = NULL, gate_ready_at = NULL, new_date_choice = NULL, proposal = p_proposal - 'left_day',
    hold_attempts = b.hold_attempts + 1, updated_at = decision.at
    FROM decision WHERE id = p_booking AND there.booking_closes_at > decision.at
      AND (there.confirmed_at IS NOT NULL OR there.decide_by IS NULL OR there.decide_by > decision.at)
    RETURNING decision.at INTO moved_at;
  IF NOT FOUND THEN RETURN 'closed'; END IF;
  -- As a new home would: the one that makes it enough confirms the day. One that is decided by cards that hold waits for them.
  IF there.commitment = 'conditional' AND there.confirmed_at IS NULL AND taken + 1 >= there.min_homes AND there.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = moved_at, confirmed_by = 'minimum', updated_at = moved_at WHERE id = there.id;
  END IF;
  RETURN 'moved';
EXCEPTION WHEN raise_exception THEN
  -- Mixed-length admission can refuse a visit even when the day's head count fits.
  IF SQLERRM = 'CREW_DAY_FULL' THEN RETURN 'full'; END IF;
  RAISE;
END;
$$;

COMMIT;
