-- Backwards compatible: yes. A trip that needs a minimum can count cards that hold their total instead of cards that are only
-- saved. Only days that say so (pilot.minimum = 'held') change; every existing day, and every day an older backend makes,
-- keeps today's rule. No table, column, index or row changes. Deploy before the backend that makes such days.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As in 20261229000700, with one more condition where a reservation confirms the day.
CREATE OR REPLACE FUNCTION public.crew_day_booking_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  day public."CrewDay";
  taken integer;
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
  IF day.commitment = 'conditional' AND day.confirmed_at IS NULL AND taken + 1 >= day.min_homes
    AND day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
  END IF;
  RETURN NEW;
END;
$$;

-- The one decision about such a day, in one step while the day and its homes are locked: enough of its homes have a card that holds their whole
-- agreed total until `p_review_hours` after their visit ends, and it goes ahead; or they haven't, and it closes. Answers
--   confirmed  this call decided that it goes ahead
--   short      this call closed it (the caller lets go of the holds and tells everyone)
--   waiting    too few hold, but a card that would make it enough is being asked right now: ask again in a moment
--   early      not yet time; also when enough hold already, up to twenty minutes before
--   null       nothing to decide
CREATE FUNCTION public.crew_day_decide_held(p_day_id uuid, p_review_hours integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  held integer;
  asking integer;
BEGIN
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.commitment <> 'conditional' OR day.confirmed_at IS NOT NULL
    OR day.decide_by IS NULL OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    RETURN NULL;
  END IF;
  IF now() < day.decide_by - interval '20 minutes' THEN
    RETURN 'early';
  END IF;
  -- Its homes too, always after the day: from here until the end none of them leaves, and none gets or loses a hold. A change that
  -- was under way is waited for and counted as it ended.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' ORDER BY id FOR UPDATE;
  SELECT count(*) INTO held
    FROM public."CrewDayBooking" b
    JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
    JOIN public."Payment" p ON p.id = i.payment_id
    WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND b.hold_state = 'placed'
      AND p.payment_status = 'authorized' AND p.amount_total >= b.price_cents
      AND b.hold_expires_at >= ((b.service_date + b.window_end) AT TIME ZONE day.timezone) + make_interval(hours => p_review_hours);
  IF held >= day.min_homes THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
    RETURN 'confirmed';
  END IF;
  IF now() < day.decide_by THEN
    RETURN 'early';
  END IF;
  SELECT count(*) INTO asking FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status = 'booked' AND hold_state IS DISTINCT FROM 'placed' AND hold_claimed_at > now() - interval '15 minutes';
  IF held + asking >= day.min_homes AND now() < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met', cancelled_at = now(), updated_at = now()
    WHERE id = day.id;
  RETURN 'short';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_decide_held(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_decide_held(uuid, integer) TO service_role;

COMMIT;
