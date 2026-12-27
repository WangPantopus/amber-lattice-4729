-- Backwards compatible: yes. Additive only: one FeatureFlag row (off), one CHECK on "Payment" that accepts one more
-- value, two new functions nothing deployed calls. No table and no column. A backend from before this change never
-- writes the new value and never calls the function.
--
-- Real-World Dispatch, Stage 2, Sub-Wave 2B (A-PR7): the switch for paid individual help, and the one payment rail.
-- The CHECK reads "Payment" once under its lock; lock_timeout bounds the wait (as 20261219080405 did for the same
-- constraint), so it never queues payment writes behind a long transaction.
--
--  1. FeatureFlag `real_world_dispatch_paid_help`, off: Pool B (a person paid for non-regulated help) stays closed
--     until counsel has signed the independent-helper terms and the founder turns the row on. It also needs
--     `real_world_dispatch` on. While it is off no route offers, sets or routes paid individual help.
--  2. Payment.sold_type gains 'dispatch': the single rail for a dispatch's own money (paid individual help and Crew
--     Days here; item sales, rentals and their deposits in Sub-Wave 2C). The check is the list as it stands (last
--     written by 20261219080405) with that one value added.
--  3. dispatch_helpers_near: the people a private request may be put to (Pools A and B). Read by the server's router
--     only; a requester is never given its rows, only a count that is never below a floor.
--  4. dispatch_payment_release_after_partial_refund: what is left of a dispatch payment refunded in part is paid out
--     to its payee, once, for a dispatch that is confirmed or recorded. Called by the payout job only.

BEGIN;

SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('real_world_dispatch_paid_help', false, false, ARRAY[]::uuid[],
  'Stage 2 Dispatch, Pool B: paid individual help (non-regulated categories). Off until the independent-helper terms are signed off; also needs real_world_dispatch.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."Payment" DROP CONSTRAINT IF EXISTS payment_sold_type_check;
ALTER TABLE public."Payment" ADD CONSTRAINT payment_sold_type_check CHECK (sold_type IS NULL OR sold_type IN
  ('task', 'tip', 'invoice', 'plan_spot', 'booking', 'package', 'cancellation_fee', 'plan_bill', 'plan_tip',
   'pay_link', 'invoice_tip', 'booking_tip', 'booking_deposit', 'marketplace_order', 'catalog_order', 'gift_card',
   'dispatch'));

-- ── 3. Who may be asked ──────────────────────────────────────────────────────
-- The people who chose to be asked ("HelperPreference": the pool on, the category chosen, not paused, under the
-- month's cap) and are verified residents of a home within THEIR OWN radius of the requester's home. Never the
-- requester, anyone of the requester's home, a child or a teen by a home's record, or anyone with a block either
-- way. Nearest first, one row a person (their nearest verified home). The month's count is read as the claim
-- function reads it: a count kept under another month's key is last month's.
--
-- "Verified resident" here is the occupancy's own fact (active, verified, not by a household invite or an unproven
-- claim); the server checks each person again with its own reading before anyone is asked.
CREATE OR REPLACE FUNCTION public.dispatch_helpers_near(
  p_home_id uuid, p_pool text, p_category text, p_requester_id uuid, p_limit integer DEFAULT 40
) RETURNS TABLE (
  user_id uuid, home_id uuid, distance_meters integer, month_count integer, monthly_cap integer, rate jsonb,
  quiet_start time, quiet_end time
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_origin public.geography;
  v_month text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
BEGIN
  IF p_home_id IS NULL OR p_requester_id IS NULL OR p_category IS NULL OR p_pool IS NULL OR p_pool NOT IN ('favor', 'paid') THEN
    RAISE EXCEPTION 'dispatch_helpers_near: bad arguments' USING ERRCODE = '22023';
  END IF;
  SELECT h.location INTO v_origin FROM public."Home" h WHERE h.id = p_home_id;
  IF v_origin IS NULL THEN RETURN; END IF;

  RETURN QUERY
  SELECT n.user_id, n.home_id, n.distance_meters, n.month_count, n.monthly_cap, n.rate, n.quiet_start, n.quiet_end
  FROM (
    SELECT DISTINCT ON (hp.user_id)
      hp.user_id,
      ho.home_id,
      round(ST_Distance(h.location, v_origin))::integer AS distance_meters,
      CASE WHEN p_pool = 'favor'
        THEN CASE WHEN hp.favor_month_key = v_month THEN hp.favor_month_count ELSE 0 END
        ELSE CASE WHEN hp.paid_month_key = v_month THEN hp.paid_month_count ELSE 0 END END AS month_count,
      CASE WHEN p_pool = 'favor' THEN hp.favor_monthly_cap ELSE hp.paid_monthly_cap END AS monthly_cap,
      CASE WHEN p_pool = 'paid' THEN hp.rate_guidance -> p_category END AS rate,
      hp.quiet_hours_start_local AS quiet_start,
      hp.quiet_hours_end_local AS quiet_end
    FROM public."HelperPreference" hp
    JOIN public."HomeOccupancy" ho
      ON ho.user_id = hp.user_id
     AND ho.is_active = true
     AND ho.verification_status = 'verified'
     AND coalesce(ho.verification_source, '') NOT IN ('household', 'claim')
     AND coalesce(ho.age_band::text, 'adult') = 'adult'
     AND coalesce(ho.role_base::text, '') NOT IN ('guest', 'service_provider', 'restricted_member')
     AND (ho.start_at IS NULL OR ho.start_at <= now())
     AND (ho.access_start_at IS NULL OR ho.access_start_at <= now())
     AND (ho.end_at IS NULL OR ho.end_at > now())
     AND (ho.access_end_at IS NULL OR ho.access_end_at > now())
    JOIN public."Home" h ON h.id = ho.home_id AND h.location IS NOT NULL
    WHERE hp.paused = false
      AND hp.user_id <> p_requester_id
      AND h.id <> p_home_id
      AND CASE WHEN p_pool = 'favor'
            THEN hp.favors_enabled AND p_category = ANY (hp.favor_categories)
            ELSE hp.paid_help_enabled AND p_category = ANY (hp.paid_categories) END
      AND ST_DWithin(h.location, v_origin,
            (CASE WHEN p_pool = 'favor' THEN hp.favor_radius_miles ELSE hp.paid_radius_miles END) * 1609.344)
      AND NOT EXISTS (SELECT 1 FROM public."HomeOccupancy" same
                       WHERE same.home_id = p_home_id AND same.user_id = hp.user_id AND same.is_active = true)
      AND NOT public.dispatch_blocked(p_requester_id, hp.user_id)
    ORDER BY hp.user_id, ST_Distance(h.location, v_origin)
  ) n
  WHERE n.month_count < n.monthly_cap
  ORDER BY n.distance_meters, n.user_id
  LIMIT greatest(1, least(coalesce(p_limit, 40), 200));
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_helpers_near(uuid, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_helpers_near(uuid, text, text, uuid, integer) TO service_role;

COMMENT ON FUNCTION public.dispatch_helpers_near(uuid, text, text, uuid, integer) IS
  'Dispatch Stage 2 (2B): opted-in verified residents within their own radius of a home, for the server''s private router. Never exposed to a client.';

-- ── 4. What is left of a dispatch payment refunded in part is paid out ───────
-- Without this the rest waits for a person: the payout job pays a dispatch payment only when nothing of it was
-- refunded. It is what a part refund by the Pantopus team leaves the helper or the crew, and what keeps part of a
-- rental's deposit for its owner (Sub-Wave 2C: the deposit is taken whole and the rest given back).
-- The same shape as business_payment_release_after_partial_refund (20261219031348), which stays as it is and refuses
-- a dispatch payment. This one takes only a dispatch payment (sold_type 'dispatch', no task behind it), under the
-- payment's lock, and only when: its dispatch is confirmed or recorded (never paused, open or called off) and its
-- payee is named; it is refunded in part, with no refund in progress and no open dispute; its cooling-off and
-- payout_after have passed; and the server re-priced the payee's share for exactly what was refunded
-- (repriced_refunded_amount). The wallet credit is the fenced one every payout uses, under the payment's own key, so
-- it happens once. Never raises 40001 (PT409 where a receipt does not match).
CREATE OR REPLACE FUNCTION public.dispatch_payment_release_after_partial_refund(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; tx public."WalletTransaction"; v_status text;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- Only a dispatch's own payment: no task behind it, sold as 'dispatch', tagged so by the rail.
 IF p.gig_id IS NOT NULL OR p.sold_type IS DISTINCT FROM 'dispatch' OR p.sold_id IS NULL
  OR p.payment_type IS DISTINCT FROM 'gig_payment' OR (p.metadata->>'type') IS DISTINCT FROM 'dispatch' THEN
  RETURN jsonb_build_object('error', 'NOT_DISPATCH_PAYMENT'); END IF;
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
 -- The payee must be the one who did the work or owns the thing: a hold made before anyone accepted names the payer.
 IF coalesce((p.metadata->>'payee_pending')::boolean, false) OR p.payee_id IS NULL OR p.payee_id = p.payer_id THEN
  RETURN jsonb_build_object('error', 'PAYEE_PENDING'); END IF;
 -- Its dispatch is over and good: confirmed or recorded. Paused, open, called off or refunded: nothing is paid out.
 SELECT status INTO v_status FROM public."Dispatch" WHERE id = p.sold_id;
 IF v_status IS NULL OR v_status NOT IN ('confirmed', 'recorded') THEN RETURN jsonb_build_object('error', 'NOT_RELEASABLE'); END IF;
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
  'Paid for a request',
  p.id, p.gig_id, p.payer_id, p.stripe_payment_intent_id, 'gig_income:' || p.id,
  jsonb_build_object('refunded_cents', p.refunded_amount, 'sold_type', p.sold_type, 'dispatch_id', p.sold_id));
 IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM p.amount_to_payee::bigint OR tx.user_id IS DISTINCT FROM p.payee_id THEN
  -- PT409, not 40001: the API layer retries a serialization failure without end, and this is no such failure.
  RAISE EXCEPTION 'Wallet income receipt does not match' USING ERRCODE = 'PT409'; END IF;
 UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = 'wallet_credited',
  transfer_completed_at = coalesce(transfer_completed_at, clock_timestamp()), updated_at = clock_timestamp()
  WHERE id = p.id RETURNING * INTO p;
 RETURN jsonb_build_object('payment', to_jsonb(p), 'transaction', to_jsonb(tx), 'changed', true);
END $function$;

REVOKE ALL ON FUNCTION public.dispatch_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_payment_release_after_partial_refund(uuid) TO service_role;

COMMIT;
