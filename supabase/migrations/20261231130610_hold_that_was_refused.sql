-- A hold on a card that Stripe refused, or never got: the attempt ends, the poster can hold the amount with any card, and the task can be called off. And while nothing is held,
-- calling a task off costs nothing, and a helper who leaves isn't late.
--
-- Backwards compatible: yes. Each function keeps its arguments, answers and grants, and is as before for a hold that stands, that was canceled at Stripe, or that
-- waits for its answer. The new ones add no table and no column: an ended attempt is `GigLegacyAuthorization.provider_status` 'refused' without an intent. A server
-- from before this never ends an attempt, and reads a payment that this one marked as it reads any hold that failed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether nothing is held for this payment: not yet, or not any more. Charged money, and a payment that isn't there, are not that.
CREATE FUNCTION public.gig_money_not_held(p_payment_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS(SELECT FROM public."Payment" WHERE id=p_payment_id AND captured_at IS NULL
  AND payment_status IN ('none','setup_pending','ready_to_authorize','authorize_pending','authorization_failed','canceled'))
$$;

-- Whether every hold that was asked for this payment ended without a payment at Stripe: there is nothing to let go, and nothing whose outcome is open.
CREATE FUNCTION public.gig_hold_refused(p public."Payment") RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce(p.payment_status='authorization_failed' AND p.stripe_payment_intent_id IS NULL AND p.payment_attempted_at IS NULL,false)
  AND EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND provider_status='refused')
  AND NOT EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND provider_status IS DISTINCT FROM 'refused'
   AND (requested_at IS NOT NULL OR intent_id IS NOT NULL))
$$;

-- Ends an attempt that has no payment at Stripe. The server has looked there first, all the way.
-- With its lease: Stripe refused the request just now. Without one: no answer ever came. Nobody may ask later than ten minutes after the first time
-- (claim_legacy_gig_authorization), and one ask is over within a minute (three tries of fifteen seconds), so after a quarter of an hour nothing is on its way any more.
-- A first hold becomes authorization_failed. One that was to follow an earlier hold leaves the payment canceled, as it is.
CREATE FUNCTION public.fail_legacy_gig_authorization(p_gig_id uuid,p_actor_id uuid,p_attempt_id uuid,p_scheduler boolean DEFAULT false,p_lease_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE d jsonb; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,p_actor_id,p_scheduler);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO a FROM jsonb_populate_record(NULL::public."GigLegacyAuthorization",nullif(d->'attempt','null'::jsonb));
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",d->'payment');
 IF a.id IS NULL OR a.id IS DISTINCT FROM p_attempt_id THEN RETURN jsonb_build_object('error','ATTEMPT_CHANGED'); END IF;
 IF a.provider_status='refused' THEN RETURN d||jsonb_build_object('ended',false); END IF;
 IF a.requested_at IS NULL OR a.intent_id IS NOT NULL OR a.provider_status IS NOT NULL OR a.cancel_requested
  OR p.payment_status NOT IN ('ready_to_authorize','authorize_pending','authorization_failed','canceled')
  OR (p.stripe_payment_intent_id IS NOT NULL AND p.payment_status<>'canceled') THEN RETURN jsonb_build_object('error','CHECK_REQUIRED'); END IF;
 IF p_lease_id IS NOT NULL THEN
  IF a.lease_id IS DISTINCT FROM p_lease_id THEN RETURN jsonb_build_object('error','ATTEMPT_CHANGED'); END IF;
 ELSIF a.lease_until>clock_timestamp() OR a.requested_at>clock_timestamp()-interval '15 minutes' THEN RETURN jsonb_build_object('error','BUSY'); END IF;
 IF p.stripe_payment_intent_id IS NULL THEN
  UPDATE public."Payment" SET payment_status='authorization_failed',off_session_auth_required=true,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
  UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id AND payment_status IS DISTINCT FROM p.payment_status;
 END IF;
 UPDATE public."GigLegacyAuthorization" SET provider_status='refused',verified_at=clock_timestamp(),lease_id=NULL,lease_until=NULL WHERE id=a.id RETURNING * INTO a;
 RETURN d||jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'ended',true);
