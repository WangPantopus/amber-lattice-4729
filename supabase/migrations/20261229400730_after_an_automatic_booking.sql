-- What comes after a booking that Pantopus made by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 7 to 9): the free time, what counts as late, when silence counts, and what goes to
-- support.
--
-- Backwards compatible: yes. Each function keeps its arguments, answers and grants, and is as before for a booking by hand (`Gig.address_from` is null there), but for one thing: the 25% asks for the start that
-- the two agreed on, as the report itself does (gig_agreed_start).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether this payment holds for a booking that Pantopus made and its poster hasn't opened yet: then nothing is confirmed by their silence.
CREATE FUNCTION public.task_booking_unopened(p_payment_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."AgentAttempt" WHERE payment_id = p_payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "seen")'))
$$;

-- ─── Paying by hand while Pantopus asks the bank ───────────────────────────
CREATE OR REPLACE FUNCTION public.begin_paid_gig_acceptance(p_gig_id uuid, p_bid_id uuid, p_payer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; b public."GigBid"%ROWTYPE; a public."GigPaymentAcceptance"%ROWTYPE;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND OR g.user_id IS DISTINCT FROM p_payer_id THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO b FROM public."GigBid" WHERE id=p_bid_id AND gig_id=g.id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN ('initializing','pending','canceling') FOR UPDATE;
 IF FOUND THEN
  -- Pantopus is asking the bank for this one (reserve_task_hold): a second hold beside it could come of a tap.
  IF current_setting('app.task_hold',true) IS DISTINCT FROM g.id::text AND EXISTS(SELECT FROM public."AgentAttempt" WHERE spend_category='home_service' AND terms_snapshot->>'gig_id'=g.id::text AND terms_snapshot->>'acceptance_id'=a.id::text) THEN
   RETURN jsonb_build_object('error','BEING_BOOKED'); END IF;
  IF a.bid_id<>b.id OR a.state='canceling' THEN RETURN jsonb_build_object('error','CONFLICT'); END IF;
  IF g.status IS DISTINCT FROM 'open' OR b.status<>'pending_payment' OR a.payer_id<>g.user_id OR a.payee_id<>b.user_id
     OR a.amount<>round(b.bid_amount*100)::integer THEN RETURN jsonb_build_object('error','TERMS_CHANGED'); END IF;
  RETURN jsonb_build_object('attempt',to_jsonb(a),'reused',true);
 END IF;
 IF g.status IS DISTINCT FROM 'open' OR b.status NOT IN ('pending','countered') OR b.user_id=g.user_id
    OR b.bid_amount<0.50 OR (b.expires_at IS NOT NULL AND b.expires_at<=clock_timestamp())
    OR EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND status='pending_payment') THEN
  RETURN jsonb_build_object('error','CONFLICT'); END IF;
 INSERT INTO public."GigPaymentAcceptance"(gig_id,bid_id,payer_id,payee_id,amount,state)
 VALUES(g.id,b.id,g.user_id,b.user_id,round(b.bid_amount*100)::integer,'initializing') RETURNING * INTO a;
 UPDATE public."GigBid" SET status='pending_payment',pending_payment_expires_at=clock_timestamp()+interval '10 minutes',
   pending_payment_intent_id=NULL,updated_at=now() WHERE id=b.id;
 RETURN jsonb_build_object('attempt',to_jsonb(a),'reused',false);
END $function$;

