-- Backwards compatible: yes. One function is replaced and its trigger also hears of `crew_day_id`. No table, no column and no row is touched, and nothing
-- changes for a day without a team. Way back: run the function and the trigger of 20261231101900 again.
-- DRAFT, without a number. It belongs behind 20261231101900 (teams) and 20261231130000 (the guarded move).
--
-- A home that stands outside its day's own hours keeps that day's team, people and equipment busy at its own time. When it moves to another open day,
-- only the day it came to was looked at, so the day it left went on holding them until something else changed there. Now that day is looked at too.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.crew_day_visit_team_held()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  day public."CrewDay"%rowtype;
  came boolean := TG_OP = 'UPDATE' AND OLD.crew_day_id IS DISTINCT FROM NEW.crew_day_id;
  now_apart boolean;
  was_apart boolean := false;
BEGIN
  IF came THEN
    SELECT * INTO day FROM public."CrewDay" WHERE id = OLD.crew_day_id;
    IF day.team_id IS NOT NULL AND OLD.status IN ('booked', 'on_the_way')
      AND NOT (OLD.service_date = day.service_date AND OLD.window_start >= day.window_start AND OLD.window_end <= day.window_end) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('booking-selection:' || day.business_user_id, 0));
      -- The visit isn't there any more, so what it held goes, and nothing new comes.
      PERFORM public.crew_day_hold_resources(day.id, NULL);
    END IF;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id;
  IF day.team_id IS NULL THEN
    RETURN NULL;
  END IF;
  now_apart := NEW.status IN ('booked', 'on_the_way') AND NOT (NEW.service_date = day.service_date AND NEW.window_start >= day.window_start AND NEW.window_end <= day.window_end);
  -- Where it stood before says something about this day only if it was on this day.
  IF TG_OP = 'UPDATE' AND NOT came THEN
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
CREATE OR REPLACE TRIGGER crew_day_visit_zz_team_held
  AFTER INSERT OR UPDATE OF status, crew_day_id, service_date, window_start, window_end ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_visit_team_held();

COMMIT;
