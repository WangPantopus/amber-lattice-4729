-- Backwards compatible: yes. Two new functions, and claim_pay_link_invoice replaced with the same signature and the same
-- answers. No table or column changes. The deployed app calls only claim_pay_link_invoice, which answers it as before
-- until someone without an account holds a pay-link's checkout, which only the new app writes.
--
-- Someone without an account can pay a business (20261216020000 holds their rows):
--   claim_pay_link_invoice         also refuses while a guest holds the checkout, and clears a guest's name when a
--                                  signed-in payer takes it over.
--   claim_pay_link_invoice_guest   the same 10-minute checkout of a single-use pay-link, held by a guest: known by the
--                                  sha256 of their receipt token, never by an account.
--   claim_guest_purchase           saves a guest's paid purchase to the account that holds its claim, in one
--                                  transaction: the row's own account column, its payment's payer, and who claimed it.
--                                  Once. Never the business's own team, never while a refund is going through.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
 -- Another payer, signed in or a guest, holds the checkout right now.
 IF (inv.checkout_payer_id IS NOT NULL OR inv.guest_token_hash IS NOT NULL) AND inv.checkout_payer_id IS DISTINCT FROM p_payer_id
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
  guest_email = NULL, guest_name = NULL, guest_token_hash = NULL,
  status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END,
  payment_id = CASE WHEN drop_payment THEN NULL ELSE payment_id END,
  stripe_payment_intent_id = CASE WHEN drop_payment THEN NULL ELSE stripe_payment_intent_id END
 WHERE id = inv.id RETURNING * INTO inv;
 RETURN jsonb_build_object('ok', true, 'invoice', to_jsonb(inv));
END $function$;

COMMENT ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) IS
  'Wave A: the single-use pay-link''s checkout, held by one signed-in payer for p_hold_minutes; refuses the business''s own team, blocked people, a live hold of another payer or guest, and another payer''s payment that is not cancelled.';

CREATE OR REPLACE FUNCTION public.claim_pay_link_invoice_guest(p_invoice_id uuid, p_token_hash text, p_email text, p_name text, p_hold_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE inv public."BusinessInvoice"; pay public."Payment"; drop_payment boolean := false;
BEGIN
 IF p_invoice_id IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_token_hash IS NULL OR coalesce(p_email, '') = ''
  OR p_hold_minutes IS NULL OR p_hold_minutes < 1 OR p_hold_minutes > 30 THEN
  RETURN jsonb_build_object('error', 'invalid'); END IF;
 SELECT * INTO inv FROM public."BusinessInvoice" WHERE id = p_invoice_id FOR UPDATE;
 IF NOT FOUND OR inv.pay_link_token IS NULL OR inv.plan_post_id IS NOT NULL THEN
  RETURN jsonb_build_object('error', 'not_found'); END IF;
 IF inv.status = 'paid' THEN RETURN jsonb_build_object('error', 'already_paid'); END IF;
 IF inv.status = 'void' THEN RETURN jsonb_build_object('error', 'void'); END IF;
 -- A pay-link that is already someone's own is theirs alone to pay.
 IF inv.status NOT IN ('sent', 'viewed', 'overdue') OR inv.recipient_user_id IS NOT NULL THEN
  RETURN jsonb_build_object('error', 'unavailable'); END IF;
 IF (inv.checkout_payer_id IS NOT NULL OR inv.guest_token_hash IS DISTINCT FROM p_token_hash)
  AND inv.checkout_hold_until IS NOT NULL AND inv.checkout_hold_until > clock_timestamp() THEN
  RETURN jsonb_build_object('error', 'checkout_in_progress', 'hold_until', inv.checkout_hold_until); END IF;
 IF inv.payment_id IS NOT NULL THEN
  SELECT * INTO pay FROM public."Payment" WHERE id = inv.payment_id FOR UPDATE;
  IF FOUND AND (pay.payer_id IS NOT NULL OR pay.metadata->>'guest_ref' IS DISTINCT FROM left(p_token_hash, 32)) THEN
   IF pay.payment_status IS DISTINCT FROM 'canceled' THEN
    RETURN jsonb_build_object('error', 'release_required', 'payment_id', pay.id, 'payment_status', pay.payment_status);
   END IF;
   drop_payment := true;
  END IF;
 END IF;
 UPDATE public."BusinessInvoice" SET
  checkout_payer_id = NULL,
  checkout_hold_until = clock_timestamp() + make_interval(mins => p_hold_minutes),
  guest_email = p_email, guest_name = p_name, guest_token_hash = p_token_hash,
  status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END,
  payment_id = CASE WHEN drop_payment THEN NULL ELSE payment_id END,
  stripe_payment_intent_id = CASE WHEN drop_payment THEN NULL ELSE stripe_payment_intent_id END
 WHERE id = inv.id RETURNING * INTO inv;
 RETURN jsonb_build_object('ok', true, 'invoice', to_jsonb(inv));
END $function$;

COMMENT ON FUNCTION public.claim_pay_link_invoice_guest(uuid, text, text, text, integer) IS
  'Phase A: the single-use pay-link''s checkout, held by someone without an account (the sha256 of their receipt token) for p_hold_minutes.';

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
 ELSE
  UPDATE public."PlanRequest" SET user_id = p_user_id, claimed_by_user_id = p_user_id, updated_at = clock_timestamp() WHERE id = p_id;
 END IF;
 RETURN jsonb_build_object('ok', true, 'already', false, 'payment_id', pay.id);
END $function$;

COMMENT ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) IS
  'Phase A: saves a guest''s paid purchase (invoice, booking, package or plan) to an account, once and in one transaction.';

REVOKE ALL ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pay_link_invoice_guest(uuid, text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pay_link_invoice(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_pay_link_invoice_guest(uuid, text, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_guest_purchase(text, uuid, uuid, text) TO service_role;

COMMIT;
