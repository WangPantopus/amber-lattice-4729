-- Backwards compatible: yes. A person whose customer Stripe has deleted gets a new one, and can pay again. Each function keeps its arguments, answers and grants, and is as before for everybody whose customer is the one they always had. The two
-- new functions add no table and no column. A server from before this never replaces a customer, and reads a payment that moved as any other.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Puts a new customer in the place of one that Stripe says it has deleted (the server has asked). Only while the old one is still there: of two requests at once
-- one wins, and both get its customer. The cards of the old one went with it: they are marked as removed in the same step, so that none is offered or asked again.
-- Payments keep the customer they were made with.
CREATE FUNCTION public.replace_payment_customer(p_user_id uuid,p_gone_customer_id text,p_customer_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_customer text; v_cards integer;
BEGIN
 IF p_gone_customer_id IS NULL OR p_customer_id IS NULL OR p_customer_id !~ '^cus_[A-Za-z0-9]+$' OR p_customer_id=p_gone_customer_id THEN
 RAISE EXCEPTION 'Invalid payment customer' USING ERRCODE='22023'; END IF;
 SELECT stripe_customer_id INTO v_customer FROM public."User" WHERE id=p_user_id FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF v_customer IS DISTINCT FROM p_gone_customer_id THEN RETURN jsonb_build_object('customer_id',v_customer,'replaced',false); END IF;
 UPDATE public."User" SET stripe_customer_id=p_customer_id WHERE id=p_user_id;
 INSERT INTO public."PaymentMethodRemoval"(stripe_payment_method_id,user_id,method_id,stripe_customer_id,completed_at)
 SELECT stripe_payment_method_id,user_id,id,stripe_customer_id,now() FROM public."PaymentMethod" WHERE user_id=p_user_id AND stripe_customer_id=p_gone_customer_id
 ON CONFLICT(stripe_payment_method_id) DO UPDATE SET completed_at=coalesce("PaymentMethodRemoval".completed_at,excluded.completed_at);
 DELETE FROM public."PaymentMethod" WHERE user_id=p_user_id AND stripe_customer_id=p_gone_customer_id;
 GET DIAGNOSTICS v_cards=ROW_COUNT;
 RETURN jsonb_build_object('customer_id',p_customer_id,'replaced',true,'cards_removed',v_cards);
END $$;

-- The customer that this payment of a task may move to, or null. A customer changes only by replace_payment_customer, so another one on the payer means that this one
-- was replaced. Only while every hold that was asked for it ended without a payment at Stripe: one that was held or charged keeps its customer, as its proofs need it.
CREATE FUNCTION public.gig_hold_next_customer(p public."Payment") RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT stripe_customer_id FROM public."User" WHERE id=p.payer_id AND stripe_customer_id IS DISTINCT FROM p.stripe_customer_id
  AND p.payment_type='gig_payment' AND p.stripe_charge_id IS NULL AND p.payment_succeeded_at IS NULL AND p.captured_at IS NULL AND public.gig_hold_refused(p)
$$;

CREATE OR REPLACE FUNCTION public.freeze_legacy_gig_authorization() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$ BEGIN
 IF EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=OLD.id)
  AND ((public.legacy_gig_authorization_snapshot(NEW) IS DISTINCT FROM public.legacy_gig_authorization_snapshot(OLD)
    -- The one exception: the payer's new customer, and with it no saved card (begin_legacy_gig_authorization).
    AND NOT coalesce(current_setting('app.payment_customer_replaced',true)='on' AND NEW.stripe_customer_id=public.gig_hold_next_customer(OLD)
     AND public.legacy_gig_authorization_snapshot(NEW)=public.legacy_gig_authorization_snapshot(OLD)||jsonb_build_object('customer',NEW.stripe_customer_id,'saved_method',NULL),false))
   OR (NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id
    AND current_setting('app.legacy_authorization_receipt',true) IS DISTINCT FROM 'on')) THEN
  RAISE EXCEPTION 'Historical authorization terms require the protected receipt' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.begin_legacy_gig_authorization(p_gig_id uuid, p_actor_id uuid, p_scheduler boolean DEFAULT false, p_replace boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE d jsonb; p public."Payment"%ROWTYPE; a public."GigLegacyAuthorization"%ROWTYPE; next_customer text;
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
  -- Its payer holds the amount again after Stripe had deleted their customer: with the new one, and without the card that went with the old one.
  next_customer:=CASE WHEN NOT coalesce(p_scheduler,false) THEN public.gig_hold_next_customer(p) END;
  IF next_customer IS NOT NULL THEN
   PERFORM set_config('app.payment_customer_replaced','on',true);
   UPDATE public."Payment" SET stripe_customer_id=next_customer,stripe_payment_method_id=NULL,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
   PERFORM set_config('app.payment_customer_replaced','off',true);
   d:=jsonb_set(d,'{payment}',to_jsonb(p));
  END IF;
  UPDATE public."GigLegacyAuthorization" SET superseded=true WHERE id=a.id;
 END IF;
 INSERT INTO public."GigLegacyAuthorization"(payment_id,snapshot,intent_id,adopted,off_session)
 VALUES(p.id,public.legacy_gig_authorization_snapshot(p),CASE WHEN p_replace THEN NULL ELSE p.stripe_payment_intent_id END,
  NOT p_replace AND p.stripe_payment_intent_id IS NOT NULL,p_scheduler) RETURNING * INTO a;
 RETURN jsonb_set(jsonb_set(d,'{attempt}',to_jsonb(a)),'{refused_before}',
  to_jsonb(EXISTS(SELECT FROM public."GigLegacyAuthorization" WHERE payment_id=p.id AND superseded AND provider_status='refused')));
END $function$;

-- ─── A tip ─────────────────────────────────────────────────────────────────
-- Its payment takes the payer's customer when it is reserved, before Stripe is asked.
CREATE OR REPLACE FUNCTION public.protect_gig_tip_original()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE before_original jsonb; after_original jsonb; privileged boolean; legacy boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN before_original:=OLD.metadata->'gig_tip_original_v1'; END IF;
 IF TG_OP<>'DELETE' THEN after_original:=NEW.metadata->'gig_tip_original_v1'; END IF;
 IF before_original IS NULL AND after_original IS NULL THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END IF;
 privileged:=current_user IN ('postgres','service_role','supabase_admin')
  AND coalesce(current_setting('app.gig_tip_original',true),'')='on';
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Retain the original tip payment for recovery' USING ERRCODE='23514'; END IF;
 legacy:=after_original->>'source'='legacy';
 IF jsonb_typeof(after_original) IS DISTINCT FROM 'object' OR after_original->>'version' IS DISTINCT FROM '1'
  OR NEW.payment_type IS DISTINCT FROM 'tip' OR NEW.gig_id IS NULL
  OR NEW.amount_total IS NULL OR NEW.amount_total NOT BETWEEN 50 AND 99999999 OR lower(NEW.currency) IS DISTINCT FROM 'usd' OR (NOT coalesce(legacy,false) AND NEW.currency<>'usd')
  OR NEW.amount_processing_fee IS NULL OR NEW.amount_processing_fee<0
  OR NEW.amount_subtotal IS DISTINCT FROM NEW.amount_total OR NEW.tip_amount IS DISTINCT FROM NEW.amount_total
  OR NEW.amount_platform_fee IS DISTINCT FROM 0 OR NEW.amount_to_payee IS DISTINCT FROM NEW.amount_total
  OR coalesce(after_original->>'original_session_scope','') !~ '^[a-f0-9]{64}$'
  OR jsonb_typeof(after_original->'terms') IS DISTINCT FROM 'object'
  OR after_original->'terms'->>'gigId' IS DISTINCT FROM NEW.gig_id::text
  OR after_original->'terms'->>'payerId' IS DISTINCT FROM NEW.payer_id::text
  OR after_original->'terms'->>'payeeId' IS DISTINCT FROM NEW.payee_id::text
  OR (coalesce(legacy,false) AND after_original->'terms'->'ownerConfirmedAt' IS DISTINCT FROM 'null'::jsonb)
  OR (NOT coalesce(legacy,false) AND after_original->'terms'->>'ownerConfirmedAt' IS NULL)
  OR jsonb_typeof(after_original->'livemode') IS DISTINCT FROM 'boolean'
  OR (NOT coalesce(legacy,false) AND coalesce(after_original->>'stripe_account_id','') !~ '^acct_[a-zA-Z0-9]+$')
  OR (coalesce(legacy,false) AND (coalesce(NEW.stripe_payment_intent_id,'') !~ '^pi_[a-zA-Z0-9]+$'
    OR after_original->'payment_method_id' IS DISTINCT FROM 'null'::jsonb
    OR after_original ? 'provider_params' OR after_original ? 'provider_started_at'))
  OR coalesce(after_original->>'state','') NOT IN ('reserved','creating','pending','canceling','needs_review','succeeded','canceled')
  THEN RAISE EXCEPTION 'Invalid original tip payment' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NOT privileged THEN RAISE EXCEPTION 'Use the original tip transaction' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF before_original IS NULL THEN
  IF NOT privileged OR NOT coalesce(legacy,false)
   OR coalesce(current_setting('app.gig_tip_legacy_adoption',true),'')<>'on'
   OR (to_jsonb(NEW)-'metadata'-'updated_at') IS DISTINCT FROM (to_jsonb(OLD)-'metadata'-'updated_at')
   OR (NEW.metadata-'gig_tip_original_v1') IS DISTINCT FROM coalesce(OLD.metadata,'{}'::jsonb)
   THEN RAISE EXCEPTION 'Use verified existing tip adoption' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF ROW(NEW.id,NEW.payer_id,NEW.payee_id,NEW.gig_id,NEW.payment_type,NEW.amount_total,
   NEW.amount_subtotal,NEW.amount_platform_fee,NEW.amount_to_payee,NEW.amount_processing_fee,NEW.tip_amount,NEW.currency)
  IS DISTINCT FROM ROW(OLD.id,OLD.payer_id,OLD.payee_id,OLD.gig_id,OLD.payment_type,OLD.amount_total,
   OLD.amount_subtotal,OLD.amount_platform_fee,OLD.amount_to_payee,OLD.amount_processing_fee,OLD.tip_amount,OLD.currency)
  OR (after_original-'state'-'lease_id'-'lease_until'-'provider_started_at'-'provider_params'-'provider_status'-'last_error'-'receipt')
   IS DISTINCT FROM (before_original-'state'-'lease_id'-'lease_until'-'provider_started_at'-'provider_params'-'provider_status'-'last_error'-'receipt')
  OR (before_original->>'provider_started_at' IS NOT NULL AND after_original->'provider_started_at' IS DISTINCT FROM before_original->'provider_started_at')
  OR (before_original ? 'provider_params' AND after_original->'provider_params' IS DISTINCT FROM before_original->'provider_params')
  OR (before_original ? 'receipt' AND after_original->'receipt' IS DISTINCT FROM before_original->'receipt')
  OR (before_original->>'state' IN ('succeeded','canceled') AND after_original->>'state' IS DISTINCT FROM before_original->>'state')
  OR (OLD.payment_succeeded_at IS NOT NULL AND NEW.payment_succeeded_at IS DISTINCT FROM OLD.payment_succeeded_at)
  OR (OLD.captured_at IS NOT NULL AND NEW.captured_at IS DISTINCT FROM OLD.captured_at)
  OR (OLD.payment_succeeded_at IS NOT NULL AND OLD.stripe_charge_id IS NOT NULL
   AND NEW.stripe_charge_id IS DISTINCT FROM OLD.stripe_charge_id)
  -- (Until Stripe is asked, prepare_gig_tip_provider may take the payer's new customer.)
  OR (OLD.stripe_customer_id IS NOT NULL AND NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
   AND (before_original->>'provider_started_at' IS NOT NULL OR OLD.payment_attempted_at IS NOT NULL))
  OR (OLD.stripe_payment_intent_id IS NOT NULL AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id)
  THEN RAISE EXCEPTION 'Original tip identity is immutable' USING ERRCODE='23514'; END IF;
 IF NOT privileged AND (after_original IS DISTINCT FROM before_original
  OR ROW(NEW.stripe_customer_id,NEW.stripe_payment_intent_id,NEW.stripe_charge_id,
    NEW.payment_succeeded_at,NEW.captured_at,NEW.payment_attempted_at)
   IS DISTINCT FROM ROW(OLD.stripe_customer_id,OLD.stripe_payment_intent_id,OLD.stripe_charge_id,
    OLD.payment_succeeded_at,OLD.captured_at,OLD.payment_attempted_at)
  OR (NEW.payment_status IS DISTINCT FROM OLD.payment_status AND before_original->>'state' IS DISTINCT FROM 'succeeded')) THEN
  RAISE EXCEPTION 'Use the original tip transaction' USING ERRCODE='42501'; END IF;
 IF before_original->>'state'='succeeded' AND coalesce(NEW.payment_status,'') NOT IN
  ('captured_hold','transfer_scheduled','transfer_pending','transferred','refund_pending','refunded_partial','refunded_full','disputed')
  THEN RAISE EXCEPTION 'A captured tip cannot be reopened' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.prepare_gig_tip_provider(p_request_id uuid, p_actor_id uuid, p_lease_id uuid, p_customer_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; g public."Gig"; o jsonb; d jsonb; current_customer text;
BEGIN
 -- Use the same task-before-payment lock order as reservation.
 SELECT * INTO g FROM public."Gig" WHERE id=(SELECT gig_id FROM public."Payment" WHERE id=p_request_id) FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id=p_request_id FOR UPDATE;
 d:=public.read_gig_tip_original(p_request_id,p_actor_id); IF d ? 'error' THEN RETURN d; END IF;
 o:=d->'original';
 IF o->>'source'='legacy' THEN RETURN jsonb_build_object('error','LEGACY_CHECK_ONLY'); END IF;
 IF p_lease_id IS NULL OR o->>'lease_id' IS DISTINCT FROM p_lease_id::text
  OR coalesce((o->>'lease_until')::timestamptz,'-infinity')<=clock_timestamp()
  THEN RETURN jsonb_build_object('error','LEASE_LOST'); END IF;
 IF o->>'state' IN ('succeeded','canceled') OR p.stripe_payment_intent_id IS NOT NULL
  THEN RETURN jsonb_build_object('error','PROVIDER_ALREADY_BOUND'); END IF;
 -- Stripe was never asked for this tip, and no card was named: then it may go to the customer that took the place of one Stripe had deleted.
 IF p_customer_id IS NULL OR p_customer_id !~ '^cus_[a-zA-Z0-9]+$'
  OR (p.stripe_customer_id IS NOT NULL AND p.stripe_customer_id IS DISTINCT FROM p_customer_id
   AND (o->>'provider_started_at' IS NOT NULL OR o->>'payment_method_id' IS NOT NULL OR p.payment_attempted_at IS NOT NULL))
  THEN RETURN jsonb_build_object('error','CUSTOMER_CHANGED'); END IF;
 IF p.stripe_customer_id IS DISTINCT FROM p_customer_id THEN
  SELECT stripe_customer_id INTO current_customer FROM public."User" WHERE id=p_actor_id FOR SHARE;
  IF current_customer IS DISTINCT FROM p_customer_id THEN RETURN jsonb_build_object('error','CUSTOMER_CHANGED'); END IF;
 END IF;
 IF o->>'provider_started_at' IS NULL THEN
  IF g.status IS DISTINCT FROM 'completed' OR public.gig_tip_terms(g) IS DISTINCT FROM o->'terms'
   THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
  o:=o||jsonb_build_object('provider_started_at',clock_timestamp(),'provider_params',jsonb_build_object(
   'amount',p.amount_total,'currency',p.currency,'customer',p_customer_id,'capture_method','automatic','confirmation_method','automatic',
   'payment_method_types',jsonb_build_array('card'),
   'metadata',jsonb_build_object('payer_id',p.payer_id,'payee_id',p.payee_id,'gig_id',p.gig_id,'payment_type','tip',
    'platform_fee','0','payee_stripe_account',o->>'stripe_account_id','tip_request_id',p.id,'payment_id',p.id),
   'description','Pantopus Tip - Gig '||p.gig_id::text));
  IF o->>'payment_method_id' IS NOT NULL THEN
   o:=jsonb_set(o,'{provider_params}',(o->'provider_params')||jsonb_build_object('payment_method',o->>'payment_method_id','off_session',true,'confirm',true));
  END IF;
 ELSIF o->'provider_params' IS NULL OR (o->>'provider_started_at')::timestamptz<=clock_timestamp()-interval '23 hours' THEN
  RETURN jsonb_build_object('error','PROVIDER_OUTCOME_UNKNOWN');
 END IF;
 o:=o||jsonb_build_object('state','creating');
 PERFORM set_config('app.gig_tip_original','on',true);
 UPDATE public."Payment" SET stripe_customer_id=p_customer_id,metadata=jsonb_set(metadata,'{gig_tip_original_v1}',o),
  payment_attempted_at=coalesce(payment_attempted_at,(o->>'provider_started_at')::timestamptz) WHERE id=p.id;
 PERFORM set_config('app.gig_tip_original','off',true);
 RETURN public.read_gig_tip_original(p_request_id,p_actor_id);
END $function$;

REVOKE ALL ON FUNCTION public.replace_payment_customer(uuid, text, text),
 public.gig_hold_next_customer(public."Payment"),
 public.freeze_legacy_gig_authorization(),
 public.begin_legacy_gig_authorization(uuid, uuid, boolean, boolean),
 public.protect_gig_tip_original(),
 public.prepare_gig_tip_provider(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_payment_customer(uuid, text, text),
 public.gig_hold_next_customer(public."Payment"),
 public.freeze_legacy_gig_authorization(),
 public.begin_legacy_gig_authorization(uuid, uuid, boolean, boolean),
 public.protect_gig_tip_original(),
 public.prepare_gig_tip_provider(uuid, uuid, uuid, text) TO service_role;
COMMIT;
