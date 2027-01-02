-- Changing the key that seals addresses and access notes (P35): what is stored is sealed again, one by one, and nothing is lost.
-- The server opens a text with the old key and seals it with the new one (scripts/reseal-addresses.js, run by hand); this database only
-- puts the new text where the old one still stands. It never sees a key or a readable address.
--
--  * reseal_private_text: one text, and only over the very one that was read. Somebody who changed or removed it in between is first.
--  * order_proof_guard is that of 20261229401050 with one exception: the sealed place of a delivery photo may be sealed again after the
--    order is over. Everything else of the photo stays as it was, and a place that is gone never comes back.
--
-- And what staff need to answer for an address:
--  * A third reason to keep one past its time: legal. Only staff set it and only staff lift it; the end of a card dispute doesn't.
--    It also stands when the order ends before the shop accepts it, which otherwise empties the address and its holds at once, and while it
--    stands the customer can't put another address over this one (correct_order_address is that of 20261231130530 with this one condition).
--  * An order nobody finishes kept its address for good. Now one that nobody touched for 90 days, counted from its last step or the day it was
--    promised for, whichever is later, starts the same 30 days. Never while money is moving, in dispute or held, and never one that is paid
--    for and still waits: that is money somebody has to give back or a parcel somebody has to bring. To start those too, take the one
--    condition marked below out of clear_order_addresses. Any step stops the clock again.
--  * remove_untouched_order_address: whoever asks to have theirs removed gets that after those 90 days, also for a paid one.
--
-- Backwards compatible: yes. Functions for service_role alone, a guard that refuses less of one thing no deployed code does, and a wider
-- check. No row changes here; the clearing job is the one that runs already.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
  -- The same photo with its place sealed by another key.
  IF OLD.delivery_proof ? 'place' AND NEW.delivery_proof ? 'place' AND (NEW.delivery_proof - 'place') = (OLD.delivery_proof - 'place') THEN RETURN NEW; END IF;
  IF NEW.delivery_proof IS DISTINCT FROM OLD.delivery_proof AND (OLD.status NOT IN ('accepted', 'preparing', 'ready') OR OLD.delivery->>'state' IS DISTINCT FROM 'out') THEN
    RAISE EXCEPTION 'order_proof: a photo belongs to an order that is on its way' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;

-- Answers whether it was put there. False: what was read isn't there any more, and nothing is changed.
CREATE OR REPLACE FUNCTION public.reseal_private_text(p_kind text, p_id uuid, p_before text, p_after text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
BEGIN
  IF p_id IS NULL OR p_before IS NULL OR coalesce(p_after, '') !~ '^v1:[0-9a-f]{8}:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$' THEN
    RAISE EXCEPTION 'reseal_private_text: a record and both sealed texts are required'; END IF;
  IF p_kind = 'order_address' THEN
    UPDATE "BusinessOrder" SET address_sealed = p_after WHERE id = p_id AND address_sealed = p_before;
  ELSIF p_kind = 'delivery_place' THEN
    UPDATE "BusinessOrder" SET delivery_proof = delivery_proof || jsonb_build_object('place', p_after)
     WHERE id = p_id AND delivery_proof->>'place' = p_before AND address_cleared_at IS NULL;
  ELSIF p_kind = 'access_note' THEN
    UPDATE "Dispatch" SET access_grant_encrypted = p_after WHERE id = p_id AND access_grant_encrypted = p_before;
  ELSE RAISE EXCEPTION 'reseal_private_text: % is not kept here', p_kind; END IF;
  RETURN FOUND;
END $function$;

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_address;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_address CHECK (
  (address_sealed IS NULL OR (address_sealed ~ '^v[0-9]{1,2}:[A-Za-z0-9_:-]+$' AND char_length(address_sealed) BETWEEN 60 AND 8000 AND address_cleared_at IS NULL))
  AND (address_state IS NULL OR address_state ~ '^[A-Z]{2}$')
  AND address_holds <@ ARRAY['dispute', 'return', 'legal']) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_address;
COMMENT ON COLUMN public."BusinessOrder".address_holds IS 'Why it is kept past its time: dispute, return, legal (staff alone). All have to be gone before it is cleared.';

-- That of 20261229400940, with legal.
CREATE OR REPLACE FUNCTION public.hold_order_address(p_order_id uuid, p_kind text, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder"; v_holds text[];
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('dispute', 'return', 'legal') OR p_on IS NULL THEN RAISE EXCEPTION 'hold_order_address: % is not a hold', p_kind; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.address_sealed IS NULL OR (p_kind = ANY (o.address_holds)) = p_on THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'holds', to_jsonb(o.address_holds)); END IF;
  v_holds := CASE WHEN p_on THEN array_append(o.address_holds, p_kind) ELSE array_remove(o.address_holds, p_kind) END;
  UPDATE "BusinessOrder" SET address_holds = v_holds,
    address_clear_after = CASE WHEN NOT p_on AND cardinality(v_holds) = 0 AND o.address_clear_after IS NOT NULL
      THEN greatest(o.address_clear_after, clock_timestamp() + interval '30 days') ELSE o.address_clear_after END
   WHERE id = o.id;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'holds', to_jsonb(v_holds));