-- A yes that Pantopus sent for a helper has the key of what it read: the task is compared right before (p_gig_updated_at).
CREATE OR REPLACE FUNCTION public.send_bid_by_rule(p_rule_id uuid, p_rule_revision integer, p_gig_id uuid, p_gig_updated_at timestamp with time zone, p_bid jsonb, p_thread_id uuid DEFAULT NULL::uuid, p_thread_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r public."AgentRule"; g public."Gig"; b public."GigBid"; t public."DealThread"; paused timestamptz; most integer; buffer integer; agreed jsonb; starts timestamptz; ends timestamptz; until timestamptz;
BEGIN
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND kind = 'deal' FOR UPDATE;
 IF NOT FOUND OR NOT r.enabled OR r.revision <> p_rule_revision OR r.ends_at <= clock_timestamp() OR r.config->>'role' IS DISTINCT FROM 'helper'
   OR coalesce(r.config->'auto'->>'most_jobs' !~ '^[1-5]$', true) OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text OR jsonb_typeof(r.config->'plan') = 'object' THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = r.user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 most := (r.config->'auto'->>'most_jobs')::integer;
 buffer := coalesce((SELECT (r.config->>'buffer_minutes')::integer WHERE r.config->>'buffer_minutes' ~ '^[0-9]{1,3}$'), 0);
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 SELECT * INTO b FROM public."GigBid" WHERE gig_id = g.id AND user_id = r.user_id AND sent_by_rule = r.id AND status IN ('pending', 'countered', 'pending_payment', 'accepted') LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('bid', to_jsonb(b), 'reused', true); END IF;
 IF public.deal_yeses_standing(r.id) >= most THEN RETURN jsonb_build_object('error', 'FULL'); END IF;

 -- The task as it was judged: open, unchanged, theirs to take.
 IF g.status IS DISTINCT FROM 'open' OR g.updated_at IS DISTINCT FROM p_gig_updated_at OR coalesce(g.deadline <= clock_timestamp(), false)
   OR (p_bid->>'scope_version')::integer IS DISTINCT FROM g.scope_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF g.user_id = r.user_id OR g.engagement_mode = 'instant_accept' OR g.requires_license OR jsonb_typeof(g.requirements) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 starts := (p_bid->>'starts_at')::timestamptz; ends := (p_bid->>'ends_at')::timestamptz; until := (r.config->>'until')::timestamptz;
 IF starts IS NULL OR ends IS NULL OR ends <= starts OR starts <= clock_timestamp() + interval '2 hours' OR ends > until OR ends > r.ends_at THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;

 -- Both people, now: no block either way, a poster who lives somewhere we verified, a helper who is an adult and whom Stripe hasn't refused to pay out (gigEligibility.payeeRefusal).
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = g.user_id AND blocked_user_id = r.user_id) OR (blocker_user_id = r.user_id AND blocked_user_id = g.user_id))
   OR NOT EXISTS (SELECT FROM public."HomeOccupancy" WHERE user_id = g.user_id AND is_active AND verification_status = 'verified')
   OR EXISTS (SELECT FROM public."HomeOccupancy" WHERE user_id = r.user_id AND is_active AND age_band IN ('child', 'teen'))
   OR NOT EXISTS (SELECT FROM public."User" u WHERE u.id = r.user_id AND (u.adult_attested_at IS NOT NULL OR u.date_of_birth IS NOT NULL) AND (u.date_of_birth IS NULL OR u.date_of_birth <= (now() AT TIME ZONE 'UTC')::date - interval '18 years'))
   OR EXISTS (SELECT FROM public."StripeAccount" WHERE user_id = r.user_id AND requirements->>'disabled_reason' LIKE 'rejected%') THEN RETURN jsonb_build_object('error', 'NOT_ELIGIBLE'); END IF;

 b := jsonb_populate_record(NULL::public."GigBid", p_bid);
 IF p_thread_id IS NULL THEN
  -- The poster's price to the cent, and once for one poster: a second yes, or its absence, would tell them where it begins.
  IF NOT public.deal_gig_is_fixed(g) OR round(b.bid_amount * 100) IS DISTINCT FROM round(g.price * 100) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
  IF EXISTS (SELECT FROM public."GigBid" o JOIN public."Gig" og ON og.id = o.gig_id WHERE o.sent_by_rule = r.id AND og.user_id = g.user_id) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 ELSE
  SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id AND subject_kind = 'gig' AND subject_id = g.id AND r.user_id IN (opener_id, responder_id) FOR UPDATE;
  IF NOT FOUND OR t.state <> 'agreed' OR t.agreed_revision IS DISTINCT FROM p_thread_revision OR t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
  SELECT terms INTO agreed FROM public."DealProposal" WHERE thread_id = t.id AND revision = t.agreed_revision;
  IF NOT public.deal_bid_is_as_agreed(agreed, b) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 END IF;

 BEGIN
  INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, expires_at, starts_at, ends_at, scope, scope_version, proposed_time, sent_by_rule, read_key, read_at)
   VALUES (g.id, r.user_id, b.bid_amount, b.posted_price, 'pending', b.expires_at, starts, ends, b.scope, b.scope_version, b.proposed_time, r.id, public.gig_read_key(g), clock_timestamp()) RETURNING * INTO b;
  -- Settled terms hold their hours already, as long as the bid waits (note_gig_bid_for_deals).
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = r.user_id AND subject_kind = 'gig' AND subject_id = g.id) THEN
   PERFORM public.deal_hold_bid_hours(r.user_id, g.id, tstzrange(starts, ends, '[)'), buffer, b.id, r.id, b.expires_at);
  END IF;
 EXCEPTION
  WHEN exclusion_violation THEN RETURN jsonb_build_object('error', 'HOURS_TAKEN');
  WHEN unique_violation OR check_violation THEN RETURN jsonb_build_object('error', 'CHANGED'); -- a bid by hand, or the task closed: the bid's own guards
 END;
 RETURN jsonb_build_object('bid', to_jsonb(b), 'reused', false);