END $$;

-- ─── The hold ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.read_legacy_gig_authorization(p_gig_id uuid, p_actor_id uuid, p_scheduler boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE; again boolean;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT coalesce(p_scheduler,false) AND NOT public.paid_gig_actor_allowed(g.user_id,p_actor_id) THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 -- Its poster may hold the same amount again on a task somebody has taken, until the work is confirmed: when the hold is
 -- gone, when it ends within two days, or when that has begun already.
 again:=coalesce(g.owner_confirmed_at IS NULL AND (g.status='assigned' OR (NOT coalesce(p_scheduler,false)
   AND (g.status='in_progress' OR (g.status='completed' AND g.worker_completed_at IS NOT NULL))))
  AND (p.payment_status='canceled'
   OR (p.payment_status='authorized' AND p.authorization_expires_at<=clock_timestamp()+interval '48 hours')
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND NOT superseded)),false);
 IF p.metadata->>'acceptance_attempt_id' IS NOT NULL AND NOT again THEN RETURN jsonb_build_object('error','BID_RECOVERY'); END IF;
 IF (g.status IS DISTINCT FROM 'assigned' AND NOT again) OR g.accepted_by IS NULL OR p.gig_id IS DISTINCT FROM g.id
  OR p.payer_id IS DISTINCT FROM g.user_id OR p.payee_id IS DISTINCT FROM g.accepted_by
  OR p.amount_total IS DISTINCT FROM round(g.price*100)::bigint OR p.amount_total<50
  OR p.payment_type IS DISTINCT FROM 'gig_payment' OR lower(p.currency) IS DISTINCT FROM 'usd'
  OR p.stripe_customer_id IS NULL OR p.captured_at IS NOT NULL OR (coalesce(p.capture_attempts,0)>0 AND NOT (again AND p.payment_status='canceled'))
  OR p.dispute_id IS NOT NULL OR coalesce(p.refunded_amount,0)<>0 OR p.stripe_transfer_id IS NOT NULL
  OR p.payment_status NOT IN ('ready_to_authorize','authorize_pending','authorization_failed','authorized','canceled')
  OR EXISTS(SELECT FROM public."PaymentRefundRequest" WHERE payment_id=p.id AND status IN ('pending','requires_action'))
  THEN RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 IF p_scheduler AND (g.scheduled_start IS NULL OR g.scheduled_start>clock_timestamp()+interval '24 hours') THEN
  RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 SELECT * INTO a FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND NOT superseded FOR UPDATE;
 IF FOUND AND (a.snapshot IS DISTINCT FROM public.legacy_gig_authorization_snapshot(p)
   OR (a.intent_id IS NOT NULL AND a.intent_id IS DISTINCT FROM p.stripe_payment_intent_id)) THEN
  RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 RETURN jsonb_build_object('payment',to_jsonb(p),'gig',to_jsonb(g),'attempt',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a) END,
  -- An attempt before this one ended without a payment at Stripe (fail_legacy_gig_authorization).
  'refused_before',EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND superseded AND provider_status='refused'));
