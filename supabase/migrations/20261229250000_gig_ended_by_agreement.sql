-- A task that has started can end by agreement: one side suggests it, the other says yes, and the held money goes back
-- without a fee or a mark against anybody. When they don't agree, or nobody answers within a day, support decides. The
-- founder decided this on December 27, 2026. Until now neither side could end work that had started.
-- The suggestion stands on the task (`Gig.ending`, for its two sides and support alone); the end itself is one more kind of
-- stop request, with the same proof from Stripe, the same lock and the same notices as every other. Support decides either
-- way: the money goes back, or finished work counts as confirmed and is charged; both sides read why, and it is written down
-- who decided.
-- Backwards compatible: yes. One column on Gig, no table; one more value for GigStopRequest.action; twelve functions are
-- replaced in place and keep their arguments, their answers and their grants.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public."Gig" ADD COLUMN IF NOT EXISTS ending jsonb;
COMMENT ON COLUMN public."Gig".ending IS 'Ending work that has started: {state asked|with_support|agreed|goes_on, side owner|worker, asked_by, asked_at, reason, note, why declined|no_answer, support_at, agreed_by, agreed_at, by_support, request_id, done, decision end|confirm|go_on, decided_by, decided_at, decision_note}. For the two sides and support alone.';
CREATE INDEX IF NOT EXISTS gig_ending_open ON public."Gig"((ending->>'state')) WHERE ending->>'state' IN ('asked','with_support','agreed');
ALTER TABLE public."GigStopRequest" DROP CONSTRAINT IF EXISTS "GigStopRequest_action_check";
ALTER TABLE public."GigStopRequest" ADD CONSTRAINT "GigStopRequest_action_check"
 CHECK(action IN ('cancel','reopen_bidding','worker_release','close','agreed_end')) NOT VALID;
ALTER TABLE public."GigStopRequest" VALIDATE CONSTRAINT "GigStopRequest_action_check";

