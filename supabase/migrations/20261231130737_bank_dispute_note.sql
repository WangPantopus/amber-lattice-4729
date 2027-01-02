-- Backwards compatible: yes. Two nullable columns that the backend before this one neither reads nor writes, new functions that only the
-- server calls, and four existing ones with the same name, arguments, answers, messages and privileges. A payment without a note goes
-- through those as before, but for one repair: after a dispute was lost, a refund no longer fails on what the bank took, or drops it.
--
-- How a dispute changes money: a message of Stripe only says "look at this dispute". The server reads how it stands at Stripe now, and
-- settle_payment_dispute or settle_campaign_dispute works out, under the row's lock, what the row, its books and its payout should be,
-- and writes the difference. So the order of the messages doesn't matter, and the same one twice writes nothing. `p_rev` is the version
-- of the note that was there before Stripe was asked: when another look was written since, this one is refused and starts again.
--
-- What the bank last said about a disputed charge: its deadline, reason, amount and state, and what staff did about it
-- (backend/services/disputeDesk.js, the only writer). It isn't in "Payment".metadata, which many steps write back whole from an
-- earlier read, and "AdCampaign" (a mail campaign's charge has no Payment row) has no such field at all.
-- Both tables keep the access they have: a "Payment" is read by the backend alone, and no client has a grant on "AdCampaign".

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- settle_payment_refund_wallet is replaced below by its newest body with the disputes added. On an older one that body would be lost.
DO $guard$
DECLARE live text:=pg_get_functiondef('public.settle_payment_refund_wallet(uuid)'::regprocedure);
BEGIN
 IF position('order_share_held_tax' IN live)=0 OR position('round(p.amount_total::numeric*10000/(10000+rate))<>pretax' IN live)=0 THEN
  RAISE EXCEPTION 'This file comes after 20261231130647 (refund of a shop order after its payout) and 20261231130649 (visit price to the cent): settle_payment_refund_wallet doesn''t have both yet';
 END IF;
 live:=pg_get_functiondef('public.business_insights_payments_summary(uuid,text[],timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure);
 IF position('gig_fee,state' IN live)=0 OR position('payment_held_tax' IN live)=0 THEN
  RAISE EXCEPTION 'This file comes after 20261231130580 (Insights count the fee that was taken): business_insights_payments_summary isn''t that one yet';
 END IF;
 -- And a later one, which counts what a payee keeps after a refund, has to come after this file and have `seen` in it: here it would be lost.
 IF position('payment_payee_keeps' IN live)>0 THEN
  RAISE EXCEPTION 'business_insights_payments_summary already counts what a payee keeps (payment_payee_keeps): that file has to come after this one, and start from its body';
 END IF;
 IF to_regprocedure('public.order_app_payments(uuid[])') IS NULL THEN live:='';
 ELSE live:=pg_get_functiondef('public.order_app_payments(uuid[])'::regprocedure); END IF;
 IF position('going_back' IN live)=0 THEN
  RAISE EXCEPTION 'This file comes after 20261231130735 (a counter payment is the order''s money): order_app_payments isn''t that one yet';
 END IF;
END $guard$;

ALTER TABLE public."Payment" ADD COLUMN IF NOT EXISTS dispute jsonb;
ALTER TABLE public."AdCampaign" ADD COLUMN IF NOT EXISTS dispute jsonb;

COMMENT ON COLUMN public."Payment".dispute IS
  'The bank''s dispute of this charge as Stripe last told it, and what staff did: {rev, id, status, reason, amount_cents, currency, due_by, event_at, told_at, reminded_at, sent, ...}. Written by services/disputeDesk.js alone. For staff: never sent to the payer or the payee.';
COMMENT ON COLUMN public."AdCampaign".dispute IS
  'The same note for the charge that funded this campaign (services/disputeDesk.js).';

-- ─── What a note says ───────────────────────────────────────────────────────

-- Every dispute of a charge that is known, as (id, status, amount_cents, closed_at): the one that staff look at now, and the others (`earlier`).
CREATE OR REPLACE FUNCTION public.bank_disputes_in(p_note jsonb)
 RETURNS TABLE(id text, status text, amount_cents bigint, closed_at text)
 LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT p_note->>'id',p_note->>'status',coalesce((p_note->>'amount_cents')::bigint,0),p_note->>'closed_at' WHERE p_note->>'id' IS NOT NULL
 UNION ALL
 SELECT e.key,e.value->>'status',coalesce((e.value->>'amount_cents')::bigint,0),e.value->>'closed_at' FROM jsonb_each(coalesce(p_note->'earlier','{}'::jsonb)) e
$function$;

CREATE OR REPLACE FUNCTION public.bank_dispute_over(p_status text)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$ SELECT coalesce(p_status IN ('won','lost','warning_closed','prevented'),false) $function$;

-- What the payee must get back, kept in the note until an admin writes down that they have it. Of the whole charge, whichever of its disputes
-- was lost or won last, and not while a bank still decides over one of them.
CREATE OR REPLACE FUNCTION public.note_dispute_owed(p_payment_id uuid, p_cents integer)
 RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n jsonb; was integer; owed integer;
BEGIN
 SELECT dispute INTO n FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF n IS NULL THEN RETURN; END IF;
 was:=coalesce((n->>'owed_cents')::integer,0);
 owed:=CASE WHEN NOT EXISTS(SELECT FROM public.bank_disputes_in(n) d WHERE NOT public.bank_dispute_over(d.status)) THEN greatest(0,coalesce(p_cents,0)) ELSE 0 END;
 IF owed=was THEN RETURN; END IF;
 n:=(n-'owed_cents'-'owed_at')||CASE WHEN owed>0
  THEN jsonb_build_object('owed_cents',owed,'owed_at',CASE WHEN owed<was THEN n->'owed_at' END) ELSE '{}'::jsonb END;
 UPDATE public."Payment" SET dispute=n||jsonb_build_object('rev',coalesce((n->>'rev')::integer,0)+1) WHERE id=p_payment_id;
END $function$;

-- ─── A payment ──────────────────────────────────────────────────────────────

-- What a disputed payment should be, from its refund receipts and its note, and the difference written. The caller says nothing of what
-- happened: an open dispute holds it, a lost one took its amount, any other end took nothing.
CREATE OR REPLACE FUNCTION public.apply_payment_dispute(p_payment_id uuid)
 RETURNS public."Payment"
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; was public."Payment"; charged bigint; given_back bigint; pending boolean; base bigint; taken bigint; total bigint;
 is_open boolean; paid boolean; held boolean;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND OR p.dispute IS NULL THEN RETURN p; END IF;
 was:=p;
 charged:=public.payment_captured_amount(p);
 SELECT coalesce(sum(amount_cents) FILTER(WHERE status='succeeded'),0),coalesce(bool_or(status IN ('pending','requires_action')),false)
  INTO given_back,pending FROM public."PaymentRefundReceipt" WHERE payment_id=p.id;
 SELECT coalesce(sum(d.amount_cents) FILTER(WHERE d.status='lost'),0),coalesce(bool_or(NOT public.bank_dispute_over(d.status)),false)
  INTO taken,is_open FROM public.bank_disputes_in(p.dispute) d;
 pending:=pending OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'));
 p.dispute_id:=p.dispute->>'id';
 p.dispute_status:=CASE WHEN is_open THEN (SELECT d.status FROM public.bank_disputes_in(p.dispute) d
   WHERE NOT public.bank_dispute_over(d.status) ORDER BY d.id=p.dispute->>'id' DESC,d.id LIMIT 1)
  WHEN taken>0 THEN 'lost' ELSE 'won' END;
 held:=p.payment_status IN ('captured_hold','transfer_scheduled','transfer_pending','transferred','refund_pending','refunded_partial','refunded_full','disputed');
 IF held OR taken>0 THEN
  -- Refunds from before they had receipts count as they stood when the dispute came.
  base:=greatest(given_back,coalesce((p.dispute->>'refunded_before')::bigint,0));
  total:=least(charged,base+taken);
  p.refunded_amount:=total;
  p.metadata:=CASE WHEN base+taken>charged THEN coalesce(p.metadata,'{}'::jsonb)||jsonb_build_object('dispute_excess_cents',base+taken-charged)
   ELSE p.metadata-'dispute_excess_cents' END;
  paid:=p.stripe_transfer_id IS NOT NULL OR EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id
   AND type IN ('gig_income','tip_income') AND direction='credit');
  -- An order that left its shop nothing was ended without a wallet line (business_payment_close_without_share), and stays ended. Was it
  -- nothing only for what the bank took, and that came back: it waits for its payout again, as nothing was paid.
  IF NOT paid AND p.sold_type='catalog_order' AND p.amount_to_payee=0 AND p.transfer_completed_at IS NOT NULL THEN
   IF NOT is_open AND NOT pending AND total<coalesce((p.metadata->>'repriced_refunded_amount')::bigint,0) THEN
    p.transfer_completed_at:=NULL; p.payment_status:='captured_hold';
   ELSE paid:=true; END IF;
  END IF;
  p.payment_status:=CASE WHEN base>=charged THEN 'refunded_full'
   WHEN is_open THEN 'disputed'
   WHEN pending THEN 'refund_pending'
   WHEN total>=charged THEN 'refunded_full'
   -- A business payment refunded in part is paid out at its new share: once that is done it is transferred.
   WHEN total>0 THEN CASE WHEN p.gig_id IS NULL AND p.transfer_completed_at IS NOT NULL
     AND p.metadata->>'repriced_refunded_amount'=total::text THEN 'transferred' ELSE 'refunded_partial' END
   WHEN p.payment_status IN ('captured_hold','transfer_scheduled','transfer_pending','transferred') THEN p.payment_status
   WHEN paid THEN 'transferred' ELSE 'captured_hold' END;
  -- Priced for what was left after a loss that stands no more, and not paid out yet: the whole share again.
  IF total=0 AND NOT paid AND NOT is_open AND NOT pending AND p.transfer_completed_at IS NULL AND p.metadata ? 'repriced_refunded_amount' THEN
   p.amount_to_payee:=coalesce((p.metadata->>'original_to_payee_cents')::integer,p.amount_to_payee);
   p.amount_platform_fee:=coalesce((p.metadata->>'original_platform_fee_cents')::integer,p.amount_platform_fee);
   p.metadata:=(p.metadata-ARRAY['repriced_refunded_amount','repriced_tax_cents','repriced_withheld_tax_cents','original_to_payee_cents',
     'original_platform_fee_cents','business_card_fee_cents'])
    ||CASE WHEN p.metadata->>'card_fee_by'='business' AND jsonb_typeof(p.metadata->'card_fee_cents')='number'
     THEN jsonb_build_object('business_card_fee_cents',p.metadata->'card_fee_cents')
     WHEN p.metadata->>'tip_card_fee_by'='business' AND jsonb_typeof(p.metadata->'tip_card_fee_cents')='number'
     THEN jsonb_build_object('business_card_fee_cents',p.metadata->'tip_card_fee_cents') ELSE '{}'::jsonb END;
  END IF;
 END IF;
 IF p IS DISTINCT FROM was THEN
  UPDATE public."Payment" SET payment_status=p.payment_status,refunded_amount=p.refunded_amount,dispute_id=p.dispute_id,
   dispute_status=p.dispute_status,metadata=p.metadata,amount_to_payee=p.amount_to_payee,amount_platform_fee=p.amount_platform_fee,transfer_completed_at=p.transfer_completed_at,
   updated_at=clock_timestamp() WHERE id=p.id;
 END IF;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp()
  WHERE id=p.gig_id AND payment_id=p.id AND payment_status IS DISTINCT FROM p.payment_status;
 -- The payee's wallet follows what the bank decided. While it decides, nothing more is taken or owed.
 IF is_open THEN
  PERFORM public.note_dispute_owed(p.id,0);
 ELSIF (held OR taken>0) AND (total>0 OR p.dispute ? 'lost_cents' OR p.dispute ? 'earlier'
   OR EXISTS(SELECT FROM public."PaymentRefundRecovery" WHERE payment_id=p.id)) THEN
  PERFORM public.settle_payment_refund_wallet(p.id);
 END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id;
 RETURN p;
END $function$;

CREATE OR REPLACE FUNCTION public.settle_payment_dispute(p_payment_id uuid, p_rev integer, p_note jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; was public."Payment"; n jsonb:=p_note; given_back bigint; by_bank bigint:=0;
BEGIN
 -- A task before its payment, as everywhere else.
 PERFORM 1 FROM public."Gig" WHERE id=(SELECT gig_id FROM public."Payment" WHERE id=p_payment_id) FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF coalesce((p.dispute->>'rev')::integer,0) IS DISTINCT FROM p_rev THEN RETURN jsonb_build_object('error','CHANGED'); END IF;
 was:=p;
 IF NOT n ? 'refunded_before' THEN
  -- The first look at its disputes. What is counted beyond the receipts is from before refunds had them, or the bank took it already.
  SELECT coalesce(sum(amount_cents),0) INTO given_back FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status='succeeded';
  IF p.dispute_status='lost' THEN
   by_bank:=greatest(0,coalesce(p.refunded_amount,0)-given_back);
   IF p.dispute_id=n->>'id' THEN
    by_bank:=least(by_bank,(n->>'amount_cents')::bigint);
    IF n->>'status'<>'lost' THEN n:=n||jsonb_build_object('lost_cents',by_bank); END IF;
   END IF;
  END IF;
  n:=n||jsonb_build_object('refunded_before',CASE WHEN coalesce(p.refunded_amount,0)-by_bank>given_back THEN p.refunded_amount-by_bank ELSE 0 END);
 END IF;
 IF n IS DISTINCT FROM p.dispute THEN
  UPDATE public."Payment" SET dispute=n||jsonb_build_object('rev',p_rev+1),
   -- When this dispute was answered. The answer to the bank's question isn't one to the dispute that came of it, nor to another one.
   dispute_evidence_submitted_at=CASE WHEN p.dispute IS NOT NULL AND (n->>'id' IS DISTINCT FROM p.dispute->>'id' OR n->>'grown_at' IS DISTINCT FROM p.dispute->>'grown_at')
    THEN (n->'sent'->>'at')::timestamptz ELSE dispute_evidence_submitted_at END
   WHERE id=p.id;
 END IF;
 -- A refund of ours that is still open, and what the bank took since it was asked for: so much of it the customer has. All of it: it ends here.
 -- A part: it stays open for a person, who gives the rest back at Stripe and closes it (paymentRefundService.closeByHand), and it is never sent by
 -- itself again, also when the bank gives the money back. Other code reads both marks in provider_status: their words don't change. One that is part
 -- of calling off a task ends with the task (finish_gig_stop). Should Stripe have made one after all, its receipt says so, and counts.
 UPDATE public."PaymentRefundRequest" r SET status=CASE WHEN t.took>=r.amount_cents THEN 'canceled' ELSE r.status END,
  provider_status=CASE WHEN t.took>=r.amount_cents THEN 'the bank took the money in a dispute'
   ELSE concat_ws(' ',nullif(regexp_replace(r.provider_status,'(^| )person$',''),''),'the bank took a part in a dispute, person') END,
  lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
  FROM (SELECT o.id,(SELECT coalesce(sum(d.amount_cents),0) FROM public.bank_disputes_in(n) d WHERE d.status='lost'
     AND coalesce(d.closed_at::timestamptz,'infinity')>=date_trunc('second',o.created_at)) took
    FROM public."PaymentRefundRequest" o WHERE o.payment_id=p.id AND o.operation='refund' AND o.status='pending' AND o.provider_refund_id IS NULL
     AND NOT EXISTS(SELECT FROM public."GigStopRequest" g WHERE g.id=o.id)) t
  WHERE r.id=t.id AND t.took>0 AND (t.took>=r.amount_cents OR coalesce(r.provider_status,'') NOT LIKE '%the bank took a part in a dispute, person');
 p:=public.apply_payment_dispute(p.id);
 RETURN jsonb_build_object('row',to_jsonb(p),'changed',p IS DISTINCT FROM was);
END $function$;

-- ─── A mail campaign ────────────────────────────────────────────────────────

-- The same for the charge that funded a campaign: its books hold the amount of each dispute while it is open or lost, and nothing of any
-- other end. A lost one empties the campaign for good: won later it stays stopped, and the business is owed what wasn't spent and didn't
-- reach them yet. `on_way` in the note: a refund of it that Stripe has sent and that hasn't arrived, {cents, fee}. Not owed meanwhile.
CREATE OR REPLACE FUNCTION public.settle_campaign_dispute(p_campaign_id uuid, p_rev integer, p_note jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' SET lock_timeout TO '5s'
AS $function$
DECLARE c public."AdCampaign"; was public."AdCampaign"; n jsonb:=p_note; d record; net bigint; want bigint; entry text; rows_of integer;
 is_open boolean; taken bigint; back text; unspent bigint:=0; was_owed bigint; held boolean:=false;
 holding CONSTANT text[]:=ARRAY['funded','scheduled','dispatching','active','paused','budget_exhausted','settling'];
 waiting CONSTANT text[]:=ARRAY['pending','verified','under_review'];
BEGIN
 SELECT coalesce(sum(x.amount_cents) FILTER(WHERE x.status='lost'),0),coalesce(bool_or(NOT public.bank_dispute_over(x.status)),false)
  INTO taken,is_open FROM public.bank_disputes_in(n) x;
 -- release_campaign_read_slot locks a reward before its campaign.
 IF taken>0 THEN PERFORM 1 FROM public."EarnTransaction" WHERE campaign_id=p_campaign_id AND status=ANY(waiting) ORDER BY id FOR UPDATE; END IF;
 SELECT * INTO c FROM public."AdCampaign" WHERE id=p_campaign_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF coalesce((c.dispute->>'rev')::integer,0) IS DISTINCT FROM p_rev THEN RETURN jsonb_build_object('error','CHANGED'); END IF;
 was:=c;
 FOR d IN SELECT * FROM public.bank_disputes_in(n) LOOP
  SELECT coalesce(sum(CASE entry_type WHEN 'dispute_hold' THEN amount_cents ELSE -amount_cents END),0),count(*) INTO net,rows_of
   FROM public."CampaignLedgerEntry" WHERE campaign_id=c.id AND entry_type IN ('dispute_hold','dispute_reversed') AND stripe_ref=d.id;
  want:=CASE WHEN d.status='lost' OR NOT public.bank_dispute_over(d.status) THEN greatest(1,d.amount_cents) ELSE 0 END;
  IF want<>net THEN
   entry:=CASE WHEN want>net THEN 'dispute_hold' ELSE 'dispute_reversed' END;
   INSERT INTO public."CampaignLedgerEntry"(campaign_id,entry_type,amount_cents,direction,stripe_ref,idempotency_key,metadata)
   VALUES(c.id,entry,abs(want-net),CASE WHEN want>net THEN 'debit' ELSE 'credit' END,d.id,
    entry||':'||d.id||CASE WHEN EXISTS(SELECT FROM public."CampaignLedgerEntry" WHERE idempotency_key=entry||':'||d.id) THEN ':'||rows_of ELSE '' END,
    CASE WHEN want>net THEN jsonb_build_object('previous_status',c.status,'reason',n->'reason') ELSE '{}'::jsonb END);
   held:=held OR want>net;
  END IF;
 END LOOP;
 IF (is_open OR taken>0) AND c.status=ANY(holding) THEN
  n:=n||jsonb_build_object('frozen_from',c.status);
  c.status:='disputed';
 END IF;
 IF c.status='disputed' AND taken>0 THEN
  c.close_reason:='dispute_lost';
  UPDATE public."EarnTransaction" SET status='rejected',review_reason='campaign_disputed',reviewed_at=clock_timestamp()
   WHERE campaign_id=c.id AND status=ANY(waiting);
  UPDATE public."CampaignBudgetShard" SET remaining_slots=0,remaining_cents=0,updated_at=clock_timestamp()
   WHERE campaign_id=c.id AND (remaining_slots<>0 OR remaining_cents<>0);
 END IF;
 -- Lost and won since, all of it or one of its disputes: what wasn't spent is owed, less what the bank still has.
 IF c.status='disputed' AND NOT is_open THEN
  IF taken>0 OR c.close_reason IN ('dispute_lost','dispute_returned') THEN
   IF taken=0 THEN c.close_reason:='dispute_returned'; END IF;
   IF taken=0 OR (n ? 'lost_cents' AND n->>'status'<>'lost')
     OR EXISTS(SELECT FROM jsonb_each(coalesce(n->'earlier','{}'::jsonb)) e WHERE e.value ? 'lost_cents' AND e.value->>'status'<>'lost') THEN
   SELECT coalesce(sum(CASE entry_type WHEN 'funded' THEN amount_cents WHEN 'read_released_fraud' THEN amount_cents
     WHEN 'read_reserved' THEN -amount_cents
     -- Only what went out, with what was kept of it. That it was to go ('unspent_refund_pending') is no money in anybody's hands.
     WHEN 'unspent_refunded' THEN -amount_cents-coalesce((metadata->>'cancellation_fee_cents')::bigint,0)
     WHEN 'refund_returned' THEN amount_cents WHEN 'refund_repaid' THEN -amount_cents ELSE 0 END),0)
    -coalesce((n->'on_way'->>'cents')::bigint,0)-coalesce((n->'on_way'->>'fee')::bigint,0)
    -coalesce((SELECT sum((g->>'cents')::bigint) FROM jsonb_array_elements(coalesce(n->'paid_back','[]'::jsonb)) g),0)-taken
    INTO unspent FROM public."CampaignLedgerEntry" WHERE campaign_id=c.id;
   END IF;
  ELSE
   -- Back to where it was when it was frozen: it may have been paused since the bank's first question.
   back:=coalesce(n->>'frozen_from',(SELECT metadata->>'previous_status' FROM public."CampaignLedgerEntry"
     WHERE campaign_id=c.id AND entry_type='dispute_hold' ORDER BY created_at DESC,id DESC LIMIT 1));
   c.status:=CASE WHEN back=ANY(holding) AND (c.ends_at IS NULL OR c.ends_at>clock_timestamp()) THEN back ELSE 'settling' END;
  END IF;
 END IF;
 was_owed:=coalesce((n->>'owed_cents')::bigint,0);
 IF greatest(unspent,0)<>was_owed THEN
  n:=(n-'owed_cents'-'owed_at')||CASE WHEN unspent>0
   THEN jsonb_build_object('owed_cents',unspent,'owed_at',CASE WHEN unspent<was_owed THEN n->'owed_at' END) ELSE '{}'::jsonb END;
 END IF;
 IF n IS DISTINCT FROM c.dispute THEN c.dispute:=n||jsonb_build_object('rev',p_rev+1); END IF;
 IF c IS DISTINCT FROM was THEN
  UPDATE public."AdCampaign" SET status=c.status,close_reason=c.close_reason,dispute=c.dispute,metrics_dirty=true,updated_at=clock_timestamp()
   WHERE id=c.id RETURNING * INTO c;
 END IF;
 RETURN jsonb_build_object('row',to_jsonb(c),'changed',held OR c IS DISTINCT FROM was,'held',held);
END $function$;

-- ─── Three functions that are there already ─────────────────────────────────

-- From 20261219032638.
CREATE OR REPLACE FUNCTION public.record_payment_refund_receipts_before_stop_fence(p_payment_id uuid, p_expected jsonb, p_receipts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; item jsonb; old_receipt public."PaymentRefundReceipt"; r public."PaymentRefundRequest";
 old_refund public."Refund"; request_id uuid; total_success bigint; total_pending bigint; next_status text; restore_status text; captured bigint;
 by_bank bigint:=0; total_back bigint;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF public.refund_payment_snapshot(p) IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 IF jsonb_typeof(p_receipts)<>'array' THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 captured:=public.payment_captured_amount(p);
 -- Lost before disputes had a note: what is counted beyond the refunds is what the bank took.
 IF p.dispute IS NULL AND p.dispute_status='lost' THEN
  SELECT greatest(0,coalesce(p.refunded_amount,0)-coalesce(sum(amount_cents),0)) INTO by_bank
   FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status='succeeded';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_receipts) LOOP
  IF item->>'id' IS NULL OR item->>'intentId' IS DISTINCT FROM p.stripe_payment_intent_id
   OR item->>'chargeId' IS DISTINCT FROM p.stripe_charge_id OR lower(item->>'currency') IS DISTINCT FROM lower(p.currency)
   OR (item->>'amountCents')::bigint<=0 OR (item->>'amountCents')::bigint>captured
   OR item->>'status' NOT IN ('pending','requires_action','succeeded','failed','canceled') THEN
   RAISE EXCEPTION 'Refund evidence does not match the exact payment' USING ERRCODE='PT409'; END IF;
  request_id:=nullif(item->>'requestId','')::uuid;
  IF request_id IS NOT NULL THEN
   SELECT * INTO r FROM public."PaymentRefundRequest" WHERE id=request_id FOR UPDATE;
   IF NOT FOUND OR r.payment_id<>p.id OR r.amount_cents<>(item->>'amountCents')::integer OR r.operation<>'refund'
    OR r.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p)
    OR (r.provider_refund_id IS NOT NULL AND r.provider_refund_id<>item->>'id') THEN
    RAISE EXCEPTION 'Refund request evidence does not match' USING ERRCODE='PT409'; END IF;
  END IF;
  SELECT * INTO old_receipt FROM public."PaymentRefundReceipt" WHERE provider_refund_id=item->>'id' FOR UPDATE;
  IF FOUND THEN
   IF old_receipt.payment_id<>p.id OR old_receipt.amount_cents<>(item->>'amountCents')::integer
    OR old_receipt.currency<>lower(item->>'currency') OR old_receipt.intent_id<>item->>'intentId'
    OR old_receipt.charge_id<>item->>'chargeId' OR old_receipt.request_id IS DISTINCT FROM request_id THEN
    RAISE EXCEPTION 'Refund receipt cannot be rebound' USING ERRCODE='PT409'; END IF;
   -- A stale pending event cannot undo a final, already verified receipt.
   IF old_receipt.status IN ('succeeded','failed','canceled') AND old_receipt.status<>item->>'status' THEN CONTINUE; END IF;
  END IF;
  INSERT INTO public."PaymentRefundReceipt"(provider_refund_id,payment_id,request_id,intent_id,charge_id,
   amount_cents,currency,status,provider_created_at,verified_at)
  VALUES(item->>'id',p.id,request_id,item->>'intentId',item->>'chargeId',(item->>'amountCents')::integer,
   lower(item->>'currency'),item->>'status',(item->>'createdAt')::timestamptz,clock_timestamp())
  ON CONFLICT(provider_refund_id) DO UPDATE SET status=EXCLUDED.status,verified_at=EXCLUDED.verified_at;
  SELECT * INTO old_refund FROM public."Refund" WHERE stripe_refund_id=item->>'id' FOR UPDATE;
  IF FOUND AND (old_refund.payment_id<>p.id OR old_refund.amount<>(item->>'amountCents')::integer
   OR lower(old_refund.currency)<>lower(item->>'currency')) THEN
   RAISE EXCEPTION 'Historical refund requires reconciliation' USING ERRCODE='PT409'; END IF;
  IF NOT FOUND THEN
   INSERT INTO public."Refund"(payment_id,stripe_refund_id,amount,currency,reason,description,refund_status,initiated_by,
    metadata,refund_succeeded_at)
   VALUES(p.id,item->>'id',(item->>'amountCents')::integer,upper(item->>'currency'),
    CASE WHEN request_id IS NOT NULL THEN r.reason ELSE 'other' END,
    CASE WHEN request_id IS NOT NULL THEN r.description ELSE 'Provider-verified refund' END,item->>'status',
    coalesce(CASE WHEN request_id IS NOT NULL THEN r.actor_id END,p.payer_id),
    jsonb_build_object('verified_receipt',true,'refund_request_id',request_id),
    CASE WHEN item->>'status'='succeeded' THEN clock_timestamp() END);
  ELSE
   UPDATE public."Refund" SET refund_status=item->>'status',
    refund_succeeded_at=CASE WHEN item->>'status'='succeeded' THEN coalesce(refund_succeeded_at,clock_timestamp()) END
   WHERE id=old_refund.id;
  END IF;
  IF request_id IS NOT NULL THEN
   UPDATE public."PaymentRefundRequest" SET provider_refund_id=item->>'id',provider_status=item->>'status',status=item->>'status',
    lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE id=request_id;
  END IF;
 END LOOP;
 SELECT coalesce(sum(amount_cents) FILTER(WHERE status='succeeded'),0),
  coalesce(sum(amount_cents) FILTER(WHERE status IN ('pending','requires_action')),0)
 INTO total_success,total_pending FROM public."PaymentRefundReceipt" WHERE payment_id=p.id;
 total_back:=least(captured,total_success+by_bank);
 IF total_success>captured OR total_success+total_pending>captured
  OR (p.dispute IS NULL AND total_back<coalesce(p.refunded_amount,0)) THEN
  RAISE EXCEPTION 'Refund accounting requires reconciliation' USING ERRCODE='PT409'; END IF;
 -- Disputed: the refunds and the bank's take are put together in one place.
 IF p.dispute IS NOT NULL THEN
  p:=public.apply_payment_dispute(p.id);
  RETURN jsonb_build_object('payment',to_jsonb(p));
 END IF;
 SELECT x.previous_status INTO restore_status FROM public."PaymentRefundRequest" x WHERE x.payment_id=p.id ORDER BY x.created_at DESC,x.id DESC LIMIT 1;
 next_status:=p.payment_status;
 IF p.payment_status<>'disputed' THEN
  IF total_back=captured THEN next_status:='refunded_full';
  ELSIF total_pending>0 OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
   next_status:='refund_pending';
  ELSIF total_back>0 THEN next_status:='refunded_partial';
  ELSIF p.payment_status='refund_pending' THEN
   next_status:=coalesce(restore_status,CASE WHEN p.stripe_transfer_id IS NOT NULL OR EXISTS(
    SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income')) THEN 'transferred' ELSE 'captured_hold' END);
  END IF;
 END IF;
 UPDATE public."Payment" SET refunded_amount=total_back,payment_status=next_status,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id;
 PERFORM public.settle_payment_refund_wallet(p.id);
 RETURN jsonb_build_object('payment',to_jsonb(p));
END $function$;

-- The payee's share of a payment that was paid out when `p_then` had gone back, for what has gone back now, which is less. Two ways to price a part
-- are in use: the sale that is left, with the tip, the tax and the delivery whole (businessMoney/refunds.repricedShare, plans/planPaid), and
-- the same part of the first share (dispatch/payments.partRefundShare, listing_payment_release_after_partial_refund). The one that gives what was
-- paid then is the one. Neither: in between the first share and the paid one. Never more than the first share.
CREATE OR REPLACE FUNCTION public.share_after_late_win(p public."Payment", p_then bigint)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
 m jsonb:=coalesce(p.metadata,'{}'::jsonb); total numeric:=p.amount_total; back_now numeric:=coalesce(p.refunded_amount,0);
 first_share numeric:=(m->>'original_to_payee_cents')::numeric;
 tip numeric:=coalesce(p.tip_cents,0);
 tax numeric:=CASE WHEN jsonb_typeof(m->'tax_cents')='number' THEN (m->>'tax_cents')::numeric ELSE 0 END;
 sent numeric:=CASE WHEN p.sold_type='catalog_order' AND jsonb_typeof(m->'fulfillment_cents')='number' THEN (m->>'fulfillment_cents')::numeric ELSE 0 END;
 first_fee numeric:=CASE WHEN jsonb_typeof(m->'original_platform_fee_cents')='number' THEN (m->>'original_platform_fee_cents')::numeric ELSE 0 END;
 card numeric:=CASE WHEN jsonb_typeof(m->'card_fee_cents')='number' THEN (m->>'card_fee_cents')::numeric ELSE coalesce(p.amount_processing_fee,0) END;
 back numeric; paid_end numeric; sale numeric; fee numeric; by_sale numeric[]:='{}'; by_part numeric[]:='{}'; share numeric;
BEGIN
 FOREACH back IN ARRAY ARRAY[p_then::numeric,back_now] LOOP
  paid_end:=total-back;
  sale:=greatest(0,paid_end-tip-tax-sent);
  fee:=CASE WHEN p.fee_pct IS NOT NULL THEN floor(sale*round(p.fee_pct*100)/10000)
   WHEN total-tip-tax-sent>0 THEN floor(first_fee*sale/(total-tip-tax-sent)) ELSE 0 END;
  by_sale:=by_sale||(paid_end-fee-CASE WHEN m->>'card_fee_by'='business' THEN round(card*paid_end/total)
   WHEN m->>'tip_card_fee_by'='business' THEN round(card*least(tip,paid_end)/total) ELSE 0 END);
  by_part:=by_part||least(paid_end,round(first_share*paid_end/total));
 END LOOP;
 share:=CASE WHEN by_sale[1]=p.amount_to_payee THEN by_sale[2] WHEN by_part[1]=p.amount_to_payee THEN by_part[2]
  ELSE floor(first_share-back_now*(first_share-p.amount_to_payee)/p_then) END;
 RETURN least(first_share,share);
END $$;

-- From 20261231130649, which has the shop order of 20261231130647 in it.
CREATE OR REPLACE FUNCTION public.settle_payment_refund_wallet(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE p public."Payment"; recovery public."PaymentRefundRecovery"; w public."Wallet";
 s public."PaymentWalletSettlement"; target integer; paid integer; owed integer; basis integer:=0; income_count integer;
 left_out integer:=0; given integer:=0; over integer:=0;
 tx public."WalletTransaction"; credit public."WalletTransaction";
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO s FROM public."PaymentWalletSettlement" WHERE payment_id=p.id FOR UPDATE;
 IF FOUND THEN
  IF s.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p) THEN RAISE EXCEPTION 'Settlement terms changed' USING ERRCODE='PT409'; END IF;
  basis:=s.refund_basis_cents;
  IF s.status='no_earnings' THEN
   -- Nothing was paid, as all of it had gone back. Won since: that part is owed, less what an admin gave back.
   PERFORM public.note_dispute_owed(p.id,(floor(basis::numeric*p.amount_to_payee/p.amount_total)
    -floor(coalesce(p.refunded_amount,0)::numeric*p.amount_to_payee/p.amount_total))::integer
    -(SELECT coalesce(sum((g->>'cents')::integer),0)::integer FROM jsonb_array_elements(coalesce(p.dispute->'paid_back','[]'::jsonb)) g));
   RETURN jsonb_build_object('required',false); END IF;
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
 IF credit.id IS NULL AND p.stripe_transfer_id IS NULL THEN
  PERFORM public.note_dispute_owed(p.id,0);
  RETURN jsonb_build_object('required',false); END IF;
 -- Refunds already deducted before residual credit must not be clawed back
 -- again. Cumulative floors make multiple partial refunds sum exactly.
 -- Only a dispute that was lost and won later takes some of it back: then it goes below.
 IF p.dispute IS NULL AND coalesce(p.refunded_amount,0)<basis THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
 target:=floor(coalesce(p.refunded_amount,0)::numeric*p.amount_to_payee/p.amount_total)
  -floor(basis::numeric*p.amount_to_payee/p.amount_total);
 SELECT * INTO recovery FROM public."PaymentRefundRecovery" WHERE payment_id=p.id FOR UPDATE;
 paid:=coalesce(recovery.recovered_amount,0);
 IF left_out>0 AND left_out<p.amount_total THEN
  IF p.dispute IS NULL AND coalesce(p.refunded_amount,0)<left_out THEN RAISE EXCEPTION 'Refund basis regressed' USING ERRCODE='PT409'; END IF;
  basis:=left_out;
  -- The share was of what was left, so each later refund takes its part of that. Never less than was already recovered.
  target:=greatest(CASE WHEN p.dispute IS NULL THEN paid END,floor((coalesce(p.refunded_amount,0)-left_out)::numeric*p.amount_to_payee/(p.amount_total-left_out)));
  -- Less has gone back than at the payout, as the bank's take came back: the share is priced again for what really went back. The part that was
  -- left is no measure for it: a tip, a delivery or the shop's own tax stays whole while the sale gets smaller.
  IF coalesce(p.refunded_amount,0)<left_out AND jsonb_typeof(p.metadata->'original_to_payee_cents')='number' THEN
   target:=p.amount_to_payee-public.share_after_late_win(p,left_out); END IF;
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
      OR at_payout<0 OR at_payout>=p.amount_total OR refunded NOT BETWEEN (CASE WHEN p.dispute IS NULL THEN at_payout ELSE 0 END) AND p.amount_total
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
   -- The bank's take can be in what had gone back at the payout: once that came back, less has.
   IF (p.dispute IS NULL AND at_payout>coalesce(p.refunded_amount,0)) OR (credit.id IS NOT NULL AND basis<>at_payout) THEN
    RAISE EXCEPTION 'Order recovery terms do not match the payout' USING ERRCODE='PT409'; END IF;
   share_then:=public.order_share_held_tax(p.amount_total,p.tip_cents,at_payout,p.fee_pct,p.amount_processing_fee,p.metadata);
   share_now:=public.order_share_held_tax(p.amount_total,p.tip_cents,coalesce(p.refunded_amount,0),p.fee_pct,p.amount_processing_fee,p.metadata);
   IF share_then IS NULL OR share_now IS NULL THEN RAISE EXCEPTION 'Order refund requires reconciliation' USING ERRCODE='PT409'; END IF;
   IF share_then<>p.amount_to_payee THEN RAISE EXCEPTION 'Order payout share changed' USING ERRCODE='PT409'; END IF;
   -- Never less than was taken back already: a cent of rounding is no debt the other way.
   target:=greatest(CASE WHEN p.dispute IS NULL THEN paid END,share_then-share_now);
   basis:=at_payout;
  END;
 END IF;
 IF p.dispute IS NOT NULL THEN
  -- What an admin gave back counts as not taken. More was taken than is right now: a person gives that back (disputeDesk.givenBack).
  SELECT coalesce(sum((g->>'cents')::integer),0) INTO given FROM jsonb_array_elements(coalesce(p.dispute->'paid_back','[]'::jsonb)) g;
  target:=target+given;
  over:=greatest(0,paid-target);
  PERFORM public.note_dispute_owed(p.id,over);
  target:=greatest(target,0);
 ELSIF target<paid THEN RAISE EXCEPTION 'Refund recovery amount cannot regress' USING ERRCODE='PT409'; END IF;
 owed:=greatest(0,target-paid);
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
 IF p.dispute IS NOT NULL AND target=0 AND paid=0 AND recovery.payment_id IS NULL THEN
  RETURN jsonb_build_object('target',0,'recovered',0,'debt',0); END IF;
 INSERT INTO public."PaymentRefundRecovery"(payment_id,target_amount,recovered_amount,debt_amount,kind)
 VALUES(p.id,target,paid,owed,CASE WHEN p.stripe_transfer_id IS NOT NULL THEN 'stripe_transfer' ELSE 'wallet' END)
 ON CONFLICT(payment_id) DO UPDATE SET target_amount=EXCLUDED.target_amount,recovered_amount=EXCLUDED.recovered_amount,
  debt_amount=EXCLUDED.debt_amount,updated_at=clock_timestamp()
  WHERE ("PaymentRefundRecovery".target_amount,"PaymentRefundRecovery".recovered_amount,"PaymentRefundRecovery".debt_amount)
   IS DISTINCT FROM (EXCLUDED.target_amount,EXCLUDED.recovered_amount,EXCLUDED.debt_amount);
 UPDATE public."PaymentRefundRequest" SET reversal_status=CASE WHEN owed>0 THEN 'debt' ELSE 'succeeded' END,
  updated_at=clock_timestamp() WHERE payment_id=p.id AND operation='refund' AND status='succeeded';
 RETURN jsonb_build_object('target',target,'recovered',paid,'debt',owed);
END $function$;

-- From 20261231130580, with one step more (`seen`).
CREATE OR REPLACE FUNCTION public.business_insights_payments_summary(p_business_user_id uuid, p_statuses text[], p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone, p_prev_to timestamp with time zone)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH asked AS (
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE p.payee_id = p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
    UNION ALL
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE (p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
  ),
  -- A share that was worked out again for what a bank had taken, and that came back since: the sale has its first fees again. The row keeps
  -- those of its payout, by which what is owed is worked out (businessMoney/shared.feesNow has the same rule).
  seen AS (
    SELECT a.captured_at, a.amount_total, a.amount_to_payee, a.refunded_amount,
           CASE WHEN b.came_back THEN (a.metadata->>'original_platform_fee_cents')::bigint ELSE a.amount_platform_fee END AS amount_platform_fee,
           a.amount_processing_fee, a.tip_cents, a.payment_status, a.sold_type, a.fee_basis,
           CASE WHEN b.came_back THEN a.metadata - 'business_card_fee_cents' ELSE a.metadata END AS metadata
      FROM asked a
      CROSS JOIN LATERAL (
        SELECT CASE WHEN a.metadata->>'repriced_refunded_amount' ~ '^[0-9]{1,9}$' AND a.metadata->>'original_platform_fee_cents' ~ '^[0-9]{1,9}$'
                    THEN COALESCE(a.refunded_amount, 0) < (a.metadata->>'repriced_refunded_amount')::bigint ELSE false END AS came_back
      ) b
  ),
  paid AS (
    SELECT h.captured_at, COALESCE(f.taken, h.amount_total) AS amount_total, h.refunded_amount,
           CASE WHEN f.taken IS NULL THEN h.amount_platform_fee
                ELSE (f.taken - COALESCE(h.refunded_amount, 0)) - (div(f.taken::numeric * h.amount_to_payee, h.amount_total)
                  - div(COALESCE(h.refunded_amount, 0)::numeric * h.amount_to_payee, h.amount_total))::bigint
           END AS amount_platform_fee,
           h.amount_processing_fee, h.tip_cents, h.payment_status, h.sold_type, h.fee_basis, h.metadata
      FROM seen h
      CROSS JOIN LATERAL (
        SELECT CASE WHEN h.metadata #>> '{gig_fee,state}' = 'captured' AND h.amount_to_payee IS NOT NULL AND h.amount_total > 0
                     AND jsonb_typeof(h.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND h.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (h.metadata #>> '{gig_fee,fee_cents}')::bigint END AS taken
      ) f
  ),
  lined AS (
    SELECT
      p.captured_at,
      COALESCE(p.amount_total, 0)::bigint AS amount_total,
      COALESCE(p.refunded_amount, 0)::bigint AS refunded,
      (p.payment_status = 'refunded_full') AS is_full,
      p.fee_basis,
      CASE WHEN p.payment_status = 'refunded_full' THEN 0::bigint
           ELSE COALESCE(p.amount_platform_fee, 0)::bigint END AS fee,
      CASE
        WHEN p.payment_status = 'refunded_full' THEN 0::bigint
        WHEN p.metadata ? 'business_card_fee_cents'
             AND NULLIF(p.metadata->>'business_card_fee_cents', '') IS NOT NULL
             AND (p.metadata->>'business_card_fee_cents') ~ '^-?[0-9]+$'
          THEN (p.metadata->>'business_card_fee_cents')::bigint
        WHEN p.metadata->>'card_fee_by' = 'business'
          THEN COALESCE(
            CASE WHEN NULLIF(p.metadata->>'card_fee_cents', '') IS NOT NULL AND (p.metadata->>'card_fee_cents') ~ '^-?[0-9]+$'
                 THEN (p.metadata->>'card_fee_cents')::bigint END,
            p.amount_processing_fee, 0)::bigint
        WHEN p.metadata->>'tip_card_fee_by' = 'business'
             AND COALESCE(p.tip_cents, 0) > 0 AND COALESCE(p.amount_total, 0) > 0
          THEN round((COALESCE(
            CASE WHEN NULLIF(p.metadata->>'card_fee_cents', '') IS NOT NULL AND (p.metadata->>'card_fee_cents') ~ '^-?[0-9]+$'
                 THEN (p.metadata->>'card_fee_cents')::bigint END,
            p.amount_processing_fee, 0)::numeric * p.tip_cents) / p.amount_total)::bigint
        ELSE 0::bigint
      END AS card,
      CASE
        WHEN p.payment_status = 'refunded_full' THEN 0::bigint
        WHEN p.sold_type IN ('plan_tip', 'invoice_tip', 'booking_tip') THEN COALESCE(p.amount_total, 0)::bigint
        ELSE COALESCE(p.tip_cents, 0)::bigint
      END AS tip,
      -- Sales tax that Pantopus collects on a shop order or a Crew Day visit and sends in: not the business's.
      CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus'
           THEN (public.payment_held_tax(p.sold_type, p.payment_status, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'held_cents')::bigint
           ELSE 0::bigint END AS held
    FROM paid p
  )
  SELECT json_build_object(
    'summary', json_build_object(
      'gross_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'refunded_cents', COALESCE(sum(refunded) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'fees_cents', COALESCE(sum(fee + card) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'net_cents', COALESCE(sum(CASE WHEN is_full THEN 0 ELSE amount_total - refunded - fee - card - held END) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'tips_cents', COALESCE(sum(tip) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'paid_transactions', count(*) FILTER (WHERE captured_at >= p_from AND captured_at < p_to),
      'pantopus_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis IS DISTINCT FROM 'own'), 0),
      'own_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis = 'own'), 0)
    ),
    'previous_paid_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_prev_from AND captured_at < p_prev_to), 0)
  ) FROM lined;
$function$;

REVOKE ALL ON FUNCTION public.bank_disputes_in(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bank_dispute_over(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.note_dispute_owed(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_payment_dispute(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_payment_dispute(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_campaign_dispute(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_payment_refund_receipts_before_stop_fence(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.share_after_late_win(public."Payment", bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_payment_refund_wallet(uuid) FROM PUBLIC, anon, authenticated;
-- order_app_payments below reads the disputes with the rights of who asks.
GRANT EXECUTE ON FUNCTION public.bank_disputes_in(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_payment_dispute(uuid, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_campaign_dispute(uuid, integer, jsonb) TO service_role;

-- From 20261231130735, with the time a lost dispute has in its note (`back_at`).
CREATE OR REPLACE FUNCTION public.order_app_payments(p_order_ids uuid[])
RETURNS TABLE (order_id uuid, payment_id uuid, invoice_id uuid, state text, paid_at timestamptz, amount_cents bigint, refunded_cents bigint, back_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT i.business_order_id, p.id, i.id,
         CASE WHEN p.payment_status IN ('authorized', 'capture_pending') THEN 'moving'
              WHEN p.payment_status = 'refunded_full' OR coalesce(p.refunded_amount, 0) >= p.amount_total THEN 'back'
              WHEN p.payment_status = 'refund_pending' AND (p.captured_at IS NULL OR coalesce(p.refunded_amount, 0)
                + (SELECT coalesce(sum(r.amount_cents), 0) FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status IN ('pending', 'requires_action'))
                -- Asked for, and Stripe's answer not noted yet: once it is, the line above has it.
                + (SELECT coalesce(sum(q.amount_cents), 0) FROM public."PaymentRefundRequest" q WHERE q.payment_id = p.id AND q.operation = 'refund'
                     AND q.status IN ('pending', 'requires_action') AND NOT EXISTS (SELECT 1 FROM public."PaymentRefundReceipt" r WHERE r.request_id = q.id))
                >= p.amount_total) THEN 'going_back'
              ELSE 'paid' END,
         p.captured_at, p.amount_total::bigint, coalesce(p.refunded_amount, 0)::bigint,
         CASE WHEN p.payment_status = 'refunded_full' OR coalesce(p.refunded_amount, 0) >= p.amount_total THEN
           -- Stripe says it in whole seconds: the end of that second, or one made right after the handover would seem to come before it.
           coalesce((SELECT CASE WHEN sum(r.amount_cents) >= p.amount_total THEN max(r.provider_created_at) + interval '999 milliseconds' END
                       FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status = 'succeeded'),
             -- The bank took the rest: when that was noted, or the last refund if it came later. Staff write on the payment after that (`updated_at`).
             (SELECT greatest(max(d.closed_at::timestamptz), (SELECT max(r.provider_created_at) + interval '999 milliseconds'
                        FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status = 'succeeded'))
                FROM public.bank_disputes_in(p.dispute) d WHERE d.status = 'lost' HAVING max(d.closed_at) IS NOT NULL), p.updated_at) END
    FROM public."BusinessInvoice" i JOIN public."Payment" p ON p.id = i.payment_id
   WHERE i.business_order_id = ANY (p_order_ids)
     AND (p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'refund_pending', 'disputed')
          OR (p.payment_status IN ('authorized', 'capture_pending') AND i.status <> 'void'))
$$;
REVOKE ALL ON FUNCTION public.order_app_payments(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_app_payments(uuid[]) TO service_role;

COMMIT;
