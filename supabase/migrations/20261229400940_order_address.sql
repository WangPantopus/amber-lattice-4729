-- An order may keep the address it is brought or sent to (M43, P35; the founder, December 30, 2026: to build and test with made-up
-- addresses; nothing takes one yet). It is sealed by the server before it comes here (services/businessCommerce/orderAddress.js), so
-- this database never holds a readable one, and it goes by itself.
--
--  * It is gone in the same step when the order ends before the shop accepted it.
--  * Every other end starts a clock: 30 days after a completed order, 7 after one that was called off and so never left the shop.
--  * An open return or card dispute stops the clock (address_holds). Every hold has to be gone, and 30 days start again.
--  * What was cleared never comes back: not by a late worker, an old app or a repeated request.
-- Additive. The guard looks only at rows that have or had an address, so no other order is touched or slowed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder"
  ADD COLUMN IF NOT EXISTS address_sealed text,
  ADD COLUMN IF NOT EXISTS address_state text,
  ADD COLUMN IF NOT EXISTS address_clear_after timestamptz,
  ADD COLUMN IF NOT EXISTS address_cleared_at timestamptz,
  ADD COLUMN IF NOT EXISTS address_holds text[] NOT NULL DEFAULT '{}';

-- Only the server's sealed form fits: a readable address can't be stored by mistake.
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_address;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_address CHECK (
  (address_sealed IS NULL OR (address_sealed ~ '^v[0-9]{1,2}:[A-Za-z0-9_:-]+$' AND char_length(address_sealed) BETWEEN 60 AND 8000 AND address_cleared_at IS NULL))
  AND (address_state IS NULL OR address_state ~ '^[A-Z]{2}$')
  AND address_holds <@ ARRAY['dispute', 'return']) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_address;

CREATE INDEX IF NOT EXISTS idx_bo_address_clear ON public."BusinessOrder" (address_clear_after) WHERE address_sealed IS NOT NULL;

COMMENT ON COLUMN public."BusinessOrder".address_sealed IS 'Where the order goes, sealed by the server for this one order. Never in a view, a list, an export or a log.';
COMMENT ON COLUMN public."BusinessOrder".address_holds IS 'Why it is kept past its time: dispute, return. All have to be gone before it is cleared.';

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
    IF NEW.status IN ('declined', 'expired') OR (NEW.status IN ('cancelled', 'no_show') AND NEW.accepted_at IS NULL) THEN
      NEW.address_sealed := NULL;
      NEW.address_cleared_at := v_now;
      NEW.address_clear_after := NULL;
      NEW.address_holds := '{}';
    ELSIF NEW.status = 'completed' THEN
      NEW.address_clear_after := v_now + interval '30 days';
    ELSIF NEW.status IN ('cancelled', 'no_show') THEN
      -- Long enough to call off a label or a driver.
      NEW.address_clear_after := v_now + interval '7 days';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS order_address_guard_insert ON public."BusinessOrder";
CREATE TRIGGER order_address_guard_insert BEFORE INSERT ON public."BusinessOrder"
  FOR EACH ROW WHEN (NEW.address_sealed IS NOT NULL) EXECUTE FUNCTION public.order_address_guard();
DROP TRIGGER IF EXISTS order_address_guard_update ON public."BusinessOrder";
CREATE TRIGGER order_address_guard_update BEFORE UPDATE ON public."BusinessOrder"
  FOR EACH ROW WHEN (NEW.address_sealed IS NOT NULL OR OLD.address_sealed IS NOT NULL OR OLD.address_cleared_at IS NOT NULL)
  EXECUTE FUNCTION public.order_address_guard();

-- Sets or lifts one hold. The last one lifted on an order that is over: 30 days from now, never sooner than it was.
CREATE OR REPLACE FUNCTION public.hold_order_address(p_order_id uuid, p_kind text, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder"; v_holds text[];
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('dispute', 'return') OR p_on IS NULL THEN RAISE EXCEPTION 'hold_order_address: % is not a hold', p_kind; END IF;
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

-- Clears what is due, a few at a time; several workers never take the same row. Under the row's lock it looks again: at its holds, and at
-- the payment itself. A dispute or a refund that isn't known to be over keeps the address, whatever the holds say. A return holds it for
-- 90 days after the order's end at most. Answers how many went, how many are kept and how many are more than a day late.
CREATE OR REPLACE FUNCTION public.clear_order_addresses(p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r record; v_now timestamptz := clock_timestamp(); v_gone integer := 0; v_kept integer := 0; v_late integer;
BEGIN
  FOR r IN
    SELECT b.id, b.payment_id, b.address_holds, b.closed_at, b.address_clear_after FROM "BusinessOrder" b
     WHERE b.address_sealed IS NOT NULL AND b.address_clear_after <= v_now
       AND (b.address_holds = '{}' OR (b.address_holds = ARRAY['return'] AND b.closed_at < v_now - interval '90 days'))
     ORDER BY b.address_clear_after, b.id LIMIT greatest(1, least(coalesce(p_limit, 200), 1000)) FOR UPDATE SKIP LOCKED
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
  SELECT count(*) INTO v_late FROM "BusinessOrder" b WHERE b.address_sealed IS NOT NULL AND b.address_clear_after < v_now - interval '1 day'
     AND (b.address_holds = '{}' OR (b.address_holds = ARRAY['return'] AND b.closed_at < v_now - interval '91 days'));
  RETURN jsonb_build_object('cleared', v_gone, 'kept', v_kept, 'late', v_late);
END $function$;

REVOKE ALL ON FUNCTION public.order_address_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hold_order_address(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_order_address(uuid, text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.clear_order_addresses(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_order_addresses(integer) TO service_role;

COMMIT;
