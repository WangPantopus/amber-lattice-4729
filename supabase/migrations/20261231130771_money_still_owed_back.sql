-- Backwards compatible: yes, and it goes in before the server that comes with it, as always: that server with the old functions would take the owner's kept
-- part of a deposit again when more of it is given back. Four functions keep their arguments, answers, owner and grants. Only a request's own payment reads anything new in them.
-- No table, column or row changes, and no money moves.
--
-- 1. note_dispute_owed: a dispute that we had lost is won, after the payee was paid. What the bank gives us back was owed to the payee as far as their share
--    goes. Of a deposit that is kept in part, and of a request that was called off, it is the payer's: then the payee is owed nothing of that. A request that reads
--    'refunded' may have been ended by that very dispute: then only what was really asked back of this payment is the payer's, and a refund that a lost dispute
--    ended counts as gone through only as far as the disputes that are still lost gave them as much (two disputes of one payment can end differently).
--    The same sum as sumsOf in services/dispatch/payments.js.
-- 2. dispatch_payment_release_after_partial_refund: a refund of what is left can be asked for and refused in one call, after the payout job looked and before
--    it pays. The payment then reads as before. So a refund that was refused in the last five minutes stops the payout for this run: the next one reads it.
-- 3. settle_payment_refund_wallet, 4. payment_payee_keeps: staff wrote down that the payer got the rest of a deposit another way (metadata.paid_outside), and
--    the owner has the part they keep. Is that rest given back at Stripe all the same, it comes out of Pantopus's part, and only what goes beyond that
--    out of the owner's.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.note_dispute_owed(p_payment_id uuid, p_cents integer)
 RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; d public."Dispatch"; n jsonb; was integer; owed integer; open_part integer; payers integer:=0; has integer; asked integer:=0;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 n:=p.dispute;
 IF n IS NULL THEN RETURN; END IF;
 was:=coalesce((n->>'owed_cents')::integer,0);
 owed:=CASE WHEN NOT EXISTS(SELECT FROM public.bank_disputes_in(n) b WHERE NOT public.bank_dispute_over(b.status)) THEN greatest(0,coalesce(p_cents,0)) ELSE 0 END;
 IF owed>0 AND p.sold_type='dispatch' AND p.sold_id IS NOT NULL AND NOT coalesce(p.metadata ? 'paid_outside',false) THEN
  SELECT * INTO d FROM public."Dispatch" WHERE id=p.sold_id;
  open_part:=p.amount_total-coalesce(p.refunded_amount,0);
  IF d.status='refunded' THEN
   -- As tookOf in services/paymentRefundService.js: a refund that ended because the bank took the money is done, as far as the disputes that are still lost, and
   -- were closed since it was asked for, gave the payer as much. (Stripe's times are whole seconds.)
   WITH r AS (SELECT q.created_at,q.amount_cents,q.status='succeeded' OR (q.status='canceled' AND coalesce(q.provider_status,'')='the bank took the money in a dispute'
      AND (SELECT coalesce(sum(b.amount_cents),0) FROM public.bank_disputes_in(n) b WHERE b.status='lost' AND (b.closed_at IS NULL OR b.closed_at::timestamptz>=date_trunc('second',q.created_at)))>=q.amount_cents) AS done,
      q.status='canceled' AND coalesce(q.provider_status,'') ~ '^refused:' AS ended FROM public."PaymentRefundRequest" q WHERE q.payment_id=p.id AND q.operation='refund'),
    back AS (SELECT greatest((SELECT max(created_at) FROM r WHERE done),(SELECT max(provider_created_at) FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND request_id IS NULL AND status='succeeded'),
     p.transfer_completed_at) AS at)
   SELECT coalesce(max(r.amount_cents),0) INTO asked FROM r,back WHERE NOT r.done AND NOT r.ended AND r.created_at>coalesce(back.at,'-infinity');
  END IF;
  payers:=CASE WHEN d.status IN ('cancelled','unfilled') THEN open_part
   WHEN d.status IN ('confirmed','recorded','refunded') AND d.dispatch_kind='item' AND (p.metadata->>'role'='deposit' OR d.deposit_payment_id=p.id)
    THEN greatest(0,open_part-least(p.amount_total,coalesce((d.completion_proof#>>'{deposit,kept_cents}')::integer,0))) ELSE 0 END;
  payers:=greatest(payers,least(open_part,asked));
  IF payers>0 THEN
   has:=(SELECT coalesce(sum(amount),0) FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income') AND direction='credit')
    -coalesce((SELECT recovered_amount FROM public."PaymentRefundRecovery" WHERE payment_id=p.id),0)
    +(SELECT coalesce(sum((g->>'cents')::integer),0) FROM jsonb_array_elements(coalesce(n->'paid_back','[]'::jsonb)) g);
   owed:=least(owed,greatest(0,open_part-payers-has));
  END IF;
 END IF;
 IF owed=was THEN RETURN; END IF;
 n:=(n-'owed_cents'-'owed_at')||CASE WHEN owed>0
  THEN jsonb_build_object('owed_cents',owed,'owed_at',CASE WHEN owed<was THEN n->'owed_at' END) ELSE '{}'::jsonb END;
 UPDATE public."Payment" SET dispute=n||jsonb_build_object('rev',coalesce((n->>'rev')::integer,0)+1) WHERE id=p_payment_id;
END $function$;

DO $do$
DECLARE
  one record;
  body text;
  places integer;
BEGIN
  IF to_regprocedure('public.payment_share_came_back(bigint,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'This file comes after 20261231130738 (what a payee keeps after a refund)';
  END IF;
  FOR one IN SELECT * FROM (VALUES
    ('public.dispatch_payment_release_after_partial_refund(uuid)',
      ' IF p.cooling_off_ends_at IS NULL OR', ' -- Refused just now: whoever pays it out looked before that. One that we ended, or that ended as the bank gave the money in a dispute, refused nothing.
 IF (SELECT r.status IN (''failed'', ''canceled'') AND r.updated_at > clock_timestamp() - interval ''5 minutes'' FROM public."PaymentRefundRequest" r
   WHERE r.payment_id = p.id AND r.operation = ''refund'' AND NOT (r.status = ''canceled'' AND coalesce(r.provider_status, '''') ~ ''^(refused:|the bank took the money in a dispute$)'')
   ORDER BY r.created_at DESC LIMIT 1) THEN RETURN jsonb_build_object(''error'', ''REFUND_JUST_REFUSED''); END IF;
 IF p.cooling_off_ends_at IS NULL OR'),
    ('public.settle_payment_refund_wallet(uuid)',
      ' -- Destination-priced visits keep the whole reported card cost on a', ' -- The payer got the rest another way, and the payee was paid only the part that is theirs: a refund takes from the other part first.
 IF coalesce(p.metadata ? ''paid_outside'',false) THEN
  target:=greatest(0,p.amount_to_payee-greatest(0,p.amount_total-coalesce(p.refunded_amount,0))); END IF;
 -- Destination-priced visits keep the whole reported card cost on a'),
    ('public.payment_payee_keeps(text,text,bigint,bigint,bigint,bigint,numeric,bigint,jsonb,boolean)',
      '  IF public.payment_share_came_back(p_refunded, p_meta) AND p_meta->>''original_to_payee_cents'' ~ whole', '  IF p_meta #>> ''{paid_outside,keeps_cents}'' ~ whole THEN RETURN greatest(0, least(total - back, (p_meta #>> ''{paid_outside,keeps_cents}'')::bigint)); END IF;
  IF public.payment_share_came_back(p_refunded, p_meta) AND p_meta->>''original_to_payee_cents'' ~ whole')
  ) AS list(fn, old_text, new_text) LOOP
    body := pg_get_functiondef(one.fn::regprocedure);
    -- Put in before: a practice database may run this file again.
    CONTINUE WHEN strpos(body, one.new_text) > 0;
    places := (length(body) - length(replace(body, one.old_text, ''))) / length(one.old_text);
    IF places <> 1 THEN
      RAISE EXCEPTION '% is not the one this file knows: what changes here is there % times, not once', one.fn, places;
    END IF;
    EXECUTE replace(body, one.old_text, one.new_text);
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION public.note_dispute_owed(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispatch_payment_release_after_partial_refund(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_payment_refund_wallet(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.payment_payee_keeps(text, text, bigint, bigint, bigint, bigint, numeric, bigint, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_payment_release_after_partial_refund(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.payment_payee_keeps(text, text, bigint, bigint, bigint, bigint, numeric, bigint, jsonb, boolean) TO service_role;

COMMIT;
