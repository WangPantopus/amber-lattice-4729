-- Backwards compatible: yes. The four service calls keep their arguments,
-- grants and replies. Unrelated checkout timers and existing rows do not change.
-- A placed order may outlast its checkout timer. The timer is never evidence
-- that a card was released. This change does not enable scheduled coupons.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Only the functions below call this, after locking the redemption. Read the
-- current order and its exact intent together. A late callback can leave an
-- order pending even after the card has been charged. Do not invert the lock
-- order of an order transition by locking a payment or order here.
CREATE OR REPLACE FUNCTION public.order_holds_offer(p_redemption_id uuid, p_intent text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Payment" p
    JOIN public."BusinessOrder" o ON o.payment_id = p.id
    WHERE p.stripe_payment_intent_id = p_intent
      AND o.coupon_redemption_id = p_redemption_id AND o.payment_mode = 'prepaid'
      AND (p.dispute_id IS NOT NULL OR (
        coalesce(p.payment_status::text, '') NOT IN ('canceled', 'refunded_full')
        AND (o.status IS DISTINCT FROM 'pending_payment'
          OR coalesce(p.payment_status::text, '') NOT IN ('none', 'setup_pending', 'ready_to_authorize'))
      ))
  );
$$;
REVOKE ALL ON FUNCTION public.order_holds_offer(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Ordinary holds still last 1 to 60 minutes. Only the actual order can supply
-- a later deadline. Repeating the request never rolls that deadline forward.
CREATE OR REPLACE FUNCTION public.reserve_offer_redemption(
  p_redemption_id uuid, p_user_id uuid, p_payment_intent_id text, p_hold_minutes integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  r public."OfferRedemption";
  v_offer_expires timestamptz;
  v_deadline timestamptz;
  v_bound boolean;
  v_order record;
  v_now timestamptz;
  v_until timestamptz;
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;
  v_now := clock_timestamp();
  v_until := v_now + make_interval(mins => LEAST(GREATEST(coalesce(p_hold_minutes, 10), 1), 60));
  -- A home has one coupon per campaign, so whoever clipped it and every verified member of that home may use it.
  IF r.user_id IS DISTINCT FROM p_user_id AND NOT (r.home_id IS NOT NULL AND EXISTS (
      SELECT FROM public."HomeOccupancy" ho WHERE ho.home_id = r.home_id AND ho.user_id = p_user_id
        AND ho.is_active = true AND ho.verification_status = 'verified')) THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_YOURS');
  END IF;

  IF r.status = 'redeemed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REDEEMED', 'redeemed_at', r.redeemed_at);
  END IF;
  -- A delayed order callback must not succeed after cancellation, refund,
  -- replacement or loss of the original claim. Check the proposed intent even
  -- when the existing row is already clipped again. Bookings and invoices keep
  -- their own payment checks.
  SELECT o.id, o.status, o.accept_deadline_at, o.scheduled_for_at, o.prep_minutes,
         p.payment_status, p.dispute_id INTO v_order
  FROM public."Payment" p
  LEFT JOIN public."BusinessOrder" o ON o.id = p.sold_id AND o.payment_id = p.id
    AND o.coupon_redemption_id = r.id AND o.business_user_id = p.payee_id
    AND o.business_user_id = r.merchant_id AND o.customer_user_id = p.payer_id
    AND o.payment_mode = 'prepaid' AND p.sold_type = 'catalog_order'
    AND p.metadata->>'type' = 'catalog_order' AND p.metadata->>'order_id' = o.id::text
    AND p.metadata->>'business_user_id' = o.business_user_id::text
    AND p.metadata->>'offer_redemption_id' = r.id::text
  WHERE p.stripe_payment_intent_id = p_payment_intent_id
    AND (p.sold_type = 'catalog_order' OR p.metadata->>'type' = 'catalog_order');
  IF FOUND THEN
    -- A buyer may retry the card on this checkout. A decline can preserve
    -- its own hold, never start a new one or extend the clock.
    IF v_order.status = 'pending_payment' AND v_order.dispute_id IS NULL
       AND v_order.payment_status = 'authorization_failed'
       AND r.status = 'reserved' AND r.reserved_payment_intent_id = p_payment_intent_id THEN
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    -- A concurrent accept can finish charging after the caller checks the
    -- authorization but before this lock. Never decline that paid order or
    -- create a new claim on its behalf.
    IF v_order.status = 'placed' AND v_order.dispute_id IS NULL
       AND v_order.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred')
       AND r.status = 'reserved' AND r.reserved_payment_intent_id = p_payment_intent_id THEN
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    IF v_order.id IS NULL OR v_order.dispute_id IS NOT NULL
       OR v_order.status NOT IN ('pending_payment', 'placed')
       OR coalesce(v_order.payment_status::text, '') NOT IN ('authorize_pending', 'authorized', 'capture_pending')
       OR (v_order.status = 'placed' AND (r.status <> 'reserved'
           OR r.reserved_payment_intent_id IS DISTINCT FROM p_payment_intent_id)) THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_REDEEMABLE');
    END IF;
    IF v_order.status = 'placed' AND v_order.payment_status = 'authorized'
       AND v_order.accept_deadline_at > clock_timestamp()
       AND v_order.accept_deadline_at <= v_order.scheduled_for_at - make_interval(mins => coalesce(v_order.prep_minutes, 0))
       AND v_order.accept_deadline_at <= clock_timestamp() + interval '5 days' THEN
      v_deadline := v_order.accept_deadline_at + interval '10 minutes';
    END IF;
  END IF;

  v_bound := r.status = 'reserved' AND public.order_holds_offer(r.id, r.reserved_payment_intent_id);
  IF r.status = 'reserved' AND (r.reserved_until > v_now OR v_bound) THEN
    IF p_payment_intent_id IS NOT NULL AND r.reserved_payment_intent_id = p_payment_intent_id THEN
      IF v_bound AND v_deadline > r.reserved_until THEN
        UPDATE public."OfferRedemption" SET reserved_until = v_deadline
        WHERE id = r.id RETURNING * INTO r;
        RETURN jsonb_build_object('success', true, 'changed', true, 'redemption', to_jsonb(r));
      END IF;
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_RESERVED', 'reserved_until', r.reserved_until);
  END IF;
  IF r.status NOT IN ('clipped', 'pending', 'reserved') THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_REDEEMABLE', 'status', r.status);
  END IF;

  SELECT o.expires_at INTO v_offer_expires FROM public."EarnOffer" o WHERE o.id = r.offer_id;
  IF v_offer_expires IS NOT NULL AND v_offer_expires <= v_now THEN
    UPDATE public."OfferRedemption" SET status = 'expired', reserved_until = NULL, reserved_payment_intent_id = NULL
    WHERE id = r.id;
    RETURN jsonb_build_object('success', false, 'error', 'EXPIRED', 'expires_at', v_offer_expires);
  END IF;

  UPDATE public."OfferRedemption"
  SET status = 'reserved', reserved_until = v_until, reserved_payment_intent_id = p_payment_intent_id
  WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('success', true, 'changed', true, 'redemption', to_jsonb(r));
END $$;

-- A cancellation belongs to one intent. A delayed cancel cannot release another hold.
CREATE OR REPLACE FUNCTION public.release_offer_redemption(p_redemption_id uuid, p_payment_intent_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."OfferRedemption";
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;
  IF r.status <> 'reserved' THEN
    RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
  END IF;
  IF r.reserved_payment_intent_id IS DISTINCT FROM p_payment_intent_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'HELD_BY_ANOTHER_CHECKOUT',
      'reserved_until', r.reserved_until);
  END IF;
  IF public.order_holds_offer(r.id, r.reserved_payment_intent_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'PAYMENT_IN_PROGRESS');
  END IF;
  UPDATE public."OfferRedemption"
  SET status = 'clipped', reserved_until = NULL, reserved_payment_intent_id = NULL
  WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('success', true, 'changed', true, 'redemption', to_jsonb(r));
END $$;

-- A staff scan cannot spend a pending order. Late capture must match its own intent.
CREATE OR REPLACE FUNCTION public.burn_offer_redemption(
  p_redemption_id uuid, p_payment_id uuid, p_order_total_cents integer, p_discount_cents integer,
  p_verified_by_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  r public."OfferRedemption";
  v_offer_expires timestamptz;
  v_now timestamptz;
  v_in_store boolean := p_verified_by_user_id IS NOT NULL;
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;

  v_now := clock_timestamp();
  IF v_in_store AND p_payment_id IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_RESERVED');
  END IF;
  IF r.status = 'redeemed' THEN
    IF p_payment_id IS NOT NULL AND r.payment_id = p_payment_id THEN
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REDEEMED', 'redeemed_at', r.redeemed_at);
  END IF;
  IF coalesce(p_order_total_cents, 0) < 0 OR coalesce(p_discount_cents, 0) < 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT');
  END IF;

  IF v_in_store THEN
    IF r.status = 'reserved' AND (r.reserved_until > v_now
        OR public.order_holds_offer(r.id, r.reserved_payment_intent_id)) THEN
      RETURN jsonb_build_object('success', false, 'error', 'RESERVED_FOR_CHECKOUT', 'reserved_until', r.reserved_until);
    END IF;
    IF r.status NOT IN ('clipped', 'pending', 'reserved') THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_REDEEMABLE', 'status', r.status);
    END IF;
    SELECT o.expires_at INTO v_offer_expires FROM public."EarnOffer" o WHERE o.id = r.offer_id;
    IF v_offer_expires IS NOT NULL AND v_offer_expires <= v_now THEN
      UPDATE public."OfferRedemption" SET status = 'expired', reserved_until = NULL, reserved_payment_intent_id = NULL
      WHERE id = r.id;
      RETURN jsonb_build_object('success', false, 'error', 'EXPIRED', 'expires_at', v_offer_expires);
    END IF;
  ELSIF r.status <> 'reserved' OR nullif(r.reserved_payment_intent_id, '') IS NULL OR NOT EXISTS (
    SELECT 1 FROM public."Payment" p
    WHERE p.id = p_payment_id AND p.stripe_payment_intent_id = r.reserved_payment_intent_id
      AND ((p.sold_type IS DISTINCT FROM 'catalog_order' AND p.metadata->>'type' IS DISTINCT FROM 'catalog_order') OR (
        p.sold_type = 'catalog_order' AND p.metadata->>'type' = 'catalog_order'
        AND p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
                             'refunded_partial', 'refund_pending', 'disputed')
        AND p.metadata->>'offer_redemption_id' = r.id::text
        AND EXISTS (
          SELECT 1 FROM public."BusinessOrder" o WHERE o.id = p.sold_id
            AND o.payment_id = p.id AND o.coupon_redemption_id = r.id
            AND o.business_user_id = p.payee_id AND o.customer_user_id = p.payer_id
            AND o.business_user_id = r.merchant_id AND o.payment_mode = 'prepaid'
            AND p.metadata->>'order_id' = o.id::text
            AND p.metadata->>'business_user_id' = o.business_user_id::text
        )
      ))
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_RESERVED', 'status', r.status);
  END IF;

  UPDATE public."OfferRedemption"
  SET status = 'redeemed', redeemed_at = v_now, payment_id = p_payment_id,
      order_total_cents = p_order_total_cents, discount_applied_cents = p_discount_cents,
      order_total = p_order_total_cents / 100.0, discount_applied = p_discount_cents / 100.0,
      verified_by_user_id = p_verified_by_user_id,
      redemption_type = CASE WHEN v_in_store THEN 'in_store_qr' ELSE 'in_app_order' END,
      reserved_until = NULL
  WHERE id = r.id RETURNING * INTO r;

  IF r.delivery_id IS NOT NULL THEN
    UPDATE public."CampaignDelivery"
    SET redeemed_at = coalesce(redeemed_at, v_now),
        status = CASE WHEN status IN ('dismissed', 'suppressed') THEN status ELSE 'redeemed' END
    WHERE id = r.delivery_id;
  END IF;
  IF r.campaign_id IS NOT NULL THEN
    UPDATE public."AdCampaign" SET metrics_dirty = true WHERE id = r.campaign_id AND metrics_dirty = false;
  END IF;

  RETURN jsonb_build_object('success', true, 'changed', true, 'in_store', v_in_store, 'redemption', to_jsonb(r));
END $$;

-- Preserve the pickup, counter and size-stock rules from 20261229401140. Only a scheduled
-- coupon moving from pending_payment to placed needs an additional check.
CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_back jsonb; v_prep integer;
  v_deadline timestamptz;
  v_intent text;
  v_payment_status text;
  v_claim public."OfferRedemption";
  v_now timestamptz := now(); v_stale boolean := coalesce((p_patch->>'nobody_closed_it')::boolean, false);
BEGIN
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'transition_business_order: p_patch must be an object'; END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown FROM jsonb_object_keys(p) k
   WHERE k <> ALL (ARRAY['payment_id', 'coupon_redemption_id', 'prep_minutes', 'ready_by_at', 'accept_deadline_at',
     'sms_reminder_sent_at', 'accepted_by_user_id', 'decline_reason', 'external_provider', 'external_order_id',
     'external_sync_error', 'customer_user_id', 'guest_email', 'guest_name', 'guest_token_hash', 'location_id',
     'fee_basis', 'way_in', 'handed_over_by_user_id', 'nobody_closed_it']);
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

  -- An order with a pickup code is picked up by its code (hand_over_business_order) and in no other way, whoever asks. The clock alone may
  -- close one that nobody did, a day after it was accepted and past its pickup time, as never confirmed; and as completed only when
  -- its money is known to be in: by card or gift card, or recorded at the counter.
  IF v_stale AND NOT (o.pickup_code_required AND o.accepted_at <= v_now - interval '1 day'
                      AND coalesce(o.pickup_window_end_at, o.accepted_at) <= v_now - interval '1 day') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_STALE', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  IF p_to_status = 'completed' AND o.pickup_code_required
     AND NOT (v_stale AND (o.payment_mode = 'prepaid' OR o.counter_paid_at IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PICKUP_CODE_REQUIRED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  -- Money taken at the counter is given back, and taken off the order, before the order can end without it.
  IF p_to_status IN ('cancelled', 'no_show') AND o.counter_paid_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COUNTER_PAID', 'current_status', o.status, 'order', to_jsonb(o)); END IF;

  -- Bind a scheduled coupon to the actual order before releasing it to the shop.
  -- The existing payment webhook can also finish a charge that happened before
  -- placement. It must still match this sale, but it needs no new reservation.
  IF p_to_status = 'placed' AND o.scheduled_for_at IS NOT NULL
     AND (o.coupon_redemption_id IS NOT NULL OR p->>'coupon_redemption_id' IS NOT NULL) THEN
    IF o.payment_mode IS DISTINCT FROM 'prepaid'
       OR p ?| ARRAY['payment_id','coupon_redemption_id','customer_user_id','location_id','prep_minutes'] THEN
      RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
    END IF;
    SELECT pay.stripe_payment_intent_id, pay.payment_status INTO v_intent, v_payment_status
      FROM public."Payment" pay
     WHERE pay.id = o.payment_id AND pay.dispute_id IS NULL AND coalesce(pay.refunded_amount, 0) = 0
       AND pay.sold_type = 'catalog_order' AND pay.sold_id = o.id
       AND pay.payee_id = o.business_user_id AND pay.payer_id = o.customer_user_id
       AND pay.amount_total = o.total_cents - coalesce(o.gift_card_applied_cents, 0) AND pay.amount_total > 0
       AND pay.metadata->>'type' = 'catalog_order' AND pay.metadata->>'order_id' = o.id::text
       AND pay.metadata->>'offer_redemption_id' = o.coupon_redemption_id::text
       AND pay.metadata->>'business_user_id' = o.business_user_id::text
       FOR UPDATE;
    -- A pending processor result is not a lost coupon. The caller cancels
    -- on COUPON_INVALID, so return the pending order for a later read.
    IF FOUND AND (v_payment_status IS NULL OR v_payment_status IN ('authorize_pending', 'capture_pending')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_IN_PROGRESS', 'current_status', o.status, 'order', to_jsonb(o));
    END IF;
    IF NOT FOUND OR nullif(btrim(v_intent), '') IS NULL OR v_payment_status NOT IN
       ('authorized', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
    END IF;
    IF v_payment_status = 'authorized' THEN
      v_deadline := (p->>'accept_deadline_at')::timestamptz;
      SELECT * INTO v_claim FROM public."OfferRedemption" WHERE id = o.coupon_redemption_id FOR UPDATE;
      IF NOT FOUND OR v_claim.merchant_id IS DISTINCT FROM o.business_user_id
         OR v_claim.status IS DISTINCT FROM 'reserved' OR v_claim.reserved_payment_intent_id IS DISTINCT FROM v_intent
         OR v_deadline IS NULL OR v_deadline <= clock_timestamp() OR v_deadline > clock_timestamp() + interval '5 days'
         OR o.prep_minutes IS NULL OR o.prep_minutes < 1
         OR v_deadline > o.scheduled_for_at - make_interval(mins => o.prep_minutes) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
      END IF;
      -- While authorization stands the original claim survives the short
      -- checkout timer. Never reacquire an expired or replaced claim.
      UPDATE public."OfferRedemption"
         SET reserved_until = greatest(reserved_until, v_deadline + interval '10 minutes')
       WHERE id = v_claim.id;
    END IF;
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
    SELECT jsonb_agg(jsonb_build_object('catalog_item_id', i.catalog_item_id, 'quantity', i.quantity, 'selected_modifiers', i.selected_modifiers))
      INTO v_back FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented AND i.catalog_item_id IS NOT NULL;
    -- An item that counts each size (or place) by itself gets back only what still has a count there: a size that is gone takes nothing back.
    WITH back AS (
      SELECT l.catalog_item_id AS item_id, sum(l.quantity) FILTER (WHERE s.split IS NULL OR w.cell IS NOT NULL)::integer AS quantity,
          public.catalog_stock_moved(s.split, v_back, l.catalog_item_id, o.location_id, 1) AS split
        FROM jsonb_to_recordset(v_back) AS l(catalog_item_id uuid, quantity integer, selected_modifiers jsonb)
        JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id
        CROSS JOIN LATERAL (SELECT public.catalog_stock_split(c) AS split) s
        CROSS JOIN LATERAL public.catalog_stock_cell(s.split, l.selected_modifiers, o.location_id) w
       GROUP BY l.catalog_item_id, s.split),
    given AS (
      -- An item this order (or another) emptied is on sale again once something is back.
      UPDATE "BusinessCatalogItem" c
         SET stock_quantity = c.stock_quantity + b.quantity, updated_at = now(),
             details = CASE WHEN b.split IS NULL THEN c.details ELSE jsonb_set(c.details, '{stock_split}', b.split) END,
             in_stock = c.in_stock OR (b.split IS NULL AND c.stock_quantity = 0)
               OR (b.split IS NOT NULL AND NOT public.catalog_stock_sellable(c.details->'stock_split', c.modifiers) AND public.catalog_stock_sellable(b.split, c.modifiers))
        FROM back b WHERE b.quantity > 0 AND c.id = b.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL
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
    pickup_proof = CASE WHEN v_stale AND p_to_status IN ('completed', 'no_show') THEN 'unconfirmed' WHEN p_to_status = 'completed' THEN 'none' ELSE b.pickup_proof END,
    handed_over_by_user_id = CASE WHEN p ? 'handed_over_by_user_id' THEN (p->>'handed_over_by_user_id')::uuid ELSE b.handed_over_by_user_id END,
    placed_at = CASE WHEN p_to_status = 'placed' THEN coalesce(b.placed_at, v_now) ELSE b.placed_at END,
    accepted_at = CASE WHEN p_to_status = 'accepted' THEN v_now ELSE b.accepted_at END,
    ready_at = CASE WHEN p_to_status = 'ready' THEN v_now ELSE b.ready_at END,
    completed_at = CASE WHEN p_to_status = 'completed' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_to_status IN ('completed', 'declined', 'cancelled', 'expired', 'no_show') THEN v_now ELSE b.closed_at END,
    updated_at = v_now
  WHERE b.id = o.id RETURNING * INTO o;

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored);
END $function$;

REVOKE ALL ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_offer_redemption(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_offer_redemption(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) TO service_role;
COMMIT;