END $function$;
CREATE OR REPLACE FUNCTION public.begin_legacy_gig_authorization(p_gig_id uuid, p_actor_id uuid, p_scheduler boolean DEFAULT false, p_replace boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,p_actor_id,p_scheduler);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",d->'payment');
 SELECT * INTO a FROM jsonb_populate_record(NULL::public."GigLegacyAuthorization",nullif(d->'attempt','null'::jsonb));
 IF a.id IS NOT NULL AND NOT p_replace THEN RETURN d; END IF;
 IF p_replace THEN
  IF a.id IS NULL OR a.verified_at IS NULL OR a.cancel_requested OR a.lease_until>clock_timestamp()
   OR NOT coalesce((a.provider_status='canceled' AND a.intent_id IS NOT DISTINCT FROM p.stripe_payment_intent_id)
    OR (a.provider_status='refused' AND a.intent_id IS NULL),false) THEN
   RETURN jsonb_build_object('error','TERMINAL_PROOF_REQUIRED'); END IF;
  UPDATE public."GigLegacyAuthorization" SET superseded=true WHERE id=a.id;
 END IF;
 INSERT INTO public."GigLegacyAuthorization"(payment_id,snapshot,intent_id,adopted,off_session)
 VALUES(p.id,public.legacy_gig_authorization_snapshot(p),CASE WHEN p_replace THEN NULL ELSE p.stripe_payment_intent_id END,
  NOT p_replace AND p.stripe_payment_intent_id IS NOT NULL,p_scheduler) RETURNING * INTO a;
 RETURN jsonb_set(jsonb_set(d,'{attempt}',to_jsonb(a)),'{refused_before}',
  to_jsonb(EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND superseded AND provider_status='refused')));
END $function$;
CREATE OR REPLACE FUNCTION public.claim_legacy_gig_authorization(p_gig_id uuid, p_actor_id uuid, p_attempt_id uuid, p_scheduler boolean DEFAULT false, p_cancel boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; a public."GigLegacyAuthorization"%ROWTYPE;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,p_actor_id,p_scheduler);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO a FROM jsonb_populate_record(NULL::public."GigLegacyAuthorization",nullif(d->'attempt','null'::jsonb));
 IF a.id IS NULL OR a.id IS DISTINCT FROM p_attempt_id THEN RETURN jsonb_build_object('error','ATTEMPT_CHANGED'); END IF;
 IF a.lease_until>clock_timestamp() THEN RETURN jsonb_build_object('error','BUSY'); END IF;
 -- Absence from provider listing is never permission to outlive its key cache.
 IF p_cancel THEN
  IF NOT p_scheduler OR (d->'gig'->>'scheduled_start')::timestamptz>clock_timestamp()+interval '2 hours'
   OR a.intent_id IS NULL OR (a.provider_status NOT IN ('requires_action','requires_payment_method','requires_confirmation')
    AND NOT (a.cancel_requested AND a.provider_status='requires_capture'))
   THEN RETURN jsonb_build_object('error','CHECK_REQUIRED'); END IF;
 ELSE
  IF a.cancel_requested THEN RETURN jsonb_build_object('error','CANCEL_PENDING'); END IF;
  -- A first hold from the day before the work; one made again from six days before, so that it lasts until then.
  IF a.intent_id IS NULL AND d->'gig'->>'status'='assigned' AND (d->'gig'->>'scheduled_start')::timestamptz>clock_timestamp()+
   (CASE WHEN d->'payment'->>'stripe_payment_intent_id' IS NULL THEN interval '24 hours' ELSE interval '6 days' END) THEN
   RETURN jsonb_build_object('error','NOT_DUE'); END IF;
  IF a.intent_id IS NULL AND a.requested_at IS NULL AND d->'payment'->>'stripe_payment_intent_id' IS NULL
   AND (d->'payment'->>'payment_status' IS DISTINCT FROM 'ready_to_authorize'
     OR d->'payment'->>'payment_attempted_at' IS NOT NULL)
   AND NOT coalesce((d->>'refused_before')::boolean,false) THEN RETURN jsonb_build_object('error','NEEDS_REVIEW'); END IF;
  IF a.provider_status='refused' THEN RETURN jsonb_build_object('error','ATTEMPT_ENDED'); END IF;
  IF a.requested_at<clock_timestamp()-interval '10 minutes' THEN RETURN jsonb_build_object('error','NEEDS_REVIEW'); END IF;
  IF a.provider_status IS NOT NULL AND a.provider_status<>'requires_confirmation' THEN RETURN jsonb_build_object('error','CHECK_REQUIRED'); END IF;
  IF p_scheduler AND (d->'payment'->>'stripe_payment_method_id' IS NULL OR NOT a.off_session) THEN RETURN jsonb_build_object('error','CHECK_REQUIRED'); END IF;
 END IF;
 UPDATE public."GigLegacyAuthorization" SET lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '60 seconds',
 requested_at=coalesce(requested_at,clock_timestamp()),cancel_requested=cancel_requested OR p_cancel WHERE id=a.id RETURNING * INTO a;
 RETURN jsonb_set(d,'{attempt}',to_jsonb(a));
