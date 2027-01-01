-- Backwards compatible: yes. Adds one service-only function. No existing
-- signature, policy, trigger or row changes at installation.
-- Use with link_booking_balance. The booking lock must precede the invoice
-- lock in both directions. A failed HTTP reply can follow a committed link.
CREATE FUNCTION public.void_unlinked_booking_bill(
  p_booking_id uuid, p_business_id uuid, p_invoice_id uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s' AS $$
DECLARE
  b public."Booking"%ROWTYPE;
  i public."BusinessInvoice"%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
  SELECT * INTO b FROM public."Booking"
   WHERE id = p_booking_id AND owner_type = 'business' AND owner_id = p_business_id
   FOR UPDATE;
  IF NOT FOUND OR b.owner_user_id IS DISTINCT FROM p_business_id
     OR b.cohost_of_booking_id IS NOT NULL OR b.policy_snapshot->>'quote_id' IS NOT NULL
     OR b.balance_invoice_id = p_invoice_id THEN RETURN false; END IF;

  -- Only the twenty deterministic ids from bookingMoney.billIdFor and
  -- invoicePayments.uuidFrom can be unsent balance bills for this booking.
  IF NOT EXISTS (
    SELECT FROM (
      SELECT encode(sha256(convert_to('booking-balance:' || b.id::text || ':' || n, 'UTF8')), 'hex') AS h
      FROM generate_series(0, 19) AS n
    ) AS candidates
    WHERE (left(h, 12) || '4' || substr(h, 14, 3) || 'a' || substr(h, 18, 15))::uuid = p_invoice_id
  ) THEN RETURN false; END IF;

  SELECT * INTO i FROM public."BusinessInvoice"
   WHERE id = p_invoice_id AND business_user_id = p_business_id FOR UPDATE;
  IF NOT FOUND OR i.started_by IS DISTINCT FROM 'business'
     OR i.status IS DISTINCT FROM 'sent' OR i.paid_at IS NOT NULL
     OR i.payment_id IS NOT NULL OR i.stripe_payment_intent_id IS NOT NULL
     OR i.checkout_payer_id IS NOT NULL OR i.checkout_hold_until IS NOT NULL
     OR i.claimed_by_user_id IS NOT NULL OR i.guest_token_hash IS NOT NULL
     OR i.refunded_cents IS DISTINCT FROM 0
     OR i.gig_id IS NOT NULL OR i.quote_id IS NOT NULL OR i.quote_part IS NOT NULL
     OR i.plan_post_id IS NOT NULL OR i.plan_request_id IS NOT NULL
     OR i.crew_day_link_id IS NOT NULL OR i.crew_day_booking_id IS NOT NULL
     OR i.recipient_user_id IS DISTINCT FROM b.invitee_user_id
     OR (b.invitee_user_id IS NULL) <> (i.pay_link_token IS NOT NULL)
     OR i.way_in IS DISTINCT FROM (CASE WHEN b.invitee_user_id IS NULL THEN 'pay_link' ELSE 'invoice' END)
     OR EXISTS (SELECT FROM public."Booking" WHERE balance_invoice_id = i.id)
     OR EXISTS (SELECT FROM public."Payment" WHERE sold_id = i.id AND sold_type IN ('invoice','pay_link'))
     THEN RETURN false; END IF;

  UPDATE public."BusinessInvoice" SET status = 'void' WHERE id = i.id AND status = 'sent';
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION public.void_unlinked_booking_bill(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_unlinked_booking_bill(uuid, uuid, uuid) TO service_role;
