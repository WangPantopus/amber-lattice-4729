-- A photo of the packed order and the number of its seal (M18; the founder, December 30, 2026): each shop turns it on for itself, off by default.
--
--  * "BusinessOrder".delivery_seal: { number, path, request, past, at, by, left_out, trip, said }. `path` is the photo of the packed order, in the
--    private bucket of the door photo (20261229401050) and deleted the same way. `left_out`: how many times something had been left out of the
--    order when it was sealed: after another one, the photo doesn't show what is in it any more, and it has to be sealed again. `trip`: the trip it
--    left with. `said`: what whoever brought it said of the seal at the door, unbroken or broken; broken is no failure.
--  * With "BusinessProfile".commerce_settings.delivery.seal on, an order doesn't leave without one that stands. One that left with a seal isn't
--    said to be handed over or left at the door before somebody said how the seal was. Collected at the shop needs neither.
--  * It goes with the address, all of it: the photo is due to be deleted, and number, person, time and what was said are gone at once. An open
--    return or dispute keeps both.
--  * delivery_report_counts: how many deliveries somebody brought, or somebody got, at one shop in a year, and with how many something was
--    reported missing within the day after it was delivered. For whoever may see that shop's money at that moment, from ten deliveries on. No table keeps it.
--
-- Backwards compatible: yes. One new column, empty for every order there is, a trigger that does nothing without it or the setting, and
-- note_delivery_photo, which answers as before for a photo at the door.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS delivery_seal jsonb;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_delivery_seal;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_delivery_seal CHECK (delivery_seal IS NULL
  OR (fulfillment_mode = 'local_delivery' AND jsonb_typeof(delivery_seal) = 'object' AND (delivery_seal->>'at') IS NOT NULL AND (delivery_seal->>'left_out') IS NOT NULL
      AND coalesce(delivery_seal->>'number', '') ~ '^[A-Z0-9-]{1,20}$'
      AND coalesce(delivery_seal->>'path', '') ~ '^(packed/[0-9a-f-]{36}[.](jpg|png))?$'
      AND coalesce(delivery_seal->>'said', 'unbroken') IN ('unbroken', 'broken'))) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_delivery_seal;

CREATE OR REPLACE FUNCTION public.order_seal_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_stands boolean;
BEGIN
  -- The address is gone: the photo is due to be deleted, the rest goes at once, and nothing new is kept.
  IF NEW.address_cleared_at IS NOT NULL AND NEW.delivery_seal IS NOT NULL THEN
    IF OLD.delivery_seal IS NULL THEN RAISE EXCEPTION 'order_seal: this order takes no photo any more' USING ERRCODE = 'PT409'; END IF;
    IF NEW.delivery_seal ? 'path' THEN
      NEW.delivery_photos_due := coalesce(NEW.delivery_photos_due, '{}'::jsonb) || jsonb_build_object(NEW.delivery_seal->>'path', to_jsonb('epoch'::timestamptz)); END IF;
    NEW.delivery_seal := NULL;
  END IF;
  -- It leaves: with the seal that stands, and what was said of it on an earlier trip is over.
  IF NEW.delivery->>'state' = 'out' AND OLD.delivery->>'state' IS DISTINCT FROM 'out' THEN
    v_stands := coalesce(NEW.delivery_seal ? 'path' AND (NEW.delivery_seal->>'left_out')::integer = jsonb_array_length(coalesce(NEW.delivery->'left_out', '[]'::jsonb)), false);
    IF NOT v_stands AND EXISTS (SELECT 1 FROM "BusinessProfile" p WHERE p.business_user_id = NEW.business_user_id AND p.commerce_settings->'delivery'->'seal' = 'true'::jsonb) THEN
      RAISE EXCEPTION 'order_seal: this shop seals every delivery before it leaves' USING ERRCODE = 'PT409'; END IF;
    NEW.delivery_seal := (NEW.delivery_seal - 'trip' - 'said') || CASE WHEN v_stands THEN jsonb_build_object('trip', NEW.delivery->'trips') ELSE '{}'::jsonb END;
    RETURN NEW;
  END IF;
  IF NEW.delivery_seal IS DISTINCT FROM OLD.delivery_seal AND NEW.address_cleared_at IS NULL
    AND (OLD.status NOT IN ('accepted', 'preparing', 'ready')
      -- On its way only what is said of the seal can change; before that, nothing is said of it.
      OR CASE WHEN OLD.delivery->>'state' = 'out' THEN (NEW.delivery_seal - 'said') IS DISTINCT FROM (OLD.delivery_seal - 'said') ELSE coalesce(NEW.delivery_seal ? 'said', false) END) THEN
    RAISE EXCEPTION 'order_seal: an order is sealed at the shop, before it leaves' USING ERRCODE = 'PT409'; END IF;
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.delivery->>'how' IN ('handed', 'at_door')
    AND NEW.delivery_seal->>'trip' = NEW.delivery->>'trips' AND NEW.delivery_seal->>'said' IS NULL THEN
    RAISE EXCEPTION 'order_seal: say how the seal was first' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS order_seal_guard ON public."BusinessOrder";