END $function$;
CREATE OR REPLACE FUNCTION public.record_legacy_gig_authorization(p_gig_id uuid, p_actor_id uuid, p_attempt_id uuid, p_expected_verified_at timestamp with time zone, p_proof jsonb, p_scheduler boolean DEFAULT false, p_lease_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; a public."GigLegacyAuthorization"%ROWTYPE; p public."Payment"%ROWTYPE; next_status text;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,p_actor_id,p_scheduler);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO a FROM jsonb_populate_record(NULL::public."GigLegacyAuthorization",nullif(d->'attempt','null'::jsonb));
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",d->'payment');
 IF a.id IS NULL OR a.id IS DISTINCT FROM p_attempt_id OR a.verified_at IS DISTINCT FROM p_expected_verified_at OR p_proof->>'id' IS NULL
  OR a.provider_status='refused'
  OR (a.intent_id IS NOT NULL AND a.intent_id IS DISTINCT FROM p_proof->>'id')
  OR (NOT a.adopted AND p_proof->>'attempt_id' IS DISTINCT FROM a.id::text
   AND NOT (coalesce(p_proof->>'discovered_legacy','false')='true' AND a.requested_at IS NULL AND p.stripe_payment_intent_id IS NULL))
  OR p_proof->>'customer' IS DISTINCT FROM p.stripe_customer_id
  OR p_proof->>'capture_method' IS DISTINCT FROM 'manual' OR p_proof->>'currency' IS DISTINCT FROM 'usd'
  OR p_proof->>'amount' IS DISTINCT FROM p.amount_total::text
  OR p_proof->>'payer_id' IS DISTINCT FROM p.payer_id::text OR p_proof->>'payee_id' IS DISTINCT FROM p.payee_id::text
  OR p_proof->>'gig_id' IS DISTINCT FROM p.gig_id::text
  OR p_proof->>'status' NOT IN ('requires_payment_method','requires_confirmation','requires_action','requires_capture','processing','canceled')
  OR p_proof->>'status' IS NULL
  OR (p_proof->>'status'='requires_capture' AND p_proof->>'amount_capturable' IS DISTINCT FROM p.amount_total::text)
  THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 IF p_proof->>'status'='requires_capture' THEN
  IF jsonb_typeof(p_proof->'capture_before') IS DISTINCT FROM 'number'
   OR (p_proof->>'capture_before') !~ '^[0-9]{1,12}$'
   OR (p_proof->>'capture_before')::numeric>253402300799
   OR (p_proof->>'charge_id') IS NULL OR (p_proof->>'charge_id') !~ '^ch_[a-zA-Z0-9]+$' THEN
   RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
  IF to_timestamp((p_proof->>'capture_before')::double precision)<=clock_timestamp() THEN
   RETURN jsonb_build_object('error','AUTHORIZATION_EXPIRED'); END IF;
 END IF;
 next_status:=CASE WHEN p_proof->>'status'='canceled' THEN 'canceled'
  WHEN a.cancel_requested THEN 'authorization_failed'
  WHEN p_proof->>'status'='requires_capture' THEN 'authorized'
  WHEN a.off_session AND p_proof->>'status' IN ('requires_payment_method','requires_action') THEN 'authorization_failed'
  -- Another card after a hold that was refused: not held until it is, so that the step two hours before the start still sees it.
  WHEN p.payment_status='authorization_failed' AND (d->>'refused_before')::boolean
   AND p_proof->>'status' IN ('requires_payment_method','requires_action') THEN 'authorization_failed'
  ELSE 'authorize_pending' END;
 PERFORM set_config('app.legacy_authorization_receipt','on',true);
 PERFORM set_config('app.gig_completion_original','on',true);
 -- A new hold is confirmed anew: an approval that ended with the old one, and its attempts to charge, are over.
 UPDATE public."Payment" SET stripe_payment_intent_id=p_proof->>'id',payment_status=next_status,
  capture_attempts=CASE WHEN stripe_payment_intent_id IS DISTINCT FROM p_proof->>'id' THEN 0 ELSE capture_attempts END,
  gig_completion_original=CASE WHEN stripe_payment_intent_id IS DISTINCT FROM p_proof->>'id'
   AND gig_completion_original->>'state'='canceled' THEN NULL ELSE gig_completion_original END,
  payment_attempted_at=coalesce(payment_attempted_at,clock_timestamp()),
  authorization_expires_at=CASE WHEN p_proof->>'status'='requires_capture' THEN to_timestamp((p_proof->>'capture_before')::double precision) ELSE NULL END,
  stripe_charge_id=CASE WHEN p_proof->>'status'='requires_capture' THEN p_proof->>'charge_id' ELSE stripe_charge_id END,
  payment_succeeded_at=CASE WHEN next_status='authorized' AND metadata->>'acceptance_attempt_id' IS NULL THEN coalesce(payment_succeeded_at,clock_timestamp()) ELSE payment_succeeded_at END,
  off_session_auth_required=next_status='authorization_failed',updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 PERFORM set_config('app.gig_completion_original','off',true);
 -- Money that is held again for finished work gives its poster three new days, as the page says before they hold it.
 UPDATE public."Gig" SET confirm_by=public.gig_confirm_by(p.id,price,clock_timestamp()),confirm_told_at=NULL
  WHERE id=p.gig_id AND payment_id=p.id AND next_status='authorized' AND payment_status IS DISTINCT FROM 'authorized'
   AND status='completed' AND owner_confirmed_at IS NULL AND completion_problem_at IS NULL;
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id AND payment_status IS DISTINCT FROM p.payment_status;
 UPDATE public."GigLegacyAuthorization" SET intent_id=p_proof->>'id',adopted=adopted OR coalesce((p_proof->>'discovered_legacy')::boolean,false),provider_status=p_proof->>'status',verified_at=clock_timestamp(),
  lease_id=CASE WHEN lease_id=p_lease_id THEN NULL ELSE lease_id END,
  lease_until=CASE WHEN lease_id=p_lease_id THEN NULL ELSE lease_until END WHERE id=a.id RETURNING * INTO a;
 PERFORM set_config('app.legacy_authorization_receipt','off',true);
 RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',d->'gig');
