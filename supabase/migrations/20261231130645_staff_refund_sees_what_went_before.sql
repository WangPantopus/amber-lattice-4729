-- Backwards compatible: yes. One function keeps its signature, grants and answers; a server from before this never sends the
-- new key, and nothing changes for it.
--
-- Staff gives back a part of a payment after the payout too. What had been given back when they looked (`refunded_before`) was
-- compared here, but a paid out payment was then reserved by a second call that compared nothing, so a refund made in between
-- was not seen. `after_payout` beside it says that the payout doesn't stand in the way, and the comparison and the reservation
-- are one step under the payment's lock.
SET LOCAL lock_timeout='5s';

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
 -- The task first, as everything that stops a task or records its refund does.
 PERFORM 1 FROM public."Gig" WHERE id = (SELECT gig_id FROM public."Payment" WHERE id = p_payment_id) FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF NOT EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE request_key = p_request_key) THEN
  -- What was refunded when the person looked at it, for a new refund only: the same one again is answered as before.
  IF p_expected ? 'refunded_before' AND (p_expected->>'refunded_before')::integer IS DISTINCT FROM coalesce(p.refunded_amount, 0) THEN
   RETURN jsonb_build_object('error', 'REFUNDED_SINCE');
  END IF;
  IF NOT p_expected ? 'after_payout' AND (p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL
   OR p.payment_status IN ('transfer_scheduled', 'transfer_pending', 'transferred')
   OR EXISTS (SELECT FROM public."WalletTransaction" WHERE payment_id = p.id AND type IN ('gig_income', 'tip_income'))) THEN
   RETURN jsonb_build_object('error', 'PAID_OUT');
  END IF;
 END IF;
 RETURN public.reserve_payment_refund(p_payment_id, p_request_key, p_actor_id, p_actor_mode, p_amount, p_reason,
  p_description, p_expected - 'refunded_before' - 'after_payout', p_operation);
END $function$;

REVOKE ALL ON FUNCTION public.reserve_business_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
