-- Backwards compatible: yes. One new function and nothing else: no table, column, index, trigger or row changes. An older backend
-- never calls it. Deploy the function before the backend that uses it (backend/services/crewDay/sure.js).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A crew goes ahead before its minimum ("go anyway"). It may always do that with fewer homes than the minimum, but it says so for the homes it
-- was shown: one whose card was refused is off the route and may never come back. So the homes are counted here, in the step that confirms.
-- `p_homes`: how many the crew's page said are sure; null from an app that doesn't say it, which then can't confirm while a card is refused.
-- Answers
--   confirmed  this call decided that it goes ahead
--   already    it had been decided before, or by somebody else a moment ago
--   fewer      fewer homes are sure than the crew was told, or none is: nothing was written
--   closed     no day that can be confirmed now
--
-- Locks as in crew_day_decide_held: the day, then its homes by id. A home that is being changed right now, for example because its card is just
-- being refused, isn't waited for: the call ends with 55P03 and nothing is written, and the caller asks again.
CREATE OR REPLACE FUNCTION public.crew_day_confirm_early(p_day_id uuid, p_homes integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  sure integer;
  refused integer;
BEGIN
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' THEN
    RETURN 'closed';
  END IF;
  IF day.confirmed_at IS NOT NULL THEN
    RETURN 'already';
  END IF;
  -- The day lock may have taken us past the deadline. now() still reports the transaction start.
  IF day.status <> 'open' OR day.decide_by IS NULL OR day.decide_by <= clock_timestamp() THEN
    RETURN 'closed';
  END IF;
  -- NO KEY: a new row that only points at the visit, such as the invoice of a card being asked, is no change of it.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')
    ORDER BY id FOR NO KEY UPDATE NOWAIT;
  -- The same as rules.sure in the backend.
  SELECT count(*) FILTER (WHERE NOT off), count(*) FILTER (WHERE off) INTO sure, refused FROM (
    SELECT status IN ('booked', 'on_the_way') AND hold_state IS NOT DISTINCT FROM 'failed' AS off FROM public."CrewDayBooking"
      WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')) homes;
  IF sure = 0 OR sure < p_homes OR (p_homes IS NULL AND refused > 0) THEN
    RETURN 'fewer';
  END IF;
  -- Check again after locking and counting the homes. Record the same instant we checked.
  WITH decision AS (SELECT clock_timestamp() AS decided_at)
  UPDATE public."CrewDay" SET confirmed_at = decision.decided_at, confirmed_by = 'crew', updated_at = decision.decided_at
    FROM decision WHERE id = day.id AND decide_by > decision.decided_at;
  IF NOT FOUND THEN
    RETURN 'closed';
  END IF;
  RETURN 'confirmed';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_confirm_early(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_confirm_early(uuid, integer) TO service_role;

COMMIT;
