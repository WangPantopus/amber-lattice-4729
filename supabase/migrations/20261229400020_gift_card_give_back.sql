-- When Pantopus gives a gift card's purchase back, only what is still on the card goes back, and the card ends with it. What was
-- spent stays with the business: its payment, refunded in part, is paid out at the share worked out anew for what is left
-- (services/businessMoney/refunds.repriceAfterPartialRefund), as an invoice's or a storefront order's is.
-- Backwards compatible: yes. One function that also takes a gift card's purchase; everything else in it is as it was.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_payment_release_after_partial_refund(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; tx public."WalletTransaction";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- A task's payment (gig_id set) settles through its own fenced path; nothing here may touch it.
 IF p.gig_id IS NOT NULL OR p.sold_type IS NULL
  OR p.sold_type NOT IN ('invoice', 'pay_link', 'booking', 'package', 'plan_spot', 'plan_bill', 'catalog_order', 'gift_card')
  OR p.payment_type NOT IN ('gig_payment', 'booking_payment', 'package_payment', 'plan_payment')
  OR (p.payment_type = 'gig_payment' AND coalesce(p.metadata->>'type', '') NOT IN ('invoice_payment', 'catalog_order', 'gift_card'))
  OR ((p.sold_type = 'catalog_order') <> (p.metadata->>'type' IS NOT DISTINCT FROM 'catalog_order'))
  OR ((p.sold_type = 'gift_card') <> (p.metadata->>'type' IS NOT DISTINCT FROM 'gift_card')) THEN
  RETURN jsonb_build_object('error', 'NOT_BUSINESS_PAYMENT'); END IF;
 -- The wallet is in US dollars: a payment charged in any other currency is never paid out at face value.
 IF lower(coalesce(p.currency, 'usd')) <> 'usd' THEN RETURN jsonb_build_object('error', 'NOT_USD'); END IF;
 -- Already paid out by this function: the same answer again.
 IF p.payment_status = 'transferred' AND p.transfer_status = 'wallet_credited' THEN
  SELECT * INTO tx FROM public."WalletTransaction" WHERE idempotency_key = 'gig_income:' || p.id;
  IF FOUND THEN RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', false); END IF;
 END IF;
 IF p.payment_status IS DISTINCT FROM 'refunded_partial' THEN RETURN jsonb_build_object('error', 'NOT_REFUNDED_IN_PART'); END IF;
 IF coalesce(p.refunded_amount, 0) <= 0 OR p.refunded_amount >= p.amount_total THEN
  RETURN jsonb_build_object('error', 'NOT_REFUNDED_IN_PART'); END IF;
 IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL THEN
  RETURN jsonb_build_object('error', 'ALREADY_TRANSFERRED'); END IF;
 -- A dispute that is won or lost is over. What a lost one took is in refunded_amount, so only what is left is paid out.
 IF p.dispute_id IS NOT NULL AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost') THEN RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
 IF EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = p.id AND status IN ('pending', 'requires_action'))
  OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
  RETURN jsonb_build_object('error', 'REFUND_IN_PROGRESS'); END IF;
 IF p.cooling_off_ends_at IS NULL OR p.cooling_off_ends_at > clock_timestamp() THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
 IF p.payout_after IS NOT NULL AND p.payout_after > clock_timestamp() THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
 -- The share must be re-priced for exactly what was refunded: a stale share is never paid out.
 IF (p.metadata->>'repriced_refunded_amount') IS DISTINCT FROM p.refunded_amount::text THEN
  RETURN jsonb_build_object('error', 'NOT_REPRICED'); END IF;
 IF p.amount_to_payee IS NULL OR p.amount_to_payee <= 0 OR p.amount_to_payee > p.amount_total - p.refunded_amount THEN
  RETURN jsonb_build_object('error', 'BAD_AMOUNT'); END IF;
 tx := public.wallet_credit_before_refund_fence(p.payee_id, p.amount_to_payee::bigint, 'gig_income',
  CASE p.sold_type
   WHEN 'plan_bill' THEN 'Plan bill paid'
   WHEN 'plan_spot' THEN 'Plan spot paid'
   WHEN 'booking' THEN 'Booking payment received'
   WHEN 'package' THEN 'Package payment received'
   WHEN 'pay_link' THEN 'Pay-link payment received'
   WHEN 'catalog_order' THEN 'Storefront order paid'
   WHEN 'gift_card' THEN 'Gift card sold'
   ELSE 'Invoice payment received' END,
  p.id, p.gig_id, p.payer_id, p.stripe_payment_intent_id, 'gig_income:' || p.id,
  jsonb_build_object('refunded_cents', p.refunded_amount, 'sold_type', p.sold_type));
 IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM p.amount_to_payee::bigint OR tx.user_id IS DISTINCT FROM p.payee_id THEN
  -- PT409, not 40001: the API layer retries a serialization failure without end, and this is no such failure.
  RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE = 'PT409'; END IF;
 UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = 'wallet_credited',
  transfer_completed_at = coalesce(transfer_completed_at, clock_timestamp()), updated_at = clock_timestamp()
  WHERE id = p.id RETURNING * INTO p;
 RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', true);
END $function$;
REVOKE ALL ON FUNCTION public.business_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_payment_release_after_partial_refund(uuid) TO service_role;

COMMIT;
