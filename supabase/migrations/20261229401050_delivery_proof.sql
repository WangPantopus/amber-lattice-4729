-- Proof that a delivery was left at the door (M18; the founder, December 30, 2026): a photo, when it was taken, and where.
--
--  * "BusinessOrder".delivery_proof: { path, request, trip, at, taken_at, source, near, shared, place }. `path` is the photo in the private bucket, without any data of
--    its own. `at` is when the server got it. `place` is sealed for this one order, as its address is: it is the customer's own door. `near`
--    says only whether it was taken at the address, or how far off.
--  * "Left at the door" is not said without one, from this very trip: a photo from a trip that failed proves nothing for the next. Handed over to somebody, or collected at the shop, needs none.
--  * It goes with the address: the moment that is cleared, by time or by hand, the place goes in the same step, and the photo with the
--    next round of the hourly worker (deliveryProof.sweep). An open return or dispute keeps both.
--  * Once it is delivered the proof is fixed: nobody puts another photo in its place.
--
-- Backwards compatible: yes. One new column, empty for every order there is, and order_delivery_guard of 20261229401000 with one more line. It
-- fires only on orders with fulfillment_terms, which no deployed code can place.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS delivery_proof jsonb;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_delivery_proof;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_delivery_proof CHECK (delivery_proof IS NULL
  OR (fulfillment_mode = 'local_delivery' AND jsonb_typeof(delivery_proof) = 'object' AND (delivery_proof->>'at') IS NOT NULL AND (delivery_proof->>'trip') IS NOT NULL
      AND coalesce(delivery_proof->>'path', '') ~ '^(orders/[0-9a-f-]{36}/door-[0-9a-f-]{36}[.](jpg|png))?$'
      AND (delivery_proof->>'place' IS NULL OR delivery_proof->>'place' ~ '^v1:'))) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_delivery_proof;
-- What the worker looks for: a photo whose address is gone.
CREATE INDEX IF NOT EXISTS business_order_proof_to_clear ON public."BusinessOrder" (address_cleared_at) WHERE delivery_proof->>'path' IS NOT NULL AND address_cleared_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.order_delivery_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.delivery->>'state' IS DISTINCT FROM 'done' THEN
    RAISE EXCEPTION 'order_delivery: only its own step says that this order was delivered' USING ERRCODE = 'PT409'; END IF;
  IF NEW.delivery->>'how' = 'at_door' AND (NEW.delivery_proof->>'path' IS NULL OR NEW.delivery_proof->>'trip' IS DISTINCT FROM NEW.delivery->>'trips') THEN
    RAISE EXCEPTION 'order_delivery: left at the door needs a photo of this trip' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.order_proof_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- The address is gone: so is the place, at once. The photo's path stays until the worker has deleted the photo itself.
  IF NEW.address_cleared_at IS NOT NULL THEN
    NEW.delivery_proof := NEW.delivery_proof - 'place';
    IF OLD.delivery_proof IS NULL THEN RAISE EXCEPTION 'order_proof: this order takes no photo any more' USING ERRCODE = 'PT409'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.delivery_proof IS DISTINCT FROM OLD.delivery_proof AND (OLD.status NOT IN ('accepted', 'preparing', 'ready') OR OLD.delivery->>'state' IS DISTINCT FROM 'out') THEN
    RAISE EXCEPTION 'order_proof: a photo belongs to an order that is on its way' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS order_proof_guard ON public."BusinessOrder";
-- Named to run after order_address_guard, which sets address_cleared_at.
CREATE TRIGGER order_proof_guard BEFORE UPDATE ON public."BusinessOrder" FOR EACH ROW
  WHEN (NEW.delivery_proof IS NOT NULL) EXECUTE FUNCTION public.order_proof_guard();

REVOKE ALL ON FUNCTION public.order_delivery_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_proof_guard() FROM PUBLIC, anon, authenticated;

COMMIT;