-- Named to run after order_address_guard, which sets address_cleared_at, and order_proof_guard, which adds to delivery_photos_due.
CREATE TRIGGER order_seal_guard BEFORE UPDATE ON public."BusinessOrder" FOR EACH ROW
  WHEN (NEW.delivery_seal IS NOT NULL OR OLD.delivery_seal IS NOT NULL OR (NEW.delivery->>'state' = 'out' AND OLD.delivery->>'state' IS DISTINCT FROM 'out'))
  EXECUTE FUNCTION public.order_seal_guard();

-- Writes down a photo that is about to be stored: one at the door while the order is on its way, one of the packed order while it isn't.
CREATE OR REPLACE FUNCTION public.note_delivery_photo(p_order_id uuid, p_path text)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  UPDATE "BusinessOrder" SET delivery_photos_due = coalesce(delivery_photos_due, '{}'::jsonb) || jsonb_build_object(p_path, to_jsonb(clock_timestamp()))
   WHERE id = p_order_id AND status IN ('accepted', 'preparing', 'ready') AND address_cleared_at IS NULL
     AND CASE WHEN p_path LIKE 'packed/%' THEN fulfillment_mode = 'local_delivery' AND fulfillment_terms IS NOT NULL AND delivery->>'state' IS DISTINCT FROM 'out'
              ELSE delivery->>'state' = 'out' END
  RETURNING true;
$function$;

