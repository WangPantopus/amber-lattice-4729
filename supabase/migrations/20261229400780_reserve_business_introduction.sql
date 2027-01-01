-- Backwards compatible: yes. Nullable field, no backfill. Existing callers ignore it.
-- A reservation only. No price, customer origin, payment or processor status is changed.
-- The service must first resolve the payer, protected terms, source evidence, scope
-- and amount. Never call this from a preview, an assistant or an unverified guest.
-- A balance uses the deposit's terms and never requests its own introduction.
-- Leave callers off until all payment writers and guest recovery agree on the lock.
SET lock_timeout = '4s';
ALTER TABLE public."BusinessCustomer"
  ADD COLUMN introduction_payment_id uuid;

RESET lock_timeout;

COMMENT ON COLUMN public."BusinessCustomer".introduction_payment_id IS
  'Internal first-sale reservation. Missing payment history requires review, never automatic release.';

CREATE FUNCTION public.reserve_business_introduction(
  p_business_id uuid, p_customer_id uuid, p_payment_id uuid, p_kind text, p_sale_id uuid, p_amount integer
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s' AS $$
DECLARE
  customer public."BusinessCustomer"%ROWTYPE;
  candidate public."Payment"%ROWTYPE;
  prior public."Payment"%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN 'unknown'; END IF;
  IF p_business_id IS NULL OR p_customer_id IS NULL OR p_business_id = p_customer_id
     OR p_payment_id IS NULL OR p_sale_id IS NULL OR coalesce(p_amount, 0) <= 0
     OR p_kind IS NULL OR p_kind NOT IN ('invoice', 'catalog_order') THEN
    RETURN 'unknown';
  END IF;

  -- One payer and business across locations, products, devices and workers.
  -- Never create a contact just to win a reservation.
  SELECT * INTO customer FROM public."BusinessCustomer"
    WHERE business_user_id = p_business_id AND user_id = p_customer_id FOR UPDATE;
  IF NOT FOUND OR customer.hidden_at IS NOT NULL THEN RETURN 'unknown'; END IF;
  IF customer.paid_count > 0 OR customer.visit_count > 0 OR customer.first_paid_at IS NOT NULL THEN
    RETURN 'repeat';
  END IF;
  IF customer.first_basis = 'own' THEN RETURN 'direct'; END IF;

  -- Limit this first caller contract to an existing recorded crew introduction.
  -- Neither a way_in on the new sale nor a person opening a link is evidence.
  IF customer.first_feature IS DISTINCT FROM 'task' OR customer.first_way_in IS DISTINCT FROM 'crew_day'
     OR customer.first_basis IS DISTINCT FROM 'pantopus' THEN RETURN 'unknown'; END IF;

  SELECT * INTO candidate FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR candidate.payer_id IS DISTINCT FROM p_customer_id
     OR candidate.payee_id IS DISTINCT FROM p_business_id OR candidate.is_guest IS NOT FALSE
     OR coalesce(candidate.metadata->>'business_user_id', p_business_id::text) <> p_business_id::text
     OR candidate.sold_type IS DISTINCT FROM p_kind OR candidate.sold_id IS DISTINCT FROM p_sale_id
     OR candidate.amount_total IS DISTINCT FROM p_amount OR candidate.fee_basis IS DISTINCT FROM 'pantopus'
     OR candidate.payment_status IS NULL OR candidate.payment_status NOT IN ('none', 'setup_pending', 'ready_to_authorize')
     OR candidate.captured_at IS NOT NULL OR candidate.payment_succeeded_at IS NOT NULL
     OR candidate.stripe_charge_id IS NOT NULL OR candidate.dispute_id IS NOT NULL
     OR coalesce(candidate.refunded_amount, 0) <> 0 THEN RETURN 'unknown'; END IF;

  IF p_kind = 'invoice' THEN
    PERFORM 1 FROM public."BusinessInvoice" i
      WHERE i.id = p_sale_id AND i.business_user_id = p_business_id AND i.recipient_user_id = p_customer_id
        AND i.payment_id = p_payment_id AND i.fee_basis = 'pantopus' AND i.total_cents = p_amount
        AND i.status IN ('sent', 'viewed', 'overdue') AND i.paid_at IS NULL
        AND i.guest_token_hash IS NULL AND i.guest_email IS NULL AND i.claimed_by_user_id IS NULL
        AND i.offer_redemption_id IS NULL AND i.quote_id IS NULL AND i.crew_day_booking_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public."Booking" b WHERE b.balance_invoice_id = i.id)
      FOR UPDATE OF i;
  ELSE
    PERFORM 1 FROM public."BusinessOrder" o
      WHERE o.id = p_sale_id AND o.business_user_id = p_business_id AND o.customer_user_id = p_customer_id
        AND o.payment_id = p_payment_id AND o.fee_basis = 'pantopus' AND o.total_cents = p_amount
        AND o.status = 'pending_payment' AND o.payment_mode = 'prepaid' AND o.guest_token_hash IS NULL
        AND o.coupon_redemption_id IS NULL AND o.way_in NOT IN ('mail_coupon', 'reorder')
      FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;

  IF customer.introduction_payment_id IS NOT NULL AND customer.introduction_payment_id <> p_payment_id THEN
    SELECT * INTO prior FROM public."Payment" WHERE id = customer.introduction_payment_id FOR UPDATE;
    IF NOT FOUND OR prior.payer_id IS DISTINCT FROM p_customer_id
       OR prior.payee_id IS DISTINCT FROM p_business_id THEN RETURN 'unknown'; END IF;
    -- No timeout. A lost response, dispute or refund is never a pre-sale cancellation.
    IF prior.payment_status IS DISTINCT FROM 'canceled' OR prior.captured_at IS NOT NULL
       OR prior.payment_succeeded_at IS NOT NULL OR prior.stripe_charge_id IS NOT NULL
       OR coalesce(prior.refunded_amount, 0) <> 0 OR prior.dispute_id IS NOT NULL THEN RETURN 'held'; END IF;
  END IF;

  -- Recounts can lag or fall back to zero after a refund. Include historic
  -- payments collected on the business's behalf and unresolved attempts.
  IF EXISTS (
    SELECT 1 FROM public."Payment" p
      WHERE p.payer_id = p_customer_id AND p.id <> p_payment_id
        AND (p.payee_id = p_business_id OR p.metadata->>'business_user_id' = p_business_id::text)
        AND (p.captured_at IS NOT NULL OR p.payment_succeeded_at IS NOT NULL OR p.stripe_charge_id IS NOT NULL
          OR p.dispute_id IS NOT NULL OR coalesce(p.refunded_amount, 0) <> 0 OR p.payment_status IS NULL
          OR p.payment_status NOT IN ('none', 'setup_pending', 'ready_to_authorize', 'canceled'))
  ) THEN RETURN 'held'; END IF;

  IF customer.introduction_payment_id IS DISTINCT FROM p_payment_id THEN
    UPDATE public."BusinessCustomer" SET introduction_payment_id = p_payment_id
      WHERE business_user_id = p_business_id AND user_id = p_customer_id;
  END IF;
  RETURN 'reserved';
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_business_introduction(uuid, uuid, uuid, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_business_introduction(uuid, uuid, uuid, text, uuid, integer) TO service_role;
