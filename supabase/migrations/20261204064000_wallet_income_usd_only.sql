-- Backwards compatible: yes. Same two functions, signatures and privileges; each gains one refusal. Deployed code
-- calls them as before, and every payment made so far in US dollars is credited exactly as before.
--
-- The wallet, every payout and every refund are in US dollars, and nothing converts a currency. The server now takes
-- prices and card payments in dollars only; these two functions hold the same rule where income reaches a wallet, as
-- the task settlement already does (settle_paid_gig_wallet_income):
--
--   wallet_credit                                   income for a payment (gig_income, tip_income) is refused unless the
--                                                   payment is in US dollars (a payment with no currency is in dollars,
--                                                   the column default)
--   business_payment_release_after_partial_refund  answers NOT_USD for such a payment
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.wallet_credit(p_user_id uuid,p_amount bigint,p_type character varying,p_description text DEFAULT NULL,
 p_payment_id uuid DEFAULT NULL,p_gig_id uuid DEFAULT NULL,p_counterparty_id uuid DEFAULT NULL,
 p_stripe_pi_id character varying DEFAULT NULL,p_idempotency_key character varying DEFAULT NULL,p_metadata jsonb DEFAULT '{}')
RETURNS public."WalletTransaction" LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public."Payment"; tx public."WalletTransaction";
BEGIN
 IF p_type IN ('gig_income','tip_income') AND p_payment_id IS NOT NULL THEN
  SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND OR p.payee_id IS DISTINCT FROM p_user_id OR p.payer_id IS DISTINCT FROM p_counterparty_id
   OR p.gig_id IS DISTINCT FROM p_gig_id OR p.amount_to_payee IS DISTINCT FROM p_amount OR p_amount<=0 THEN
   RAISE EXCEPTION 'Wallet income does not match payment' USING ERRCODE='40001'; END IF;
  -- The wallet is in US dollars: income from a payment charged in any other currency is never credited at face value.
  IF lower(coalesce(p.currency,'usd')) <> 'usd' THEN
   RAISE EXCEPTION 'Wallet income must be in US dollars' USING ERRCODE='22023'; END IF;
  SELECT * INTO tx FROM public."WalletTransaction" WHERE idempotency_key=p_idempotency_key;
  IF FOUND THEN
   IF tx.payment_id IS DISTINCT FROM p_payment_id OR tx.user_id IS DISTINCT FROM p_user_id OR tx.amount IS DISTINCT FROM p_amount
    OR tx.type IS DISTINCT FROM p_type OR tx.direction<>'credit' THEN
    RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE='40001'; END IF;
   RETURN tx;
  END IF;
  IF p.payment_status NOT IN ('captured_hold','transfer_scheduled') OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won') OR coalesce(p.refunded_amount,0)<>0
   OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action','succeeded')) THEN
   RAISE EXCEPTION 'Payment cannot be released while refund or dispute is active' USING ERRCODE='40001'; END IF;
 END IF;
 RETURN public.wallet_credit_before_refund_fence(p_user_id,p_amount,p_type,p_description,p_payment_id,p_gig_id,p_counterparty_id,
  p_stripe_pi_id,p_idempotency_key,p_metadata);
END $$;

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
  OR p.sold_type NOT IN ('invoice', 'pay_link', 'booking', 'package', 'plan_spot', 'plan_bill')
  OR p.payment_type NOT IN ('gig_payment', 'booking_payment', 'package_payment', 'plan_payment')
  OR (p.payment_type = 'gig_payment' AND p.metadata->>'type' IS DISTINCT FROM 'invoice_payment') THEN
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
 IF p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won' THEN RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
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
   ELSE 'Invoice payment received' END,
  p.id, p.gig_id, p.payer_id, p.stripe_payment_intent_id, 'gig_income:' || p.id,
  jsonb_build_object('refunded_cents', p.refunded_amount, 'sold_type', p.sold_type));
 IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM p.amount_to_payee::bigint OR tx.user_id IS DISTINCT FROM p.payee_id THEN
  RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE = '40001'; END IF;
 UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = 'wallet_credited',
  transfer_completed_at = coalesce(transfer_completed_at, clock_timestamp()), updated_at = clock_timestamp()
  WHERE id = p.id RETURNING * INTO p;
 RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', true);
END $function$;

-- Privileges are unchanged (both stay server-only); restated here, as every migration that defines such a function does.
REVOKE ALL ON FUNCTION public.wallet_credit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_credit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb)
  TO service_role;
REVOKE ALL ON FUNCTION public.business_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_payment_release_after_partial_refund(uuid) TO service_role;

COMMIT;