END $function$;
CREATE OR REPLACE FUNCTION public.finish_legacy_gig_auto_cancel(p_gig_id uuid, p_attempt_id uuid, p_verified_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; g public."Gig"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE; never_held boolean;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,NULL,true);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO a FROM jsonb_populate_record(NULL::public."GigLegacyAuthorization",nullif(d->'attempt','null'::jsonb));
 SELECT * INTO g FROM jsonb_populate_record(NULL::public."Gig",d->'gig');
 -- Nothing is held: the hold is canceled at Stripe, was refused, or wasn't asked for again after that.
 -- (After an earlier hold the payment stays canceled: fail_legacy_gig_authorization.)
 never_held:=a.intent_id IS NULL AND d->'payment'->>'payment_status' IN ('authorization_failed','canceled')
  AND (a.provider_status='refused' OR (a.requested_at IS NULL AND coalesce((d->>'refused_before')::boolean,false)));
 IF a.id IS NULL OR a.id IS DISTINCT FROM p_attempt_id OR a.verified_at IS DISTINCT FROM p_verified_at
  OR NOT coalesce((a.provider_status='canceled' AND a.intent_id IS NOT NULL) OR never_held,false)
  OR g.scheduled_start>clock_timestamp()+interval '2 hours' THEN RETURN jsonb_build_object('error','CHECK_REQUIRED'); END IF;
 IF never_held THEN UPDATE public."Payment" SET payment_status='canceled',updated_at=clock_timestamp() WHERE id=g.payment_id; END IF;
 UPDATE public."Gig" SET status='cancelled',cancelled_at=clock_timestamp(),cancellation_reason='payment_authorization_failed',
  cancellation_zone=1,cancellation_fee=0,payment_status='canceled',updated_at=clock_timestamp() WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'cancelled',true);