END $function$;

-- How an order's money stands for its address: moving (a card being held or charged, a refund on its way, a dispute, or not known), paid, or none.
CREATE OR REPLACE FUNCTION public.order_address_money(o public."BusinessOrder")
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN o.payment_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Payment" p WHERE p.id = o.payment_id
        AND p.payment_status::text IN ('none', 'setup_pending', 'ready_to_authorize', 'authorization_failed', 'requires_payment_method', 'failed', 'canceled',
          'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'succeeded', 'refunded_partial', 'partially_refunded', 'refunded_full', 'refunded')
        AND (p.dispute_id IS NULL OR p.dispute_status IN ('won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'))) THEN 'moving'
    WHEN o.gift_card_applied_cents > 0 THEN 'paid'
    WHEN o.payment_id IS NULL THEN CASE WHEN o.payment_mode = 'prepaid' AND o.total_cents > 0 AND o.status <> 'pending_payment' THEN 'paid' ELSE 'none' END
    WHEN EXISTS (SELECT 1 FROM "Payment" p WHERE p.id = o.payment_id AND p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
      'transferred', 'succeeded', 'refunded_partial', 'partially_refunded')) THEN 'paid'
    ELSE 'none' END
$function$;

-- Since when nobody touched an order that keeps an address and has no day yet. Null: touched in the last 90 days, held, or its money is moving.
CREATE OR REPLACE FUNCTION public.order_address_untouched_since(o public."BusinessOrder")
 RETURNS timestamptz
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT x.at FROM (SELECT greatest(o.created_at, o.placed_at, o.accepted_at, o.updated_at, o.pickup_window_end_at) AS at) x
   WHERE o.address_sealed IS NOT NULL AND o.address_holds = '{}' AND x.at < clock_timestamp() - interval '90 days' AND order_address_money(o) <> 'moving'
$function$;

