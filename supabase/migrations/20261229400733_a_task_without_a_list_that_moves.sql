-- Backwards compatible: yes. One trigger function, replaced in place. A task that moves over 800 m now counts as changed also when it has no list
-- of what it includes, so a permission, an offer or a booking in progress for the old place ends. Everything else counts as it did, and picking a
-- helper by hand for a task without a list doesn't ask for this version. No column and no row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.count_gig_scope_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF OLD.status = 'open' AND NEW.status = 'open' AND (
   coalesce(ST_Distance(coalesce(NEW.exact_location, NEW.approx_location), coalesce(OLD.exact_location, OLD.approx_location)) > 800, false)
   OR (OLD.requirements IS NOT NULL OR NEW.requirements IS NOT NULL) AND (
   NEW.requirements IS DISTINCT FROM OLD.requirements OR NEW.category IS DISTINCT FROM OLD.category
   OR NEW.estimated_duration IS DISTINCT FROM OLD.estimated_duration OR NEW.schedule_type IS DISTINCT FROM OLD.schedule_type
   OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.time_window_start IS DISTINCT FROM OLD.time_window_start
   OR NEW.time_window_end IS DISTINCT FROM OLD.time_window_end)) THEN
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
COMMIT;
