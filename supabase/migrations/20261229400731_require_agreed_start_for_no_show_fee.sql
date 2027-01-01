-- Backwards compatible: yes. The route permits a report without an agreed time but charges no fee. Recheck under
-- the task lock before reserving any fee, even if a caller read an earlier start.
-- Keep the existing signature, grants and replay of an already recorded outcome.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.prepare_gig_fee_capture(p_gig_id uuid, p_actor_id uuid, p_fee_cents integer, p_description text DEFAULT NULL::text, p_evidence_urls text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"; p public."Payment"; fee jsonb; incident public."GigIncident"; outcome text; agreed_start timestamptz;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF p_actor_id IS NULL OR g.accepted_by IS DISTINCT FROM p_actor_id THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','PAYMENT_REVIEW'); END IF;
 SELECT * INTO incident FROM public."GigIncident" WHERE gig_id=g.id AND reported_by=p_actor_id AND type='no_show_poster'
  ORDER BY created_at,id LIMIT 1;
 fee:=p.metadata->'gig_fee';
 IF fee IS NOT NULL THEN
  -- A retried report resumes only its own reservation or recorded outcome.
  IF fee->>'kind' IS DISTINCT FROM 'poster_no_show' OR fee->>'actor_id' IS DISTINCT FROM p_actor_id::text
   OR fee->>'fee_cents' IS DISTINCT FROM p_fee_cents::text THEN RETURN jsonb_build_object('error','FEE_CHANGED'); END IF;
  RETURN jsonb_build_object('payment',to_jsonb(p),'gig',to_jsonb(g),'incident',to_jsonb(incident),'reused',true);
 END IF;
 agreed_start := public.gig_agreed_start(g.id);
 IF g.status IS DISTINCT FROM 'assigned' OR g.started_at IS NOT NULL OR g.worker_completed_at IS NOT NULL
  OR g.owner_confirmed_at IS NOT NULL OR g.accepted_at IS NULL OR g.accepted_at>clock_timestamp()-interval '24 hours'
  OR agreed_start IS NULL OR NOT isfinite(agreed_start)
  OR agreed_start >= clock_timestamp()-interval '30 minutes' THEN
  RETURN jsonb_build_object('error','NOT_ELIGIBLE'); END IF;
 IF EXISTS(SELECT FROM public."GigStopRequest" WHERE gig_id=g.id AND state<>'completed') THEN RETURN jsonb_build_object('error','STOP_ACTIVE'); END IF;
 -- No capturable hold (never authorized, or already released/expired): the
 -- report proceeds and nothing is charged.
 IF p.payment_status IN ('none','setup_pending','ready_to_authorize','authorize_pending','authorization_failed','canceled')
  AND p.gig_id IS NOT DISTINCT FROM g.id AND p.payer_id IS NOT DISTINCT FROM g.user_id AND p.payee_id IS NOT DISTINCT FROM g.accepted_by
  AND p.captured_at IS NULL AND coalesce(p.capture_attempts,0)=0 AND coalesce(p.refunded_amount,0)=0 AND p.dispute_id IS NULL
  AND NOT EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action')) THEN
  outcome:='NO_HOLD';
 ELSIF p.gig_id IS DISTINCT FROM g.id OR p.payer_id IS DISTINCT FROM g.user_id OR p.payee_id IS DISTINCT FROM g.accepted_by
  OR p.payment_type IS DISTINCT FROM 'gig_payment' OR lower(p.currency) IS DISTINCT FROM 'usd'
  OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint OR p.amount_total<50
  OR p.payment_status IS DISTINCT FROM 'authorized' OR p.stripe_payment_intent_id IS NULL OR p.stripe_customer_id IS NULL
  OR p.captured_at IS NOT NULL OR coalesce(p.capture_attempts,0)<>0 OR coalesce(p.refunded_amount,0)<>0
  OR p.dispute_id IS NOT NULL OR p.stripe_transfer_id IS NOT NULL OR p.gig_completion_original IS NOT NULL
  OR EXISTS(SELECT FROM public."WalletTransaction" WHERE payment_id=p.id AND type IN ('gig_income','tip_income'))
  OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  OR EXISTS(SELECT FROM public."PaymentRefundReceipt" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  OR EXISTS(SELECT FROM public."GigAuthorizationExpiry" WHERE payment_id=p.id AND kind='cancel' AND state='pending')
  OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND NOT superseded AND (lease_until>clock_timestamp() OR cancel_requested)) THEN
  RETURN jsonb_build_object('error','PAYMENT_REVIEW');
 -- The route computes the existing noShowFee (25%, rounded to cents); it can
 -- differ from exact integer math only by float rounding at a half cent.
 ELSIF p_fee_cents IS NULL OR p_fee_cents<=0 OR p_fee_cents>=p.amount_total OR abs(p_fee_cents::bigint*4-p.amount_total)>4 THEN
  RETURN jsonb_build_object('error','INVALID_FEE');
 -- The provider refuses a capture below 50 cents: nothing is charged and the
 -- service releases the live hold in full.
 ELSIF p_fee_cents<50 THEN outcome:='FEE_BELOW_MINIMUM';
 END IF;
 IF incident.id IS NULL THEN
  INSERT INTO public."GigIncident"(gig_id,reported_by,reported_against,type,description,evidence_urls,status)
  VALUES(g.id,p_actor_id,g.user_id,'no_show_poster',nullif(p_description,''),coalesce(p_evidence_urls,'{}'),'open') RETURNING * INTO incident;
 END IF;
 IF outcome IS NOT NULL THEN RETURN jsonb_build_object('error',outcome,'incident',to_jsonb(incident)); END IF;
 UPDATE public."Payment" SET payment_status='capture_pending',capture_attempts=coalesce(capture_attempts,0)+1,
  metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('gig_fee',jsonb_build_object('version',1,'kind','poster_no_show',
   'state','pending','fee_cents',p_fee_cents,'released_cents',p.amount_total-p_fee_cents,'actor_id',p_actor_id,
   'request_id',gen_random_uuid(),'requested_at',clock_timestamp())),updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('payment',to_jsonb(p),'gig',to_jsonb(g),'incident',to_jsonb(incident),'reused',false);
END $function$;

REVOKE ALL ON FUNCTION public.prepare_gig_fee_capture(uuid, uuid, integer, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_gig_fee_capture(uuid, uuid, integer, text, text[]) TO service_role;

COMMIT;
