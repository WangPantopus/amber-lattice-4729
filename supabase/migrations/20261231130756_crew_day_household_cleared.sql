-- A Crew Day visit whose household deleted its account: the visit, its date and its amount stay, and nothing that the person gave stays on it.
--
--  * household_cleared_at says when that was done. NULL for every visit there is.
--  * A visit in any state but the first few has to have an address, a point and a service (crew_day_booking_homed). One that was cleared has
--    no address any more, so the new check, crew_day_booking_homed_or_cleared, accepts it as well. Everything else is as strict as before.
--  * Whoever needs a place reads "no place" there, never zero: latitude and longitude are NULL.
--
-- Two short transactions, so that visits can be read and written while the rows are looked through: the first adds the column and the check
-- without looking at the rows, the second looks at them and only then drops the old check. Until then both stand. Safe to run again.
--
-- Backwards compatible: yes. One new column, empty for every visit, and a check that accepts all that the old one accepted.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."CrewDayBooking" ADD COLUMN IF NOT EXISTS household_cleared_at timestamptz;
ALTER TABLE public."CrewDayBooking" DROP CONSTRAINT IF EXISTS crew_day_booking_homed_or_cleared;
ALTER TABLE public."CrewDayBooking" ADD CONSTRAINT crew_day_booking_homed_or_cleared CHECK (
  status IN ('unverified', 'question', 'cancelled', 'declined')
  OR household_cleared_at IS NOT NULL
  OR (address_line IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL AND option_id IS NOT NULL)
) NOT VALID;
COMMENT ON COLUMN public."CrewDayBooking".household_cleared_at IS 'When the household deleted its account and all that it had given was taken off this visit. Its address and point are NULL then: no place, never zero.';
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."CrewDayBooking" VALIDATE CONSTRAINT crew_day_booking_homed_or_cleared;
ALTER TABLE public."CrewDayBooking" DROP CONSTRAINT IF EXISTS crew_day_booking_homed;
COMMIT;
