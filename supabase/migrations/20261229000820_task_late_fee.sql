-- The late fee of a task that is canceled for a safety concern or an emergency (docs/product/deal-agent/09-commitment-contract.md, section 11.2): waived always
-- for the first, once in twelve months for the second, and after that a person can look at it. What the fee is stays where it was (gig_stop_terms). A waived
-- fee is never charged and given back: it isn't charged, and the hold goes as in any other cancellation.
--
-- Behind a switch that is off (deal_fee_waiver): the server says with each call whether it is on (p_waive, p_reason). Without that these functions do to the
-- letter what they did, and GigStopRequest.late_fee stays empty.
--
-- Backwards compatible: yes. One new column. Two functions get arguments with a default at their end, so that the backend before this one calls them as it did;
-- they are made anew because Postgres would otherwise keep both. Three more are as in 20260923000100 and 20261223215000 with the places changed that read late_fee.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigStopRequest" ADD COLUMN IF NOT EXISTS late_fee jsonb;
COMMENT ON COLUMN public."GigStopRequest".late_fee IS 'What became of the late fee while its waiver is on: cents by the policy, why (a private reason, for Pantopus alone), waived_by (rule), or asked_at, due_at, told (the sentence they read before they asked), decided, decided_by, note, settled_at, outcome, admins_at, told_at when a person looks. Never in an answer to the other side.';
CREATE INDEX IF NOT EXISTS gig_stop_late_fee_actor_idx ON public."GigStopRequest" (actor_id) WHERE late_fee IS NOT NULL;
CREATE INDEX IF NOT EXISTS gig_stop_late_fee_open_idx ON public."GigStopRequest" (created_at) WHERE (late_fee->'asked_at') IS NOT NULL AND (late_fee->'told_at') IS NULL;

