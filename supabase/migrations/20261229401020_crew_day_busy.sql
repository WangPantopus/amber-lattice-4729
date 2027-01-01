-- Crew Day: the crew's open days as busy time, asked inside a booking's own transaction (docs/product/crew-day/README.md).
-- Backwards compatible: yes. One new function that nothing calls yet and two triggers that only wait for a lock. No table and no column, and
-- no day or visit is refused by them. Way back: DROP TRIGGER crew_day_time_taken ON public."CrewDay"; DROP TRIGGER crew_day_visit_time_taken
-- ON public."CrewDayBooking"; DROP FUNCTION public.crew_day_time_taken(), public.crew_day_visit_time_taken(),
-- public.crew_day_busy(uuid, timestamptz, timestamptz, uuid).
--
-- How the two sides meet: a booking takes the common lock of its business, asks crew_day_busy in a statement after that, and is refused when
-- the answer is yes. A day or a moved visit is written, then takes the same lock, and holds it until it is saved. So either the booking reads
-- the day, or the day was saved after the booking and its server finds the booking and gives up places (backend/services/crewDay/places.js).
--
-- The order of locks on this side: rows first, the common lock last. It can't be the other way round. PostgreSQL locks the row of an UPDATE
-- before any trigger for it runs, and crew_day_booking_admit() locks the day of a visit: a visit that held the common lock while it waited for
-- its day would stand against a day that waits for the common lock. So whoever holds the common lock must not wait for a row of "CrewDay"
-- or "CrewDayBooking" that it hasn't locked before. crew_day_busy only reads, and waits for none.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- Does a Crew Day take this time, for this person of the crew or, with null, for anybody of the business? The same rules as
-- crewDayBusyIntervals in backend/services/crewDay/busy.js: open and running days, and visits that aren't within their day's own hours.
-- A day without a named team takes everybody. It answers yes or no, never which day.
CREATE FUNCTION public.crew_day_busy(p_business_id uuid, p_from timestamptz, p_to timestamptz, p_user_id uuid DEFAULT NULL)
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
  RETURN EXISTS (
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

REVOKE ALL ON FUNCTION public.crew_day_busy(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_busy(uuid, timestamptz, timestamptz, uuid) TO service_role;
COMMENT ON FUNCTION public.crew_day_busy(uuid, timestamptz, timestamptz, uuid) IS
  'Whether an open Crew Day takes this time of a business or of one person. Take the common lock booking-selection first, and ask in a statement after it.';

-- A day that starts to take time, or takes other time or other people than before.
CREATE FUNCTION public.crew_day_time_taken()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.kind = 'offer' AND NEW.status IN ('open', 'in_progress') AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('open', 'in_progress')
    OR (OLD.business_user_id, OLD.service_date, OLD.window_start, OLD.window_end, OLD.timezone, OLD.assigned_user_ids)
      IS DISTINCT FROM (NEW.business_user_id, NEW.service_date, NEW.window_start, NEW.window_end, NEW.timezone, NEW.assigned_user_ids)) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('booking-selection:' || NEW.business_user_id, 0));
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_time_taken() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER crew_day_time_taken
  AFTER INSERT OR UPDATE OF status, kind, business_user_id, service_date, window_start, window_end, timezone, assigned_user_ids ON public."CrewDay"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_time_taken();

-- A visit that isn't within its day's own hours, and any that changes its time: its day may be moving away at the same moment. One that is
-- booked within its day's hours takes no time the day doesn't have already, and nothing waits.
CREATE FUNCTION public.crew_day_visit_time_taken()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  business uuid;
BEGIN
  IF NEW.status IN ('booked', 'on_the_way') AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('booked', 'on_the_way')
    OR (OLD.crew_day_id, OLD.service_date, OLD.window_start, OLD.window_end)
      IS DISTINCT FROM (NEW.crew_day_id, NEW.service_date, NEW.window_start, NEW.window_end)) THEN
    SELECT d.business_user_id INTO business FROM public."CrewDay" d
      WHERE d.id = NEW.crew_day_id AND (
        (TG_OP = 'UPDATE' AND (OLD.service_date, OLD.window_start, OLD.window_end) IS DISTINCT FROM (NEW.service_date, NEW.window_start, NEW.window_end))
        OR NOT (NEW.service_date = d.service_date AND NEW.window_start >= d.window_start AND NEW.window_end <= d.window_end));
    IF business IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('booking-selection:' || business, 0));
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_visit_time_taken() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER crew_day_visit_time_taken
  AFTER INSERT OR UPDATE OF status, crew_day_id, service_date, window_start, window_end ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_visit_time_taken();

COMMIT;