END $function$;

-- ─── The free time ─────────────────────────────────────────────────────────
-- What is charged for canceling late: never before the least free time of an automatic booking is over, whatever the policy says.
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
 AND (g.address_from IS NULL OR g.address_from<=clock_timestamp()) THEN
  fee:=round(g.price*CASE WHEN policy='strict' THEN 10 ELSE 5 END)::integer;
 END IF;
 RETURN jsonb_build_object('gigId',g.id,'ownerId',g.user_id,'workerId',g.accepted_by,'paymentId',g.payment_id,
 'amountCents',round(g.price*100)::bigint,'currency','usd','gigStatus',g.status,'acceptedAt',g.accepted_at,
 'acceptedBidId',bid,'policy',policy,'policyFeeCents',fee);
END $function$;

/*
 Whether leaving now is late: asked for the page and the sheet before the tap (services/deals/spend/taskBooking.js, lateLine), and written with the request. A helper: less than a day before the hours they
 agreed on, unless it is an emergency or a safety concern, or a new price was asked for because the work was bigger. (Another day needs the helper's own yes.) After an automatic booking also not in its first
 half hour, not while its poster hasn't opened it, and not in the first hour in which they can read the address and the rest. A poster, only for an automatic booking: after the free time that its page names.
*/
CREATE FUNCTION public.gig_stop_is_late(p_gig_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
 IF p_action = 'worker_release' THEN
  RETURN coalesce(p_actor_id = g.accepted_by AND starts < at + interval '1 day'
   AND NOT EXISTS (SELECT FROM public."GigChangeOrder" c WHERE c.gig_id = g.id AND c.requested_by = g.accepted_by AND c.created_at >= g.accepted_at)
   AND (a.id IS NULL OR (at >= (booked->>'address_from')::timestamptz + interval '1 hour' AND jsonb_path_exists(a.events, '$[*] ? (@.did == "seen")'))), false);
 END IF;
 RETURN coalesce(p_action IN ('cancel', 'reopen_bidding') AND a.id IS NOT NULL
  AND CASE WHEN coalesce(g.cancellation_policy, 'standard') = 'flexible' THEN starts < at + interval '1 day' ELSE at >= (booked->>'free_until')::timestamptz END, false);
END $$;
CREATE FUNCTION public.note_gig_stop_late() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF NEW.rollback_mode IS NULL AND NEW.action IN ('worker_release', 'cancel', 'reopen_bidding') THEN NEW.late := public.gig_stop_is_late(NEW.gig_id, NEW.actor_id, NEW.action, NEW.reason); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER note_gig_stop_late BEFORE INSERT ON public."GigStopRequest" FOR EACH ROW EXECUTE FUNCTION public.note_gig_stop_late();
-- And on the record of an automatic booking who ended it: what "two in thirty days" counts (item_rests_until). The reason isn't kept there.
CREATE FUNCTION public.end_task_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 UPDATE public."AgentAttempt" SET updated_at = clock_timestamp(), events = events || jsonb_build_array(jsonb_build_object('did', 'ended', 'at', to_jsonb(clock_timestamp()), 'by', CASE NEW.action WHEN 'worker_release' THEN 'helper' WHEN 'agreed_end' THEN 'both' ELSE 'poster' END, 'late', coalesce(NEW.late, false)))
  WHERE payment_id = NEW.payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "ended")');
 RETURN NULL;