END $function$;

-- ─── Calling off ───────────────────────────────────────────────────────────
-- The fee is taken from the hold: without one there is none.
CREATE OR REPLACE FUNCTION public.gig_stop_terms(g "Gig", p_action text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE policy text:=coalesce(g.cancellation_policy,'standard'); fee integer:=0; bid uuid;
BEGIN
 SELECT id INTO bid FROM public."GigBid" WHERE gig_id=g.id AND status='accepted' ORDER BY id LIMIT 1;
 IF p_action='cancel' AND g.status='assigned' AND policy<>'flexible' AND g.accepted_at IS NOT NULL
 AND g.accepted_at<=clock_timestamp()-(CASE WHEN policy='strict' THEN interval '10 minutes' ELSE interval '1 hour' END)
 AND (g.address_from IS NULL OR g.address_from<=clock_timestamp()) AND NOT public.gig_money_not_held(g.payment_id) THEN
  fee:=round(g.price*CASE WHEN policy='strict' THEN 10 ELSE 5 END)::integer;
 END IF;
 RETURN jsonb_build_object('gigId',g.id,'ownerId',g.user_id,'workerId',g.accepted_by,'paymentId',g.payment_id,
 'amountCents',round(g.price*100)::bigint,'currency','usd','gigStatus',g.status,'acceptedAt',g.accepted_at,
 'acceptedBidId',bid,'policy',policy,'policyFeeCents',fee);
END $function$;
CREATE OR REPLACE FUNCTION public.gig_stop_is_late(p_gig_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE g public."Gig"; b public."GigBid"; a public."AgentAttempt"; starts timestamptz; at timestamptz := clock_timestamp(); booked jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id;
 -- (What was written with "other" is kept after its name.)
 IF g.status IS DISTINCT FROM 'assigned' OR coalesce(p_reason, '') IN ('emergency', 'safety_concern', 'blocked', 'bigger_than_described') THEN RETURN false; END IF;
 SELECT * INTO b FROM public."GigBid" WHERE gig_id = g.id AND user_id = g.accepted_by AND status = 'accepted' ORDER BY id LIMIT 1;
 SELECT * INTO a FROM public."AgentAttempt" WHERE payment_id = g.payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') ORDER BY created_at DESC LIMIT 1;
 booked := jsonb_path_query_first(a.events, '$[*] ? (@.did == "booked")');
 starts := lower(public.deal_gig_hours(g, b));
 IF starts IS NULL THEN RETURN false; END IF;
 -- Nobody sees the automatic-booking warning for a manual booking while the feature is off.
 IF a.id IS NULL AND NOT EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire'
   AND (enabled_globally OR enabled_for_internal_team OR cardinality(beta_user_ids) > 0)) THEN RETURN false; END IF;
 -- A helper can also leave with "cancel" (gig_stop_actor_allowed). It is theirs then, and never counts as the poster's.
 IF p_action = 'worker_release' OR (p_action = 'cancel' AND p_actor_id = g.accepted_by) THEN
  -- Nobody has to set off for money that isn't held.
  IF public.gig_money_not_held(g.payment_id) THEN RETURN false; END IF;
  RETURN coalesce(p_actor_id = g.accepted_by AND starts < at + interval '1 day'
   AND NOT EXISTS (SELECT FROM public."GigChangeOrder" c WHERE c.gig_id = g.id AND c.requested_by = g.accepted_by AND c.created_at >= g.accepted_at)
   AND (a.id IS NULL OR (at >= (booked->>'address_from')::timestamptz + interval '1 hour' AND jsonb_path_exists(a.events, '$[*] ? (@.did == "seen")'))), false);
 END IF;
 RETURN coalesce(p_action IN ('cancel', 'reopen_bidding') AND a.id IS NOT NULL
  AND CASE WHEN coalesce(g.cancellation_policy, 'standard') = 'flexible' THEN starts < at + interval '1 day' ELSE at >= (booked->>'free_until')::timestamptz END, false);
END $function$;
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
  -- A payment page that was left counts for nothing: its checkout is canceled, and Stripe has said that nothing is held or was charged (cancel_paid_gig_acceptance).
  OR EXISTS(SELECT FROM public."Payment" x WHERE x.gig_id=g.id AND NOT EXISTS(SELECT FROM public."GigStopRequest" s WHERE s.payment_id=x.id AND s.state='completed')
   AND NOT (x.payment_status='canceled' AND x.captured_at IS NULL AND x.dispute_id IS NULL AND coalesce(x.refunded_amount,0)=0
    AND EXISTS(SELECT FROM public."GigPaymentAcceptance" a WHERE a.payment_id=x.id AND a.state='canceled')))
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
  ELSIF (p.payment_status IS DISTINCT FROM 'ready_to_authorize' OR p.payment_attempted_at IS NOT NULL
   OR EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND (requested_at IS NOT NULL OR intent_id IS NOT NULL)))
   AND NOT public.gig_hold_refused(p)
   THEN reason:='PROVIDER_OUTCOME_UNKNOWN';
  END IF;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'payment',CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END,
 'terms',t,'eligible',reason IS NULL,'unavailableReason',reason,'financialAction',financial,'activeRequestId',active)
  ||CASE WHEN waived IS NULL OR reason IS NOT NULL THEN '{}'::jsonb ELSE jsonb_build_object('feeStatus','not_charged','feeReason',waived) END
  ||CASE WHEN late IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('lateFee',late) END;
