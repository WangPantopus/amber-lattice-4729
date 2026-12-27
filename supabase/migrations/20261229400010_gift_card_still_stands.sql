-- A business isn't left with an order nobody pays for: an order that a gift card pays, whole or in part, can be accepted only
-- while the purchase of that card stands. When it went back to its buyer, or is disputed at the buyer's bank, the accept is
-- refused in the same step, and the server ends the order as a declined one (services/businessCommerce/orders.js).
-- Backwards compatible: yes. One new function for the server alone, and transition_business_order with one more answer
-- (GIFT_CARD_ENDED); a server from before reads it as an order that moved on. No table, column or row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether what was paid for a gift card is still there: not refunded, not on its way back, not disputed (one the business won
-- counts as settled). The payment's row is held until the caller's step is saved. The same rule as giftCards.onHold.
CREATE OR REPLACE FUNCTION public.gift_card_purchase_stands(p_gift_card_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE c "BusinessGiftCard"; p "Payment";
BEGIN
  SELECT * INTO c FROM "BusinessGiftCard" g WHERE g.id = p_gift_card_id;
  IF NOT FOUND OR c.status IN ('pending_payment', 'voided') THEN RETURN false; END IF;
  IF c.purchase_payment_id IS NULL THEN RETURN true; END IF;
  SELECT * INTO p FROM "Payment" b WHERE b.id = c.purchase_payment_id FOR SHARE;
  IF NOT FOUND THEN RETURN true; END IF;
  RETURN NOT (p.payment_status IN ('disputed', 'refund_pending', 'refunded_full', 'refunded')
    OR (p.amount_total > 0 AND coalesce(p.refunded_amount, 0) >= p.amount_total)
    OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won'));
END $$;
REVOKE ALL ON FUNCTION public.gift_card_purchase_stands(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_purchase_stands(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_prep integer;
  v_now timestamptz := now();
BEGIN
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'transition_business_order: p_patch must be an object'; END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown FROM jsonb_object_keys(p) k
   WHERE k <> ALL (ARRAY['payment_id', 'coupon_redemption_id', 'prep_minutes', 'ready_by_at', 'accept_deadline_at',
     'sms_reminder_sent_at', 'accepted_by_user_id', 'decline_reason', 'external_provider', 'external_order_id',
     'external_sync_error', 'customer_user_id', 'guest_email', 'guest_name', 'guest_token_hash', 'location_id',
     'fee_basis', 'way_in']);
  IF v_unknown IS NOT NULL THEN RAISE EXCEPTION 'transition_business_order: p_patch cannot set %', v_unknown; END IF;
  IF p_to_status IS NOT NULL AND p_to_status NOT IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready',
      'completed', 'declined', 'cancelled', 'expired', 'no_show') THEN
    RAISE EXCEPTION 'transition_business_order: % is not an order status', p_to_status; END IF;

  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  -- Already there (a webhook and the buyer's own confirmation, two taps): nothing more to do, and nothing to do twice.
  IF o.status = p_to_status THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o), 'restored_items', '[]'::jsonb); END IF;
  IF coalesce(cardinality(p_from_statuses), 0) > 0 AND NOT (o.status = ANY (p_from_statuses)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  IF p_to_status IS NOT NULL THEN
    v_legal := CASE o.status
      WHEN 'pending_payment' THEN p_to_status IN ('placed', 'expired', 'cancelled')
      WHEN 'placed' THEN p_to_status IN ('accepted', 'declined', 'expired', 'cancelled')
      WHEN 'accepted' THEN p_to_status IN ('preparing', 'ready', 'cancelled')
      WHEN 'preparing' THEN p_to_status IN ('ready', 'cancelled')
      -- Only an order to be paid at pickup can be a no-show: a prepaid one is already paid for.
      WHEN 'ready' THEN p_to_status IN ('completed', 'cancelled') OR (p_to_status = 'no_show' AND o.payment_mode = 'pay_at_pickup')
      ELSE false END;
    IF NOT v_legal THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  END IF;

  -- An order that a gift card pays, whole or in part, is accepted only while that card's purchase stands. The purchase is
  -- held against a change until this step is saved: a refund is either seen here, or comes after the accept.
  IF p_to_status = 'accepted' AND o.gift_card_id IS NOT NULL AND o.gift_card_applied_cents > 0
     AND NOT public.gift_card_purchase_stands(o.gift_card_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'GIFT_CARD_ENDED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;

  IF p_to_status IN ('declined', 'cancelled', 'expired') THEN
    -- The same lock order as place_business_order: catalog rows by id.
    PERFORM 1 FROM "BusinessCatalogItem" c
      WHERE c.id IN (SELECT i.catalog_item_id FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented)
      ORDER BY c.id FOR UPDATE;
    WITH back AS (
      SELECT i.catalog_item_id AS item_id, sum(i.quantity)::integer AS quantity
        FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented AND i.catalog_item_id IS NOT NULL
       GROUP BY i.catalog_item_id),
    given AS (
      -- An item this order (or another) emptied is on sale again once something is back.
      UPDATE "BusinessCatalogItem" c
         SET stock_quantity = c.stock_quantity + b.quantity, in_stock = c.in_stock OR c.stock_quantity = 0, updated_at = now()
        FROM back b WHERE c.id = b.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL
      RETURNING c.id, b.quantity)
    SELECT coalesce(jsonb_agg(jsonb_build_object('catalog_item_id', g.id, 'quantity', g.quantity) ORDER BY g.id), '[]'::jsonb)
      INTO v_restored FROM given g;
    -- The mark that makes it once: a line gives its stock back and is never asked again.
    UPDATE "BusinessOrderItem" i SET stock_decremented = false WHERE i.order_id = o.id AND i.stock_decremented;
  END IF;

  v_prep := CASE WHEN p ? 'prep_minutes' THEN (p->>'prep_minutes')::integer ELSE o.prep_minutes END;
  UPDATE "BusinessOrder" b SET
    status = coalesce(p_to_status, b.status),
    payment_id = CASE WHEN p ? 'payment_id' THEN (p->>'payment_id')::uuid ELSE b.payment_id END,
    coupon_redemption_id = CASE WHEN p ? 'coupon_redemption_id' THEN (p->>'coupon_redemption_id')::uuid ELSE b.coupon_redemption_id END,
    prep_minutes = v_prep,
    ready_by_at = CASE WHEN p ? 'ready_by_at' THEN (p->>'ready_by_at')::timestamptz
      WHEN p_to_status = 'accepted' AND v_prep IS NOT NULL THEN v_now + make_interval(mins => v_prep) ELSE b.ready_by_at END,
    accept_deadline_at = CASE WHEN p ? 'accept_deadline_at' THEN (p->>'accept_deadline_at')::timestamptz
      WHEN p_to_status = 'placed' THEN coalesce(b.accept_deadline_at, v_now + public.business_order_accept_timeout(b.business_user_id))
      ELSE b.accept_deadline_at END,
    sms_reminder_sent_at = CASE WHEN p ? 'sms_reminder_sent_at' THEN (p->>'sms_reminder_sent_at')::timestamptz ELSE b.sms_reminder_sent_at END,
    accepted_by_user_id = CASE WHEN p ? 'accepted_by_user_id' THEN (p->>'accepted_by_user_id')::uuid ELSE b.accepted_by_user_id END,
    decline_reason = CASE WHEN p ? 'decline_reason' THEN p->>'decline_reason' ELSE b.decline_reason END,
    external_provider = CASE WHEN p ? 'external_provider' THEN p->>'external_provider' ELSE b.external_provider END,
    external_order_id = CASE WHEN p ? 'external_order_id' THEN p->>'external_order_id' ELSE b.external_order_id END,
    external_sync_error = CASE WHEN p ? 'external_sync_error' THEN p->>'external_sync_error' ELSE b.external_sync_error END,
    customer_user_id = CASE WHEN p ? 'customer_user_id' THEN (p->>'customer_user_id')::uuid ELSE b.customer_user_id END,
    guest_email = CASE WHEN p ? 'guest_email' THEN p->>'guest_email' ELSE b.guest_email END,
    guest_name = CASE WHEN p ? 'guest_name' THEN p->>'guest_name' ELSE b.guest_name END,
    guest_token_hash = CASE WHEN p ? 'guest_token_hash' THEN p->>'guest_token_hash' ELSE b.guest_token_hash END,
    location_id = CASE WHEN p ? 'location_id' THEN (p->>'location_id')::uuid ELSE b.location_id END,
    fee_basis = CASE WHEN p ? 'fee_basis' THEN p->>'fee_basis' ELSE b.fee_basis END,
    way_in = CASE WHEN p ? 'way_in' THEN p->>'way_in' ELSE b.way_in END,
    placed_at = CASE WHEN p_to_status = 'placed' THEN coalesce(b.placed_at, v_now) ELSE b.placed_at END,
    accepted_at = CASE WHEN p_to_status = 'accepted' THEN v_now ELSE b.accepted_at END,
    ready_at = CASE WHEN p_to_status = 'ready' THEN v_now ELSE b.ready_at END,
    completed_at = CASE WHEN p_to_status = 'completed' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_to_status IN ('completed', 'declined', 'cancelled', 'expired', 'no_show') THEN v_now ELSE b.closed_at END,
    updated_at = v_now
  WHERE b.id = o.id RETURNING * INTO o;

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored);
END $function$;
REVOKE ALL ON FUNCTION public.transition_business_order(uuid, text[], text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_business_order(uuid, text[], text, jsonb) TO service_role;

COMMIT;