END $$;
CREATE TRIGGER end_task_booking AFTER UPDATE OF state ON public."GigStopRequest" FOR EACH ROW WHEN (NEW.payment_id IS NOT NULL AND NEW.state = 'completed' AND OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.end_task_booking();

-- The 25% asks for the same start as the report did (services/gigAgreedStart.js): the hours in the picked offer first.
CREATE OR REPLACE FUNCTION public.prepare_gig_fee_capture(p_gig_id uuid, p_actor_id uuid, p_fee_cents integer, p_description text DEFAULT NULL::text, p_evidence_urls text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"; p public."Payment"; fee jsonb; incident public."GigIncident"; outcome text;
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
 IF g.status IS DISTINCT FROM 'assigned' OR g.started_at IS NOT NULL OR g.worker_completed_at IS NOT NULL
  OR g.owner_confirmed_at IS NOT NULL OR g.accepted_at IS NULL OR g.accepted_at>clock_timestamp()-interval '24 hours'
  OR public.gig_agreed_start(g.id)>=clock_timestamp()-interval '30 minutes' THEN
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

-- ─── Silence ───────────────────────────────────────────────────────────────
-- None of it counts before the poster has opened the booking: no time is given, none is said, and none runs out.
-- Somebody who first sees the booking when the work is reported done already has three whole days from then: before that no silence counts, whoever sets or moves the time. Null for everybody else.
CREATE FUNCTION public.task_silence_from(p_payment_id uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT max((e->>'at')::timestamptz) + interval '3 days' FROM public."AgentAttempt" a CROSS JOIN LATERAL jsonb_array_elements(a.events) e JOIN public."Gig" g ON g.payment_id = a.payment_id
  WHERE a.payment_id = p_payment_id AND a.spend_category = 'home_service' AND e->>'did' = 'seen' AND (e->>'at')::timestamptz > g.worker_completed_at
$$;
CREATE OR REPLACE FUNCTION public.gig_confirm_by(p_payment_id uuid, p_price numeric, p_from timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT CASE WHEN public.task_booking_unopened(p_payment_id) THEN NULL WHEN p_payment_id IS NULL THEN CASE WHEN coalesce(p_price,0)=0 THEN p_from+interval '3 days' END
  ELSE (SELECT CASE WHEN t.at>=p_from+interval '24 hours' AND t.at>=coalesce(public.task_silence_from(p_payment_id),t.at) THEN t.at END
   FROM public."Payment" p CROSS JOIN LATERAL (SELECT least(p_from+interval '3 days',p.authorization_expires_at-interval '6 hours') AS at) t
   WHERE p.id=p_payment_id AND p.payment_status='authorized' AND p.authorization_expires_at IS NOT NULL) END
$function$;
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
 IF public.task_booking_unopened(g.payment_id) OR coalesce(public.task_silence_from(g.payment_id)>clock_timestamp(),false) THEN RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 SELECT payment_status,authorization_expires_at INTO held,hold_ends FROM public."Payment" WHERE id=g.payment_id;
 -- Nothing is held any more, or its end has passed: its poster is asked to hold the amount again, and there is nothing to charge.
 IF g.payment_id IS NOT NULL AND (coalesce(held,'') NOT IN ('authorized','capture_pending','captured_hold')
  OR (held<>'captured_hold' AND NOT coalesce(hold_ends>clock_timestamp(),false))) THEN
  RETURN jsonb_build_object('error','NOT_HELD'); END IF;
 -- Never before the time they were told, and never less than half a day after the last reminder. Where the hold doesn't last that
 -- long, the reminder isn't sent and the task has no time (jobs/remindToConfirm.js): support gets it on the last day of the hold.
 IF g.status IS DISTINCT FROM 'completed' OR g.worker_completed_at IS NULL OR g.owner_confirmed_at IS NOT NULL
  OR g.completion_problem_at IS NOT NULL OR coalesce(g.ending->>'state','') IN ('asked','with_support','agreed') OR g.confirm_by IS NULL OR g.confirm_by>clock_timestamp() OR g.confirm_told_at IS NULL
  OR clock_timestamp()<g.confirm_told_at+interval '12 hours' THEN
  RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 PERFORM set_config('app.gig_confirmed_by_time','on',true);
 result:=CASE WHEN g.payment_id IS NULL THEN public.confirm_gig_completion(g.id,g.user_id,to_jsonb(g),NULL,NULL)
  ELSE public.prepare_gig_completion_original(g.id,g.user_id,to_jsonb(g),p_review,NULL,NULL) END;
 PERFORM set_config('app.gig_confirmed_by_time','off',true);
 RETURN result;
END $function$;
CREATE OR REPLACE FUNCTION public.mark_gig_completed(p_gig_id uuid, p_actor_id uuid, p_expected jsonb, p_proof jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; n public."Notification"%ROWTYPE; recipient uuid;
 notices jsonb:='[]'::jsonb; event_id uuid:=gen_random_uuid(); worker_name text; until_words text; amount text;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF p_actor_id IS NULL OR g.accepted_by IS DISTINCT FROM p_actor_id THEN
  RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF p_expected IS NULL OR NOT (p_expected ?& ARRAY['user_id','accepted_by','price','payment_id','accepted_at','started_at'])
  OR ROW(g.user_id,g.accepted_by,g.price,g.payment_id,g.accepted_at,g.started_at) IS DISTINCT FROM
   ROW((p_expected->>'user_id')::uuid,(p_expected->>'accepted_by')::uuid,(p_expected->>'price')::numeric,
    (p_expected->>'payment_id')::uuid,(p_expected->>'accepted_at')::timestamptz,(p_expected->>'started_at')::timestamptz) THEN
  RETURN jsonb_build_object('error','COMPLETION_CHANGED'); END IF;
 IF jsonb_typeof(p_proof) IS DISTINCT FROM 'object'
  OR NOT (p_proof ?& ARRAY['completion_note','completion_photos','completion_checklist'])
  OR EXISTS(SELECT FROM jsonb_object_keys(p_proof) k WHERE k NOT IN ('completion_note','completion_photos','completion_checklist'))
  OR jsonb_typeof(p_proof->'completion_note') NOT IN ('string','null')
  OR length(coalesce(p_proof->>'completion_note',''))>2000
  OR jsonb_typeof(p_proof->'completion_photos') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_proof->'completion_checklist') IS DISTINCT FROM 'array' THEN
  RETURN jsonb_build_object('error','INVALID_COMPLETION_PROOF'); END IF;
 IF jsonb_array_length(p_proof->'completion_photos')>10 OR jsonb_array_length(p_proof->'completion_checklist')>20
  OR EXISTS(SELECT FROM jsonb_array_elements(p_proof->'completion_photos') v WHERE jsonb_typeof(v)<>'string')
  OR EXISTS(SELECT FROM jsonb_array_elements(p_proof->'completion_checklist') v
   WHERE jsonb_typeof(v)<>'object' OR jsonb_typeof(v->'item') IS DISTINCT FROM 'string') THEN
  RETURN jsonb_build_object('error','INVALID_COMPLETION_PROOF'); END IF;
 -- Recover exactly the stored receipt; do not reset or recreate user notices.
 IF g.status='completed' AND g.worker_completed_at IS NOT NULL AND isfinite(g.worker_completed_at)
  AND g.completion_note IS NOT DISTINCT FROM p_proof->>'completion_note'
  AND to_jsonb(coalesce(g.completion_photos,'{}'::text[]))=p_proof->'completion_photos'
  AND coalesce(g.completion_checklist,'[]'::jsonb)=p_proof->'completion_checklist' THEN
  RETURN jsonb_build_object('gig',to_jsonb(g),'notifications','[]'::jsonb,'reused',true); END IF;
 IF g.status IS DISTINCT FROM 'in_progress' OR g.worker_completed_at IS NOT NULL OR g.owner_confirmed_at IS NOT NULL THEN
  RETURN jsonb_build_object('error','COMPLETION_CHANGED'); END IF;
 UPDATE public."Gig" SET status='completed',worker_completed_at=clock_timestamp(),updated_at=clock_timestamp(),
  completion_note=p_proof->>'completion_note',
  completion_photos=ARRAY(SELECT jsonb_array_elements_text(p_proof->'completion_photos')),
  completion_checklist=p_proof->'completion_checklist',
  confirm_by=public.gig_confirm_by(g.payment_id,g.price,clock_timestamp()),confirm_told_at=NULL,completion_problem_at=NULL
  WHERE id=g.id RETURNING * INTO g;
 amount:='$'||CASE WHEN g.price=trunc(g.price) THEN trunc(g.price)::text ELSE to_char(g.price,'FM999999990.00') END;
 -- The poster reads from the start what silence means, with its day and time.
 until_words:=CASE WHEN g.confirm_by IS NOT NULL THEN 'If you don’t answer or report a problem by '||public.gig_time_words(g.confirm_by)
   ||', it counts as confirmed'||CASE WHEN g.payment_id IS NOT NULL THEN ' and '||amount||' is charged to your card.' ELSE '.' END
  WHEN public.task_booking_unopened(g.payment_id) THEN 'Nothing is charged until you confirm it, or support decides.' WHEN g.payment_id IS NOT NULL THEN 'Nothing is charged until you do.' ELSE '' END;
 -- One set of words for the poster and, for a business, its team: the name the worker wrote for themself, or the first
 -- name and the last initial (backend/utils/shownNames.js).
 SELECT coalesce(CASE WHEN u.account_type IS DISTINCT FROM 'business' AND says.shown<>''
   AND lower(says.shown) NOT IN (lower(btrim(coalesce(lp.handle,''))),lower(btrim(coalesce(u.username,''))),lower(says.account),lower(says.first_last))
   AND says.shown!~'^user_([0-9a-f]{12}|[0-9a-f]{20})$' THEN says.shown END,
  CASE WHEN u.account_type IS DISTINCT FROM 'business' AND says.plain~' '
   THEN btrim(split_part(says.plain,' ',1)||' '||coalesce(upper(left(nullif(regexp_replace(regexp_replace(says.plain,'^.* ',''),'[^[:alnum:]]','','g'),''),1))||'.','')) END,
  nullif(says.account,''),nullif(u.username,''),'The worker')
 INTO worker_name FROM public."User" u LEFT JOIN public."LocalProfile" lp ON lp.user_id=u.id
 CROSS JOIN LATERAL (SELECT regexp_replace(btrim(coalesce(lp.display_name,'')),'\s+',' ','g') AS shown,a.account,a.first_last,
   regexp_replace(a.account,' (jr|sr|ii|iii|iv)[.]?$','','i') AS plain
  FROM (SELECT regexp_replace(btrim(coalesce(nullif(btrim(u.name),''),concat_ws(' ',u.first_name,u.last_name))),'\s+',' ','g') AS account,
   regexp_replace(btrim(concat_ws(' ',u.first_name,u.last_name)),'\s+',' ','g') AS first_last) a) says
 WHERE u.id=p_actor_id;
 FOR recipient IN
  SELECT owner_id FROM (
   SELECT g.user_id AS owner_id
   UNION
   SELECT t.user_id FROM public."BusinessTeam" t JOIN public."User" u ON u.id=t.business_user_id
   WHERE t.business_user_id=g.user_id AND u.account_type='business' AND t.is_active=true
    AND (public.business_has_permission(g.user_id,'gigs.manage'::public.business_permission,t.user_id)
     OR public.business_has_permission(g.user_id,'gigs.post'::public.business_permission,t.user_id))
  ) owners WHERE owner_id<>p_actor_id ORDER BY owner_id
 LOOP
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,context_type,context,idempotency_key)
  VALUES(recipient,'gig_completed',left('"'||coalesce(nullif(g.title,''),'Your gig')||'" marked as completed',255),
   btrim(coalesce(worker_name,'Your helper')||' marked it done'||
    CASE WHEN cardinality(g.completion_photos)>0 THEN ' and added photos' WHEN coalesce(g.completion_note,'')<>'' THEN ' and left a note' ELSE '' END||
    '. Look at the work and confirm it. '||until_words),'✅','/gigs/'||g.id,
   jsonb_build_object('gig_id',g.id,'has_photos',cardinality(g.completion_photos)>0,'has_note',coalesce(g.completion_note,'')<>''),
   'personal','personal','gig-worker-completion:'||event_id||':'||recipient) RETURNING * INTO n;
  notices:=notices||jsonb_build_array(to_jsonb(n));
 END LOOP;
 RETURN jsonb_build_object('gig',to_jsonb(g),'notifications',notices,'reused',false);
END $function$;

/*
 The poster has opened it: said by their app, once, when the card stood on the screen. Finished work gets its time from then on, as after "done": three days, or six hours before the bank ends the hold,
 and none when less than a day would be left. Not once support has it.
*/
CREATE FUNCTION public.see_task_booking(p_gig_id uuid, p_user_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE g public."Gig"; a public."AgentAttempt"; first boolean;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id FOR UPDATE;
 IF g.id IS NULL OR p_user_id IS NULL OR g.user_id <> p_user_id OR g.payment_id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE payment_id = g.payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') ORDER BY created_at DESC LIMIT 1;
 IF a.id IS NULL THEN RETURN jsonb_build_object('ok', false); END IF;
 first := public.note_task_hold(a.id, 'seen', '{"how": "app"}'::jsonb);
 IF first THEN
  UPDATE public."Gig" SET confirm_by = public.gig_confirm_by(payment_id, price, clock_timestamp()), confirm_told_at = NULL, updated_at = clock_timestamp()
   WHERE id = g.id AND status = 'completed' AND owner_confirmed_at IS NULL AND confirm_by IS NULL AND completion_problem_at IS NULL AND coalesce(ending->>'state', '') NOT IN ('asked', 'with_support', 'agreed') AND public.gig_confirm_by(payment_id, price, clock_timestamp()) IS NOT NULL;
 END IF;
 RETURN jsonb_build_object('ok', true, 'first', first);
END $$;
/*
 Finished work of an automatic booking that no time counts for, opened or not, goes to support: three days after "done", or a day and a half before the bank ends the hold, whichever is first, and at once when
 it was done later than that. With a reason of its own: nobody suggested to end it, so neither of the two can end it alone from there (answer_gig_ending).
*/
CREATE FUNCTION public.pass_bookings_to_support(p_limit integer DEFAULT 100) RETURNS SETOF public."Gig" LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 UPDATE public."Gig" SET updated_at = clock_timestamp(), ending = coalesce(ending, '{}'::jsonb) || jsonb_build_object('state', 'with_support', 'support_at', clock_timestamp(), 'request_id', gen_random_uuid(), 'why', CASE WHEN public.task_booking_unopened(payment_id) THEN 'not_opened' ELSE 'no_time' END)
  WHERE id IN (SELECT g.id FROM public."Gig" g JOIN public."Payment" p ON p.id = g.payment_id WHERE g.status = 'completed' AND g.address_from IS NOT NULL AND g.owner_confirmed_at IS NULL AND g.confirm_by IS NULL AND g.completion_problem_at IS NULL AND g.worker_completed_at IS NOT NULL
    AND coalesce(g.ending->>'state', '') NOT IN ('asked', 'with_support', 'agreed') AND NOT (coalesce(g.ending->>'state', '') = 'goes_on' AND coalesce(g.ending->>'done', '') = 'true') AND p.payment_status = 'authorized'
    AND least(g.worker_completed_at + interval '3 days', p.authorization_expires_at - interval '36 hours') <= clock_timestamp() ORDER BY p.authorization_expires_at LIMIT least(greatest(p_limit, 1), 500) FOR UPDATE OF g SKIP LOCKED)
  RETURNING *
$$;
CREATE OR REPLACE FUNCTION public.answer_gig_ending(p_gig_id uuid, p_actor_id uuid, p_answer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; side text; held text; hold_ends timestamptz; new_by timestamptz; by_day boolean; moves boolean:=false;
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
 -- Nobody suggested it: work that support looks at because its poster hasn't opened the booking, or no time counts for it.
 IF g.ending->>'why' IN ('not_opened','no_time') THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 IF (p_answer='withdraw')<>(g.ending->>'side'=side) THEN RETURN jsonb_build_object('error','OTHER_SIDE'); END IF;
 IF p_answer='decline' AND g.ending->>'state'='with_support' THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 -- Taken back: finished work waits for its poster again, who had been told of a longer time meanwhile. They get a day (at
 -- night half a day more, so that the reminder can wait for the morning), or until two hours before the hold ends. When that
 -- is less than half a day, at night less than a whole one, or nothing is held, it never counts by itself. A time further
 -- away than that stays. A new time needs a new last reminder that names it: nothing is charged before
 -- (start_gig_confirmation_by_time). jobs/confirmByTime.js has the same hours.
 IF p_answer='withdraw' AND g.status='completed' AND g.confirm_by IS NOT NULL THEN
  by_day:=extract(hour FROM clock_timestamp() AT TIME ZONE 'America/Los_Angeles') BETWEEN 8 AND 19;
  new_by:=clock_timestamp()+CASE WHEN by_day THEN interval '24 hours' ELSE interval '36 hours' END;
  IF g.payment_id IS NOT NULL THEN
   SELECT payment_status,authorization_expires_at INTO held,hold_ends FROM public."Payment" WHERE id=g.payment_id;
   new_by:=CASE WHEN held='authorized' AND hold_ends IS NOT NULL THEN least(new_by,hold_ends-interval '2 hours') END;
  END IF;
  IF new_by<clock_timestamp()+(CASE WHEN by_day THEN interval '12 hours' ELSE interval '24 hours' END) THEN new_by:=NULL; END IF;
  moves:=new_by IS NULL OR g.confirm_by<new_by;
 END IF;
 UPDATE public."Gig" SET updated_at=clock_timestamp(),confirm_by=CASE WHEN moves THEN new_by ELSE confirm_by END,confirm_told_at=CASE WHEN NOT moves THEN confirm_told_at END,
  ending=CASE p_answer WHEN 'withdraw' THEN jsonb_build_object('taken_back',coalesce(ending->'taken_back','[]'::jsonb)||to_jsonb(side))
   WHEN 'agree' THEN ending||jsonb_build_object('state','agreed','agreed_by',p_actor_id,'agreed_at',clock_timestamp())
   ELSE ending||jsonb_build_object('state','with_support','why','declined','support_at',clock_timestamp()) END
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $function$;

-- ─── A mistake of ours ─────────────────────────────────────────────────────
-- Things and tasks count together, so what finds a hold that nobody allowed turns both off (holdWatchman.js for things, taskWatchman.js for tasks). The numbers of the other one stay as they are.
CREATE OR REPLACE FUNCTION public.stop_item_holds_for(p_payment_id uuid, p_why text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 -- Its time is said once it has had its turn (wait_for_item_holds): after the last hold that was written, and before anybody reads the switch again.
 UPDATE public."FeatureFlag" SET enabled_globally = false, enabled_for_internal_team = false, beta_user_ids = ARRAY[]::uuid[],
   limits = (coalesce(limits, '{}'::jsonb) - 'told_at') || jsonb_build_object('stopped_at', to_jsonb(clock_timestamp()), 'stopped_why', left(p_why, 200))
    || CASE WHEN p_payment_id IS NULL OR coalesce(limits->'unsettled', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('payment', p_payment_id)) THEN '{}'::jsonb ELSE jsonb_build_object('unsettled', coalesce(limits->'unsettled', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('payment', p_payment_id, 'why', left(p_why, 200)))) END,
   updated_at = clock_timestamp()
  WHERE flag_name = 'deal_auto_hold';
 UPDATE public."FeatureFlag" SET enabled_globally = false, enabled_for_internal_team = false, beta_user_ids = ARRAY[]::uuid[], limits = (coalesce(limits, '{}'::jsonb) - 'told_at') || jsonb_build_object('stopped_at', to_jsonb(clock_timestamp()), 'stopped_why', left(p_why, 200)), updated_at = clock_timestamp()
  WHERE flag_name = 'deal_auto_hire';
 RETURN FOUND;
END $function$;

-- What the second look wrote down of one (services/deals/spend/taskWatchman.js), each once: stopped, then undone or with a person, then looked at.
CREATE FUNCTION public.mark_task_hold(p_attempt_id uuid, p_did text, p_more jsonb DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
 IF p_did NOT IN ('stopped', 'undone', 'person', 'looked_at') THEN RAISE EXCEPTION 'mark_task_hold: %', p_did USING ERRCODE = '22023'; END IF;
 UPDATE public."AgentAttempt" SET updated_at = clock_timestamp(), events = events || jsonb_build_array(coalesce(p_more, '{}'::jsonb) || jsonb_build_object('did', p_did, 'at', to_jsonb(clock_timestamp())))
  WHERE id = p_attempt_id AND spend_category = 'home_service' AND NOT jsonb_path_exists(events, '$[*] ? (@.did == $did)', jsonb_build_object('did', p_did));
 RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.mark_task_hold(uuid, text, jsonb), public.task_booking_unopened(uuid), public.task_silence_from(uuid), public.gig_stop_is_late(uuid, uuid, text, text), public.begin_paid_gig_acceptance(uuid, uuid, uuid), public.note_gig_stop_late(), public.end_task_booking(), public.gig_confirm_by(uuid, numeric, timestamptz), public.start_gig_confirmation_by_time(uuid, text), public.mark_gig_completed(uuid, uuid, jsonb, jsonb), public.see_task_booking(uuid, uuid), public.pass_bookings_to_support(integer), public.answer_gig_ending(uuid, uuid, text), public.stop_item_holds_for(uuid, text), public.prepare_gig_fee_capture(uuid, uuid, integer, text, text[]), public.send_bid_by_rule(uuid, integer, uuid, timestamp with time zone, jsonb, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_task_hold(uuid, text, jsonb), public.task_booking_unopened(uuid), public.task_silence_from(uuid), public.gig_stop_is_late(uuid, uuid, text, text), public.begin_paid_gig_acceptance(uuid, uuid, uuid), public.gig_confirm_by(uuid, numeric, timestamptz), public.start_gig_confirmation_by_time(uuid, text), public.mark_gig_completed(uuid, uuid, jsonb, jsonb), public.see_task_booking(uuid, uuid), public.pass_bookings_to_support(integer), public.answer_gig_ending(uuid, uuid, text), public.stop_item_holds_for(uuid, text), public.prepare_gig_fee_capture(uuid, uuid, integer, text, text[]), public.send_bid_by_rule(uuid, integer, uuid, timestamp with time zone, jsonb, uuid, integer) TO service_role;
COMMIT;
