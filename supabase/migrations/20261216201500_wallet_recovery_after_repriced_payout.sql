-- Backwards compatible: yes. One existing server-only function, same name, argument, answer and privileges. No table, column,
-- index, policy or data changes. A payment that was not refunded in part before its payout is recovered exactly as before.
--
--   * settle_payment_refund_wallet: a business payment refunded in part before its payout is paid out at a share re-priced for
--     what was left (business_payment_release_after_partial_refund notes the amount already refunded on the wallet credit). What
--     a later refund or a lost dispute takes back is now that share of what was left, so the earlier refund, which the payout
--     already left out, is not counted a second time.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RAISE EXCEPTION 'Settlement terms changed' USING ERRCODE='40001'; END IF;
  basis:=s.refund_basis_cents;
  IF s.status='no_earnings' THEN RETURN jsonb_build_object('required',false); END IF;
  SELECT * INTO credit FROM public."WalletTransaction" WHERE id=s.wallet_transaction_id AND payment_id=p.id
   AND user_id=p.payee_id AND counterparty_id=p.payer_id AND gig_id=p.gig_id
   AND amount=s.amount_cents
   AND type=(CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
   AND direction='credit';
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN RAISE EXCEPTION 'Settlement credit proof missing' USING ERRCODE='40001'; END IF;
 ELSE
  SELECT count(*) INTO income_count FROM public."WalletTransaction" WHERE payment_id=p.id
   AND type IN ('gig_income','tip_income') AND direction='credit';
  IF income_count>1 THEN RAISE EXCEPTION 'Legacy settlement credit is ambiguous' USING ERRCODE='40001'; END IF;
  IF income_count=1 THEN
   SELECT * INTO credit FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit';
   IF credit.user_id IS DISTINCT FROM p.payee_id OR credit.counterparty_id IS DISTINCT FROM p.payer_id
    OR credit.gig_id IS DISTINCT FROM p.gig_id OR credit.amount IS DISTINCT FROM p.amount_to_payee
    OR credit.type IS DISTINCT FROM (CASE WHEN p.payment_type='tip' THEN 'tip_income' ELSE 'gig_income' END)
    OR NOT EXISTS(SELECT FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id AND lower(currency)='usd') THEN
    RAISE EXCEPTION 'Legacy settlement credit proof missing' USING ERRCODE='40001'; END IF;
   -- A business payment refunded in part before its payout: what had been refunded then, which its share already leaves out.
   IF p.gig_id IS NULL AND jsonb_typeof(credit.metadata->'refunded_cents')='number' THEN
    left_out:=(credit.metadata->>'refunded_cents')::integer; END IF;
  END IF;
 END IF;
 IF credit.id IS NULL AND p.stripe_transfer_id IS NULL THEN RETURN jsonb_build_object('required',false); END IF;
 -- Refunds already deducted before residual credit must not be clawed back
 -- again. Cumulative floors make multiple partial refunds sum exactly.
 IF coalesce(p.refunded_amount,0)<basis THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='40001'; END IF;
 target:=floor(coalesce(p.refunded_amount,0)::numeric*p.amount_to_payee/p.amount_total)
  -floor(basis::numeric*p.amount_to_payee/p.amount_total);
 SELECT * INTO recovery FROM public."PaymentRefundRecovery" WHERE payment_id=p.id FOR UPDATE;
 paid:=coalesce(recovery.recovered_amount,0);
 IF left_out>0 AND left_out<p.amount_total THEN
  IF coalesce(p.refunded_amount,0)<left_out THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='40001'; END IF;
  basis:=left_out;
  -- The share was of what was left, so each later refund takes its part of that. Never less than was already recovered.
  target:=greatest(paid,floor((p.refunded_amount-left_out)::numeric*p.amount_to_payee/(p.amount_total-left_out)));
 END IF;
 IF target<paid THEN RAISE EXCEPTION 'Refund recovery amount cannot regress' USING ERRCODE='40001'; END IF;
 owed:=target-paid;
 IF p.stripe_transfer_id IS NULL AND owed>0 THEN
  SELECT * INTO w FROM public."Wallet" WHERE id=credit.wallet_id AND user_id=p.payee_id FOR UPDATE;
  IF w.id IS NOT NULL AND NOT w.frozen AND w.balance>=owed THEN
   tx:=public.wallet_debit(p.payee_id,owed,'adjustment','Refund recovery',p.id,p.gig_id,p.payer_id,NULL,
    ('refund-wallet:'||p.id||':'||target)::varchar,jsonb_build_object('verified_refund_recovery',true,'refund_basis_cents',basis));
   IF tx.direction<>'debit' OR tx.amount<>owed OR tx.payment_id IS DISTINCT FROM p.id OR tx.user_id<>p.payee_id THEN
    RAISE EXCEPTION 'Wallet refund recovery receipt mismatch' USING ERRCODE='40001'; END IF;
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

REVOKE ALL ON FUNCTION public.settle_payment_refund_wallet(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_payment_refund_wallet(uuid) TO service_role;

COMMIT;