-- Makes a stored photo and a number the seal of this order, under its lock. The photo before it is due to be deleted, so whoever seals it anew
-- says which seal they saw (`over`, its time): a screen that didn't know of it would replace the photo of the open order with one of a closed bag.
CREATE OR REPLACE FUNCTION public.keep_delivery_seal(p_order_id uuid, p_seen integer, p_seal jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder"; v_now jsonb; v_past jsonb;
BEGIN
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  v_now := o.delivery_seal;
  -- This request sealed it already, or did so before it was sealed again: the newer one stays.
  IF v_now->>'request' = p_seal->>'request' OR coalesce(v_now->'past', '[]'::jsonb) ? (p_seal->>'request') THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.fulfillment_mode <> 'local_delivery' OR o.fulfillment_terms IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_A_DELIVERY'); END IF;
  -- Something left out in the meantime isn't on this photo.
  IF o.status NOT IN ('accepted', 'preparing', 'ready') OR o.delivery->>'state' = 'out' OR o.delivery->>'called_off_at' IS NOT NULL
    OR o.address_cleared_at IS NOT NULL OR p_seen IS DISTINCT FROM coalesce((o.delivery->>'rev')::integer, 0)
    OR (p_seal->>'left_out')::integer IS DISTINCT FROM jsonb_array_length(coalesce(o.delivery->'left_out', '[]'::jsonb)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DELIVERY_MOVED_ON'); END IF;
  IF v_now IS NOT NULL AND p_seal->>'over' IS DISTINCT FROM v_now->>'at' THEN RETURN jsonb_build_object('ok', false, 'error', 'SEALED_ALREADY'); END IF;
  v_past := CASE WHEN v_now ? 'request' THEN coalesce(v_now->'past', '[]'::jsonb) || jsonb_build_array(v_now->>'request') ELSE '[]'::jsonb END;
  IF jsonb_array_length(v_past) > 30 THEN RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY_PHOTOS'); END IF;
  UPDATE "BusinessOrder" SET delivery_seal = (p_seal - 'said' - 'trip' - 'over') || jsonb_build_object('past', v_past),
    delivery_photos_due = nullif((coalesce(o.delivery_photos_due, '{}'::jsonb) - (p_seal->>'path'))
      || CASE WHEN v_now ? 'path' THEN jsonb_build_object(v_now->>'path', to_jsonb('epoch'::timestamptz)) ELSE '{}'::jsonb END, '{}'::jsonb)
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

-- What whoever brings it says of the seal at the door. It can be put right until the order is said to be delivered.
CREATE OR REPLACE FUNCTION public.say_delivery_seal(p_order_id uuid, p_seen integer, p_said text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  IF p_said IS NULL OR p_said NOT IN ('unbroken', 'broken') THEN RAISE EXCEPTION 'say_delivery_seal: unbroken or broken'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') OR o.delivery->>'state' IS DISTINCT FROM 'out' OR o.delivery->>'called_off_at' IS NOT NULL OR o.address_cleared_at IS NOT NULL
    OR p_seen IS DISTINCT FROM (o.delivery->>'rev')::integer OR o.delivery_seal->>'trip' IS DISTINCT FROM o.delivery->>'trips' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'DELIVERY_MOVED_ON', 'order', to_jsonb(o)); END IF;
  UPDATE "BusinessOrder" SET delivery_seal = o.delivery_seal || jsonb_build_object('said', p_said) WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(o));
END $function$;

-- { by: { deliveries, reported } | null, customer: { deliveries, reported } | null } for this one shop and the last year. Null under ten
-- deliveries. All of it null for somebody who may not manage this shop's money at this moment.
CREATE OR REPLACE FUNCTION public.delivery_report_counts(p_business_user_id uuid, p_actor uuid, p_by uuid, p_customer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_by jsonb; v_customer jsonb;
BEGIN
  IF p_actor IS NULL OR NOT business_has_permission(p_business_user_id, 'finance.manage', p_actor) THEN RETURN NULL; END IF;
  WITH brought AS (
    SELECT o.id, o.delivery->>'by' = p_by::text AS mine, o.customer_user_id = p_customer AS theirs, o.customer_user_id, o.completed_at FROM "BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id AND o.status = 'completed' AND o.completed_at > now() - interval '1 year'
       AND o.fulfillment_mode = 'local_delivery' AND o.delivery->>'how' IN ('handed', 'at_door') AND (o.delivery->>'by' = p_by::text OR o.customer_user_id = p_customer)
  ), reported AS (
    -- Each delivery once, however often it was written about. One that was taken back isn't counted.
    SELECT DISTINCT b.id FROM brought b JOIN "AgentRequest" a ON a.kind = 'refund_ask' AND a.subject->>'id' = p_business_user_id::text AND a.outcome->>'order_id' = b.id::text AND a.user_id = b.customer_user_id
     WHERE (a.outcome->>'reason' = 'missing' AND a.outcome->>'state' <> 'taken_back' AND (a.outcome->>'asked_at')::timestamptz BETWEEN b.completed_at AND b.completed_at + interval '24 hours')
        OR (a.outcome->'told'->>'reason' = 'missing' AND (a.outcome->'told'->>'at')::timestamptz BETWEEN b.completed_at AND b.completed_at + interval '24 hours')
  )
  SELECT CASE WHEN count(*) FILTER (WHERE mine) >= 10 THEN jsonb_build_object('deliveries', count(*) FILTER (WHERE mine), 'reported', count(r.id) FILTER (WHERE mine)) END,
         CASE WHEN count(*) FILTER (WHERE theirs) >= 10 THEN jsonb_build_object('deliveries', count(*) FILTER (WHERE theirs), 'reported', count(r.id) FILTER (WHERE theirs)) END
    INTO v_by, v_customer FROM brought b LEFT JOIN reported r ON r.id = b.id;
  RETURN jsonb_build_object('by', v_by, 'customer', v_customer);
END $function$;

REVOKE ALL ON FUNCTION public.order_seal_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.note_delivery_photo(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_delivery_photo(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.keep_delivery_seal(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_delivery_seal(uuid, integer, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.say_delivery_seal(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.say_delivery_seal(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.delivery_report_counts(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delivery_report_counts(uuid, uuid, uuid, uuid) TO service_role;

COMMIT;
