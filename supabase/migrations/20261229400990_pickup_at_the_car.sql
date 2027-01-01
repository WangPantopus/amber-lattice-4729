-- Pickup at the car (V2.1 M16): when the customer says they are there, and what the shop should look for. No existing function is replaced or altered.
--
--   * One column: { "at": time, "word": "Blue Subaru, by the door" }. Nobody's position is asked for or kept.
--   * It is there only while the order is open. A trigger empties it whatever closes the order (the handover, a cancellation, the sweeper that
--     closes what nobody closed), so that no way of closing one can forget it.
--   * That an order goes out to a car is its `fulfillment_mode`, 'curbside', which the table and place_business_order have known from the start.
--
-- Backwards compatible: yes. One nullable column, a check, one new trigger function and its trigger. No existing function, row or answer changes, and a
-- backend that doesn't know the column never writes it. The table stays closed to anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS car_arrival jsonb;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_car_arrival;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_car_arrival CHECK (car_arrival IS NULL
  OR (fulfillment_mode = 'curbside' AND jsonb_typeof(car_arrival) = 'object' AND char_length(coalesce(car_arrival->>'word', '')) <= 60)) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_car_arrival;
COMMENT ON COLUMN public."BusinessOrder".car_arrival IS
  'The customer is at the car: when they said so, and what to look for. For whoever may handle the shop''s orders; emptied once the order is closed.';

CREATE OR REPLACE FUNCTION public.clear_car_arrival()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.car_arrival := NULL;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.clear_car_arrival() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS business_order_clear_car_arrival ON public."BusinessOrder";
CREATE TRIGGER business_order_clear_car_arrival BEFORE INSERT OR UPDATE ON public."BusinessOrder" FOR EACH ROW
  WHEN (NEW.car_arrival IS NOT NULL AND NEW.status IN ('completed', 'declined', 'cancelled', 'expired', 'no_show'))
  EXECUTE FUNCTION public.clear_car_arrival();

COMMIT;
