-- Wave D (storefront orders): two existing server-only functions learn the storefront order's card payment
-- ("Payment".sold_type 'catalog_order', metadata.type 'catalog_order').
--
-- Backwards compatible: yes. Same names, arguments, answers and privileges. No table, column, index, policy or data
-- changes. Every call deployed code makes today is answered exactly as before: the only new behavior is for a kind
-- ('order') and a sale ('catalog_order') that nothing asked about until now.
--
--   * claim_guest_purchase: a guest's storefront order (p_kind 'order') can be saved to an account once its card was
--     charged, as an invoice, booking, package or plan already can. The account becomes the order's customer.
--   * business_payment_release_after_partial_refund: a storefront order's payment refunded in part is paid out at its
--     re-priced share, as an invoice's or a booking's is. A task's payment is refused as before.
--     Its one consistency error now carries PT409 (answered as a plain 409) where it carried 40001, which the API
--     layer retries without end; no server code reads either code.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.claim_guest_purchase(p_kind text, p_id uuid, p_user_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE v_hash text; v_owner uuid; v_claimed uuid; v_payment_id uuid; v_business uuid; v_post uuid; pay public."Payment";
BEGIN
 IF p_id IS NULL OR p_user_id IS NULL OR p_token_hash IS NULL THEN RETURN jsonb_build_object('error', 'INVALID'); END IF;
 IF p_kind = 'invoice' THEN
  SELECT guest_token_hash, recipient_user_id, claimed_by_user_id, payment_id, business_user_id INTO v_hash, v_owner, v_claimed, v_payment_id, v_business
   FROM public."BusinessInvoice" WHERE id = p_id FOR UPDATE;
 ELSIF p_kind = 'booking' THEN
  SELECT guest_checkout_token_hash, invitee_user_id, claimed_by_user_id, payment_id, owner_user_id INTO v_hash, v_owner, v_claimed, v_payment_id, v_business
   FROM public."Booking" WHERE id = p_id FOR UPDATE;
 ELSIF p_kind = 'package' THEN
  SELECT c.guest_token_hash, c.buyer_user_id, c.claimed_by_user_id, c.payment_id, k.owner_user_id INTO v_hash, v_owner, v_claimed, v_payment_id, v_business
   FROM public."PackageCredit" c JOIN public."BookingPackage" k ON k.id = c.package_id WHERE c.id = p_id FOR UPDATE OF c;
 ELSIF p_kind = 'plan' THEN
  SELECT r.guest_token_hash, r.user_id, r.claimed_by_user_id, r.payment_id, r.post_id, p.business_user_id INTO v_hash, v_owner, v_claimed, v_payment_id, v_post, v_business
   FROM public."PlanRequest" r JOIN public."Plan" p ON p.post_id = r.post_id WHERE r.id = p_id FOR UPDATE OF r;
 ELSIF p_kind = 'order' THEN
  -- A storefront order paid by card (Wave D). It keeps no separate "claimed by": the account it was saved to is its customer.
  SELECT guest_token_hash, customer_user_id, customer_user_id, payment_id, business_user_id INTO v_hash, v_owner, v_claimed, v_payment_id, v_business
   FROM public."BusinessOrder" WHERE id = p_id FOR UPDATE;
 ELSE RETURN jsonb_build_object('error', 'INVALID'); END IF;
 IF v_hash IS NULL OR v_hash <> p_token_hash THEN RETURN jsonb_build_object('error', 'INVALID'); END IF;
 -- The same person again gets the same answer; anyone else is told it is taken.
 IF v_owner = p_user_id AND v_claimed = p_user_id THEN RETURN jsonb_build_object('ok', true, 'already', true, 'payment_id', v_payment_id); END IF;
 IF v_owner IS NOT NULL OR v_claimed IS NOT NULL THEN RETURN jsonb_build_object('error', 'ALREADY_CLAIMED'); END IF;
 IF v_payment_id IS NULL THEN RETURN jsonb_build_object('error', 'PAYMENT_NOT_COMPLETE'); END IF;
 SELECT * INTO pay FROM public."Payment" WHERE id = v_payment_id FOR UPDATE;
 IF NOT FOUND OR pay.captured_at IS NULL THEN RETURN jsonb_build_object('error', 'PAYMENT_NOT_COMPLETE'); END IF;
 IF pay.payer_id IS NOT NULL OR NOT pay.is_guest THEN RETURN jsonb_build_object('error', 'ALREADY_CLAIMED'); END IF;
 IF public.business_insider(coalesce(v_business, pay.payee_id), p_user_id) THEN RETURN jsonb_build_object('error', 'OWN_BUSINESS'); END IF;
 -- A refund in progress froze the payment's terms, its payer among them.
 IF EXISTS (SELECT 1 FROM public."PaymentRefundRequest" WHERE payment_id = pay.id AND status IN ('pending', 'requires_action')) THEN
  RETURN jsonb_build_object('error', 'REFUND_IN_PROGRESS'); END IF;
 IF p_kind = 'plan' AND EXISTS (SELECT 1 FROM public."PlanRequest" WHERE post_id = v_post AND user_id = p_user_id) THEN
  RETURN jsonb_build_object('error', 'ALREADY_IN_PLAN'); END IF;

 UPDATE public."Payment" SET payer_id = p_user_id, updated_at = clock_timestamp() WHERE id = pay.id;
 -- Where it was already paid out, the wallet's record names the same payer, which a later refund checks.
 UPDATE public."WalletTransaction" SET counterparty_id = p_user_id WHERE payment_id = pay.id AND counterparty_id IS NULL;
 IF p_kind = 'invoice' THEN
  UPDATE public."BusinessInvoice" SET recipient_user_id = p_user_id, claimed_by_user_id = p_user_id WHERE id = p_id;
 ELSIF p_kind = 'booking' THEN
  UPDATE public."Booking" SET invitee_user_id = p_user_id, claimed_by_user_id = p_user_id, updated_at = clock_timestamp() WHERE id = p_id;
 ELSIF p_kind = 'package' THEN
  UPDATE public."PackageCredit" SET buyer_user_id = p_user_id, claimed_by_user_id = p_user_id WHERE id = p_id;
 ELSIF p_kind = 'order' THEN
  -- The order is the account's now: the guest's email and name leave it (bo_customer_or_guest allows one or the other).
  UPDATE public."BusinessOrder" SET customer_user_id = p_user_id, guest_email = NULL, guest_name = NULL, updated_at = clock_timestamp() WHERE id = p_id;
 ELSE
  UPDATE public."PlanRequest" SET user_id = p_user_id, claimed_by_user_id = p_user_id, updated_at = clock_timestamp() WHERE id = p_id;
 END IF;
 RETURN jsonb_build_object('ok', true, 'already', false, 'payment_id', pay.id);
END $function$;

COMMENT ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) IS
  'Phase A, Wave D: saves a guest''s paid purchase (invoice, booking, package, plan or storefront order) to an account, once and in one transaction.';

REVOKE ALL ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) TO service_role;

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
  OR p.sold_type NOT IN ('invoice', 'pay_link', 'booking', 'package', 'plan_spot', 'plan_bill', 'catalog_order')
  OR p.payment_type NOT IN ('gig_payment', 'booking_payment', 'package_payment', 'plan_payment')
  OR (p.payment_type = 'gig_payment' AND coalesce(p.metadata->>'type', '') NOT IN ('invoice_payment', 'catalog_order'))
  OR ((p.sold_type = 'catalog_order') <> (p.metadata->>'type' IS NOT DISTINCT FROM 'catalog_order')) THEN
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
