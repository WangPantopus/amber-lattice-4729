-- Backwards compatible: yes. The same three service calls keep their arguments,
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

REVOKE ALL ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_offer_redemption(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_offer_redemption(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) TO service_role;
COMMIT;
