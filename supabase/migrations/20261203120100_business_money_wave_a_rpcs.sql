-- Backwards compatible: yes. New functions only; no table, column or existing function changes. Deployed code never
-- calls them. Every one is SECURITY DEFINER, server-only (service_role), and refused to PUBLIC, anon and authenticated.
--
-- Wave A, unified business money (spec section 7, migration A2): the row locks every money boundary goes through.
--
--   business_insider                 is this person the business itself, or on its active team or seats? No one may
--                                    pay their own business (money invariant 6).
--   claim_pay_link_invoice           the 10-minute checkout of a single-use pay-link: one payer at a time, never a
--                                    second payer while another payer's payment could still go through.
--   business_payment_release_after_partial_refund
--                                    pays out a business payment refunded in part before its payout (an invoice, a
--                                    pay-link, a booking, a package, a plan spot or bill) at its re-priced share. A
--                                    task's payment (gig_id set) never reaches it; gig settlement is untouched.
--   lock_package_credit_for_refund   takes back the sessions a package refund pays for, under the credit's row lock,
--                                    so a redemption and a refund can't both use the same session.
--   restore_package_credit_after_refund
--                                    gives those sessions back when the refund did not go through (never above the
--                                    pack's total).
--
-- Deploy this migration before the backend that calls these functions.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_insider(p_business_user_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT p_business_user_id IS NOT NULL AND p_user_id IS NOT NULL AND (
  p_business_user_id = p_user_id
  OR EXISTS (SELECT 1 FROM public."BusinessTeam" t
   WHERE t.business_user_id = p_business_user_id AND t.user_id = p_user_id AND t.is_active)
  OR EXISTS (SELECT 1 FROM public."BusinessSeat" s JOIN public."SeatBinding" b ON b.seat_id = s.id
   WHERE s.business_user_id = p_business_user_id AND b.user_id = p_user_id AND s.is_active));
$function$;

COMMENT ON FUNCTION public.business_insider(uuid, uuid) IS
  'Wave A: true when the person is the business itself or on its active team or seats; they may not pay it.';

CREATE OR REPLACE FUNCTION public.claim_pay_link_invoice(p_invoice_id uuid, p_payer_id uuid, p_hold_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE inv public."BusinessInvoice"; pay public."Payment"; drop_payment boolean := false;
BEGIN
 IF p_invoice_id IS NULL OR p_payer_id IS NULL OR p_hold_minutes IS NULL OR p_hold_minutes < 1 OR p_hold_minutes > 30 THEN
  RETURN jsonb_build_object('error', 'invalid'); END IF;
 SELECT * INTO inv FROM public."BusinessInvoice" WHERE id = p_invoice_id FOR UPDATE;
 IF NOT FOUND OR inv.pay_link_token IS NULL OR inv.plan_post_id IS NOT NULL THEN
  RETURN jsonb_build_object('error', 'not_found'); END IF;
 IF inv.status = 'paid' THEN RETURN jsonb_build_object('error', 'already_paid'); END IF;
 IF inv.status = 'void' THEN RETURN jsonb_build_object('error', 'void'); END IF;
 IF inv.status NOT IN ('sent', 'viewed', 'overdue') THEN RETURN jsonb_build_object('error', 'unavailable'); END IF;
 IF inv.recipient_user_id IS NOT NULL AND inv.recipient_user_id <> p_payer_id THEN
  RETURN jsonb_build_object('error', 'unavailable'); END IF;
 IF public.business_insider(inv.business_user_id, p_payer_id) THEN
  RETURN jsonb_build_object('error', 'own_business'); END IF;
 IF EXISTS (SELECT 1 FROM public."UserBlock"
   WHERE (blocker_user_id = p_payer_id AND blocked_user_id = inv.business_user_id)
      OR (blocker_user_id = inv.business_user_id AND blocked_user_id = p_payer_id)) THEN
  RETURN jsonb_build_object('error', 'blocked'); END IF;
 -- Another payer holds the checkout right now.
 IF inv.checkout_payer_id IS NOT NULL AND inv.checkout_payer_id <> p_payer_id
  AND inv.checkout_hold_until IS NOT NULL AND inv.checkout_hold_until > clock_timestamp() THEN
  RETURN jsonb_build_object('error', 'checkout_in_progress', 'hold_until', inv.checkout_hold_until); END IF;
 -- Another payer's payment that could still go through: the server must settle it with Stripe first (capture it if
 -- it was authorized, or cancel it), and only a cancelled one is let go here.
 IF inv.payment_id IS NOT NULL THEN
  SELECT * INTO pay FROM public."Payment" WHERE id = inv.payment_id FOR UPDATE;
  IF FOUND AND pay.payer_id IS DISTINCT FROM p_payer_id THEN
   IF pay.payment_status IS DISTINCT FROM 'canceled' THEN
    RETURN jsonb_build_object('error', 'release_required', 'payment_id', pay.id, 'payment_status', pay.payment_status);
   END IF;
   drop_payment := true;
  END IF;
 END IF;
 UPDATE public."BusinessInvoice" SET
  checkout_payer_id = p_payer_id,
  checkout_hold_until = clock_timestamp() + make_interval(mins => p_hold_minutes),
  status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END,
  payment_id = CASE WHEN drop_payment THEN NULL ELSE payment_id END,
  stripe_payment_intent_id = CASE WHEN drop_payment THEN NULL ELSE stripe_payment_intent_id END
 WHERE id = inv.id RETURNING * INTO inv;
 RETURN jsonb_build_object('ok', true, 'invoice', to_jsonb(inv));
END $function$;

COMMENT ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) IS
  'Wave A: the single-use pay-link''s checkout, held by one signed-in payer for p_hold_minutes; refuses the business''s own team, blocked people, a live hold of another payer, and another payer''s payment that is not cancelled.';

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

COMMENT ON FUNCTION public.business_payment_release_after_partial_refund(uuid) IS
  'Wave A: pays out a business payment (invoice, pay_link, booking, package, plan_spot, plan_bill; never a task) refunded in part, at its re-priced share.';

CREATE OR REPLACE FUNCTION public.lock_package_credit_for_refund(p_credit_id uuid, p_sessions_to_revoke integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE c public."PackageCredit";
BEGIN
 SELECT * INTO c FROM public."PackageCredit" WHERE id = p_credit_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 IF p_sessions_to_revoke IS NULL OR p_sessions_to_revoke < 1 OR p_sessions_to_revoke > c.total THEN
  RETURN jsonb_build_object('error', 'invalid'); END IF;
 IF c.remaining < p_sessions_to_revoke THEN
  RETURN jsonb_build_object('error', 'sessions_used', 'remaining', c.remaining, 'total', c.total); END IF;
 UPDATE public."PackageCredit" SET remaining = remaining - p_sessions_to_revoke WHERE id = c.id RETURNING * INTO c;
 RETURN jsonb_build_object('ok', true, 'credit', to_jsonb(c));
END $function$;

COMMENT ON FUNCTION public.lock_package_credit_for_refund(uuid, integer) IS
  'Wave A: takes back the unused sessions a package refund pays for, under the credit''s row lock.';

CREATE OR REPLACE FUNCTION public.restore_package_credit_after_refund(p_credit_id uuid, p_sessions integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE c public."PackageCredit";
BEGIN
 SELECT * INTO c FROM public."PackageCredit" WHERE id = p_credit_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 IF p_sessions IS NULL OR p_sessions < 1 THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
 UPDATE public."PackageCredit" SET remaining = least(total, remaining + p_sessions) WHERE id = c.id RETURNING * INTO c;
 RETURN jsonb_build_object('ok', true, 'credit', to_jsonb(c));
END $function$;

COMMENT ON FUNCTION public.restore_package_credit_after_refund(uuid, integer) IS
  'Wave A: gives back sessions taken for a package refund that did not go through (never above the pack''s total).';

REVOKE ALL ON FUNCTION public.business_insider(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_package_credit_for_refund(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_package_credit_after_refund(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_insider(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_payment_release_after_partial_refund(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lock_package_credit_for_refund(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_package_credit_after_refund(uuid, integer) TO service_role;

COMMIT;