-- For staff: the orders nobody touched, oldest first, and whether somebody paid and still waits. Of some orders, or of all.
CREATE OR REPLACE FUNCTION public.untouched_order_addresses(p_ids uuid[] DEFAULT NULL, p_paid boolean DEFAULT NULL)
 RETURNS TABLE (id uuid, order_number text, business_user_id uuid, since timestamptz, paid boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT b.id, b.order_number, b.business_user_id, u.since, order_address_money(b) = 'paid'
    FROM "BusinessOrder" b CROSS JOIN LATERAL (SELECT order_address_untouched_since(b) AS since) u
   WHERE b.address_sealed IS NOT NULL AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready') AND u.since IS NOT NULL
     AND (p_ids IS NULL OR b.id = ANY (p_ids)) AND (p_paid IS NULL OR p_paid = (order_address_money(b) = 'paid'))
   ORDER BY u.since, b.id
$function$;

-- Somebody asks to have theirs removed, and nobody touched the order for 90 days. Looked at again under the order's lock.
CREATE OR REPLACE FUNCTION public.remove_untouched_order_address(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND OR order_address_untouched_since(o) IS NULL THEN RETURN false; END IF;
  UPDATE "BusinessOrder" SET address_sealed = NULL WHERE id = o.id;
  RETURN true;
END $function$;

-- That of 20261229400940, which first starts the 30 days of what nobody touched.
CREATE OR REPLACE FUNCTION public.clear_order_addresses(p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r record; v_now timestamptz := clock_timestamp(); v_most integer := greatest(1, least(coalesce(p_limit, 200), 1000)); v_gone integer := 0; v_kept integer := 0; v_late integer;
BEGIN
  FOR r IN
    SELECT b.id FROM "BusinessOrder" b
     WHERE b.address_sealed IS NOT NULL AND b.address_clear_after IS NULL AND b.address_holds = '{}' AND b.updated_at < v_now - interval '90 days'
       AND order_address_untouched_since(b) IS NOT NULL
       -- The one condition: paid for and still waiting never starts by itself.
       AND (b.status NOT IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready') OR order_address_money(b) <> 'paid')
     ORDER BY b.updated_at, b.id LIMIT v_most FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE "BusinessOrder" SET address_clear_after = v_now + interval '30 days' WHERE id = r.id;
  END LOOP;
  FOR r IN
    SELECT b.id, b.payment_id FROM "BusinessOrder" b
     WHERE b.address_sealed IS NOT NULL AND b.address_clear_after <= v_now AND b.address_holds = '{}'
     ORDER BY b.address_clear_after, b.id LIMIT v_most FOR UPDATE SKIP LOCKED
  LOOP
    IF r.payment_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "Payment" p WHERE p.id = r.payment_id AND p.payment_status::text NOT IN ('disputed', 'refund_pending')
        AND (p.dispute_id IS NULL OR p.dispute_status IN ('won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'))) THEN
      -- Looked at again tomorrow, so that one that stays open doesn't keep others waiting.
      UPDATE "BusinessOrder" SET address_clear_after = v_now + interval '1 day' WHERE id = r.id;
      v_kept := v_kept + 1;
    ELSE
      UPDATE "BusinessOrder" SET address_sealed = NULL WHERE id = r.id;
      v_gone := v_gone + 1;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_late FROM "BusinessOrder" b WHERE b.address_sealed IS NOT NULL AND b.address_clear_after < v_now - interval '1 day' AND b.address_holds = '{}';
  RETURN jsonb_build_object('cleared', v_gone, 'kept', v_kept, 'late', v_late);
END $function$;

-- That of 20261229401000, with the lines about an open order whose clock runs.
CREATE OR REPLACE FUNCTION public.order_address_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_now timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.address_cleared_at IS NOT NULL THEN
    IF NEW.address_sealed IS NOT NULL THEN RAISE EXCEPTION 'order_address: this address was removed' USING ERRCODE = 'PT409'; END IF;
    NEW.address_cleared_at := OLD.address_cleared_at;
    NEW.address_clear_after := NULL;
    RETURN NEW;
  END IF;
  -- Taken out by hand or by the clearing: that it is gone stands on the order from then on.
  IF TG_OP = 'UPDATE' AND OLD.address_sealed IS NOT NULL AND NEW.address_sealed IS NULL THEN
    NEW.address_cleared_at := v_now;
    NEW.address_clear_after := NULL;
    NEW.address_holds := '{}';
    RETURN NEW;
  END IF;
  -- A new address belongs only on an order that is still on its way to the shop.
  IF (TG_OP = 'INSERT' OR OLD.address_sealed IS NULL) AND NEW.status NOT IN ('pending_payment', 'placed') THEN
    RAISE EXCEPTION 'order_address: a % order takes no address', NEW.status USING ERRCODE = 'PT409'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF (NEW.status IN ('declined', 'expired') OR (NEW.status IN ('cancelled', 'no_show') AND NEW.accepted_at IS NULL)) AND 'legal' = ANY (NEW.address_holds) THEN
      -- As for one that was accepted and called off. The hold keeps it past that day, and lifting it gives the 30 days.
      NEW.address_clear_after := v_now + interval '7 days';
    ELSIF NEW.status IN ('declined', 'expired') OR (NEW.status IN ('cancelled', 'no_show') AND NEW.accepted_at IS NULL) THEN
      NEW.address_sealed := NULL;
      NEW.address_cleared_at := v_now;
      NEW.address_clear_after := NULL;
      NEW.address_holds := '{}';
    ELSIF NEW.status = 'completed' THEN
      NEW.address_clear_after := v_now + interval '30 days';
    ELSIF NEW.status IN ('cancelled', 'no_show') THEN
      -- Long enough to call off a label or a driver. One that had left the shop and came back: as long as a delivered one.
      NEW.address_clear_after := v_now + CASE WHEN coalesce((NEW.delivery->>'trips')::integer, 0) > 0 THEN interval '30 days' ELSE interval '7 days' END;
    END IF;
  END IF;
  -- An open order has a day only because nobody touched it. Somebody does: it has none again.
  IF TG_OP = 'UPDATE' AND OLD.address_clear_after IS NOT NULL AND NEW.status IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready')
     AND (NEW.status, NEW.delivery, NEW.updated_at) IS DISTINCT FROM (OLD.status, OLD.delivery, OLD.updated_at) THEN
    NEW.address_clear_after := NULL;
  END IF;
  RETURN NEW;
END $function$;

-- That of 20261231130530, and refused while the address is kept for a court or an authority.
CREATE OR REPLACE FUNCTION public.correct_order_address(p_order_id uuid, p_sealed text, p_before text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  IF p_sealed IS NULL OR p_before IS NULL THEN RAISE EXCEPTION 'correct_order_address: both sealed addresses are required'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.fulfillment_mode NOT IN ('local_delivery', 'shipping') OR o.fulfillment_terms IS NULL OR o.address_sealed IS NULL OR o.status NOT IN ('placed', 'accepted', 'preparing', 'ready')
    OR o.delivery->>'called_off_at' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_MOVED_ON'); END IF;
  IF o.delivery->>'state' = 'out' THEN RETURN jsonb_build_object('ok', false, 'error', 'ON_ITS_WAY'); END IF;
  IF 'legal' = ANY (o.address_holds) THEN RETURN jsonb_build_object('ok', false, 'error', 'ADDRESS_STAYS'); END IF;
  IF o.address_sealed <> p_before THEN RETURN jsonb_build_object('ok', false, 'error', 'CHANGED_MEANWHILE'); END IF;
  UPDATE "BusinessOrder" SET address_sealed = p_sealed, updated_at = clock_timestamp(),
    delivery = coalesce(o.delivery, '{}'::jsonb) || jsonb_build_object('rev', coalesce((o.delivery->>'rev')::integer, 0) + 1, 'last', jsonb_build_object('step', 'address'), 'from', NULL)
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(o));
END $function$;

REVOKE ALL ON FUNCTION public.order_address_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_address_money(public."BusinessOrder") FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_address_untouched_since(public."BusinessOrder") FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hold_order_address(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_order_addresses(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.untouched_order_addresses(uuid[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_untouched_order_address(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.correct_order_address(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_order_address(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.order_address_money(public."BusinessOrder") TO service_role;
GRANT EXECUTE ON FUNCTION public.order_address_untouched_since(public."BusinessOrder") TO service_role;
GRANT EXECUTE ON FUNCTION public.hold_order_address(uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_order_addresses(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.untouched_order_addresses(uuid[], boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.remove_untouched_order_address(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.order_proof_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reseal_private_text(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reseal_private_text(text, uuid, text, text) TO service_role;

COMMIT;
