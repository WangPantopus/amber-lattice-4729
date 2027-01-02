-- A shop order whose sales tax Pantopus collects, refunded after its payout: the shop's part is worked out again from what is left, as before a payout.
--   1. order_share_held_tax: that share for any amount refunded, in the same steps as businessMoney/refunds.repricedShare.
--   2. settle_payment_refund_wallet (20261231130569) takes back what the shop was paid less that share. In proportion, as until now, it kept part of
--      the tax's place: $100.00 and $8.90 tax, half of it paid by a gift card, $54.45 back after the payout left the shop $3.40, and $0 before one.
--   3. business_payment_close_without_share (20261231130567) doesn't close an order while the card fee its shop owes isn't reported.
-- Every other payment is taken back as before. No order carries such a tax until delivery or shipping opens. No table, no row and no backfill.
-- Backwards compatible: yes. Same RPCs, arguments, grants, locks and receipt checks; the server that runs now only reads an unknown `error` as "not closed".
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Null where the stored amounts or the card fee don't settle it.
CREATE OR REPLACE FUNCTION public.order_share_held_tax(
  p_total bigint, p_tip bigint, p_refunded bigint, p_fee_pct numeric, p_processing bigint, p_meta jsonb)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  whole text := '^[0-9]{1,9}$';
  held jsonb; held_cents bigint; paid_end bigint := p_total - coalesce(p_refunded, 0); tip bigint; sent bigint; sale bigint; fee bigint; card bigint; own bigint := 0; net bigint;
BEGIN
  IF p_meta->>'tax_collected_by' IS DISTINCT FROM 'pantopus' OR p_total <= 0 OR paid_end NOT BETWEEN 0 AND p_total
    OR p_fee_pct IS NULL OR p_fee_pct NOT BETWEEN 0 AND 100 OR NOT coalesce(p_meta->>'fulfillment_cents', '0') ~ whole THEN RETURN NULL; END IF;
  held := public.payment_held_tax('catalog_order', 'captured_hold', p_total, p_tip, coalesce(p_refunded, 0), p_meta);
  -- Without it the amounts don't fit together.
  IF held->>'goods_back_cents' IS NULL THEN RETURN NULL; END IF;
  held_cents := (held->>'held_cents')::bigint;
  tip := least(coalesce(p_tip, 0), paid_end);
  sent := least(coalesce(p_meta->>'fulfillment_cents', '0')::bigint, paid_end - tip - held_cents);
  sale := paid_end - tip - held_cents - sent;
  IF sent < 0 OR sale < 0 THEN RETURN NULL; END IF;
  fee := floor(sale::numeric * round(p_fee_pct * 100) / 10000);
  IF p_meta->>'card_fee_by' = 'business' OR (p_meta->>'tip_card_fee_by' = 'business' AND coalesce(p_tip, 0) > 0) THEN
    IF coalesce(btrim(p_meta->>'card_fee_reported_at'), '') = '' THEN RETURN NULL; END IF;
    card := CASE WHEN p_meta->>'card_fee_cents' ~ whole THEN (p_meta->>'card_fee_cents')::bigint ELSE coalesce(p_processing, 0) END;
    own := round(card::numeric * CASE WHEN p_meta->>'card_fee_by' = 'business' THEN paid_end ELSE tip END / p_total);
  END IF;
  net := paid_end - fee - held_cents;
  -- The card fee never comes out of the tax.
  net := net - least(own, net);
  RETURN CASE WHEN net >= 0 THEN net END;
END $$;

