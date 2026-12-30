-- Proof that a delivery was left at the door (M18; the founder, December 30, 2026): a photo, when it was taken, and where.
--
--  * "BusinessOrder".delivery_proof: { path, request, past, trip, at, taken_at, source, near, shared, place }. `path` is the photo in the private
--    bucket: a random name that says nothing, and the photo has no data of its own. `at` is when the server got it. `place` is sealed for
--    this one order, as its address is: it is the customer's own door. `near` says only whether it was taken at the address, or how far off.
--  * "Left at the door" is not said without one, from this very trip: a photo from a trip that failed proves nothing for the next.
--  * "BusinessOrder".delivery_photos_due: { path: since when }, every photo that is to be deleted. A photo is written here before it is stored, and
--    leaves it only by becoming the proof or by being deleted. So one that lost a race, was replaced, or whose server went away in between is
--    never forgotten; the hourly worker (deliveryProof.sweep) tries until it is gone.
--  * It goes with the address: in the step that clears that, by time or by hand, the place goes and the photo is due. From then on nobody is
--    shown it, whether or not the store has deleted it yet. An open return or dispute keeps both.
--  * The same request again changes nothing, also when it comes late, after another photo took its place.
--
-- Backwards compatible: yes. Two new columns, empty for every order there is, and order_delivery_guard of 20261229401000 with one more line. It
-- fires only on orders with fulfillment_terms, which no deployed code can place.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS delivery_proof jsonb, ADD COLUMN IF NOT EXISTS delivery_photos_due jsonb;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_delivery_proof;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_delivery_proof CHECK (delivery_proof IS NULL
  OR (fulfillment_mode = 'local_delivery' AND jsonb_typeof(delivery_proof) = 'object' AND (delivery_proof->>'at') IS NOT NULL AND (delivery_proof->>'trip') IS NOT NULL
      AND coalesce(delivery_proof->>'path', '') ~ '^(door/[0-9a-f-]{36}[.](jpg|png))?$'
      AND (delivery_proof->>'place' IS NULL OR delivery_proof->>'place' ~ '^v1:'))) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_delivery_proof;
CREATE INDEX IF NOT EXISTS business_order_photos_due ON public."BusinessOrder" (id) WHERE delivery_photos_due IS NOT NULL;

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
  -- The address is gone: so is the place, at once, and the photo is due to be deleted.
  IF NEW.address_cleared_at IS NOT NULL THEN
    IF OLD.delivery_proof IS NULL THEN RAISE EXCEPTION 'order_proof: this order takes no photo any more' USING ERRCODE = 'PT409'; END IF;
    IF NEW.delivery_proof ? 'path' THEN
      NEW.delivery_photos_due := coalesce(NEW.delivery_photos_due, '{}'::jsonb) || jsonb_build_object(NEW.delivery_proof->>'path', to_jsonb('epoch'::timestamptz)); END IF;
    NEW.delivery_proof := NEW.delivery_proof - 'place' - 'path' - 'request' - 'past';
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

-- Writes down a photo that is about to be stored, for an order that is on its way.
CREATE OR REPLACE FUNCTION public.note_delivery_photo(p_order_id uuid, p_path text)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE "BusinessOrder" SET delivery_photos_due = coalesce(delivery_photos_due, '{}'::jsonb) || jsonb_build_object(p_path, to_jsonb(clock_timestamp()))
   WHERE id = p_order_id AND status IN ('accepted', 'preparing', 'ready') AND delivery->>'state' = 'out' AND address_cleared_at IS NULL
  RETURNING true;
$function$;

-- Makes a stored photo the proof of this trip, under the order's lock. The one before it is due to be deleted.
CREATE OR REPLACE FUNCTION public.keep_delivery_proof(p_order_id uuid, p_seen integer, p_proof jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder"; v_now jsonb; v_same boolean; v_past jsonb;
BEGIN
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  v_now := o.delivery_proof;
  v_same := coalesce(v_now->>'trip' = o.delivery->>'trips', false);
  -- This request kept its photo already, or did so before another photo was taken: the newer one stays.
  IF v_same AND (v_now->>'request' = p_proof->>'request' OR coalesce(v_now->'past', '[]'::jsonb) ? (p_proof->>'request')) THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') OR o.delivery->>'state' IS DISTINCT FROM 'out' OR o.delivery->>'called_off_at' IS NOT NULL
    OR o.address_cleared_at IS NOT NULL OR p_seen IS DISTINCT FROM (o.delivery->>'rev')::integer THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DELIVERY_MOVED_ON'); END IF;
  v_past := CASE WHEN v_same THEN coalesce(v_now->'past', '[]'::jsonb) || jsonb_build_array(v_now->>'request') ELSE '[]'::jsonb END;
  IF jsonb_array_length(v_past) > 30 THEN RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY_PHOTOS'); END IF;
  UPDATE "BusinessOrder" SET delivery_proof = p_proof || jsonb_build_object('trip', (o.delivery->>'trips')::integer, 'past', v_past),
    delivery_photos_due = nullif((coalesce(o.delivery_photos_due, '{}'::jsonb) - (p_proof->>'path'))
      || CASE WHEN v_now ? 'path' THEN jsonb_build_object(v_now->>'path', to_jsonb('epoch'::timestamptz)) ELSE '{}'::jsonb END, '{}'::jsonb)
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

-- The store has deleted it.
CREATE OR REPLACE FUNCTION public.delivery_photo_gone(p_order_id uuid, p_path text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE "BusinessOrder" SET delivery_photos_due = nullif(delivery_photos_due - p_path, '{}'::jsonb) WHERE id = p_order_id AND delivery_photos_due ? p_path;
$function$;

REVOKE ALL ON FUNCTION public.order_delivery_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_proof_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.note_delivery_photo(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_delivery_photo(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.keep_delivery_proof(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_delivery_proof(uuid, integer, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.delivery_photo_gone(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delivery_photo_gone(uuid, text) TO service_role;

COMMIT;
