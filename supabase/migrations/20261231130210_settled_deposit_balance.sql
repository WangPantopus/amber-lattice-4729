-- Backwards compatible: yes. Replaces one service-only function that no server
-- calls yet. Same name, arguments, answers and rights. No table or row changes.
--
-- A deposit that was given back, or lost in a dispute, is settled: the rest of
-- the visit is still owed, on the deposit's terms. Only an open refund or an
-- open dispute stops the bill. The server applies the same rule before it makes
-- the bill (bookingMoney.js, depositBasis). Everything else stays as it was.
CREATE OR REPLACE FUNCTION public.link_booking_balance(
  p_booking_id uuid, p_business_id uuid, p_invoice_id uuid, p_version timestamptz,
  p_previous_id uuid, p_customer_id uuid, p_deposit_id uuid, p_paid_cents integer, p_basis text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s' AS $$
DECLARE
  b public."Booking"%ROWTYPE;
  i public."BusinessInvoice"%ROWTYPE;
  p public."Payment"%ROWTYPE;
  price bigint;
  at_booking bigint;
  deposit bigint;
  due bigint;
  already boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN 'unknown'; END IF;
  SELECT * INTO b FROM public."Booking"
   WHERE id = p_booking_id AND owner_type = 'business' AND owner_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND OR b.owner_user_id IS DISTINCT FROM p_business_id
     OR b.cohost_of_booking_id IS NOT NULL OR b.package_credit_id IS NOT NULL
     OR b.status NOT IN ('confirmed','completed') OR b.policy_snapshot->>'quote_id' IS NOT NULL
     OR b.invitee_user_id IS DISTINCT FROM p_customer_id
     OR b.payment_id IS DISTINCT FROM p_deposit_id THEN RETURN 'changed'; END IF;

  already := b.balance_invoice_id IS NOT DISTINCT FROM p_invoice_id;
  IF NOT already THEN
    IF p_version IS NULL OR b.updated_at IS DISTINCT FROM p_version
       OR b.balance_invoice_id IS DISTINCT FROM p_previous_id THEN RETURN 'changed'; END IF;
    IF p_previous_id IS NOT NULL THEN
      PERFORM 1 FROM public."BusinessInvoice"
       WHERE id = p_previous_id AND business_user_id = p_business_id AND status = 'void' FOR UPDATE;
      IF NOT FOUND THEN RETURN 'changed'; END IF;
    END IF;
  END IF;

  -- A pay-at-visit snapshot retains total_cents and sets price_cents to zero,
  -- even when the event type had a deposit setting before the visit.
  at_booking := (b.policy_snapshot->>'price_cents')::bigint;
  deposit := (b.policy_snapshot->>'deposit_cents')::bigint;
  price := coalesce((b.policy_snapshot->>'total_cents')::bigint, at_booking);
  IF price IS NULL OR price < 50 OR upper(coalesce(b.policy_snapshot->>'currency', 'USD')) <> 'USD'
     OR p_paid_cents IS NULL THEN RETURN 'unknown'; END IF;
  IF p_deposit_id IS NULL THEN
    IF p_paid_cents <> 0 OR p_basis IS NOT NULL
       OR (deposit > 0 AND at_booking IS DISTINCT FROM 0) THEN RETURN 'unknown'; END IF;
  ELSE
    -- FOR UPDATE conflicts with both payment updates and the foreign-key
    -- check on a new refund. Read existing requests after obtaining that lock.
    SELECT * INTO p FROM public."Payment" WHERE id = p_deposit_id FOR UPDATE;
    IF NOT FOUND OR p.payment_type IS DISTINCT FROM 'booking_payment'
       OR p.payee_id IS DISTINCT FROM p_business_id OR p.payer_id IS DISTINCT FROM p_customer_id
       OR (p_customer_id IS NULL AND p.is_guest IS NOT TRUE)
       OR coalesce(p.booking_id, p.sold_id) IS DISTINCT FROM b.id
       OR (p.sold_id IS NOT NULL AND p.sold_id <> b.id)
       OR (p.sold_type IS NOT NULL AND p.sold_type <> 'booking')
       OR upper(p.currency) IS DISTINCT FROM 'USD' OR p.amount_total IS DISTINCT FROM p_paid_cents
       OR p_paid_cents <= 0 OR p_basis IS NULL OR p_basis NOT IN ('own','pantopus')
       OR p.fee_basis IS DISTINCT FROM p_basis
       OR p.payment_status IS NULL OR p.payment_status = 'refund_pending'
       THEN RETURN 'unknown'; END IF;
    IF p.payment_status = 'disputed' OR p.dispute_id IS NOT NULL OR p.dispute_status IS NOT NULL THEN
      IF p.dispute_status IS NULL
         OR p.dispute_status NOT IN ('won','lost','warning_closed','charge_refunded','prevented')
         THEN RETURN 'unknown'; END IF;
    ELSIF p.payment_status NOT IN ('captured_hold','transfer_scheduled','transfer_pending','transferred',
                                   'refunded_partial','refunded_full') THEN RETURN 'unknown'; END IF;
    IF at_booking = 0 OR b.policy_snapshot->>'pay_when' = 'visit'
       OR (deposit IS NOT NULL AND
           (at_booking IS NULL OR p_paid_cents IS DISTINCT FROM
            CASE WHEN deposit >= 50 AND at_booking - deposit >= 50 THEN deposit ELSE at_booking END))
       THEN RETURN 'unknown'; END IF;

    PERFORM 1 FROM public."PaymentRefundRequest" WHERE payment_id = p.id ORDER BY id FOR SHARE;
    PERFORM 1 FROM public."Refund" WHERE payment_id = p.id ORDER BY id FOR SHARE;
    IF EXISTS (SELECT 1 FROM public."PaymentRefundRequest" WHERE payment_id = p.id
               AND (status IS NULL OR status IN ('pending','requires_action')))
       OR EXISTS (SELECT 1 FROM public."Refund" WHERE payment_id = p.id
                  AND (refund_status IS NULL OR refund_status IN ('pending','requires_action')))
       THEN RETURN 'unknown'; END IF;
  END IF;

  due := price - p_paid_cents;
  SELECT * INTO i FROM public."BusinessInvoice"
   WHERE id = p_invoice_id AND business_user_id = p_business_id FOR UPDATE;
  IF NOT FOUND OR i.started_by IS DISTINCT FROM 'business'
     OR i.status NOT IN ('sent','viewed','overdue') OR i.paid_at IS NOT NULL
     OR i.gig_id IS NOT NULL OR i.quote_id IS NOT NULL OR i.quote_part IS NOT NULL
     OR i.plan_post_id IS NOT NULL OR i.plan_request_id IS NOT NULL
     OR i.crew_day_link_id IS NOT NULL OR i.crew_day_booking_id IS NOT NULL
     OR i.recipient_user_id IS DISTINCT FROM p_customer_id
     OR (p_customer_id IS NULL) <> (i.pay_link_token IS NOT NULL)
     OR i.way_in IS DISTINCT FROM (CASE WHEN p_customer_id IS NULL THEN 'pay_link' ELSE 'invoice' END)
     OR upper(i.currency) IS DISTINCT FROM 'USD'
     OR i.fee_basis IS NULL OR i.fee_basis NOT IN ('own','pantopus')
     OR (p_deposit_id IS NOT NULL AND i.fee_basis IS DISTINCT FROM p_basis)
     OR (p_deposit_id IS NULL AND p_customer_id IS NULL AND i.fee_basis <> 'own')
     OR i.refunded_cents <> 0 OR i.total_cents <> i.subtotal_cents::bigint + i.tax_cents
     OR due < 50 OR i.subtotal_cents < due
     OR i.line_items->0->'amount_cents' IS DISTINCT FROM to_jsonb(due)
     OR coalesce(i.line_items->0->'quantity','1'::jsonb) <> '1'::jsonb
     THEN RETURN 'changed'; END IF;
  IF NOT already THEN
    UPDATE public."Booking" SET balance_invoice_id = i.id WHERE id = b.id;
  END IF;
  RETURN 'linked';
END
$$;
REVOKE ALL ON FUNCTION public.link_booking_balance(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_booking_balance(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid, integer, text) TO service_role;