-- What support said when it decided, for the notices of both sides.
CREATE OR REPLACE FUNCTION public.gig_support_words(p_ending jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$ SELECT coalesce(' They say: “'||nullif(p_ending->>'decision_note','')||'”','') $$;

CREATE OR REPLACE FUNCTION public.protect_gig_payment_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF current_user IN ('postgres','supabase_admin','service_role') THEN RETURN NEW; END IF;
 IF (TG_OP='INSERT' AND (NEW.payment_id IS NOT NULL OR NEW.accepted_by IS NOT NULL
     OR NEW.status IS DISTINCT FROM 'open' OR NEW.payment_status IS DISTINCT FROM 'none'
     OR NEW.started_at IS NOT NULL OR NEW.worker_completed_at IS NOT NULL OR NEW.owner_confirmed_at IS NOT NULL))
  OR (TG_OP='UPDATE' AND (
     ROW(NEW.payment_id,NEW.payment_status,NEW.accepted_by,NEW.accepted_at,NEW.status,
         NEW.started_at,NEW.worker_completed_at,NEW.owner_confirmed_at,
         NEW.confirm_by,NEW.confirm_told_at,NEW.confirmed_by_time,NEW.completion_problem_at,NEW.ending)
     IS DISTINCT FROM ROW(OLD.payment_id,OLD.payment_status,OLD.accepted_by,OLD.accepted_at,OLD.status,
         OLD.started_at,OLD.worker_completed_at,OLD.owner_confirmed_at,
         OLD.confirm_by,OLD.confirm_told_at,OLD.confirmed_by_time,OLD.completion_problem_at,OLD.ending)
     OR NEW.price IS DISTINCT FROM OLD.price)) THEN
  RAISE EXCEPTION 'Gig payment and lifecycle fields are service managed' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.gig_stop_actor_allowed(g "Gig", p_actor uuid, p_action text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT CASE WHEN p_action='worker_release' THEN coalesce(g.accepted_by=p_actor,false)
 WHEN p_action='cancel' THEN coalesce(g.accepted_by=p_actor,false) OR public.gig_stop_owner_allowed(g.user_id,p_actor)
 -- Whoever said yes to ending work that has started: the other side, or support (answer_gig_ending, decide_gig_ending).
 WHEN p_action='agreed_end' THEN coalesce(g.ending->>'state'='agreed' AND g.ending->>'agreed_by'=p_actor::text,false)
 WHEN p_action IN ('close','reopen_bidding') THEN public.gig_stop_owner_allowed(g.user_id,p_actor) ELSE false END
$function$;

CREATE OR REPLACE FUNCTION public.read_gig_stop_preview(p_gig_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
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
 ELSIF p_action='agreed_end' AND (g.status NOT IN ('in_progress','completed') OR g.accepted_by IS NULL OR g.owner_confirmed_at IS NOT NULL
  OR coalesce(p.gig_completion_original->>'state','')='pending') THEN reason:='CONFIRMED';
 ELSIF p_action<>'agreed_end' AND (g.started_at IS NOT NULL OR g.status NOT IN ('open','assigned') OR g.worker_completed_at IS NOT NULL OR g.owner_confirmed_at IS NOT NULL) THEN reason:='STARTED_POLICY_REVIEW';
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
 ELSIF g.payment_id IS NULL AND (g.status IN ('assigned','in_progress','completed') AND g.price<>0) THEN reason:='PAYMENT_REVIEW';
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
END $function$;

CREATE OR REPLACE FUNCTION public.read_gig_stop_request(p_gig_id uuid, p_actor_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"; p public."Payment"; r public."GigStopRequest"; allowed boolean;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id AND gig_id=g.id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 allowed:=public.gig_stop_owner_allowed(g.user_id,p_actor_id) OR p_actor_id=(r.terms->>'workerId')::uuid
  OR (r.action='agreed_end' AND r.actor_id=p_actor_id);
 IF NOT coalesce(allowed,false) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=r.payment_id FOR UPDATE;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 RETURN jsonb_build_object('request',to_jsonb(r),'gig',to_jsonb(g),'payment',CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END,
 'canRetry',r.actor_id=p_actor_id AND r.state='pending' AND public.gig_stop_actor_allowed(g,p_actor_id,r.action)
  AND (p.id IS NULL OR (p.dispute_id IS NULL AND p.payment_status<>'disputed')));
END $function$;

CREATE OR REPLACE FUNCTION public.check_gig_stop_current(p_request_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; r public."GigStopRequest"; p public."Payment"; g public."Gig"; current_terms jsonb;
BEGIN
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 d:=public.read_gig_stop_request(r.gig_id,p_actor_id,r.id);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO r FROM jsonb_populate_record(NULL::public."GigStopRequest",d->'request');
 SELECT * INTO g FROM jsonb_populate_record(NULL::public."Gig",d->'gig');
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",nullif(d->'payment','null'::jsonb));
 IF r.actor_id IS DISTINCT FROM p_actor_id THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF r.state='completed' THEN RETURN d; END IF;
 IF NOT public.gig_stop_actor_allowed(g,p_actor_id,r.action) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 current_terms:=public.gig_stop_terms(g,r.action);
 -- The accepted zero-fee policy is frozen at reservation, not recalculated on retry.
 current_terms:=jsonb_set(current_terms,'{policyFeeCents}',r.terms->'policyFeeCents');
 IF current_terms IS DISTINCT FROM r.terms OR (r.action<>'agreed_end' AND (g.started_at IS NOT NULL OR g.worker_completed_at IS NOT NULL)) OR g.owner_confirmed_at IS NOT NULL
  OR (p.id IS NOT NULL AND public.gig_stop_payment_snapshot(p) IS DISTINCT FROM r.payment_snapshot) THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
 IF p.dispute_id IS NOT NULL OR p.payment_status='disputed' THEN RETURN jsonb_build_object('error','DISPUTED'); END IF;
 IF EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income')) THEN
  RETURN jsonb_build_object('error','PAYMENT_REVIEW'); END IF;
 RETURN d;
END $function$;

CREATE OR REPLACE FUNCTION public.finish_gig_stop(p_request_id uuid, p_actor_id uuid, p_proof jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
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
  UPDATE public."Gig" SET status='cancelled',cancelled_at=clock_timestamp(),
   -- Ended by agreement or by support: nobody called it off, and it counts against nobody.
   cancelled_by=CASE WHEN r.action='agreed_end' THEN NULL ELSE r.actor_id END,cancellation_reason=CASE WHEN r.reason LIKE 'other: %' THEN 'other' ELSE r.reason END,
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
END $function$;

CREATE OR REPLACE FUNCTION public.materialize_gig_stop_notices(p_request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    WHEN r.action='agreed_end' THEN left('“'||coalesce((SELECT nullif(title,'') FROM public."Gig" WHERE id=r.gig_id),'Your task')||'” has ended',255)
    WHEN r.action IN ('cancel','close') THEN 'Task cancelled' ELSE 'Task open again' END,
   CASE WHEN r.action='agreed_end' THEN CASE WHEN r.reason='ended_by_support' THEN 'Support looked at it and ended this task.'||(SELECT public.gig_support_words(ending) FROM public."Gig" WHERE id=r.gig_id) ELSE 'You both agreed to end this task.' END
     ||CASE WHEN r.payment_id IS NULL THEN '' WHEN recipient=(r.terms->>'workerId')::uuid THEN ' The money that was held for it goes back to the poster. Nobody pays a fee.' ELSE ' The hold on your card is released, and nothing was charged. Nobody pays a fee.' END
   WHEN r.action IN ('cancel','close') THEN 'This task was cancelled before work started.'
    ||CASE WHEN fee_line<>'' AND (recipient=(r.terms->>'workerId')::uuid OR recipient=(r.terms->>'ownerId')::uuid
     OR coalesce(public.paid_gig_actor_allowed((r.terms->>'ownerId')::uuid,recipient),false)) THEN fee_line ELSE '' END
   WHEN new_price IS NOT NULL THEN 'Wait until the new amount is held before you start. We''ll tell you when it is.'
   WHEN r.rollback_mode='payment_setup_aborted' THEN 'Payment setup was stopped. The accepted bid is pending again.'
   WHEN r.reason='bigger_than_described' THEN 'They said the job is bigger than described. It is open for offers again, and nothing was charged.'
   ELSE 'The assignment ended before work started. This task is open for offers again.' END,
   'ℹ️','/gigs/'||r.gig_id,jsonb_build_object('gig_id',r.gig_id,'stop_request_id',r.id),'gig-stop:'||r.id||':'||recipient) RETURNING * INTO n;
  UPDATE public."GigStopDelivery" SET notification_id=n.id,notification_snapshot=public.gig_expiry_note_snapshot(n) WHERE id=event_id;
 END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.read_gig_stop_delivery(p_id uuid, p_lease_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d public."GigStopDelivery"; r public."GigStopRequest"; g public."Gig"; n public."Notification"; eligible boolean;
BEGIN
 SELECT * INTO d FROM public."GigStopDelivery" WHERE id=p_id AND lease_id=p_lease_id AND state='processing' AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','LEASE_LOST'); END IF;
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=d.request_id;
 SELECT * INTO g FROM public."Gig" WHERE id=r.gig_id;
 SELECT * INTO n FROM public."Notification" WHERE id=d.notification_id;
 eligible:=r.state='completed' AND r.receipt IS NOT NULL AND n.id IS NOT NULL AND n.user_id=d.user_id
  AND public.gig_expiry_note_snapshot(n)=d.notification_snapshot AND g.user_id=(r.terms->>'ownerId')::uuid
  AND g.status=r.receipt->>'gigStatus' AND (g.started_at IS NULL OR r.action='agreed_end')
  AND ((g.status='open' AND g.accepted_by IS NULL AND g.payment_id IS NULL) OR (g.status='cancelled' AND (r.action='agreed_end' OR g.cancelled_by IS NOT DISTINCT FROM r.actor_id)))
  AND (d.user_id IN ((r.terms->>'ownerId')::uuid,(r.terms->>'workerId')::uuid)
   OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND user_id=d.user_id)
   OR public.paid_gig_actor_allowed(g.user_id,d.user_id));
 RETURN jsonb_build_object('eligible',coalesce(eligible,false),'notification',CASE WHEN eligible THEN to_jsonb(n) ELSE NULL END);
END $function$;

CREATE OR REPLACE FUNCTION public.prepare_gig_completion_original(p_gig_id uuid, p_actor_id uuid, p_expected jsonb, p_review text, p_satisfaction integer, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE; original jsonb;
 observed_home_id uuid;
BEGIN
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p_gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) THEN
  RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF g.origin_home_id IS DISTINCT FROM observed_home_id OR g.status IS DISTINCT FROM 'completed'
  OR g.worker_completed_at IS NULL OR p_expected IS NULL OR NOT (p_expected ?& ARRAY[
   'id','user_id','accepted_by','payment_id','price','origin_home_id','title','description',
   'status','accepted_at','started_at','worker_completed_at','completion_note','completion_photos','completion_checklist'])
  OR public.gig_completion_snapshot(to_jsonb(g)) IS DISTINCT FROM public.gig_completion_snapshot(p_expected)
  OR p_review IS NULL OR p_review !~ '^[a-f0-9]{64}$' THEN
  RETURN jsonb_build_object('error','COMPLETION_CHANGED'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 IF NOT FOUND OR p.gig_id IS DISTINCT FROM g.id OR p.payer_id IS DISTINCT FROM g.user_id
  OR p.payee_id IS DISTINCT FROM g.accepted_by OR p.payment_type IS DISTINCT FROM 'gig_payment'
  OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint OR lower(p.currency) IS DISTINCT FROM 'usd'
  OR p.amount_total<50 OR p.stripe_customer_id IS NULL OR p.stripe_payment_intent_id IS NULL
  OR p.payment_status IS NULL OR p.payment_status NOT IN ('authorized','capture_pending','captured_hold')
  OR coalesce(p.refunded_amount,0)<>0 OR p.dispute_id IS NOT NULL THEN
  RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 original:=p.gig_completion_original;
 IF original IS NOT NULL THEN
  IF original->>'snapshot' IS DISTINCT FROM public.gig_completion_snapshot_hash(to_jsonb(g))
   OR original->>'review' IS DISTINCT FROM p_review OR original->>'state'='canceled' THEN
   RETURN jsonb_build_object('error','COMPLETION_CHANGED'); END IF;
  RETURN jsonb_build_object('payment',to_jsonb(p),'reused',true);
 END IF;
 IF g.owner_confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('error','ALREADY_CONFIRMED'); END IF;
 -- Both said yes to ending it: the money goes back, and nothing is charged beside that.
 IF g.ending->>'state'='agreed' THEN RETURN jsonb_build_object('error','ENDING'); END IF;
 original:=jsonb_build_object('version',1,'state','pending','actor_id',p_actor_id,
  'review',p_review,'snapshot',public.gig_completion_snapshot_hash(to_jsonb(g)),
  'satisfaction',CASE WHEN p_satisfaction IS NULL THEN NULL ELSE least(5,greatest(1,p_satisfaction)) END,
  'note',left(p_note,1000),'created_at',clock_timestamp())
  -- Nobody pressed: the time the poster was told of has passed (start_gig_confirmation_by_time).
  ||CASE WHEN current_setting('app.gig_confirmed_by_time',true)='on' THEN '{"by_time":true}'::jsonb ELSE '{}'::jsonb END
  -- Nor here: support decided it (decide_gig_ending).
  ||CASE WHEN current_setting('app.gig_confirmed_by_support',true)='on' THEN '{"by_support":true}'::jsonb ELSE '{}'::jsonb END;
 PERFORM set_config('app.gig_completion_original','on',true);
 UPDATE public."Payment" SET gig_completion_original=original,updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 PERFORM set_config('app.gig_completion_original','off',true);
 RETURN jsonb_build_object('payment',to_jsonb(p),'reused',false);
END $function$;

CREATE OR REPLACE FUNCTION public.confirm_gig_completion(p_gig_id uuid, p_actor_id uuid, p_expected jsonb, p_satisfaction integer, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE;
 n public."Notification"%ROWTYPE; recipient uuid; notices jsonb:='[]'::jsonb;
 event_id uuid:=gen_random_uuid(); confirmed_at timestamptz;
 observed_home_id uuid; home_context jsonb; by_time boolean; by_support boolean;
BEGIN
 -- Match existing Home -> authority -> Gig lock order. A replaced origin is
 -- retried instead of attaching history under an unlocked Home scope.
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p_gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF g.payment_id IS NOT NULL THEN
  SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 END IF;
 -- Current authority admits new consent. Recovery only executes the already
 -- admitted actor's immutable original; revocation cannot un-capture a charge.
 IF p.gig_completion_original IS NULL THEN
  IF NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) THEN
   RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 ELSIF p.gig_completion_original->>'actor_id' IS DISTINCT FROM p_actor_id::text
  OR p.gig_completion_original->>'state'='canceled' THEN
  RETURN jsonb_build_object('error','FORBIDDEN');
 END IF;
 IF g.origin_home_id IS DISTINCT FROM observed_home_id OR p_expected IS NULL OR NOT (p_expected ?& ARRAY[
   'id','user_id','accepted_by','payment_id','price','origin_home_id','title','description',
   'status','accepted_at','started_at','worker_completed_at','completion_note','completion_photos','completion_checklist'])
  OR g.status IS DISTINCT FROM 'completed' OR g.worker_completed_at IS NULL
  OR public.gig_completion_snapshot(to_jsonb(g)) IS DISTINCT FROM public.gig_completion_snapshot(p_expected)
  OR (p.gig_completion_original->>'state'='pending' AND
   p.gig_completion_original->>'snapshot' IS DISTINCT FROM public.gig_completion_snapshot_hash(to_jsonb(g))) THEN
  RETURN jsonb_build_object('error','COMPLETION_CHANGED'); END IF;
 -- A concurrent/retried receipt never increments again or recreates read/deleted notices.
 IF g.owner_confirmed_at IS NOT NULL THEN
  RETURN jsonb_build_object('gig',to_jsonb(g),'notifications','[]'::jsonb,'reused',true); END IF;
 IF g.price IS NULL OR g.price<0 OR (g.price>0 AND g.payment_id IS NULL) THEN
  RETURN jsonb_build_object('error','PAYMENT_NOT_CAPTURED'); END IF;
 IF g.payment_id IS NOT NULL THEN
  IF p.id IS NULL OR p.gig_id IS DISTINCT FROM g.id OR p.payer_id IS DISTINCT FROM g.user_id
   OR p.payee_id IS DISTINCT FROM g.accepted_by OR p.payment_type IS DISTINCT FROM 'gig_payment'
   OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint OR lower(p.currency) IS DISTINCT FROM 'usd'
   OR p.payment_status IS DISTINCT FROM 'captured_hold' OR p.captured_at IS NULL
   OR p.stripe_payment_intent_id IS NULL OR p.stripe_charge_id IS NULL
   OR coalesce(p.refunded_amount,0)<>0 OR p.dispute_id IS NOT NULL THEN
   RETURN jsonb_build_object('error','PAYMENT_NOT_CAPTURED'); END IF;
  IF p.gig_completion_original IS NULL THEN RETURN jsonb_build_object('error','COMPLETION_NOT_PREPARED'); END IF;
  p_note:=p.gig_completion_original->>'note';
  p_satisfaction:=(p.gig_completion_original->>'satisfaction')::integer;
 END IF;
 confirmed_at:=clock_timestamp();
 by_time:=coalesce(p.gig_completion_original->>'by_time','')='true'
  OR (p.gig_completion_original IS NULL AND coalesce(current_setting('app.gig_confirmed_by_time',true),'')='on');
 by_support:=coalesce(p.gig_completion_original->>'by_support','')='true'
  OR (p.gig_completion_original IS NULL AND coalesce(current_setting('app.gig_confirmed_by_support',true),'')='on');
 PERFORM set_config('app.gig_completion_original','on',true);

 UPDATE public."Gig" SET owner_confirmed_at=confirmed_at,updated_at=confirmed_at,
  owner_confirmation_note=left(p_note,1000),confirmed_by_time=by_time,
  owner_satisfaction=CASE WHEN p_satisfaction IS NULL THEN NULL ELSE least(5,greatest(1,p_satisfaction)) END
  WHERE id=g.id RETURNING * INTO g;
 IF p.gig_completion_original IS NOT NULL THEN
  UPDATE public."Payment" SET gig_completion_original=(gig_completion_original-'lease_until')||
   jsonb_build_object('state','confirmed','finished_at',confirmed_at),updated_at=confirmed_at WHERE id=p.id;
 END IF;
 PERFORM set_config('app.gig_completion_original','off',true);
 IF g.accepted_by IS NOT NULL THEN
  UPDATE public."User" SET gigs_completed=coalesce(gigs_completed,0)+1 WHERE id=g.accepted_by;
  IF NOT FOUND THEN RAISE EXCEPTION 'Completion worker unavailable'; END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,context_type,context,idempotency_key)
  VALUES(g.accepted_by,'gig_confirmed',left('“'||coalesce(nullif(g.title,''),'Your task')||'” is confirmed',255),
   CASE WHEN by_support THEN 'Support looked at it: your work counts as confirmed.'||public.gig_support_words(g.ending)
    WHEN by_time THEN 'No answer came in time, so your work counts as confirmed.' ELSE 'The poster confirmed your work. Well done!' END
    ||CASE WHEN g.payment_id IS NOT NULL THEN ' Your money reaches your wallet after 48 hours.' ELSE '' END,'🎉','/gigs/'||g.id,
   jsonb_build_object('gig_id',g.id),'personal','personal','gig-confirmation:'||event_id||':'||g.accepted_by)
  RETURNING * INTO n;
  notices:=notices||jsonb_build_array(to_jsonb(n));
 END IF;
 -- A client-supplied Home UUID is not Home authority. Only current adult
 -- maintenance editors can attach new confirmed work to the shared ledger.
 -- HomeTaskGigReceipt publications intentionally keep origin_home_id NULL.
 IF observed_home_id IS NOT NULL THEN
  home_context:=public.home_record_context(observed_home_id,p_actor_id);
  IF home_context->>'allowed'='true' AND home_context->>'private'='false'
   AND home_context->'permissions' ? 'maintenance.edit'
   AND NOT EXISTS(SELECT FROM public."HomeOccupancy" WHERE home_id=observed_home_id
    AND user_id=p_actor_id AND age_band IN ('child','teen')) THEN
   PERFORM set_config('app.completed_gig_history','on',true);
   INSERT INTO public."HomeMaintenanceLog"(home_id,task,performed_at,performed_by,cost,gig_id,
    status,recurrence,created_by,created_at,updated_at)
   VALUES(observed_home_id,left(coalesce(nullif(g.title,''),nullif(g.category,''),'Completed job'),200),
    confirmed_at,g.accepted_by,g.price,g.id,'completed','one_time',p_actor_id,confirmed_at,confirmed_at)
   ON CONFLICT(gig_id) WHERE gig_id IS NOT NULL DO NOTHING;
   PERFORM set_config('app.completed_gig_history','off',true);
  END IF;
 END IF;
 -- UPDATE RETURNING chooses only the bids this transaction actually closes.
 FOR recipient IN WITH closed AS (
  UPDATE public."GigBid" SET status='rejected',updated_at=confirmed_at
  WHERE gig_id=g.id AND status IN ('pending','countered') RETURNING user_id
 ) SELECT DISTINCT user_id FROM closed ORDER BY user_id LOOP
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,context_type,context,idempotency_key)
  VALUES(recipient,'bid_rejected','"'||coalesce(nullif(g.title,''),'a gig')||'" has been completed',
   'The gig "'||coalesce(nullif(g.title,''),'a gig')||'" has been completed by another worker. Your bid is now closed.',
   '✅','/gigs/'||g.id,jsonb_build_object('gig_id',g.id,'reason','gig_completed'),
   'personal','personal','gig-completion-bid:'||event_id||':'||recipient) RETURNING * INTO n;
  notices:=notices||jsonb_build_array(to_jsonb(n));
 END LOOP;
 RETURN jsonb_build_object('gig',to_jsonb(g),'notifications',notices,'reused',false);
END $function$;

CREATE OR REPLACE FUNCTION public.start_gig_confirmation_by_time(p_gig_id uuid, p_review text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; held text; hold_ends timestamptz; observed_home_id uuid; result jsonb;
BEGIN
 -- The same order of locks as the confirmation itself: the home, then the task.
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p_gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT payment_status,authorization_expires_at INTO held,hold_ends FROM public."Payment" WHERE id=g.payment_id;
 -- Nothing is held any more: its poster is asked to hold the amount again, and there is nothing to charge.
 IF g.payment_id IS NOT NULL AND coalesce(held,'') NOT IN ('authorized','capture_pending','captured_hold') THEN
  RETURN jsonb_build_object('error','NOT_HELD'); END IF;
 -- Never before the time they were told, never without a reminder half a day earlier, except that the hold is about to end.
 IF g.status IS DISTINCT FROM 'completed' OR g.worker_completed_at IS NULL OR g.owner_confirmed_at IS NOT NULL
  OR g.completion_problem_at IS NOT NULL OR coalesce(g.ending->>'state','') IN ('asked','with_support','agreed') OR g.confirm_by IS NULL OR g.confirm_by>clock_timestamp() OR g.confirm_told_at IS NULL
  OR clock_timestamp()<least(g.confirm_told_at+interval '12 hours',coalesce(hold_ends-interval '2 hours','infinity')) THEN
  RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 PERFORM set_config('app.gig_confirmed_by_time','on',true);
 result:=CASE WHEN g.payment_id IS NULL THEN public.confirm_gig_completion(g.id,g.user_id,to_jsonb(g),NULL,NULL)
  ELSE public.prepare_gig_completion_original(g.id,g.user_id,to_jsonb(g),p_review,NULL,NULL) END;
 PERFORM set_config('app.gig_confirmed_by_time','off',true);
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.report_gig_problem(p_gig_id uuid, p_actor_id uuid, p_by_support boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; first_time boolean;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT coalesce(p_by_support,false) AND NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) THEN
  RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id
   AND gig_completion_original->>'state'='pending') THEN RETURN jsonb_build_object('error','CONFIRMED'); END IF;
 IF g.status IS DISTINCT FROM 'completed' OR g.worker_completed_at IS NULL THEN RETURN jsonb_build_object('error','NOT_DONE'); END IF;
 -- Support has decided that this finished work stands: a new message reaches them, and the clock runs.
 IF g.ending->>'state'='goes_on' AND g.ending->>'done'='true' THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 first_time:=g.completion_problem_at IS NULL;
 UPDATE public."Gig" SET completion_problem_at=coalesce(completion_problem_at,clock_timestamp()),updated_at=clock_timestamp()
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',first_time);
END $function$;

-- Which side of a task somebody is on: 'owner' (the poster, or whoever manages its tasks for a business), 'worker', or NULL.
CREATE OR REPLACE FUNCTION public.gig_side(g public."Gig",p_actor uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN p_actor IS NULL THEN NULL WHEN g.accepted_by=p_actor THEN 'worker'
  WHEN public.paid_gig_actor_allowed(g.user_id,p_actor) THEN 'owner' END
$$;

-- One side suggests ending work that has started. From here on nothing is confirmed by itself.
CREATE OR REPLACE FUNCTION public.ask_gig_ending(p_gig_id uuid,p_actor_id uuid,p_reason text,p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; side text;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 side:=public.gig_side(g,p_actor_id);
 IF side IS NULL THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND gig_completion_original->>'state'='pending') THEN
  RETURN jsonb_build_object('error','CONFIRMED'); END IF;
 IF g.status NOT IN ('in_progress','completed') OR g.accepted_by IS NULL THEN RETURN jsonb_build_object('error','NOT_STARTED'); END IF;
 -- Support has decided that this finished work stands: it isn't held up again.
 IF g.ending->>'state'='goes_on' AND g.ending->>'done'='true' THEN RETURN jsonb_build_object('error','DECIDED'); END IF;
 -- A second press, or the other side's own suggestion in the same moment: the first one stands, and is answered.
 IF g.ending->>'state' IN ('asked','with_support','agreed') THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=jsonb_build_object('state','asked','side',side,'asked_by',p_actor_id,
  'asked_at',clock_timestamp(),'reason',left(p_reason,60),'note',nullif(btrim(left(coalesce(p_note,''),1000)),''),'request_id',gen_random_uuid())
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $$;

-- The other side says yes or no, also while support looks at it. Whoever suggested it can take it back.
CREATE OR REPLACE FUNCTION public.answer_gig_ending(p_gig_id uuid,p_actor_id uuid,p_answer text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; side text;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 side:=public.gig_side(g,p_actor_id);
 IF side IS NULL THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF p_answer NOT IN ('agree','decline','withdraw') THEN RETURN jsonb_build_object('error','INVALID'); END IF;
 -- The same yes again, after a lost answer.
 IF p_answer='agree' AND g.ending->>'state'='agreed' AND g.ending->>'agreed_by'=p_actor_id::text THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR g.status NOT IN ('in_progress','completed') OR coalesce(g.ending->>'state','') NOT IN ('asked','with_support')
  OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND gig_completion_original->>'state'='pending') THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 IF (p_answer='withdraw')<>(g.ending->>'side'=side) THEN RETURN jsonb_build_object('error','OTHER_SIDE'); END IF;
 IF p_answer='decline' AND g.ending->>'state'='with_support' THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=CASE p_answer WHEN 'withdraw' THEN NULL
   WHEN 'agree' THEN ending||jsonb_build_object('state','agreed','agreed_by',p_actor_id,'agreed_at',clock_timestamp())
   ELSE ending||jsonb_build_object('state','with_support','why','declined','support_at',clock_timestamp()) END
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $$;

-- Nobody answered within a day: support looks at it. Answers the tasks that changed.
CREATE OR REPLACE FUNCTION public.pass_gig_endings_to_support(p_limit integer DEFAULT 100) RETURNS SETOF public."Gig"
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=ending||jsonb_build_object('state','with_support','why','no_answer','support_at',clock_timestamp())
 WHERE id IN (SELECT id FROM public."Gig" WHERE ending->>'state'='asked' AND (ending->>'asked_at')::timestamptz<=clock_timestamp()-interval '24 hours'
   AND status IN ('in_progress','completed') AND owner_confirmed_at IS NULL ORDER BY ending->>'asked_at' LIMIT least(greatest(p_limit,1),500) FOR UPDATE SKIP LOCKED)
 RETURNING *
$$;

-- Support decides, with a sentence that both sides read and the name of whoever decided: the task ends and the money goes
-- back; finished work counts as confirmed and is charged, by the same prepared approval as the poster's own press; or the
-- task goes on. That last one is for work still under way, or finished work whose hold has ended: its poster is asked to
-- hold the amount again and then has three new days (gig_confirm_by), which a new problem doesn't stop.
CREATE OR REPLACE FUNCTION public.decide_gig_ending(p_gig_id uuid,p_admin_id uuid,p_what text,p_note text,p_review text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; observed_home_id uuid; note text:=nullif(btrim(left(coalesce(p_note,''),500)),''); held boolean; result jsonb;
BEGIN
 -- The same order of locks as the confirmation itself: the home, then the task.
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p_gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT EXISTS(SELECT FROM public."User" WHERE id=p_admin_id AND role='admin') THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF p_what IS NULL OR p_what NOT IN ('end','confirm','go_on') THEN RETURN jsonb_build_object('error','INVALID'); END IF;
 -- The same decision again, after a lost answer.
 IF p_what<>'go_on' AND g.ending->>'decision'=p_what AND g.ending->>'decided_by'=p_admin_id::text THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR g.status NOT IN ('in_progress','completed')
  OR NOT (coalesce(g.ending->>'state','') IN ('asked','with_support') OR (g.completion_problem_at IS NOT NULL AND coalesce(g.ending->>'state','')<>'agreed'))
  OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND gig_completion_original->>'state'='pending') THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 IF note IS NULL THEN RETURN jsonb_build_object('error','NOTE'); END IF;
 held:=g.payment_id IS NULL OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND payment_status='authorized' AND authorization_expires_at>clock_timestamp());
 IF p_what='confirm' AND (g.status<>'completed' OR g.worker_completed_at IS NULL) THEN RETURN jsonb_build_object('error','NOT_DONE'); END IF;
 IF p_what='confirm' AND NOT held THEN RETURN jsonb_build_object('error','NOT_HELD'); END IF;
 IF p_what='go_on' AND g.status='completed' AND held THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 UPDATE public."Gig" SET updated_at=clock_timestamp(),
  ending=jsonb_build_object('request_id',gen_random_uuid())||coalesce(ending,'{}'::jsonb)
   ||jsonb_build_object('by_support',true,'decision',p_what,'decided_by',p_admin_id,'decided_at',clock_timestamp(),'decision_note',note)
   ||CASE WHEN p_what='end' THEN jsonb_build_object('state','agreed','agreed_by',p_admin_id,'agreed_at',clock_timestamp()) ELSE jsonb_build_object('state','goes_on','done',status='completed') END,
  completion_problem_at=CASE WHEN p_what='end' THEN completion_problem_at END,
  confirm_by=CASE WHEN p_what='end' OR status<>'completed' THEN confirm_by END,
  confirm_told_at=CASE WHEN p_what='end' THEN confirm_told_at END
  WHERE id=g.id RETURNING * INTO g;
 IF p_what='confirm' THEN
  PERFORM set_config('app.gig_confirmed_by_support','on',true);
  result:=CASE WHEN g.payment_id IS NULL THEN public.confirm_gig_completion(g.id,g.user_id,to_jsonb(g),NULL,NULL)
   ELSE public.prepare_gig_completion_original(g.id,g.user_id,to_jsonb(g),p_review,NULL,NULL) END;
  PERFORM set_config('app.gig_confirmed_by_support','off',true);
  -- Nothing of the decision stays when the approval can't be prepared.
  IF result ? 'error' THEN RAISE EXCEPTION 'GIG_DECISION_%',result->>'error' USING ERRCODE='PT409'; END IF;
  SELECT * INTO g FROM public."Gig" WHERE id=g.id;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $$;

REVOKE ALL ON FUNCTION public.gig_side(public."Gig",uuid),public.ask_gig_ending(uuid,uuid,text,text),public.answer_gig_ending(uuid,uuid,text),
 public.pass_gig_endings_to_support(integer),public.decide_gig_ending(uuid,uuid,text,text,text),public.gig_support_words(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gig_side(public."Gig",uuid),public.ask_gig_ending(uuid,uuid,text,text),public.answer_gig_ending(uuid,uuid,text),
 public.pass_gig_endings_to_support(integer),public.decide_gig_ending(uuid,uuid,text,text,text),public.gig_support_words(jsonb) TO service_role;

-- As before, for the server alone.
REVOKE ALL ON FUNCTION public.gig_stop_actor_allowed("Gig",uuid,text),
 public.read_gig_stop_preview(uuid,uuid,text,text),
 public.read_gig_stop_request(uuid,uuid,uuid),
 public.check_gig_stop_current(uuid,uuid),
 public.finish_gig_stop(uuid,uuid,jsonb),
 public.materialize_gig_stop_notices(uuid),
 public.read_gig_stop_delivery(uuid,uuid),
 public.prepare_gig_completion_original(uuid,uuid,jsonb,text,integer,text),
 public.confirm_gig_completion(uuid,uuid,jsonb,integer,text),
 public.start_gig_confirmation_by_time(uuid,text),
 public.report_gig_problem(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gig_stop_actor_allowed("Gig",uuid,text),
 public.read_gig_stop_preview(uuid,uuid,text,text),
 public.read_gig_stop_request(uuid,uuid,uuid),
 public.check_gig_stop_current(uuid,uuid),
 public.finish_gig_stop(uuid,uuid,jsonb),
 public.materialize_gig_stop_notices(uuid),
 public.read_gig_stop_delivery(uuid,uuid),
 public.prepare_gig_completion_original(uuid,uuid,jsonb,text,integer,text),
 public.confirm_gig_completion(uuid,uuid,jsonb,integer,text),
 public.start_gig_confirmation_by_time(uuid,text),
 public.report_gig_problem(uuid,uuid,boolean) TO service_role;

COMMIT;
