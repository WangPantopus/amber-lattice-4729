-- Backwards compatible: yes. One new server-only function; no table, column or existing function changes. Deployed
-- code never calls it.
--
-- Wave A, business refunds "until the payout" (spec section 5A, founder decision W3): the business refunds a payment
-- only while it is still held. The route checks that when it starts, but the hourly payout can move the money in the
-- second before the refund is reserved, and the shared reservation (reserve_payment_refund) rightly accepts a paid-out
-- payment for Pantopus's own policy refunds. This function takes the payment's row lock first and refuses one that is
-- being paid out or was (a transfer state, a transfer, or a wallet credit for it), then reserves through the shared
-- function in the same transaction, so a refund and a payout of the same payment can never both happen. A retry of a
-- request already reserved answers as before. Refused to PUBLIC, anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reserve_business_payment_refund(p_payment_id uuid, p_request_key text, p_actor_id uuid,
 p_actor_mode text, p_amount integer, p_reason text, p_description text, p_expected jsonb, p_operation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF NOT EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE request_key = p_request_key) THEN
  IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL
   OR p.payment_status IN ('transfer_scheduled', 'transfer_pending', 'transferred')
   OR EXISTS (SELECT FROM public."WalletTransaction" WHERE payment_id = p.id AND type IN ('gig_income', 'tip_income')) THEN
   RETURN jsonb_build_object('error', 'PAID_OUT');
  END IF;
 END IF;
 RETURN public.reserve_payment_refund(p_payment_id, p_request_key, p_actor_id, p_actor_mode, p_amount, p_reason,
  p_description, p_expected, p_operation);
END $function$;

COMMENT ON FUNCTION public.reserve_business_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) IS
  'Wave A: reserves a business''s own refund only while its payment is still held (never once a payout started).';

REVOKE ALL ON FUNCTION public.reserve_business_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_business_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) TO service_role;

COMMIT;
