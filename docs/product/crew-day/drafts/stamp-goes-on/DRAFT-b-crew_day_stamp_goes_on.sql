-- Backwards compatible: yes. Every server writes and reads as it did; only a stamp that would stand still or go back goes on by a microsecond.
-- DRAFT, without a number: S0 gives it.
-- Who changes a visit or a day asks that its `updated_at` is still the one it read. The servers write that stamp by their own clocks, to the
-- millisecond, so two writes could leave the same one, or a later write an earlier one, and a late write went through although somebody else
-- was there. From here on a write that sets the stamp always leaves a later one than it found: its own where that is later, otherwise the
-- old one and a microsecond. Of all who read the same one, only one gets through.
-- Only for a write that names `updated_at`: one that doesn't (a chat was read, a code was tried, a quiet claim on a card) leaves the stamp alone on
-- purpose, so that whoever read the visit before may still write.
-- No table, no column, no index, and no row is written.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.crew_day_stamp_goes_on()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := OLD.updated_at + interval '1 microsecond';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_stamp_goes_on() FROM PUBLIC, anon, authenticated;

-- By name after the other triggers of these tables, so that it has the last word.
CREATE TRIGGER crew_day_stamp_goes_on BEFORE UPDATE OF updated_at ON public."CrewDayBooking"
  FOR EACH ROW WHEN (NEW.updated_at <= OLD.updated_at) EXECUTE FUNCTION public.crew_day_stamp_goes_on();
CREATE TRIGGER crew_day_stamp_goes_on BEFORE UPDATE OF updated_at ON public."CrewDay"
  FOR EACH ROW WHEN (NEW.updated_at <= OLD.updated_at) EXECUTE FUNCTION public.crew_day_stamp_goes_on();

COMMIT;