-- What somebody who cancels late can still ask for: when an emergency of theirs was last waived by itself, in twelve months, and until when a person could look at
-- this one. It is counted for the person, never for a business they act for: a colleague would read of it. Two days to look, and never past twelve hours before the
-- bank ends the hold.
CREATE OR REPLACE FUNCTION public.gig_late_fee(p public."Payment", p_actor uuid, p_cents integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE at timestamptz:=clock_timestamp(); due timestamptz; last timestamptz;
BEGIN
 SELECT max(s.created_at) INTO last FROM public."GigStopRequest" s WHERE s.late_fee->>'waived_by'='rule' AND s.late_fee->>'why'='emergency' AND s.created_at>at-interval '12 months'
  AND s.actor_id=p_actor;
 -- An end that the bank didn't say counts as a day and a half from now: whoever looks has to be quicker then.
 IF p.payment_status::text='authorized' THEN due:=least(at+interval '48 hours',coalesce(p.authorization_expires_at,at+interval '36 hours')-interval '12 hours'); END IF;
 RETURN jsonb_build_object('cents',p_cents,'emergencyWaivedAt',last,'askUntil',CASE WHEN due>at+interval '2 hours' THEN due END);
END $$;

DROP FUNCTION IF EXISTS public.read_gig_stop_preview(uuid,uuid,text);
CREATE OR REPLACE FUNCTION public.read_gig_stop_preview(p_gig_id uuid,p_actor_id uuid,p_action text,p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"; p public."Payment"; t jsonb; reason text; financial text:='none'; active uuid; waived text; late jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT public.gig_stop_actor_allowed(g,p_actor_id,p_action) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 PERFORM 1 FROM public."GigBid" WHERE gig_id=g.id AND status='accepted' ORDER BY id FOR UPDATE;
 t:=public.gig_stop_terms(g,p_action);
 -- Only a fee that would really be charged: the poster's, and not one that is too small for the bank. A helper who leaves has none (worker_release).
 late:=CASE WHEN p_action='cancel' AND (t->>'policyFeeCents')::integer>=50 AND coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) THEN public.gig_late_fee(p,p_actor_id,(t->>'policyFeeCents')::integer) END;
 -- A private reason that costs nothing. Only asked about where the server says so, behind its switch.
 IF p_reason IS NOT NULL AND late IS NOT NULL AND (p_reason='safety_concern' OR (p_reason='emergency' AND late->>'emergencyWaivedAt' IS NULL)) THEN
  t:=jsonb_set(t,'{policyFeeCents}','0'::jsonb); waived:='WAIVED';
 END IF;
 IF p_action='cancel' AND (t->>'policyFeeCents')::integer BETWEEN 1 AND 49
  AND coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) THEN
  t:=jsonb_set(t,'{policyFeeCents}','0'::jsonb); waived:='FEE_BELOW_MINIMUM';
 END IF;
 SELECT id INTO active FROM public."GigStopRequest" WHERE gig_id=g.id AND state<>'completed';
 IF active IS NOT NULL THEN reason:='STOP_ACTIVE';
 ELSIF g.started_at IS NOT NULL OR g.status NOT IN ('open','assigned') OR g.worker_completed_at IS NOT NULL OR g.owner_confirmed_at IS NOT NULL THEN reason:='STARTED_POLICY_REVIEW';
 ELSIF g.status='open' AND (p_action NOT IN ('cancel','close') OR g.accepted_by IS NOT NULL OR g.payment_id IS NOT NULL
  OR EXISTS(SELECT FROM public."Payment" x WHERE x.gig_id=g.id AND NOT EXISTS(SELECT FROM public."GigStopRequest" s WHERE s.payment_id=x.id AND s.state='completed'))
  OR EXISTS(SELECT FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN ('initializing','pending','canceling'))
  OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND status IN ('accepted','pending_payment'))) THEN reason:='PAYMENT_REVIEW';
 ELSIF g.status='assigned' AND (p_action='close' OR g.accepted_by IS NULL
  OR (SELECT count(*) FROM public."GigBid" WHERE gig_id=g.id AND status='accepted')>1
  OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND status='accepted' AND user_id IS DISTINCT FROM g.accepted_by)) THEN reason:='ASSIGNMENT_CHANGED';
 ELSIF (t->>'policyFeeCents')::integer<>0 AND (p_action IS DISTINCT FROM 'cancel' OR g.status IS DISTINCT FROM 'assigned'
  OR NOT coalesce(public.gig_stop_owner_allowed(g.user_id,p_actor_id),false) OR p.id IS NULL
  OR p.payment_status IS DISTINCT FROM 'authorized' OR p.stripe_payment_intent_id IS NULL) THEN reason:='FEE_POLICY_REVIEW';
 ELSIF g.payment_id IS NULL AND (g.status='assigned' AND g.price<>0) THEN reason:='PAYMENT_REVIEW';
 ELSIF g.payment_id IS NOT NULL THEN
  IF p.id IS NULL OR p.gig_id IS DISTINCT FROM g.id OR p.payer_id IS DISTINCT FROM g.user_id OR p.payee_id IS DISTINCT FROM g.accepted_by
   OR p.payment_type IS DISTINCT FROM 'gig_payment' OR lower(p.currency) IS DISTINCT FROM 'usd' OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint
   OR p.amount_total<50 OR p.dispute_id IS NOT NULL OR p.payment_status='disputed'
   OR p.stripe_transfer_id IS NOT NULL OR (p.transfer_status IS NOT NULL AND p.transfer_status<>'pending')
   OR p.escrow_released_at IS NOT NULL OR p.escrow_released_by IS NOT NULL OR p.transfer_completed_at IS NOT NULL
   OR p.stripe_transfer_reversal_id IS NOT NULL OR EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income'))
   OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
   OR EXISTS(SELECT FROM public."GigAuthorizationExpiry" WHERE payment_id=p.id AND kind='cancel' AND state='pending')
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND NOT superseded AND (lease_until>clock_timestamp() OR cancel_requested)) THEN reason:='PAYMENT_REVIEW';
  ELSIF p.payment_status IN ('captured_hold','transfer_scheduled','refunded_partial') THEN
   IF p_action<>'cancel' OR p.captured_at IS NULL OR p.stripe_charge_id IS NULL THEN reason:='CAPTURED_POLICY_REVIEW'; ELSE financial:='refund'; END IF;
  ELSIF p.captured_at IS NOT NULL OR coalesce(p.capture_attempts,0)<>0 OR coalesce(p.refunded_amount,0)<>0
    OR p.payment_status NOT IN ('none','setup_pending','ready_to_authorize','authorize_pending','authorization_failed','authorized','canceled') THEN reason:='PAYMENT_REVIEW';
  ELSIF p.stripe_payment_intent_id IS NOT NULL THEN
   financial:=CASE WHEN (t->>'policyFeeCents')::integer>0 THEN 'fee' ELSE 'release' END;
  ELSIF p.payment_status IS DISTINCT FROM 'ready_to_authorize' OR p.payment_attempted_at IS NOT NULL
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND (requested_at IS NOT NULL OR intent_id IS NOT NULL))
   THEN reason:='PROVIDER_OUTCOME_UNKNOWN';
  END IF;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'payment',CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END,
 'terms',t,'eligible',reason IS NULL,'unavailableReason',reason,'financialAction',financial,'activeRequestId',active)
  ||CASE WHEN waived IS NULL OR reason IS NOT NULL THEN '{}'::jsonb ELSE jsonb_build_object('feeStatus','not_charged','feeReason',waived) END
  ||CASE WHEN late IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('lateFee',late) END;
