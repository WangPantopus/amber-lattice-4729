-- A task's hold can be placed again.
-- The bank ends a card hold after about a week. Until now a task whose hold had ended could never be paid, and a task
-- planned further ahead was called off a day before the end. From now on its poster holds the same amount again. After the
-- end the old hold is proven gone at Stripe before a new one is made. A hold that still stands is renewed the other way
-- around: the new one is proven first, takes over in one step here, and only then is the old one let go, so that somebody
-- at work is never without. Nothing is charged here.
-- Backwards compatible: yes. No new table and no change to existing rows; two empty columns are added, seven functions are
-- replaced in place and keep their arguments, their answers and their grants, and four are new.
BEGIN;
SET LOCAL lock_timeout='5s';

-- A renewal is a row of its own beside the hold that stands: superseded until it takes over, so that nothing that reads
-- the current hold sees it before. trying: its card isn't through yet. stands: it took over, the old hold is to be let go.
-- done: that is proven. ending: it won't take over and is to be let go itself. ended: that is proven.
ALTER TABLE public."GigLegacyAuthorization" ADD COLUMN IF NOT EXISTS renews_intent_id text, ADD COLUMN IF NOT EXISTS renewal_state text;
ALTER TABLE public."GigLegacyAuthorization" DROP CONSTRAINT IF EXISTS gig_hold_renewal_state;
ALTER TABLE public."GigLegacyAuthorization" ADD CONSTRAINT gig_hold_renewal_state
 CHECK ((renewal_state IS NULL)=(renews_intent_id IS NULL) AND (renewal_state IS NULL OR renewal_state IN ('trying','stands','done','ending','ended')));
CREATE UNIQUE INDEX IF NOT EXISTS gig_hold_renewal_one ON public."GigLegacyAuthorization"(payment_id) WHERE renewal_state IN ('trying','stands');
CREATE INDEX IF NOT EXISTS gig_hold_renewal_open ON public."GigLegacyAuthorization"(created_at) WHERE renewal_state IN ('trying','stands','ending');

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
 RETURN jsonb_build_object('payment',to_jsonb(p),'gig',to_jsonb(g),'attempt',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a) END);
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
     OR d->'payment'->>'payment_attempted_at' IS NOT NULL) THEN RETURN jsonb_build_object('error','NEEDS_REVIEW'); END IF;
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
 UPDATE public."Gig" SET payment_status=p.payment_status,updated_at=clock_timestamp() WHERE id=p.gig_id AND payment_id=p.id AND payment_status IS DISTINCT FROM p.payment_status;
 UPDATE public."GigLegacyAuthorization" SET intent_id=p_proof->>'id',adopted=adopted OR coalesce((p_proof->>'discovered_legacy')::boolean,false),provider_status=p_proof->>'status',verified_at=clock_timestamp(),
  lease_id=CASE WHEN lease_id=p_lease_id THEN NULL ELSE lease_id END,
  lease_until=CASE WHEN lease_id=p_lease_id THEN NULL ELSE lease_until END WHERE id=a.id RETURNING * INTO a;
 PERFORM set_config('app.legacy_authorization_receipt','off',true);
 RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',d->'gig');
END $function$;

