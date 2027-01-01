-- Backwards compatible: yes. One function replaced in place and one small index added; no column, table or row changes.
-- Deployed backends read and write nothing new. A booking that is refused here is answered as a taken time already is
-- (error 23P01, the same as Booking_no_overlap).
--
-- Services and booking (Wave C), behind the launch-cut key public_scheduling.
--
-- 1. booking_guard_class_time (20261209120000) holds a staff member's time between a business's class, whose seats are
--    left out of Booking_no_overlap, and their other bookings. It only looked when the booking being saved was a
--    business's. The same person's own booking page, or their home's, could still be booked over a class they teach:
--    that booking skipped the check, and the class's seats are not in Booking_no_overlap. Now a person's or a home's
--    booking is checked too, against the business bookings that person hosts, and waits its turn behind the same lock.
--    Bookings of a person or a home among themselves are compared exactly as before (by Booking_no_overlap alone).
--
-- 2. "Booking" is read by the email a guest booked with (their own list of bookings, and forgetting their address when
--    their account is deleted). The only index on it is on lower(invitee_email), which a plain comparison can't use.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.booking_guard_class_time() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.host_user_id IS NULL OR NEW.status NOT IN ('pending', 'confirmed') THEN
    RETURN NEW;
  END IF;
  -- One at a time for this person: whoever waits here reads what the one before saved.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('booking-host:' || NEW.host_user_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public."Booking" b
    WHERE b.host_user_id = NEW.host_user_id
      AND b.id <> NEW.id
      AND b.status IN ('pending', 'confirmed')
      AND (NEW.owner_type = 'business' OR b.owner_type = 'business') -- a person's and a home's own stay as they were
      AND NOT (b.enforce_exclusive AND NEW.enforce_exclusive) -- Booking_no_overlap has those
      AND NOT (NOT b.enforce_exclusive AND NOT NEW.enforce_exclusive
        AND b.event_type_id = NEW.event_type_id AND b.start_at = NEW.start_at) -- seats at one class
      AND b.guard_start < NEW.guard_end AND b.guard_end > NEW.guard_start
  ) THEN
    RAISE EXCEPTION 'Booking_no_overlap: this person is booked then' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.booking_guard_class_time() FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS booking_guest_email_start_idx
  ON public."Booking" (invitee_email, start_at) WHERE invitee_email IS NOT NULL;

COMMIT;