END $$;

DROP FUNCTION IF EXISTS public.begin_gig_stop(uuid,uuid,text,uuid,text,jsonb,text,text);
-- (An earlier writing of this step, on our own test databases alone.)
DROP FUNCTION IF EXISTS public.begin_gig_stop(uuid,uuid,text,uuid,text,jsonb,text,text,boolean,boolean);
CREATE OR REPLACE FUNCTION public.begin_gig_stop(p_gig_id uuid,p_actor_id uuid,p_session_scope text,p_request_id uuid,p_action text,
 p_expected jsonb,p_reason text DEFAULT NULL,p_rollback_mode text DEFAULT NULL,p_waive boolean DEFAULT false,p_ask boolean DEFAULT false,p_told text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE d jsonb; r public."GigStopRequest"; g public."Gig"; p public."Payment"; late jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id;
 IF FOUND THEN
  IF r.gig_id<>g.id OR r.actor_id<>p_actor_id OR r.action IS DISTINCT FROM p_action OR r.terms IS DISTINCT FROM p_expected
   OR r.reason IS DISTINCT FROM p_reason OR r.rollback_mode IS DISTINCT FROM p_rollback_mode
   -- (Asked about, and waived by itself after all: that is an answer to the same request.)
   OR (coalesce(p_ask,false) AND NOT coalesce(r.late_fee ?| ARRAY['asked_at','waived_by'],false)) OR (NOT coalesce(p_ask,false) AND coalesce(r.late_fee ? 'asked_at',false)) THEN RETURN jsonb_build_object('error','REQUEST_CONFLICT'); END IF;
  RETURN public.read_gig_stop_request(g.id,p_actor_id,r.id);
 END IF;
 IF p_session_scope IS NULL OR p_session_scope !~ '^[a-f0-9]{64}$' OR p_request_id IS NULL
  OR (p_rollback_mode IS NOT NULL AND (p_action<>'reopen_bidding' OR p_rollback_mode<>'payment_setup_aborted')) THEN RETURN jsonb_build_object('error','INVALID_TERMS'); END IF;
 -- "Once in twelve months" is counted for one person at a time: two tasks canceled in the same moment can't both be the first.
 IF p_waive AND p_action='cancel' AND p_reason='emergency' THEN PERFORM pg_advisory_xact_lock(hashtextextended('gig-late-fee:'||p_actor_id,0)); END IF;
 d:=public.read_gig_stop_preview(g.id,p_actor_id,p_action,CASE WHEN p_waive THEN p_reason END);
 IF d ? 'error' THEN RETURN d; END IF;
 IF p_waive AND d ? 'lateFee' THEN
  late:=jsonb_build_object('cents',d->'lateFee'->'cents','at',to_jsonb(clock_timestamp()));
  IF d->>'feeReason'='WAIVED' THEN
   late:=late||jsonb_build_object('why',p_reason,'waived_by','rule');
   -- An app from before this read the terms with the fee in them. Its request stays as it was read, and the hold is let go all the same.
   IF d->'terms' IS DISTINCT FROM p_expected THEN d:=public.read_gig_stop_preview(g.id,p_actor_id,p_action); END IF;
  ELSIF p_ask THEN
   IF p_reason IS DISTINCT FROM 'emergency' OR d->>'financialAction' IS DISTINCT FROM 'fee' OR d->'lateFee'->>'askUntil' IS NULL THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
   -- With what they had read: that the fee is charged later if somebody decides that it stays.
   IF nullif(btrim(p_told),'') IS NULL THEN RAISE EXCEPTION 'begin_gig_stop: asked without the sentence' USING ERRCODE='22023'; END IF;
   late:=late||jsonb_build_object('why',p_reason,'asked_at',late->'at','due_at',d->'lateFee'->'askUntil','told',left(p_told,500));
  END IF;
 ELSIF p_ask THEN RETURN jsonb_build_object('error','TERMS_CHANGED');
 -- Too small to charge: the other side reads the same sentence as after any late cancellation that costs nothing.
 ELSIF p_waive AND d->>'feeReason'='FEE_BELOW_MINIMUM' THEN late:=jsonb_build_object('cents',0,'at',to_jsonb(clock_timestamp())); END IF;
 IF d->>'eligible'<>'true' THEN RETURN jsonb_build_object('error',d->>'unavailableReason','requestId',d->'activeRequestId'); END IF;
 -- Fresh clock after lock waits prevents crossing the grace boundary unnoticed.
 IF d->'terms' IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",nullif(d->'payment','null'::jsonb));
 INSERT INTO public."GigStopRequest"(id,gig_id,payment_id,actor_id,original_session_scope,action,reason,rollback_mode,terms,payment_snapshot,financial_action,late_fee)
 VALUES(p_request_id,g.id,p.id,p_actor_id,p_session_scope,p_action,p_reason,p_rollback_mode,p_expected,
 CASE WHEN p.id IS NULL THEN NULL ELSE public.gig_stop_payment_snapshot(p) END,d->>'financialAction',late) RETURNING * INTO r;
 -- Provider history must be reconciled before the effective remaining refund
 -- amount is frozen. The stop barrier already owns this exact request ID.
 RETURN public.read_gig_stop_request(g.id,p_actor_id,r.id);
END $$;

CREATE OR REPLACE FUNCTION public.finish_gig_stop(p_request_id uuid,p_actor_id uuid,p_proof jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE d jsonb; r public."GigStopRequest"; g public."Gig"; p public."Payment"; refund public."PaymentRefundRequest"; final_receipt jsonb; recipients uuid[];
 fee_cents integer:=0; fee_charged boolean:=false; fee_open boolean:=false; fee_reason text;
BEGIN
 d:=public.check_gig_stop_current(p_request_id,p_actor_id); IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 IF r.state='completed' THEN RETURN d; END IF;
 SELECT * INTO g FROM jsonb_populate_record(NULL::public."Gig",d->'gig');
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",nullif(d->'payment','null'::jsonb));
 IF r.financial_action='release' AND NOT public.gig_stop_release_proof(p,p_proof) THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 IF r.financial_action='fee' THEN
  fee_cents:=(r.terms->>'policyFeeCents')::integer;
  -- Somebody looks at this fee first (decide_gig_late_fee): the task ends now, and the hold stays until they have.
  fee_open:=coalesce(r.late_fee ? 'asked_at',false);
  fee_reason:=CASE WHEN r.late_fee->>'waived_by' IS NOT NULL THEN 'WAIVED' ELSE 'HOLD_UNAVAILABLE' END;
  IF fee_open THEN NULL;
  ELSIF p.id IS NOT NULL AND public.gig_fee_capture_proof(p,fee_cents,p_proof) THEN fee_charged:=true;
  ELSIF p.id IS NULL OR NOT public.gig_stop_release_proof(p,p_proof) THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 END IF;
 IF r.financial_action='refund' THEN
  SELECT * INTO refund FROM public."PaymentRefundRequest" WHERE id=r.id AND payment_id=p.id FOR UPDATE;
  IF refund.status IN ('failed','canceled') THEN
   UPDATE public."GigStopRequest" SET state='needs_review',last_error='REFUND_FAILED',lease_id=NULL,lease_until=NULL WHERE id=r.id;
   RETURN public.read_gig_stop_request(g.id,p_actor_id,r.id);
  END IF;
  IF refund.status IS DISTINCT FROM 'succeeded' OR refund.actor_id IS DISTINCT FROM r.actor_id OR refund.actor_mode<>'policy'
   OR refund.operation<>'refund' OR refund.requested_amount IS NOT NULL OR refund.reason<>'requested_by_customer'
   OR refund.frozen_payment IS DISTINCT FROM public.refund_payment_snapshot(p)
   OR p.payment_status IS DISTINCT FROM 'refunded_full' OR p.refunded_amount IS DISTINCT FROM p.amount_total
   OR NOT EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE request_id=r.id AND payment_id=p.id AND status='succeeded'
    AND provider_refund_id=refund.provider_refund_id AND intent_id=p.stripe_payment_intent_id AND charge_id=p.stripe_charge_id AND amount_cents=refund.amount_cents)
   THEN RETURN d; END IF;
 END IF;
 IF r.financial_action='none' AND p.id IS NOT NULL AND (p.stripe_payment_intent_id IS NOT NULL OR p.payment_status<>'ready_to_authorize'
  OR p.payment_attempted_at IS NOT NULL OR p.captured_at IS NOT NULL OR coalesce(p.capture_attempts,0)<>0) THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 PERFORM set_config('app.gig_stop_receipt','on',true);
 SELECT coalesce(array_agg(DISTINCT who),'{}'::uuid[]) INTO recipients FROM (
  SELECT (r.terms->>'workerId')::uuid AS who UNION SELECT g.user_id
  UNION SELECT user_id FROM public."BusinessTeam" WHERE business_user_id=g.user_id AND is_active AND public.paid_gig_actor_allowed(g.user_id,user_id)
  UNION SELECT user_id FROM public."GigBid" WHERE gig_id=g.id AND status IN ('pending','countered') AND r.action IN ('cancel','close')
 ) people WHERE who IS NOT NULL AND who<>r.actor_id;
 IF fee_charged THEN
  p:=public.record_gig_fee_payment(p.id,'late_cancel',fee_cents,r.id,p_proof);
 ELSIF p.id IS NOT NULL AND r.financial_action='fee' AND NOT fee_open THEN
  -- The hold expired or was released before capture, or the fee is waived: nothing is charged.
  UPDATE public."Payment" SET payment_status='canceled',metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('gig_fee',jsonb_build_object(
   'version',1,'kind','late_cancel','state','not_charged','reason',fee_reason,'fee_cents',0,'released_cents',amount_total,
   'request_id',r.id,'recorded_at',clock_timestamp())),updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 ELSIF p.id IS NOT NULL AND fee_open THEN
  -- Said on the payment as well: its payer can't let the hold go themself while somebody looks (reserve_payment_refund).
  UPDATE public."Payment" SET metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('gig_fee',jsonb_build_object('version',1,'kind','late_cancel','state','open','request_id',r.id)),updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 ELSIF p.id IS NOT NULL AND r.financial_action IN ('release','none') THEN
  UPDATE public."Payment" SET payment_status='canceled',updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 END IF;
 IF r.action IN ('reopen_bidding','worker_release') THEN
  UPDATE public."GigBid" SET status=CASE WHEN r.rollback_mode='payment_setup_aborted' THEN 'pending' ELSE 'rejected' END,
   updated_at=clock_timestamp() WHERE id=(r.terms->>'acceptedBidId')::uuid AND gig_id=g.id AND user_id=g.accepted_by AND status='accepted';
  UPDATE public."Gig" SET status='open',accepted_by=NULL,accepted_at=NULL,payment_id=NULL,payment_status='none',
   worker_ack_status=NULL,worker_ack_eta_minutes=NULL,worker_ack_note=NULL,worker_ack_updated_at=NULL,
   last_worker_reminder_at=NULL,auto_reminder_count=0,updated_at=clock_timestamp() WHERE id=g.id RETURNING * INTO g;
 ELSE
  UPDATE public."GigBid" SET status='rejected',updated_at=clock_timestamp() WHERE gig_id=g.id AND status IN ('pending','countered');
  UPDATE public."Gig" SET status='cancelled',cancelled_at=clock_timestamp(),cancelled_by=r.actor_id,cancellation_reason=CASE WHEN r.reason LIKE 'other: %' THEN 'other' ELSE r.reason END,
   cancellation_zone=CASE WHEN r.terms->>'gigStatus'='assigned' THEN 1 ELSE 0 END,cancellation_fee=CASE WHEN fee_charged THEN fee_cents/100.0 ELSE 0 END,
   -- (The task reads as after any cancellation. That the hold is still there stands on the payment, for its payer.)
   payment_status=CASE WHEN fee_open THEN 'canceled' ELSE coalesce(p.payment_status,'none') END,updated_at=clock_timestamp() WHERE id=g.id RETURNING * INTO g;
 END IF;
 final_receipt:=jsonb_build_object('requestId',r.id,'gigId',g.id,'paymentId',r.payment_id,'ownerId',r.terms->'ownerId',
  'workerId',r.terms->'workerId','amountCents',r.terms->'amountCents','currency','usd','action',r.action,'gigStatus',g.status,
  'financialStatus',CASE WHEN fee_open THEN 'fee_review' WHEN fee_charged THEN 'fee_charged' WHEN r.financial_action IN ('release','fee') THEN 'released'
   WHEN r.financial_action='refund' THEN 'refunded' ELSE 'none' END)
  ||CASE WHEN r.financial_action='fee' THEN jsonb_build_object('feeStatus',CASE WHEN fee_open THEN 'open' WHEN fee_charged THEN 'charged' ELSE 'not_charged' END,
   'feeCents',CASE WHEN fee_charged OR fee_open THEN fee_cents ELSE 0 END,
   'releasedCents',CASE WHEN fee_open THEN 0 ELSE (r.terms->>'amountCents')::integer-CASE WHEN fee_charged THEN fee_cents ELSE 0 END END)
   ||CASE WHEN fee_charged OR fee_open THEN '{}'::jsonb ELSE jsonb_build_object('feeReason',fee_reason) END ELSE '{}'::jsonb END;
 UPDATE public."GigStopRequest" SET state='completed',completed_at=clock_timestamp(),receipt=final_receipt,
  provider_receipt=p_proof,notification_recipients=recipients,lease_id=NULL,lease_until=NULL,last_error=NULL WHERE id=r.id;
 PERFORM public.materialize_gig_stop_notices(r.id);
 PERFORM set_config('app.gig_stop_receipt','off',true);
 RETURN public.read_gig_stop_request(g.id,p_actor_id,r.id);
END $$;

CREATE OR REPLACE FUNCTION public.materialize_gig_stop_notices(p_request_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public."GigStopRequest"; recipient uuid; event_id uuid; n public."Notification"; kind text; fee_line text:=''; new_price text;
BEGIN
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 IF r.state IS DISTINCT FROM 'completed' OR r.receipt IS NULL THEN RAISE EXCEPTION 'Completed stop receipt required' USING ERRCODE='23514'; END IF;
 -- A new price the poster agreed to (services/gigNewPrice.js): the stop carries the change order's own id.
 SELECT '$'||to_char((r.terms->>'amountCents')::bigint/100.0+o.amount_change,'FM9999999990.00') INTO new_price
  FROM public."GigChangeOrder" o WHERE o.id=r.id AND o.gig_id=r.gig_id AND r.rollback_mode='payment_setup_aborted';
 kind:=CASE WHEN new_price IS NOT NULL THEN 'change_order_approved' WHEN r.action='worker_release' THEN 'worker_cant_make_it' WHEN r.action='reopen_bidding' THEN
  CASE WHEN r.rollback_mode='payment_setup_aborted' THEN 'bid_reopened' ELSE 'bid_rejected' END ELSE 'gig_cancelled' END;
 IF r.receipt->>'financialStatus'='fee_charged' THEN
  fee_line:=' Cancellation fee $'||to_char((r.receipt->>'feeCents')::integer/100.0,'FM9999999990.00')||' charged · $'
   ||to_char((r.receipt->>'releasedCents')::integer/100.0,'FM9999999990.00')||' released.';
 -- A late cancellation that costs nothing says so, whatever the reason was: a private one, a hold that had ended, or a fee too small to charge.
 ELSIF r.late_fee IS NOT NULL AND r.receipt->>'financialStatus'<>'fee_review' THEN fee_line:=' No cancellation fee comes.';
 END IF;
 FOREACH recipient IN ARRAY r.notification_recipients LOOP
  event_id:=NULL;
  INSERT INTO public."GigStopDelivery"(request_id,user_id) VALUES(r.id,recipient) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
  VALUES(recipient,kind,CASE WHEN new_price IS NOT NULL THEN 'New price agreed: '||new_price
    WHEN r.reason='bigger_than_described' THEN 'Your helper left before starting'
    WHEN r.action IN ('cancel','close') THEN 'Task cancelled' ELSE 'Task open again' END,
   CASE WHEN r.action IN ('cancel','close') THEN 'This task was cancelled before work started.'
    ||CASE WHEN fee_line<>'' AND (recipient=(r.terms->>'workerId')::uuid OR recipient=(r.terms->>'ownerId')::uuid
     OR coalesce(public.paid_gig_actor_allowed((r.terms->>'ownerId')::uuid,recipient),false)) THEN fee_line ELSE '' END
   WHEN new_price IS NOT NULL THEN 'Wait until the new amount is held before you start. We''ll tell you when it is.'
   WHEN r.rollback_mode='payment_setup_aborted' THEN 'Payment setup was stopped. The accepted bid is pending again.'
   WHEN r.reason='bigger_than_described' THEN 'They said the job is bigger than described. It is open for offers again, and nothing was charged.'
   ELSE 'The assignment ended before work started. This task is open for offers again.' END,
   'ℹ️','/gigs/'||r.gig_id,jsonb_build_object('gig_id',r.gig_id,'stop_request_id',r.id),'gig-stop:'||r.id||':'||recipient) RETURNING * INTO n;
  UPDATE public."GigStopDelivery" SET notification_id=n.id,notification_snapshot=public.gig_expiry_note_snapshot(n) WHERE id=event_id;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_payment_refund(p_payment_id uuid,p_request_key text,p_actor_id uuid,p_actor_mode text,
 p_amount integer,p_reason text,p_description text,p_expected jsonb,p_operation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE r public."GigStopRequest"; d jsonb;
BEGIN
 IF p_actor_mode='payer' AND EXISTS(SELECT FROM public."Payment" WHERE id=p_payment_id AND metadata->'gig_fee'->>'state'='captured') THEN
  RETURN jsonb_build_object('error','SUPPORT_REQUIRED','reason','GIG_FEE'); END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE payment_id=p_payment_id AND state<>'completed';
 IF FOUND THEN
  d:=public.check_gig_stop_current(r.id,p_actor_id); IF d ? 'error' THEN RETURN d; END IF;
  IF r.id::text IS DISTINCT FROM p_request_key OR r.financial_action<>'refund' OR r.state<>'pending'
   OR p_actor_mode IS DISTINCT FROM 'policy' OR p_operation IS DISTINCT FROM 'refund' OR p_amount IS NOT NULL
   OR p_reason IS DISTINCT FROM 'requested_by_customer' OR p_description IS NOT NULL THEN
   RETURN jsonb_build_object('error','STOP_REQUEST_CHANGED'); END IF;
 ELSE
  -- Somebody looks at the late fee: until they have decided the hold isn't its payer's to let go. Asked with the payment locked, so that a cancellation which
  -- finishes in this very moment is seen.
  PERFORM 1 FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
  IF p_actor_mode='payer' AND EXISTS(SELECT FROM public."Payment" WHERE id=p_payment_id AND metadata->'gig_fee'->>'state'='open') THEN
   RETURN jsonb_build_object('error','SUPPORT_REQUIRED','reason','GIG_FEE_OPEN'); END IF;
 END IF;
 RETURN public.reserve_payment_refund_before_stop_fence(p_payment_id,p_request_key,p_actor_id,p_actor_mode,p_amount,p_reason,p_description,p_expected,p_operation);
END $$;

-- What the person who looks decides, once: 'waive' or 'stand', with a note. 'lapse' is the clock's: nobody had looked in time, and then there is no fee.
CREATE OR REPLACE FUNCTION public.decide_gig_late_fee(p_request_id uuid,p_what text,p_admin_id uuid DEFAULT NULL,p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE r public."GigStopRequest"; g public."Gig"; at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
 IF p_what NOT IN ('waive','stand','lapse') OR (p_admin_id IS NULL)<>(p_what='lapse') THEN RAISE EXCEPTION 'decide_gig_late_fee: %',p_what USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=r.gig_id FOR UPDATE;
 PERFORM 1 FROM public."Payment" WHERE id=r.payment_id FOR UPDATE;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 -- Nobody decides about a task of their own: whoever posted it, paid for it, helped with it or canceled it leaves it to somebody else.
 IF p_admin_id IN (r.actor_id,g.user_id,g.accepted_by) OR EXISTS(SELECT FROM public."Payment" WHERE id=r.payment_id AND p_admin_id IN (payer_id,payee_id)) THEN RETURN jsonb_build_object('error','OWN'); END IF;
 IF NOT coalesce(r.late_fee ? 'asked_at',false) OR r.state<>'completed' THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF r.late_fee ? 'decided' THEN
  RETURN CASE WHEN r.late_fee->>'decided'=p_what AND r.late_fee->>'decided_by' IS NOT DISTINCT FROM p_admin_id::text THEN jsonb_build_object('request',to_jsonb(r),'again',true) ELSE jsonb_build_object('error','DECIDED','what',r.late_fee->>'decided') END;
 END IF;
 IF p_what='lapse' AND (r.late_fee->>'due_at')::timestamptz>at THEN RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 -- They were told that there is no fee when nobody has looked by then. It counts from that moment, not from when the job comes by.
 IF p_what='stand' AND (r.late_fee->>'due_at')::timestamptz<=at THEN RETURN jsonb_build_object('error','LAPSED'); END IF;
 IF p_what<>'lapse' AND nullif(btrim(p_note),'') IS NULL THEN RETURN jsonb_build_object('error','NOTE'); END IF;
 UPDATE public."GigStopRequest" SET late_fee=late_fee||jsonb_strip_nulls(jsonb_build_object('decided',p_what,'decided_by',p_admin_id,'decided_at',at,'note',nullif(btrim(p_note),''))) WHERE id=r.id RETURNING * INTO r;
 RETURN jsonb_build_object('request',to_jsonb(r),'again',false);
END $$;

-- And what the bank did with it: the fee was charged from the hold, or the hold is gone and nothing was. Only with Stripe's own proof, as finish_gig_stop.
CREATE OR REPLACE FUNCTION public.settle_gig_late_fee(p_request_id uuid,p_proof jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE r public."GigStopRequest"; p public."Payment"; g public."Gig"; cents integer; charged boolean:=false; why text; total integer;
BEGIN
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=r.gig_id FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=r.payment_id FOR UPDATE;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 IF NOT coalesce(r.late_fee ? 'decided',false) OR r.state<>'completed' OR p.id IS NULL THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF r.late_fee ? 'settled_at' THEN RETURN jsonb_build_object('request',to_jsonb(r),'again',true); END IF;
 cents:=(r.terms->>'policyFeeCents')::integer; total:=(r.terms->>'amountCents')::integer;
 IF r.late_fee->>'decided'='stand' AND public.gig_fee_capture_proof(p,cents,p_proof) THEN charged:=true;
 ELSIF NOT public.gig_stop_release_proof(p,p_proof) THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 why:=CASE WHEN charged THEN NULL WHEN r.late_fee->>'decided'='stand' THEN 'HOLD_UNAVAILABLE' ELSE 'WAIVED' END;
 PERFORM set_config('app.gig_stop_receipt','on',true);
 IF charged THEN p:=public.record_gig_fee_payment(p.id,'late_cancel',cents,r.id,p_proof);
 ELSE
  UPDATE public."Payment" SET payment_status='canceled',metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('gig_fee',jsonb_build_object(
   'version',1,'kind','late_cancel','state','not_charged','reason',why,'fee_cents',0,'released_cents',amount_total,
   'request_id',r.id,'recorded_at',clock_timestamp())),updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 END IF;
 UPDATE public."Gig" SET cancellation_fee=CASE WHEN charged THEN cents/100.0 ELSE 0 END,payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=g.id AND payment_id=p.id;
 UPDATE public."GigStopRequest" SET provider_receipt=p_proof,
  receipt=(receipt-'feeReason')||jsonb_build_object('financialStatus',CASE WHEN charged THEN 'fee_charged' ELSE 'released' END,'feeStatus',CASE WHEN charged THEN 'charged' ELSE 'not_charged' END,
   'feeCents',CASE WHEN charged THEN cents ELSE 0 END,'releasedCents',total-CASE WHEN charged THEN cents ELSE 0 END)||CASE WHEN why IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('feeReason',why) END,
  late_fee=late_fee||jsonb_build_object('settled_at',clock_timestamp(),'outcome',CASE WHEN charged THEN 'charged' WHEN why='HOLD_UNAVAILABLE' THEN 'gone' ELSE 'waived' END) WHERE id=r.id RETURNING * INTO r;
 PERFORM set_config('app.gig_stop_receipt','off',true);
 RETURN jsonb_build_object('request',to_jsonb(r),'again',false);
END $$;

-- Both have heard what came of it (told_at), or whoever looks has their email (admins_at). Until it is written they are told again, each notice under its own key.
CREATE OR REPLACE FUNCTION public.note_gig_late_fee(p_request_id uuid,p_key text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 UPDATE public."GigStopRequest" SET late_fee=late_fee||jsonb_build_object(p_key,clock_timestamp()) WHERE id=p_request_id AND late_fee ? 'asked_at' AND NOT late_fee ? p_key
  AND (p_key='admins_at' OR (p_key='told_at' AND late_fee ? 'settled_at'))
$$;

REVOKE ALL ON FUNCTION public.gig_late_fee(public."Payment", uuid, integer), public.read_gig_stop_preview(uuid, uuid, text, text), public.begin_gig_stop(uuid, uuid, text, uuid, text, jsonb, text, text, boolean, boolean, text), public.finish_gig_stop(uuid, uuid, jsonb),
 public.materialize_gig_stop_notices(uuid), public.reserve_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text), public.decide_gig_late_fee(uuid, text, uuid, text), public.settle_gig_late_fee(uuid, jsonb), public.note_gig_late_fee(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_late_fee(public."Payment", uuid, integer), public.read_gig_stop_preview(uuid, uuid, text, text), public.begin_gig_stop(uuid, uuid, text, uuid, text, jsonb, text, text, boolean, boolean, text), public.finish_gig_stop(uuid, uuid, jsonb),
 public.materialize_gig_stop_notices(uuid), public.reserve_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text), public.decide_gig_late_fee(uuid, text, uuid, text), public.settle_gig_late_fee(uuid, jsonb), public.note_gig_late_fee(uuid, text) TO service_role;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_fee_waiver', false, false, ARRAY[]::uuid[], 'The late fee of a canceled task is waived for a safety concern, and once in twelve months for an emergency. After that a person can look at it. Off: the fee is what the policy of the task says, whatever the reason.')
ON CONFLICT (flag_name) DO NOTHING;
COMMIT;