REVOKE ALL ON FUNCTION public.order_share_held_tax(bigint, bigint, bigint, numeric, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_share_held_tax(bigint, bigint, bigint, numeric, bigint, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.settle_payment_refund_wallet(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; recovery public."PaymentRefundRecovery"; w public."Wallet";
 s public."PaymentWalletSettlement"; target integer; paid integer; owed integer; basis integer:=0; income_count integer;
 left_out integer:=0;
 tx public."WalletTransaction"; credit public."WalletTransaction";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO s FROM public."PaymentWalletSettlement" WHERE payment_id=p.id FOR UPDATE;
 IF FOUND THEN
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RAISE EXCEPTION 'Settlement terms changed' USING ERRCODE='PT409'; END IF;
  basis:=s.refund_basis_cents;
  IF s.status='no_earnings' THEN RETURN jsonb_build_object('required',false); END IF;
  SELECT * INTO credit FROM public."WalletTransaction" WHERE id=s.wallet_transaction_id AND payment_id=p.id
   AND user_id=p.payee_id AND counterparty_id=p.payer_id AND gig_id=p.gig_id
   AND amount=s.amount_cents
   AND type=(CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
   AND direction='credit';
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN RAISE EXCEPTION 'Settlement credit proof missing' USING ERRCODE='PT409'; END IF;
 ELSE
  SELECT count(*) INTO income_count FROM public."WalletTransaction" WHERE payment_id=p.id
   AND type IN ('gig_income','tip_income') AND direction='credit';
  IF income_count>1 THEN RAISE EXCEPTION 'Legacy settlement credit is ambiguous' USING ERRCODE='PT409'; END IF;
  IF income_count=1 THEN
   SELECT * INTO credit FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit';
   IF credit.user_id IS DISTINCT FROM p.payee_id OR credit.counterparty_id IS DISTINCT FROM p.payer_id
    OR credit.gig_id IS DISTINCT FROM p.gig_id OR credit.amount IS DISTINCT FROM p.amount_to_payee
    OR credit.type IS DISTINCT FROM (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
    OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
    RAISE EXCEPTION 'Legacy settlement credit proof missing' USING ERRCODE='PT409'; END IF;
   -- A business payment refunded in part before its payout: what had been refunded then, which its share already leaves out.
   IF p.gig_id IS NULL AND jsonb_typeof(credit.metadata->'refunded_cents')='number' THEN
    left_out:=(credit.metadata->>'refunded_cents')::integer; END IF;
  END IF;
 END IF;
 IF credit.id IS NULL AND p.stripe_transfer_id IS NULL THEN RETURN jsonb_build_object('required',false); END IF;
 -- Refunds already deducted before residual credit must not be clawed back
 -- again. Cumulative floors make multiple partial refunds sum exactly.
 IF coalesce(p.refunded_amount,0)<basis THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
 target:=floor(coalesce(p.refunded_amount,0)::numeric*p.amount_to_payee/p.amount_total)
  -floor(basis::numeric*p.amount_to_payee/p.amount_total);
 SELECT * INTO recovery FROM public."PaymentRefundRecovery" WHERE payment_id=p.id FOR UPDATE;
 paid:=coalesce(recovery.recovered_amount,0);
 IF left_out>0 AND left_out<p.amount_total THEN
  IF coalesce(p.refunded_amount,0)<left_out THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
  basis:=left_out;
  -- The share was of what was left, so each later refund takes its part of that. Never less than was already recovered.
  target:=greatest(paid,floor((p.refunded_amount-left_out)::numeric*p.amount_to_payee/(p.amount_total-left_out)));
 END IF;
 -- Destination-priced visits keep the whole reported card cost on a
 -- nonzero balance. Proportional recovery changes the crew's take depending
 -- on whether the same refund arrives before or after the payout.
 IF p.metadata ? 'crew_day_booking_id'
    AND p.metadata ?| ARRAY['pretax_cents','tax_rate_bp','tax_collected_by'] THEN
  DECLARE
   terms jsonb := p.metadata;
   field text;
   rate integer;
   pretax integer;
   card integer;
   refunded integer := coalesce(p.refunded_amount,0);
   at_payout integer := 0;
   balance_cents integer;
   sale integer;
   sales_tax integer;
   commission integer;
   vendor_card integer;
   net integer;
  BEGIN
   -- Refuse incomplete snapshots instead of silently using legacy pricing.
   IF (p.sold_type='invoice' AND p.gig_id IS NULL AND coalesce(p.tip_cents,0)=0
       AND p.fee_pct BETWEEN 0 AND 100 AND p.amount_total BETWEEN 1 AND 99999999
       AND jsonb_typeof(terms->'crew_day_booking_id')='string'
       AND btrim(terms->>'crew_day_booking_id') <> ''
       AND terms->>'tax_collected_by' IN ('pantopus','crew')
       AND terms->>'card_fee_by' IN ('business','pantopus')
       AND terms->>'card_fee_source'='reported'
       AND jsonb_typeof(terms->'card_fee_reported_at')='string'
       AND btrim(terms->>'card_fee_reported_at') <> '') IS NOT TRUE THEN
    RAISE EXCEPTION 'Visit recovery needs verified settlement terms' USING ERRCODE='PT409';
   END IF;
   FOREACH field IN ARRAY ARRAY['pretax_cents','tax_rate_bp','tax_cents','card_fee_cents'] LOOP
    IF jsonb_typeof(terms->field) IS DISTINCT FROM 'number'
       OR terms->>field !~ '^[0-9]{1,8}$' THEN
     RAISE EXCEPTION 'Visit recovery needs integer settlement terms' USING ERRCODE='PT409';
    END IF;
   END LOOP;
   IF terms ? 'repriced_refunded_amount' THEN
    IF jsonb_typeof(terms->'repriced_refunded_amount') IS DISTINCT FROM 'number'
       OR terms->>'repriced_refunded_amount' !~ '^[0-9]{1,8}$' THEN
     RAISE EXCEPTION 'Visit refund basis unavailable' USING ERRCODE='PT409';
    END IF;
    at_payout:=(terms->>'repriced_refunded_amount')::integer;
   END IF;
   rate:=(terms->>'tax_rate_bp')::integer;
   pretax:=(terms->>'pretax_cents')::integer;
   card:=(terms->>'card_fee_cents')::integer;
   IF rate>10000 OR pretax+(terms->>'tax_cents')::integer<>p.amount_total
      OR (pretax::bigint*rate+5000)/10000<>(terms->>'tax_cents')::integer
      OR at_payout<0 OR at_payout>=p.amount_total OR refunded NOT BETWEEN at_payout AND p.amount_total
      OR (credit.id IS NOT NULL AND basis<>at_payout) THEN
    RAISE EXCEPTION 'Visit recovery terms do not match the payout' USING ERRCODE='PT409';
   END IF;

   -- Reconstruct both shares from the same snapshot. Do not collect a
   -- pre-payout refund again. What is left is split into work and tax to the
   -- nearest cent, and the tax is the rest, as in businessMoney/refunds.visitShare.
   FOREACH balance_cents IN ARRAY ARRAY[p.amount_total-at_payout,p.amount_total-refunded] LOOP
    sale:=round(balance_cents::numeric*10000/(10000+rate));
    sales_tax:=balance_cents-sale;
    commission:=floor(sale::numeric*round(p.fee_pct*100)/10000);
    vendor_card:=CASE WHEN terms->>'card_fee_by'='business' AND balance_cents>0 THEN card ELSE 0 END;
    net:=balance_cents-commission-vendor_card
      -CASE WHEN terms->>'tax_collected_by'='pantopus' THEN sales_tax ELSE 0 END;
    IF sales_tax<0 OR sale<commission+vendor_card THEN
     RAISE EXCEPTION 'Visit refund requires reconciliation' USING ERRCODE='PT409';
    END IF;
    IF balance_cents=p.amount_total-at_payout
       AND (p.amount_to_payee<>net OR p.amount_platform_fee<>commission) THEN
     RAISE EXCEPTION 'Visit payout share changed' USING ERRCODE='PT409';
    END IF;
   END LOOP;
   target:=p.amount_to_payee-net;
   basis:=at_payout;
  END;
 END IF;
 -- A shop order whose tax Pantopus holds: each part of a refund took its own tax along, so the share is worked out again.
 IF p.sold_type='catalog_order' AND p.gig_id IS NULL AND p.metadata->>'tax_collected_by'='pantopus' THEN
  DECLARE
   at_payout bigint:=0;
   share_then bigint;
   share_now bigint;
  BEGIN
   IF p.metadata ? 'repriced_refunded_amount' THEN
    IF p.metadata->>'repriced_refunded_amount' !~ '^[0-9]{1,8}$' THEN RAISE EXCEPTION 'Order refund basis unavailable' USING ERRCODE='PT409'; END IF;
    at_payout:=(p.metadata->>'repriced_refunded_amount')::bigint;
   END IF;
   IF at_payout>coalesce(p.refunded_amount,0) OR (credit.id IS NOT NULL AND basis<>at_payout) THEN
    RAISE EXCEPTION 'Order recovery terms do not match the payout' USING ERRCODE='PT409'; END IF;
   share_then:=public.order_share_held_tax(p.amount_total,p.tip_cents,at_payout,p.fee_pct,p.amount_processing_fee,p.metadata);
   share_now:=public.order_share_held_tax(p.amount_total,p.tip_cents,p.refunded_amount,p.fee_pct,p.amount_processing_fee,p.metadata);
   IF share_then IS NULL OR share_now IS NULL THEN RAISE EXCEPTION 'Order refund requires reconciliation' USING ERRCODE='PT409'; END IF;
   IF share_then<>p.amount_to_payee THEN RAISE EXCEPTION 'Order payout share changed' USING ERRCODE='PT409'; END IF;
   -- Never less than was taken back already: a cent of rounding is no debt the other way.
   target:=greatest(paid,share_then-share_now);
   basis:=at_payout;
  END;
 END IF;
 IF target<paid THEN RAISE EXCEPTION 'Refund recovery amount cannot regress' USING ERRCODE='PT409'; END IF;
 owed:=target-paid;
 IF p.stripe_transfer_id IS NULL AND owed>0 THEN
  SELECT * INTO w FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id FOR UPDATE;
  IF w.id IS NOT NULL AND NOT w.frozen AND w.balance>=owed THEN
   tx:=public.wallet_debit(p.payee_id,owed,'adjustment','Refund recovery',p.id,p.gig_id,p.payer_id,NULL,
    ('refund-wallet:'||p.id||':'||target)::varchar,jsonb_build_object('verified_refund_recovery',true,'refund_basis_cents',basis));
   IF tx.direction<>'debit' OR tx.amount<>owed OR tx.payment_id IS DISTINCT FROM p.id OR tx.user_id<>p.payee_id THEN
    RAISE EXCEPTION 'Wallet refund recovery receipt mismatch' USING ERRCODE='PT409'; END IF;
   paid:=paid+owed; owed:=0;
  END IF;
 END IF;
 INSERT INTO public."PaymentRefundRecovery"(payment_id,target_amount,recovered_amount,debt_amount,kind)
 VALUES(p.id,target,paid,owed,CASE WHEN p.stripe_transfer_id IS NOT NULL THEN 'stripe_transfer' ELSE 'wallet' END)
 ON CONFLICT(payment_id) DO UPDATE SET target_amount=EXCLUDED.target_amount,recovered_amount=EXCLUDED.recovered_amount,
  debt_amount=EXCLUDED.debt_amount,updated_at=clock_timestamp();
 UPDATE public."PaymentRefundRequest" SET reversal_status=CASE WHEN owed>0 THEN 'debt' ELSE 'succeeded' END,
  updated_at=clock_timestamp() WHERE payment_id=p.id AND operation='refund' AND status='succeeded';
 RETURN jsonb_build_object('target',target,'recovered',paid,'debt',owed);
END $function$;
REVOKE ALL ON FUNCTION public.settle_payment_refund_wallet(p_payment_id uuid) FROM PUBLIC, anon, authenticated;

-- As in 20261231130567, and not before the card fee is known.
CREATE OR REPLACE FUNCTION public.business_payment_close_without_share(p_payment_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p public."Payment";
BEGIN
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF p.gig_id IS NOT NULL OR p.sold_type IS DISTINCT FROM 'catalog_order' OR p.metadata->>'type' IS DISTINCT FROM 'catalog_order' THEN
    RETURN jsonb_build_object('error', 'NOT_A_SHOP_ORDER'); END IF;
  IF p.payment_status = 'transferred' AND p.transfer_completed_at IS NOT NULL AND p.amount_to_payee = 0 THEN
    RETURN jsonb_build_object('payment', to_jsonb(p), 'changed', false); END IF;
  IF p.payment_status NOT IN ('captured_hold', 'refunded_partial') THEN RETURN jsonb_build_object('error', 'NOT_WAITING'); END IF;
  IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL THEN RETURN jsonb_build_object('error', 'ALREADY_TRANSFERRED'); END IF;
  IF p.dispute_id IS NOT NULL AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost') THEN RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
  IF EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = p.id AND status IN ('pending', 'requires_action'))
    OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
    RETURN jsonb_build_object('error', 'REFUND_IN_PROGRESS'); END IF;
  IF p.cooling_off_ends_at IS NULL OR p.cooling_off_ends_at > clock_timestamp()
    OR (p.payout_after IS NOT NULL AND p.payout_after > clock_timestamp()) THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
  IF coalesce(p.refunded_amount, 0) > 0 AND (p.metadata->>'repriced_refunded_amount') IS DISTINCT FROM p.refunded_amount::text THEN
    RETURN jsonb_build_object('error', 'NOT_REPRICED'); END IF;
  -- Until the card company has said what the card cost, what the shop's share is isn't known.
  IF (p.metadata->>'card_fee_by' = 'business' OR (p.metadata->>'tip_card_fee_by' = 'business' AND coalesce(p.tip_cents, 0) > 0))
    AND coalesce(btrim(p.metadata->>'card_fee_reported_at'), '') = '' THEN RETURN jsonb_build_object('error', 'CARD_FEE_NOT_REPORTED'); END IF;
  IF p.amount_to_payee IS DISTINCT FROM 0
    OR (public.payment_held_tax(p.sold_type, p.payment_status::text, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'held_cents')::bigint <= 0 THEN
    RETURN jsonb_build_object('error', 'HAS_A_SHARE'); END IF;
  UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = NULL,
    transfer_completed_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p.id RETURNING * INTO p;
  RETURN jsonb_build_object('payment', to_jsonb(p), 'changed', true);
END $$;

REVOKE ALL ON FUNCTION public.business_payment_close_without_share(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_payment_close_without_share(uuid) TO service_role;
COMMIT;
