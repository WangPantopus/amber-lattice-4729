-- Backwards compatible: yes. Existing booking and payment writers are unchanged.
-- A new checkout links both sides and its coupon before the card form can open.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.link_booking_checkout(
  p_booking_id uuid, p_payment_id uuid, p_intent_id text, p_attempt text, p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  expected public."Booking";
  p public."Payment";
  b public."Booking";
  r public."OfferRedemption";
  price integer;
  deposit integer;
  amount integer;
  replay boolean;
  decision jsonb;
  rejected text;
BEGIN
  -- Same order as cancellation. A lost reply retries the database decision only.
  IF p_attempt IS NULL OR p_attempt !~ '^[a-f0-9]{64}$' OR p_expected IS NULL THEN
    RETURN jsonb_build_object('error', 'BOOKING_CHANGED');
  END IF;
  expected := jsonb_populate_record(NULL::public."Booking", p_expected);
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR p_booking_id IS NULL OR nullif(btrim(p_intent_id), '') IS NULL
     OR p.stripe_payment_intent_id IS DISTINCT FROM p_intent_id
     OR p.payment_type IS DISTINCT FROM 'booking_payment' OR p.gig_id IS NOT NULL
     OR p.sold_type IS DISTINCT FROM 'booking' OR p.sold_id IS DISTINCT FROM p_booking_id
     OR p.metadata->>'kind' IS DISTINCT FROM 'booking'
     OR p.metadata->>'booking_id' IS DISTINCT FROM p_booking_id::text
     OR (p.booking_id IS NOT NULL AND p.booking_id <> p_booking_id)
     OR p.metadata->>'booking_attempt' IS DISTINCT FROM p_attempt
     OR p.dispute_id IS NOT NULL OR p.payment_succeeded_at IS NOT NULL OR p.held_at IS NOT NULL
     OR p.captured_at IS NOT NULL OR p.stripe_charge_id IS NOT NULL OR p.stripe_transfer_id IS NOT NULL
     OR coalesce(p.refunded_amount, 0) <> 0 OR p.funded_from_wallet IS TRUE
     OR p.metadata ? 'booking_cancellation'
  THEN RETURN jsonb_build_object('error', 'PAYMENT_CHANGED'); END IF;

  SELECT * INTO b FROM public."Booking" WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'pending' OR b.package_credit_id IS NOT NULL
     OR b.cohost_of_booking_id IS NOT NULL OR b.event_type_id IS NULL
     OR b.policy_snapshot ? 'quote_id' OR b.updated_at IS DISTINCT FROM expected.updated_at
     OR b.created_at IS DISTINCT FROM expected.created_at OR b.policy_snapshot IS DISTINCT FROM expected.policy_snapshot
     OR b.start_at IS DISTINCT FROM expected.start_at OR b.end_at IS DISTINCT FROM expected.end_at
     OR b.event_type_id IS DISTINCT FROM expected.event_type_id OR b.host_user_id IS DISTINCT FROM expected.host_user_id
     OR b.owner_type IS DISTINCT FROM expected.owner_type OR b.owner_id IS DISTINCT FROM expected.owner_id
     OR b.invitee_user_id IS DISTINCT FROM expected.invitee_user_id OR b.location_mode IS DISTINCT FROM expected.location_mode
     OR p.metadata->>'event_type_id' IS DISTINCT FROM b.event_type_id::text
     OR p.payee_id IS DISTINCT FROM coalesce(b.owner_user_id, b.host_user_id)
     OR p.payer_id IS DISTINCT FROM b.invitee_user_id
     OR p.is_guest IS DISTINCT FROM (b.invitee_user_id IS NULL)
     OR (p.is_guest AND (b.owner_type <> 'business' OR b.guest_checkout_token_hash IS NULL
          OR p.metadata->>'guest_ref' IS DISTINCT FROM left(b.guest_checkout_token_hash, 32)))
     OR (b.owner_type = 'business' AND (p.payee_id IS DISTINCT FROM b.owner_id
          OR p.metadata->>'business_user_id' IS DISTINCT FROM b.owner_id::text))
     OR (b.payment_id IS NOT NULL AND b.payment_id <> p.id)
     OR EXISTS (SELECT FROM public."Payment" other WHERE other.id <> p.id AND
          (other.booking_id = b.id OR (other.sold_type = 'booking' AND other.sold_id = b.id)))
  THEN RETURN jsonb_build_object('error', 'BOOKING_CHANGED'); END IF;
  replay := b.payment_id IS NOT NULL;
  IF replay IS DISTINCT FROM (p.booking_id IS NOT NULL)
     OR replay IS DISTINCT FROM (p.metadata ? 'booking_linked')
  THEN RETURN jsonb_build_object('error', 'BOOKING_CHANGED'); END IF;

  price := (b.policy_snapshot->>'price_cents')::integer;
  deposit := coalesce((b.policy_snapshot->>'deposit_cents')::integer, 0);
  amount := CASE WHEN b.owner_type = 'business' AND deposit >= 50 AND price-deposit >= 50 THEN deposit ELSE price END;
  IF price IS NULL OR price <= 0 OR upper(b.policy_snapshot->>'currency') IS DISTINCT FROM 'USD'
     OR (b.owner_type = 'business' AND (b.policy_snapshot->>'total_cents')::integer IS DISTINCT FROM price)
     OR coalesce(b.policy_snapshot->>'tax_cents','0') <> '0'
     OR upper(p.currency) IS DISTINCT FROM 'USD' OR p.amount_total IS DISTINCT FROM amount
     OR p.amount_subtotal IS DISTINCT FROM amount OR coalesce(p.tip_cents, 0) <> 0
     OR p.amount_platform_fee < 0 OR p.amount_to_payee < 0 OR p.amount_processing_fee < 0
     OR p.amount_to_payee IS DISTINCT FROM amount - p.amount_platform_fee -
        (CASE WHEN p.metadata->>'card_fee_by' = 'business' THEN p.amount_processing_fee ELSE 0 END)
     OR coalesce(p.metadata->>'tax_cents', '0') <> '0'
     OR p.metadata->>'offer_redemption_id' IS DISTINCT FROM b.policy_snapshot#>>'{coupon,redemption_id}'
     OR p.metadata->>'coupon_discount_cents' IS DISTINCT FROM b.policy_snapshot#>>'{coupon,discount_cents}'
  THEN RETURN jsonb_build_object('error', 'PAYMENT_CHANGED'); END IF;

  -- An unsuccessful coupon claim is terminal for this intent. A later retry
  -- cannot revive it while cancellation is in flight or its answer is missing.
  IF p.metadata ? 'booking_link_refused' THEN
    IF replay OR p.metadata->>'booking_link_refused' NOT IN ('ALREADY_REDEEMED','COUPON_IN_USE','BOOKING_EXPIRED') OR p.payment_status NOT IN ('authorize_pending','canceled') THEN
      RETURN jsonb_build_object('error', 'PAYMENT_CHANGED');
    END IF;
    RETURN jsonb_build_object('refused', p.metadata->>'booking_link_refused', 'cancelled', p.payment_status = 'canceled');
  END IF;
  IF p.payment_status IS DISTINCT FROM 'authorize_pending' THEN
    RETURN jsonb_build_object('error', 'PAYMENT_CHANGED');
  END IF;

  IF least(b.start_at, b.created_at + interval '30 minutes') <= clock_timestamp() THEN
    rejected := 'BOOKING_EXPIRED';
  ELSIF b.policy_snapshot ? 'coupon' THEN
    IF b.owner_type <> 'business' OR p.is_guest OR b.policy_snapshot->'requires_approval' IS DISTINCT FROM 'false'::jsonb
       OR (b.policy_snapshot#>>'{coupon,discount_cents}')::integer <= 0
       OR (b.policy_snapshot#>>'{coupon,list_price_cents}')::integer IS DISTINCT FROM
          price + (b.policy_snapshot#>>'{coupon,discount_cents}')::integer
    THEN RETURN jsonb_build_object('error', 'BOOKING_CHANGED'); END IF;
    SELECT * INTO r FROM public."OfferRedemption"
      WHERE id = (b.policy_snapshot#>>'{coupon,redemption_id}')::uuid FOR UPDATE;
    IF NOT FOUND OR r.merchant_id IS DISTINCT FROM p.payee_id
       OR r.listing_order_id IS NOT NULL OR r.business_invoice_id IS NOT NULL
       OR (r.status = 'reserved' AND (r.reserved_payment_intent_id IS DISTINCT FROM p_intent_id
            OR r.booking_id IS DISTINCT FROM b.id))
    THEN rejected := 'COUPON_IN_USE';
    ELSIF replay THEN
      IF r.status IS DISTINCT FROM 'reserved' OR r.booking_id IS DISTINCT FROM b.id
         OR r.reserved_payment_intent_id IS DISTINCT FROM p_intent_id OR r.reserved_until IS NULL
         OR r.reserved_until <= clock_timestamp()
         OR r.reserved_until IS DISTINCT FROM (p.metadata->>'booking_reserved_until')::timestamptz
      THEN RETURN jsonb_build_object('error', 'COUPON_CHANGED'); END IF;
    ELSE
      decision := public.reserve_offer_redemption(r.id, p.payer_id, p_intent_id, 30);
      IF decision->'success' IS DISTINCT FROM 'true'::jsonb THEN
        rejected := CASE WHEN decision->>'error' = 'ALREADY_REDEEMED' THEN 'ALREADY_REDEEMED' ELSE 'COUPON_IN_USE' END;
      ELSE
        UPDATE public."OfferRedemption" SET booking_id = b.id
          WHERE id = r.id
          AND status = 'reserved' AND reserved_payment_intent_id = p_intent_id
          AND reserved_until > clock_timestamp() RETURNING * INTO r;
        IF NOT FOUND THEN RAISE EXCEPTION 'Booking coupon unavailable'; END IF;
      END IF;
    END IF;
  END IF;

  -- Recheck the deadline after waiting for the redemption lock. Roll back
  -- a new reservation if time ran out while its owner was being checked.
  IF rejected IS NULL AND least(b.start_at, b.created_at + interval '30 minutes') <= clock_timestamp() THEN
    RAISE EXCEPTION 'Booking expired during checkout';
  END IF;
  IF rejected IS NOT NULL THEN
    IF replay THEN RETURN jsonb_build_object('error', rejected); END IF;
    UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('booking_link_refused', rejected)
      WHERE id = p.id;
    RETURN jsonb_build_object('refused', rejected, 'cancelled', false);
  END IF;
  IF NOT replay THEN
    UPDATE public."Payment" SET booking_id = b.id,
      metadata = metadata || jsonb_strip_nulls(jsonb_build_object(
        'booking_linked', true, 'booking_reserved_until', r.reserved_until))
      WHERE id = p.id;
    UPDATE public."Booking" SET payment_id = p.id WHERE id = b.id;
  END IF;
  RETURN jsonb_build_object('payment_id', p.id, 'replay', replay, 'reserved_until', r.reserved_until);
END $$;
REVOKE ALL ON FUNCTION public.link_booking_checkout(uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_booking_checkout(uuid,uuid,text,text,jsonb) TO service_role;
COMMIT;