END $function$;
-- (Nothing is asked of Stripe for a hold that was refused, as for one that was never asked for.)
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
 IF r.financial_action='none' AND p.id IS NOT NULL AND (p.stripe_payment_intent_id IS NOT NULL OR (p.payment_status<>'ready_to_authorize' AND NOT public.gig_hold_refused(p))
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

REVOKE ALL ON FUNCTION public.gig_money_not_held(uuid),
 public.gig_hold_refused(public."Payment"),
 public.fail_legacy_gig_authorization(uuid, uuid, uuid, boolean, uuid),
 public.read_legacy_gig_authorization(uuid, uuid, boolean),
 public.begin_legacy_gig_authorization(uuid, uuid, boolean, boolean),
 public.claim_legacy_gig_authorization(uuid, uuid, uuid, boolean, boolean),
 public.record_legacy_gig_authorization(uuid, uuid, uuid, timestamptz, jsonb, boolean, uuid),
 public.finish_legacy_gig_auto_cancel(uuid, uuid, timestamptz),
 public.gig_stop_terms(public."Gig", text),
 public.gig_stop_is_late(uuid, uuid, text, text),
 public.read_gig_stop_preview(uuid, uuid, text, text),
 public.finish_gig_stop(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_money_not_held(uuid),
 public.gig_hold_refused(public."Payment"),
 public.fail_legacy_gig_authorization(uuid, uuid, uuid, boolean, uuid),
 public.read_legacy_gig_authorization(uuid, uuid, boolean),
 public.begin_legacy_gig_authorization(uuid, uuid, boolean, boolean),
 public.claim_legacy_gig_authorization(uuid, uuid, uuid, boolean, boolean),
 public.record_legacy_gig_authorization(uuid, uuid, uuid, timestamptz, jsonb, boolean, uuid),
 public.finish_legacy_gig_auto_cancel(uuid, uuid, timestamptz),
 public.gig_stop_terms(public."Gig", text),
 public.gig_stop_is_late(uuid, uuid, text, text),
 public.read_gig_stop_preview(uuid, uuid, text, text),
 public.finish_gig_stop(uuid, uuid, jsonb) TO service_role;
COMMIT;
