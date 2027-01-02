-- A Crew Day visit's price has its sales tax inside. Both checks below asked that the tax, worked out forward from the work, add up to that price to the
-- cent. One whole-dollar price in twelve has no such split ($40.00 at 8.8%), and a home with it couldn't book. Now the work is the price without the tax, to the
-- nearest cent, and the tax is the rest: businessMoney/refunds.splitVisit. A price that had an exact split has the same one.
-- check_crew_visit_invoice comes from 20261231130350 and settle_payment_refund_wallet from 20261231130647; one line of each changes.
-- Backwards compatible: yes. Same functions, arguments, grants and locks, no table, column or row. Whatever passed before passes, with the same cents.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.check_crew_visit_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t jsonb := NEW.crew_visit_terms;
  tax jsonb := t->'tax';
  saved jsonb;
  d public."CrewDay";
  b public."CrewDayBooking";
  rate numeric;
  pct numeric;
  fields constant text[] := ARRAY['version','service','service_date','jurisdiction_code','jurisdiction_name',
    'checked_at','effective_from','effective_through','tax_collected_by','treatment','tax_rate_bp','pretax_cents','tax_cents','total_cents'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The foreign key can still become null when a booking is removed. Never
    -- reattach a receipt to another visit or revise the agreed sale in place.
    IF OLD.crew_visit_terms IS DISTINCT FROM t OR (t IS NOT NULL AND (
      (NEW.crew_day_booking_id IS DISTINCT FROM OLD.crew_day_booking_id AND
        (NEW.crew_day_booking_id IS NOT NULL OR EXISTS (SELECT FROM public."CrewDayBooking" WHERE id = OLD.crew_day_booking_id)))
      OR (NEW.crew_day_booking_id IS NULL AND NEW.paid_at IS NULL AND NEW.status <> 'void')
      OR (NEW.business_user_id, NEW.subtotal_cents, NEW.tax_cents, NEW.total_cents, NEW.currency, NEW.fee_basis,
          NEW.fee_cents, NEW.discount_cents, NEW.tips_on, NEW.tip_cents)
        IS DISTINCT FROM
         (OLD.business_user_id, OLD.subtotal_cents, OLD.tax_cents, OLD.total_cents, OLD.currency, OLD.fee_basis,
          OLD.fee_cents, OLD.discount_cents, OLD.tips_on, OLD.tip_cents))) THEN
      RAISE EXCEPTION 'CREW_VISIT_TERMS_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF t IS NULL THEN RETURN NEW; END IF;

  -- Lock in day then visit order. A stale caller must reload, including after
  -- it wrote the determination to the option or claimed this hold.
  SELECT * INTO d FROM public."CrewDay" WHERE id = (t->>'day_id')::uuid AND business_user_id = NEW.business_user_id FOR SHARE NOWAIT;
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = NEW.crew_day_booking_id AND crew_day_id = d.id FOR SHARE NOWAIT;
  saved := b.line_items #> '{0,tax_basis}';
  IF (d.id IS NOT NULL AND b.id IS NOT NULL AND b.status IN ('booked','on_the_way','done','payment_failed') AND d.kind = 'offer' AND d.service <> 'other'
      AND d.timezone = 'America/Los_Angeles' AND b.consent_at IS NOT NULL AND b.quote_accepted_at IS NOT NULL
      AND b.quote_scope IS NULL AND b.extra IS NULL AND cardinality(b.add_on_ids) = 0
      AND jsonb_array_length(b.line_items) = 1 AND b.line_items#>>'{0,kind}' = 'option'
      AND b.line_items#>>'{0,id}' = b.option_id AND b.line_items#>'{0,price_cents}' = to_jsonb(b.price_cents)
      AND t->>'day_version' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (t->>'day_version')::timestamptz = d.updated_at
      AND t->>'booking_version' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (t->>'booking_version')::timestamptz = b.updated_at
      AND t->>'location_revision' ~ '^[a-f0-9]{64}$'
      AND (t->'package_revision' = 'null'::jsonb OR t->>'package_revision' ~ '^[a-f0-9]{64}$')
      AND saved->'quote_no' = t->'quote_no' AND saved->'package_revision' = t->'package_revision'
      AND saved->>'location_revision' = t->>'location_revision'
      AND saved->'fees' = jsonb_build_object('fee_basis', NEW.fee_basis, 'fee_pct', t->'fee_pct', 'card_fee_by', t->>'card_fee_by')
      AND t = jsonb_build_object('v', 1, 'day_id', d.id, 'day_version', t->>'day_version', 'booking_id', b.id,
        'booking_version', t->>'booking_version', 'option_id', b.option_id, 'quote_no', nullif(b.quote_no, 0),
        'package_revision', t->>'package_revision', 'location_revision', t->>'location_revision',
        'fee_basis', NEW.fee_basis, 'fee_pct', t->'fee_pct', 'card_fee_by', t->>'card_fee_by', 'tax', tax)
      AND jsonb_typeof(t->'fee_pct') = 'number' AND t->>'card_fee_by' IN ('business','pantopus')
      AND NEW.fee_basis IN ('own','pantopus') AND NEW.currency = 'usd' AND NEW.way_in = 'invoice'
      AND NEW.tips_on = false AND NEW.tip_cents = 0 AND NEW.discount_cents = 0
      AND CASE WHEN b.card_customer_id IS NOT NULL OR b.household_user_id IS NULL
        THEN NEW.recipient_user_id IS NULL AND NEW.guest_token_hash IS NOT NULL AND NEW.guest_email = b.contact_email
        ELSE NEW.recipient_user_id = b.household_user_id AND NEW.guest_token_hash IS NULL END
      AND NEW.payment_id IS NULL AND NEW.stripe_payment_intent_id IS NULL AND NEW.status = 'sent'
      AND NEW.crew_day_link_id IS NULL AND NEW.quote_id IS NULL AND NEW.gig_id IS NULL AND NEW.plan_post_id IS NULL
      AND NEW.total_cents = b.price_cents AND NEW.tax_cents = b.tax_cents AND NEW.subtotal_cents + NEW.tax_cents = NEW.total_cents
      AND NEW.subtotal_cents > 0 AND jsonb_typeof(tax) = 'object' AND tax ?& fields AND tax - fields = '{}'::jsonb
      AND tax - 'checked_at' = (saved->'tax') - 'checked_at'
      AND tax->>'service' = d.service AND tax->>'service_date' = b.service_date::text
      AND tax->>'tax_collected_by' IN ('crew','pantopus') AND tax->>'treatment' IN ('taxable','exempt')
      AND tax->'total_cents' = to_jsonb(NEW.total_cents) AND tax->'tax_cents' = to_jsonb(NEW.tax_cents)
      AND tax->'pretax_cents' = to_jsonb(NEW.subtotal_cents) AND jsonb_typeof(tax->'tax_rate_bp') = 'number'
      AND tax->>'checked_at' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (tax->>'checked_at')::timestamptz <= clock_timestamp()
      AND b.service_date BETWEEN (tax->>'effective_from')::date AND (tax->>'effective_through')::date
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['version','jurisdiction_code','jurisdiction_name']) k
        WHERE jsonb_typeof(tax->k) <> 'string' OR char_length(btrim(tax->>k)) NOT BETWEEN 1 AND 100)
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'CREW_VISIT_TERMS_CHANGED' USING ERRCODE = '23514';
  END IF;
  rate := (tax->>'tax_rate_bp')::numeric;
  pct := (t->>'fee_pct')::numeric;
  IF (rate BETWEEN 0 AND 10000 AND rate = trunc(rate) AND (rate = 0) = (tax->>'treatment' = 'exempt')
      AND round(NEW.total_cents::numeric * 10000 / (10000 + rate)) = NEW.subtotal_cents
      AND pct BETWEEN 0 AND 100 AND pct = round(pct, 2)
      AND floor(NEW.subtotal_cents * pct / 100) = NEW.fee_cents) IS NOT TRUE THEN
    RAISE EXCEPTION 'CREW_VISIT_PRICE_CHANGED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_crew_visit_invoice() FROM PUBLIC, anon, authenticated;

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
      OR round(p.amount_total::numeric*10000/(10000+rate))<>pretax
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

COMMIT;
