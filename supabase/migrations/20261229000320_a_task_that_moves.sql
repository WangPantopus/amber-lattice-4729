-- Backwards compatible: yes. One trigger function and its trigger, replaced in place: beside what it counted before, a task that has a list of what it
-- includes counts it as a change when it moves to another address. No column and no row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As before, and the place: who agreed to a job three miles away didn't agree to one thirty-seven miles away. Half a mile, so that a corrected pin or
-- house number isn't another task. Everything that asks for this version asks again by itself: bids, discussions, settled terms and a reservation.
CREATE OR REPLACE FUNCTION public.count_gig_scope_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF OLD.status = 'open' AND (OLD.requirements IS NOT NULL OR NEW.requirements IS NOT NULL) AND (
   NEW.requirements IS DISTINCT FROM OLD.requirements OR NEW.category IS DISTINCT FROM OLD.category
   OR NEW.estimated_duration IS DISTINCT FROM OLD.estimated_duration OR NEW.schedule_type IS DISTINCT FROM OLD.schedule_type
   OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.time_window_start IS DISTINCT FROM OLD.time_window_start
   OR NEW.time_window_end IS DISTINCT FROM OLD.time_window_end
   OR coalesce(ST_Distance(coalesce(NEW.exact_location, NEW.approx_location), coalesce(OLD.exact_location, OLD.approx_location)) > 800, false)) AND NEW.status = 'open' THEN
  -- Someone is paying for a bid on it as it was. Taking a bid locks this row first, so the two can't cross.
  IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = OLD.id AND status = 'pending_payment') THEN
   RAISE EXCEPTION 'GIG_SCOPE_CHECKOUT' USING ERRCODE = '23514';
  END IF;
  NEW.scope_version := OLD.scope_version + 1;
 ELSE
  NEW.scope_version := OLD.scope_version;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER count_gig_scope_version BEFORE UPDATE OF requirements, scope_version, category, estimated_duration, schedule_type, scheduled_start, time_window_start, time_window_end, exact_location, approx_location ON public."Gig"
 FOR EACH ROW EXECUTE FUNCTION public.count_gig_scope_version();
COMMIT;