CREATE OR REPLACE FUNCTION public.record_gig_completion_canceled(p_payment_id uuid, p_intent_id text, p_customer_id text, p_amount integer, p_currency text, p_charge_id text, p_received integer, p_capturable integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"%ROWTYPE; g public."Gig"%ROWTYPE;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;
 IF p.gig_completion_original->>'state' IS DISTINCT FROM 'pending' OR g.id IS NULL
  OR g.payment_id IS DISTINCT FROM p.id OR g.owner_confirmed_at IS NOT NULL
  OR p.stripe_payment_intent_id IS DISTINCT FROM p_intent_id OR p_intent_id IS NULL
  OR p.stripe_customer_id IS DISTINCT FROM p_customer_id OR p_customer_id IS NULL
  OR p.amount_total IS DISTINCT FROM p_amount OR lower(p.currency) IS DISTINCT FROM p_currency
  OR p_currency IS DISTINCT FROM 'usd' OR p_received IS DISTINCT FROM 0 OR p_capturable IS DISTINCT FROM 0
  OR p.captured_at IS NOT NULL
  OR (p.stripe_charge_id IS NOT NULL AND p.stripe_charge_id IS DISTINCT FROM p_charge_id)
  OR coalesce(p.refunded_amount,0)<>0 OR p.dispute_id IS NOT NULL
  OR (p_charge_id IS NOT NULL AND p_charge_id !~ '^ch_[A-Za-z0-9]+$') THEN
  RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 PERFORM set_config('app.gig_completion_original','on',true);
 UPDATE public."Payment" SET gig_completion_original=(gig_completion_original-'lease_until')||
  jsonb_build_object('state','canceled','finished_at',clock_timestamp()),payment_status='canceled',updated_at=clock_timestamp()
 WHERE id=p.id RETURNING * INTO p;
 PERFORM set_config('app.gig_completion_original','off',true);
 UPDATE public."Gig" SET payment_status='canceled',updated_at=clock_timestamp() WHERE id=g.id;
 RETURN jsonb_build_object('payment',to_jsonb(p));
END $function$;

CREATE OR REPLACE FUNCTION public.guard_payment_completion_original()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE previous jsonb:=OLD.gig_completion_original; current_original jsonb;
BEGIN
 IF previous IS NULL THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF NEW.gig_completion_original IS NOT NULL AND coalesce(current_setting('app.gig_completion_original',true),'')<>'on' THEN
   RAISE EXCEPTION 'Use the original completion transaction' USING ERRCODE='23514'; END IF;
  RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN
  IF previous->>'state'='pending' THEN RAISE EXCEPTION 'Finish the existing completion approval first' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 current_original:=NEW.gig_completion_original;
 IF current_original IS DISTINCT FROM previous
  AND coalesce(current_setting('app.gig_completion_original',true),'')<>'on' THEN
  RAISE EXCEPTION 'Use the original completion transaction' USING ERRCODE='23514'; END IF;
 -- The approval that ended with its hold gives way to the next hold's own.
 IF current_original IS NULL AND previous->>'state'='canceled' AND NEW.captured_at IS NULL
  AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id THEN RETURN NEW; END IF;
 IF current_original IS NULL OR (current_original-ARRAY['state','lease_until','finished_at'])
  IS DISTINCT FROM (previous-ARRAY['state','lease_until','finished_at']) THEN
  RAISE EXCEPTION 'The original completion approval is immutable' USING ERRCODE='23514'; END IF;
 IF previous->>'state'<>'pending' AND current_original IS DISTINCT FROM previous THEN
  RAISE EXCEPTION 'The completed approval is immutable' USING ERRCODE='23514'; END IF;
 IF previous->>'state'='pending' AND ROW(NEW.gig_id,NEW.payer_id,NEW.payee_id,NEW.payment_type,
  NEW.amount_total,NEW.currency,NEW.stripe_customer_id,NEW.stripe_payment_intent_id)
  IS DISTINCT FROM ROW(OLD.gig_id,OLD.payer_id,OLD.payee_id,OLD.payment_type,OLD.amount_total,
   OLD.currency,OLD.stripe_customer_id,OLD.stripe_payment_intent_id) THEN
  RAISE EXCEPTION 'The approved payment terms cannot change' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.begin_gig_authorization_expiry(p_payment_id uuid, p_expected jsonb, p_proof jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb;p public."Payment";g public."Gig";e public."GigAuthorizationExpiry";v_kind text;
BEGIN
 d:=public.read_gig_authorization_expiry(p_payment_id);
 IF d ? 'error' OR coalesce((d->>'complete')::boolean,false) THEN RETURN d; END IF;
 IF coalesce((d->>'reviewOnly')::boolean,false) THEN RETURN jsonb_build_object('error','PAYMENT_CHANGED'); END IF;
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",d->'payment');
 SELECT * INTO g FROM jsonb_populate_record(NULL::public."Gig",d->'gig');
 IF public.gig_expiry_payment_snapshot(p) IS DISTINCT FROM p_expected OR NOT public.gig_expiry_proof_valid(p,p_proof) THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 SELECT * INTO e FROM public."GigAuthorizationExpiry" WHERE payment_id=p.id AND kind='cancel' AND state='pending' FOR UPDATE;
 IF FOUND THEN
  IF e.intent_id IS DISTINCT FROM p_proof->>'id' OR e.charge_id IS DISTINCT FROM p_proof->>'charge_id' OR e.capture_before::text IS DISTINCT FROM p_proof->>'capture_before' THEN
   RETURN jsonb_build_object('error','OPERATION_CHANGED'); END IF;
  RETURN jsonb_set(d,'{operation}',to_jsonb(e));
 END IF;
 IF EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND ((NOT superseded AND (cancel_requested OR lease_until>clock_timestamp()))
  -- Its poster is renewing it at this moment.
  OR (renewal_state='trying' AND created_at>clock_timestamp()-interval '1 hour'))) THEN
  RETURN jsonb_build_object('error','AUTHORIZATION_BUSY'); END IF;
 UPDATE public."Payment" SET authorization_expires_at=to_timestamp((p_proof->>'capture_before')::double precision),stripe_charge_id=p_proof->>'charge_id',updated_at=clock_timestamp() WHERE id=p.id;
 IF to_timestamp((p_proof->>'capture_before')::double precision)>clock_timestamp()+interval '24 hours' THEN RETURN jsonb_build_object('notDue',true); END IF;
 -- Work with a date that is still ahead, or was within the last day, isn't called off because a week has passed: the
 -- hold ends by itself, and the poster is asked to hold the amount again.
 IF g.status='assigned' AND g.scheduled_start>clock_timestamp()-interval '24 hours' THEN RETURN jsonb_build_object('notDue',true); END IF;
 v_kind:=CASE WHEN g.status='assigned' THEN 'cancel' ELSE 'attention' END;
 INSERT INTO public."GigAuthorizationExpiry"(payment_id,gig_id,snapshot,intent_id,charge_id,capture_before,kind)
 VALUES(p.id,g.id,p_expected,p_proof->>'id',p_proof->>'charge_id',(p_proof->>'capture_before')::bigint,v_kind)
 ON CONFLICT(payment_id,intent_id,charge_id,capture_before,kind) DO UPDATE SET last_error="GigAuthorizationExpiry".last_error RETURNING * INTO e;
 IF v_kind='attention' AND e.state<>'complete' THEN
  UPDATE public."GigAuthorizationExpiry" SET state='complete',provider_receipt=p_proof,completed_at=clock_timestamp() WHERE id=e.id RETURNING * INTO e;
  PERFORM public.materialize_gig_expiry_notices(e.id);
 END IF;
 RETURN jsonb_set(d,'{operation}',to_jsonb(e));
END $function$;

CREATE OR REPLACE FUNCTION public.materialize_gig_expiry_notices(p_expiry_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE e public."GigAuthorizationExpiry";p public."Payment";g public."Gig";n public."Notification";recipient uuid;event_id uuid;kind text;last_day text;
BEGIN
 SELECT * INTO e FROM public."GigAuthorizationExpiry" WHERE id=p_expiry_id FOR UPDATE;
 IF e.id IS NULL OR e.state<>'complete' OR e.provider_receipt IS NULL THEN RAISE EXCEPTION 'Verified expiry receipt required' USING ERRCODE='23514'; END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=e.payment_id;
 SELECT * INTO g FROM public."Gig" WHERE id=e.gig_id;
 kind:=CASE WHEN e.kind='cancel' THEN 'gig_auto_cancelled' ELSE 'payment_auth_expiring' END;
 -- The last full day of the hold, as the server writes it everywhere (services/gigHold.js).
 last_day:=to_char(greatest(clock_timestamp(),to_timestamp(e.capture_before)-interval '18 hours') AT TIME ZONE 'America/Los_Angeles','FMDay, FMMonth FMDD');
 FOR recipient IN SELECT DISTINCT v FROM unnest(ARRAY[p.payer_id,p.payee_id]) AS v LOOP
  INSERT INTO public."GigAuthorizationExpiryDelivery"(expiry_id,user_id) VALUES(e.id,recipient) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
  VALUES(recipient,kind,CASE WHEN e.kind='cancel' THEN 'Task cancelled: payment hold released' ELSE left('The hold for “'||coalesce(nullif(g.title,''),'your task')||'” ends soon',255) END,
   CASE WHEN e.kind='cancel' THEN 'The payment hold for this task was released. This task was cancelled before work started. No task payment was charged.'
   WHEN recipient=p.payer_id THEN 'The hold on your card lasts until '||last_day||', and the work isn’t marked done yet. If it takes longer, renew the hold on the task page: it’s the same amount, and nothing is charged.'
   ELSE 'The hold on the poster’s card lasts until '||last_day||'. If the work is done, mark it done now, so they can confirm it. If it takes longer, they can renew the hold.' END,
   '⏰','/gigs/'||g.id,jsonb_build_object('gig_id',g.id,'payment_id',p.id,'authorization_expiry_id',e.id,'capture_before',e.capture_before),
   'gig-expiry:'||e.id||':'||recipient) RETURNING * INTO n;
  UPDATE public."GigAuthorizationExpiryDelivery" SET notification_id=n.id,notification_snapshot=public.gig_expiry_note_snapshot(n) WHERE id=event_id;
 END LOOP;
END $function$;

-- Starts to renew a hold that ends within two days, or goes on with the try that is open. The hold that stands isn't touched.
CREATE OR REPLACE FUNCTION public.begin_gig_hold_renewal(p_gig_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; g public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE;
BEGIN
 d:=public.read_legacy_gig_authorization(p_gig_id,p_actor_id,false);
 IF d ? 'error' THEN RETURN d; END IF;
 SELECT * INTO g FROM jsonb_populate_record(NULL::public."Gig",d->'gig');
 SELECT * INTO p FROM jsonb_populate_record(NULL::public."Payment",d->'payment');
 SELECT * INTO a FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND renewal_state IN ('trying','stands') FOR UPDATE;
 IF a.renewal_state='trying' AND a.renews_intent_id IS NOT DISTINCT FROM p.stripe_payment_intent_id
  AND a.created_at>clock_timestamp()-interval '45 minutes' THEN RETURN jsonb_set(d,'{attempt}',to_jsonb(a)); END IF;
 IF a.renewal_state='stands' OR p.payment_status IS DISTINCT FROM 'authorized' OR p.stripe_payment_intent_id IS NULL
  OR p.authorization_expires_at IS NULL OR p.authorization_expires_at<=clock_timestamp()
  OR p.authorization_expires_at>clock_timestamp()+interval '48 hours'
  OR g.status NOT IN ('assigned','in_progress') OR (g.status='assigned' AND coalesce(g.scheduled_start>clock_timestamp()+interval '6 days',false))
  OR coalesce(p.gig_completion_original->>'state','canceled')<>'canceled' OR coalesce(p.metadata->'gig_fee'->>'state','')='pending' THEN
  RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 -- A try from before gives way: it is let go at Stripe, and can't take over any more.
 IF a.id IS NOT NULL THEN UPDATE public."GigLegacyAuthorization" SET renewal_state='ending' WHERE id=a.id; END IF;
 INSERT INTO public."GigLegacyAuthorization"(payment_id,snapshot,adopted,off_session,superseded,requested_at,renews_intent_id,renewal_state)
 VALUES(p.id,public.legacy_gig_authorization_snapshot(p),false,false,true,clock_timestamp(),p.stripe_payment_intent_id,'trying') RETURNING * INTO a;
 RETURN jsonb_set(d,'{attempt}',to_jsonb(a));
END $function$;

-- Writes down what Stripe says about the new hold. Once it is proven, it takes over in this one step, if the task and its
-- money are still as they were when it was started; otherwise it is to be let go, and the old hold stays.
CREATE OR REPLACE FUNCTION public.record_gig_hold_renewal(p_attempt_id uuid, p_proof jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE; takes boolean;
BEGIN
 SELECT * INTO a FROM public."GigLegacyAuthorization" WHERE id=p_attempt_id AND renewal_state IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id=a.payment_id;
 SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=a.payment_id FOR UPDATE;
 SELECT * INTO a FROM public."GigLegacyAuthorization" WHERE id=p_attempt_id FOR UPDATE;
 IF a.renewal_state<>'trying' THEN RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',to_jsonb(g),'took_over',false); END IF;
 IF p_proof->>'id' IS NULL OR (a.intent_id IS NOT NULL AND a.intent_id IS DISTINCT FROM p_proof->>'id') OR p_proof->>'id'=a.renews_intent_id
  OR p_proof->>'attempt_id' IS DISTINCT FROM a.id::text OR p_proof->>'customer' IS DISTINCT FROM p.stripe_customer_id
  OR p_proof->>'capture_method' IS DISTINCT FROM 'manual' OR p_proof->>'currency' IS DISTINCT FROM 'usd'
  OR p_proof->>'amount' IS DISTINCT FROM p.amount_total::text
  OR p_proof->>'payer_id' IS DISTINCT FROM p.payer_id::text OR p_proof->>'payee_id' IS DISTINCT FROM p.payee_id::text
  OR p_proof->>'gig_id' IS DISTINCT FROM p.gig_id::text OR p_proof->>'status' IS NULL
  OR p_proof->>'status' NOT IN ('requires_payment_method','requires_confirmation','requires_action','requires_capture','processing','canceled')
  THEN RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 IF p_proof->>'status'='requires_capture' AND (p_proof->>'amount_capturable' IS DISTINCT FROM p.amount_total::text
  OR jsonb_typeof(p_proof->'capture_before') IS DISTINCT FROM 'number' OR (p_proof->>'capture_before') !~ '^[0-9]{1,12}$'
  OR (p_proof->>'capture_before')::numeric>253402300799 OR (p_proof->>'charge_id') IS NULL OR (p_proof->>'charge_id') !~ '^ch_[a-zA-Z0-9]+$') THEN
  RETURN jsonb_build_object('error','INVALID_PROOF'); END IF;
 -- The task is being called off at this moment: what becomes of the new hold is decided once that is through.
 IF EXISTS(SELECT FROM public."GigStopRequest" WHERE payment_id=p.id AND state<>'completed')
  OR EXISTS(SELECT FROM public."GigAuthorizationExpiry" WHERE payment_id=p.id AND kind='cancel' AND state='pending') THEN
  RETURN jsonb_build_object('error','STOPPING'); END IF;
 IF p_proof->>'status'<>'requires_capture' THEN
  UPDATE public."GigLegacyAuthorization" SET intent_id=p_proof->>'id',provider_status=p_proof->>'status',verified_at=clock_timestamp(),
   renewal_state=CASE WHEN p_proof->>'status'='canceled' THEN 'ended' ELSE 'trying' END WHERE id=a.id RETURNING * INTO a;
  RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',to_jsonb(g),'took_over',false);
 END IF;
 takes:=coalesce(p.stripe_payment_intent_id=a.renews_intent_id AND p.captured_at IS NULL AND p.dispute_id IS NULL AND coalesce(p.refunded_amount,0)=0
  AND (p.payment_status='canceled' OR (p.payment_status='authorized' AND coalesce(p.capture_attempts,0)=0))
  AND to_timestamp((p_proof->>'capture_before')::double precision)>greatest(clock_timestamp(),p.authorization_expires_at)
  AND a.snapshot=public.legacy_gig_authorization_snapshot(p) AND g.payment_id=p.id AND g.accepted_by=p.payee_id AND g.user_id=p.payer_id
  AND g.owner_confirmed_at IS NULL AND (g.status IN ('assigned','in_progress') OR (g.status='completed' AND g.worker_completed_at IS NOT NULL))
  AND coalesce(p.gig_completion_original->>'state','canceled')='canceled' AND coalesce(p.metadata->'gig_fee'->>'state','')<>'pending'
  -- After the end of the old hold the amount may be held again beside this try: then that one counts.
  AND NOT EXISTS(SELECT FROM public."GigLegacyAuthorization" x WHERE x.payment_id=p.id AND NOT x.superseded
   AND (x.intent_id IS DISTINCT FROM a.renews_intent_id OR x.cancel_requested OR x.lease_until>clock_timestamp())),false);
 IF takes THEN
  UPDATE public."GigLegacyAuthorization" SET superseded=true WHERE payment_id=p.id AND NOT superseded;
  PERFORM set_config('app.legacy_authorization_receipt','on',true);
  PERFORM set_config('app.gig_completion_original','on',true);
  UPDATE public."Payment" SET stripe_payment_intent_id=p_proof->>'id',payment_status='authorized',capture_attempts=0,gig_completion_original=NULL,
   authorization_expires_at=to_timestamp((p_proof->>'capture_before')::double precision),stripe_charge_id=p_proof->>'charge_id',
   off_session_auth_required=false,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
  PERFORM set_config('app.gig_completion_original','off',true);
  PERFORM set_config('app.legacy_authorization_receipt','off',true);
  UPDATE public."Gig" SET payment_status='authorized',updated_at=clock_timestamp() WHERE id=g.id AND payment_status IS DISTINCT FROM 'authorized' RETURNING * INTO g;
  IF NOT FOUND THEN SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id; END IF;
 END IF;
 UPDATE public."GigLegacyAuthorization" SET intent_id=p_proof->>'id',provider_status='requires_capture',verified_at=clock_timestamp(),
  superseded=NOT takes,renewal_state=CASE WHEN takes THEN 'stands' ELSE 'ending' END WHERE id=a.id RETURNING * INTO a;
 RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',to_jsonb(g),'took_over',takes);
END $function$;

-- A try that nobody finished can't take over any more. Said here before it is let go at Stripe.
CREATE OR REPLACE FUNCTION public.end_gig_hold_renewal(p_attempt_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
 WITH u AS (UPDATE public."GigLegacyAuthorization" SET renewal_state='ending' WHERE id=p_attempt_id AND renewal_state='trying' RETURNING 1) SELECT EXISTS(SELECT FROM u);
$function$;

-- Stripe has proven that the hold this renewal was to let go is gone: the old one once it took over, else its own.
CREATE OR REPLACE FUNCTION public.finish_gig_hold_renewal(p_attempt_id uuid, p_gone_intent_id text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
 WITH u AS (UPDATE public."GigLegacyAuthorization" SET renewal_state=CASE WHEN renewal_state='stands' THEN 'done' ELSE 'ended' END,
   provider_status=CASE WHEN renewal_state='stands' THEN provider_status ELSE 'canceled' END,verified_at=clock_timestamp()
  WHERE id=p_attempt_id AND ((renewal_state='stands' AND renews_intent_id=p_gone_intent_id)
   OR (renewal_state='ending' AND intent_id IS NOT DISTINCT FROM p_gone_intent_id)) RETURNING 1) SELECT EXISTS(SELECT FROM u);
$function$;

-- As before, for the server alone.
REVOKE ALL ON FUNCTION public.read_legacy_gig_authorization(uuid,uuid,boolean),
 public.claim_legacy_gig_authorization(uuid,uuid,uuid,boolean,boolean),
 public.record_legacy_gig_authorization(uuid,uuid,uuid,timestamp with time zone,jsonb,boolean,uuid),
 public.record_gig_completion_canceled(uuid,text,text,integer,text,text,integer,integer),
 public.guard_payment_completion_original(),
 public.begin_gig_authorization_expiry(uuid,jsonb,jsonb),
 public.materialize_gig_expiry_notices(uuid),
 public.begin_gig_hold_renewal(uuid,uuid),
 public.record_gig_hold_renewal(uuid,jsonb),
 public.end_gig_hold_renewal(uuid),
 public.finish_gig_hold_renewal(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_legacy_gig_authorization(uuid,uuid,boolean),
 public.claim_legacy_gig_authorization(uuid,uuid,uuid,boolean,boolean),
 public.record_legacy_gig_authorization(uuid,uuid,uuid,timestamp with time zone,jsonb,boolean,uuid),
 public.record_gig_completion_canceled(uuid,text,text,integer,text,text,integer,integer),
 public.guard_payment_completion_original(),
 public.begin_gig_authorization_expiry(uuid,jsonb,jsonb),
 public.materialize_gig_expiry_notices(uuid),
 public.begin_gig_hold_renewal(uuid,uuid),
 public.record_gig_hold_renewal(uuid,jsonb),
 public.end_gig_hold_renewal(uuid),
 public.finish_gig_hold_renewal(uuid,text) TO service_role;

COMMIT;
