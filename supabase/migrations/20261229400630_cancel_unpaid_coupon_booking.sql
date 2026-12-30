-- Backwards compatible: yes. A new service-only decision for unpaid instant bookings.
-- Apply before enabling the caller. The normal cancellation and refund path is unchanged.
CREATE OR REPLACE FUNCTION public.cancel_unpaid_coupon_booking(
  p_booking_id uuid, p_payment_id uuid, p_payment_intent_id text, p_redemption_id uuid,
  p_actor_id uuid, p_expected_updated_at timestamptz, p_expected_reserved_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  p public."Payment";
  b public."Booking";
  r public."OfferRedemption";
  result jsonb;
  released jsonb;
BEGIN
  -- Same lock order as cancel_booking_with_refund. Never substitute today's payment for the one on screen.
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR p_actor_id IS NULL OR p.payer_id IS DISTINCT FROM p_actor_id
     OR nullif(btrim(p_payment_intent_id),'') IS NULL OR p.stripe_payment_intent_id IS DISTINCT FROM p_payment_intent_id
     OR p.payment_type IS DISTINCT FROM 'booking_payment' OR p.booking_id IS DISTINCT FROM p_booking_id
     OR p.sold_type IS DISTINCT FROM 'booking' OR p.sold_id IS DISTINCT FROM p_booking_id
     OR p.gig_id IS NOT NULL OR p.is_guest IS TRUE OR p.payee_id IS NULL
     OR p.metadata->>'kind' IS DISTINCT FROM 'booking'
     OR p.metadata->>'booking_id' IS DISTINCT FROM p_booking_id::text
     OR p.metadata->>'business_user_id' IS DISTINCT FROM p.payee_id::text
     OR p_redemption_id IS NULL OR p.metadata->>'offer_redemption_id' IS DISTINCT FROM p_redemption_id::text
  THEN RETURN jsonb_build_object('error','PAYMENT_BINDING_CHANGED'); END IF;

  IF p.payment_status IS DISTINCT FROM 'canceled' OR p.dispute_id IS NOT NULL
     OR p.payment_succeeded_at IS NOT NULL OR p.captured_at IS NOT NULL OR p.held_at IS NOT NULL
     OR p.stripe_charge_id IS NOT NULL OR p.stripe_transfer_id IS NOT NULL OR coalesce(p.refunded_amount,0) <> 0
  THEN RETURN jsonb_build_object('error','PAYMENT_IN_PROGRESS'); END IF;

  SELECT * INTO b FROM public."Booking" WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.payment_id IS DISTINCT FROM p.id OR b.invitee_user_id IS DISTINCT FROM p_actor_id
     OR b.owner_type IS DISTINCT FROM 'business' OR b.owner_id IS DISTINCT FROM p.payee_id
     OR b.owner_user_id IS DISTINCT FROM p.payee_id OR b.package_credit_id IS NOT NULL
     OR b.policy_snapshot->'requires_approval' IS DISTINCT FROM 'false'::jsonb
     OR b.policy_snapshot#>>'{coupon,redemption_id}' IS DISTINCT FROM p_redemption_id::text
     OR (b.policy_snapshot#>>'{coupon,discount_cents}') IS DISTINCT FROM (p.metadata->>'coupon_discount_cents')
     OR coalesce(p.metadata->>'coupon_discount_cents','') !~ '^[1-9][0-9]*$'
  THEN RETURN jsonb_build_object('error','BOOKING_CHANGED'); END IF;

  -- An ordinary booking cancellation can leave the coupon held if its separate
  -- release failed. Only this transaction records the original reservation end.
  IF p_expected_reserved_until IS NULL OR NOT isfinite(p_expected_reserved_until)
  THEN RETURN jsonb_build_object('error','COUPON_HOLD_CHANGED'); END IF;
  IF b.status = 'cancelled' AND b.cancelled_by = p_actor_id
     AND p.metadata#>>'{booking_cancellation,booking_id}' = b.id::text
     AND p.metadata#>>'{booking_cancellation,refund_amount_cents}' = '0'
     AND (p.metadata#>>'{booking_cancellation,coupon_hold_until}')::timestamptz = p_expected_reserved_until
  THEN RETURN jsonb_build_object('booking',to_jsonb(b),'transitioned',false); END IF;
  IF b.status IS DISTINCT FROM 'pending' OR b.updated_at IS DISTINCT FROM p_expected_updated_at
     OR p.metadata ? 'booking_cancellation'
  THEN RETURN jsonb_build_object('error','BOOKING_CHANGED'); END IF;

  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND OR r.status IS DISTINCT FROM 'reserved' OR r.booking_id IS DISTINCT FROM b.id
     OR r.reserved_until IS DISTINCT FROM p_expected_reserved_until
     OR r.merchant_id IS DISTINCT FROM p.payee_id OR r.reserved_payment_intent_id IS DISTINCT FROM p_payment_intent_id
  THEN RETURN jsonb_build_object('error','COUPON_HOLD_CHANGED'); END IF;

  result := public.cancel_booking_with_refund(b.id,p_actor_id,'Checkout cancelled.',p_expected_updated_at,
    p.id,public.refund_payment_snapshot(p),0,clock_timestamp());
  IF (result->'transitioned') IS DISTINCT FROM 'true'::jsonb THEN RETURN result; END IF;
  released := public.release_offer_redemption(r.id,p_payment_intent_id);
  IF (released->'changed') IS DISTINCT FROM 'true'::jsonb OR (released->'success') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Coupon release not confirmed';
  END IF;
  UPDATE public."Payment"
  SET metadata = jsonb_set(metadata,'{booking_cancellation,coupon_hold_until}',to_jsonb(p_expected_reserved_until)),
      updated_at = clock_timestamp()
  WHERE id = p.id;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.cancel_unpaid_coupon_booking(uuid,uuid,text,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpaid_coupon_booking(uuid,uuid,text,uuid,uuid,timestamptz,timestamptz) TO service_role;
