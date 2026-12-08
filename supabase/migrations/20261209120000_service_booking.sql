-- Backwards compatible: yes. Added columns with defaults that mean what happens today, two checks every existing row
-- passes, small indexes, and one trigger that only refuses what the booking page already refuses. Deployed backends
-- never read or write the columns. Deploy before the backend that does.
--
-- Services and booking (Wave C). All of it is behind the launch-cut key public_scheduling.
--
-- "EventType" (what can be booked):
--   catalog_item_id      the business's service this books. One service has at most one event type switched on.
--   availability_source  where a business's open times come from: its opening hours (business_hours), its people's own
--                        schedules (staff_schedules), or both (hybrid: the hours, narrowed by a person's own schedule
--                        when they have set one; the only one of the two that exists, when one is missing).
--   location_id          which of its locations' hours and time zone. Null: the main one.
--   pay_when             booking: its price is charged when it is booked, as today. visit: nothing is charged online.
--
-- "Booking":
--   balance_invoice_id   the invoice for what is left to pay after a deposit.
--
-- A class sells many seats at one time, so its bookings are left out of Booking_no_overlap. Two people booking the same
-- staff member at the same instant, one a class and one not (or two classes that overlap), could both get in. The trigger
-- closes that for a business's bookings; seats at the same class and time still share it.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public."EventType"
  ADD COLUMN IF NOT EXISTS catalog_item_id uuid REFERENCES public."BusinessCatalogItem"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS availability_source text NOT NULL DEFAULT 'hybrid',
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public."BusinessLocation"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pay_when text NOT NULL DEFAULT 'booking';

ALTER TABLE public."EventType" DROP CONSTRAINT IF EXISTS event_type_service_fields;
ALTER TABLE public."EventType" ADD CONSTRAINT event_type_service_fields CHECK (
  availability_source IN ('hybrid', 'business_hours', 'staff_schedules')
  AND pay_when IN ('booking', 'visit')
  AND (owner_type = 'business' OR (catalog_item_id IS NULL AND location_id IS NULL AND pay_when = 'booking'))
);

CREATE UNIQUE INDEX IF NOT EXISTS event_type_catalog_item_active_uidx
  ON public."EventType" (catalog_item_id) WHERE catalog_item_id IS NOT NULL AND is_active;
CREATE INDEX IF NOT EXISTS event_type_catalog_item_idx
  ON public."EventType" (catalog_item_id) WHERE catalog_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_type_location_idx
  ON public."EventType" (location_id) WHERE location_id IS NOT NULL;

ALTER TABLE public."Booking"
  ADD COLUMN IF NOT EXISTS balance_invoice_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS booking_balance_invoice_uidx
  ON public."Booking" (balance_invoice_id) WHERE balance_invoice_id IS NOT NULL;

COMMENT ON COLUMN public."EventType".catalog_item_id IS 'Wave C: the business''s service this books. At most one switched on per service.';
COMMENT ON COLUMN public."EventType".availability_source IS 'Wave C: hybrid | business_hours | staff_schedules. Only a business''s is read.';
COMMENT ON COLUMN public."EventType".location_id IS 'Wave C: the business location whose hours and time zone apply; null, the main one.';
COMMENT ON COLUMN public."EventType".pay_when IS 'Wave C: booking (the price is charged when it is booked) | visit (nothing is charged online).';
COMMENT ON COLUMN public."Booking".balance_invoice_id IS 'Wave C: the invoice for what is left to pay.';

CREATE OR REPLACE FUNCTION public.booking_guard_class_time() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.owner_type <> 'business' OR NEW.host_user_id IS NULL OR NEW.status NOT IN ('pending', 'confirmed') THEN
    RETURN NEW;
  END IF;
  -- One at a time for this person: whoever waits here reads what the one before saved.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('booking-host:' || NEW.host_user_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public."Booking" b
    WHERE b.host_user_id = NEW.host_user_id
      AND b.id <> NEW.id
      AND b.status IN ('pending', 'confirmed')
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

-- Named to run after booking_guard_range_trg, which works out guard_start and guard_end.
DROP TRIGGER IF EXISTS booking_guard_time_trg ON public."Booking";
CREATE TRIGGER booking_guard_time_trg
  BEFORE INSERT OR UPDATE OF start_at, end_at, status, host_user_id, enforce_exclusive ON public."Booking"
  FOR EACH ROW EXECUTE FUNCTION public.booking_guard_class_time();

COMMIT;
