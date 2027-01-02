-- Backwards compatible: yes. One new function that only the server may run, and the note on a sale (note_listing_sale_reversal) keeps one word it lost.
-- No table, column or stored row changes, and a server that doesn't know the new function goes on as before.
--
-- A Marketplace item paid by card and then refunded in part (by staff, or on Stripe's own pages) was paid out by no job: the seller waited for ever. Now what
-- is left is shared as the whole was, and the seller's part goes to their wallet once (backend/jobs/processPendingTransfers.js). The share is worked out here,
-- under the payment's lock, for exactly what was refunded by then, from the share it had before any refund (original_to_payee_cents).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.listing_payment_release_after_partial_refund(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; tx public."WalletTransaction"; v_left bigint; v_before bigint; v_share bigint;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p.gig_id IS NOT NULL OR p.payment_type IS DISTINCT FROM 'gig_payment' OR (p.metadata->>'type') IS DISTINCT FROM 'listing_offer_checkout'
  OR p.payee_id IS NULL OR p.payee_id = p.payer_id THEN
  RETURN jsonb_build_object('error', 'NOT_LISTING_PAYMENT'); END IF;
 -- The wallet is in US dollars: a payment charged in any other currency is never paid out at face value.
 IF lower(coalesce(p.currency, 'usd')) <> 'usd' THEN RETURN jsonb_build_object('error', 'NOT_USD'); END IF;
 -- Already paid out by this function: the same answer again.
 IF p.payment_status = 'transferred' AND p.transfer_status = 'wallet_credited' THEN
  SELECT * INTO tx FROM public."WalletTransaction" WHERE idempotency_key = 'gig_income:' || p.id;
  IF FOUND THEN RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', false); END IF;
 END IF;
 IF p.payment_status IS DISTINCT FROM 'refunded_partial' OR coalesce(p.refunded_amount, 0) <= 0 OR p.refunded_amount >= p.amount_total THEN
  RETURN jsonb_build_object('error', 'NOT_REFUNDED_IN_PART'); END IF;
 IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL
  OR EXISTS (SELECT FROM public."WalletTransaction" WHERE idempotency_key = 'gig_income:' || p.id) THEN
  RETURN jsonb_build_object('error', 'ALREADY_TRANSFERRED'); END IF;
 -- A dispute that is won or lost is over. What a lost one took is in refunded_amount, so only what is left is paid out.
 IF p.dispute_id IS NOT NULL AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost') THEN RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
 IF EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = p.id AND status IN ('pending', 'requires_action'))
  OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
  RETURN jsonb_build_object('error', 'REFUND_IN_PROGRESS'); END IF;
 IF coalesce(p.cooling_off_ends_at, p.created_at + interval '48 hours') > clock_timestamp()
  OR coalesce(p.payout_after, '-infinity') > clock_timestamp() THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
 -- What the buyer has reported stops the money (the job looks at it, and at the completed sale, before it asks).
 IF EXISTS (SELECT FROM public."ListingOffer" o WHERE o.id::text = p.metadata->>'offer_id'
  AND jsonb_typeof(o.handover->'problem') = 'object' AND o.handover->'problem'->>'solved_at' IS NULL) THEN
  RETURN jsonb_build_object('error', 'PROBLEM_OPEN'); END IF;
 v_left := p.amount_total - p.refunded_amount;
 v_before := coalesce((p.metadata->>'original_to_payee_cents')::bigint, p.amount_to_payee);
 v_share := least(v_left, round(v_before::numeric * v_left / p.amount_total));
 IF v_before IS NULL OR v_before <= 0 OR v_before > p.amount_total OR v_share <= 0 THEN RETURN jsonb_build_object('error', 'BAD_AMOUNT'); END IF;
 tx := public.wallet_credit_before_refund_fence(p.payee_id, v_share, 'gig_income', 'Marketplace sale',
  p.id, p.gig_id, p.payer_id, p.stripe_payment_intent_id, 'gig_income:' || p.id,
  jsonb_build_object('refunded_cents', p.refunded_amount));
 IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM v_share OR tx.user_id IS DISTINCT FROM p.payee_id THEN
  -- PT409, not 40001: the API layer retries a serialization failure without end, and this is no such failure.
  RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE = 'PT409'; END IF;
 UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = 'wallet_credited',
  amount_to_payee = v_share, amount_platform_fee = v_left - v_share,
  metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('repriced_refunded_amount', p.refunded_amount, 'original_to_payee_cents', v_before,
   'original_platform_fee_cents', coalesce((p.metadata->>'original_platform_fee_cents')::bigint, p.amount_platform_fee, 0)),
  transfer_completed_at = clock_timestamp(), updated_at = clock_timestamp()
  WHERE id = p.id RETURNING * INTO p;
 RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', true);
END $function$;
REVOKE ALL ON FUNCTION public.listing_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listing_payment_release_after_partial_refund(uuid) TO service_role;

-- A sale refunded in part stays noted as that once the rest is paid out. The note said nothing of a payment that is paid out, so the sale looked whole again.
CREATE OR REPLACE FUNCTION public.note_listing_sale_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE kind text := CASE NEW.payment_status::text
  WHEN 'refunded_full' THEN 'refunded' WHEN 'refund_pending' THEN 'refunded' WHEN 'refunded_partial' THEN 'part_refunded'
  WHEN 'transferred' THEN CASE WHEN NEW.refunded_amount > 0 AND NEW.refunded_amount < NEW.amount_total THEN 'part_refunded' END
  WHEN 'disputed' THEN 'disputed' WHEN 'canceled' THEN 'cancelled' END;
BEGIN
 UPDATE public."ListingOffer" SET reversal = kind, reversed_at = CASE WHEN kind IS NULL THEN NULL ELSE coalesce(reversed_at, clock_timestamp()) END
  WHERE sale_payment_id = NEW.id AND reversal IS DISTINCT FROM kind;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'What became of a payment was not noted on its sale: %', SQLERRM;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.note_listing_sale_reversal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_listing_sale_reversal() TO service_role;

COMMIT;
