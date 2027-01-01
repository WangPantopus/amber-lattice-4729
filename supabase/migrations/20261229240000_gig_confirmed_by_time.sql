-- A poster who never answers: three days after a helper marked the work done it counts as confirmed, and is charged.
-- The founder decided this on December 27, 2026. The time is written down when the work is marked done, so a task that
-- was done before this step has none and is confirmed by its poster alone, unless they hold the amount again: then they
-- read it before they do, and it begins. It is six hours before the end of the card
-- hold if that comes first, and there is none when less than a day would be left. A problem that is reported stops it.
-- The helper's payout waits its usual 48 hours after the confirmation.
-- Backwards compatible: yes. Four columns on Gig, no table; six functions are replaced in place and keep their
-- arguments, their answers and their grants.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public."Gig"
 ADD COLUMN IF NOT EXISTS confirm_by timestamptz,
 ADD COLUMN IF NOT EXISTS confirm_told_at timestamptz,
 ADD COLUMN IF NOT EXISTS confirmed_by_time boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS completion_problem_at timestamptz;
COMMENT ON COLUMN public."Gig".confirm_by IS 'From when finished work counts as confirmed without an answer; NULL when it never does.';
COMMENT ON COLUMN public."Gig".confirm_told_at IS 'When its poster was last reminded of confirm_by.';
COMMENT ON COLUMN public."Gig".confirmed_by_time IS 'Whether the confirmation came from confirm_by and not from its poster.';
COMMENT ON COLUMN public."Gig".completion_problem_at IS 'When its poster (or support) reported a problem with finished work: nothing is confirmed by itself any more.';
CREATE INDEX IF NOT EXISTS gig_confirm_by_due ON public."Gig"(confirm_by)
 WHERE confirm_by IS NOT NULL AND owner_confirmed_at IS NULL AND completion_problem_at IS NULL;

CREATE OR REPLACE FUNCTION public.gig_confirm_by(p_payment_id uuid,p_price numeric,p_from timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN p_payment_id IS NULL THEN CASE WHEN coalesce(p_price,0)=0 THEN p_from+interval '3 days' END
  ELSE (SELECT CASE WHEN t.at>=p_from+interval '24 hours' THEN t.at END
   FROM public."Payment" p CROSS JOIN LATERAL (SELECT least(p_from+interval '3 days',p.authorization_expires_at-interval '6 hours') AS at) t
   WHERE p.id=p_payment_id AND p.payment_status='authorized' AND p.authorization_expires_at IS NOT NULL) END
$$;

-- "Wednesday, December 30, 2:39 PM PT", as the server writes it everywhere (services/gigConfirm.js).
CREATE OR REPLACE FUNCTION public.gig_time_words(p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
 SELECT to_char(p_at AT TIME ZONE 'America/Los_Angeles','FMDay, FMMonth FMDD, FMHH12:MI AM')||' PT'
$$;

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
         NEW.confirm_by,NEW.confirm_told_at,NEW.confirmed_by_time,NEW.completion_problem_at)
     IS DISTINCT FROM ROW(OLD.payment_id,OLD.payment_status,OLD.accepted_by,OLD.accepted_at,OLD.status,
         OLD.started_at,OLD.worker_completed_at,OLD.owner_confirmed_at,
         OLD.confirm_by,OLD.confirm_told_at,OLD.confirmed_by_time,OLD.completion_problem_at)
     OR NEW.price IS DISTINCT FROM OLD.price)) THEN
  RAISE EXCEPTION 'Gig payment and lifecycle fields are service managed' USING ERRCODE='42501'; END IF;
 RETURN NEW;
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
  WHEN g.payment_id IS NOT NULL THEN 'Nothing is charged until you do.' ELSE '' END;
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
 original:=jsonb_build_object('version',1,'state','pending','actor_id',p_actor_id,
  'review',p_review,'snapshot',public.gig_completion_snapshot_hash(to_jsonb(g)),
  'satisfaction',CASE WHEN p_satisfaction IS NULL THEN NULL ELSE least(5,greatest(1,p_satisfaction)) END,
  'note',left(p_note,1000),'created_at',clock_timestamp())
  -- Nobody pressed: the time the poster was told of has passed (start_gig_confirmation_by_time).
  ||CASE WHEN current_setting('app.gig_confirmed_by_time',true)='on' THEN '{"by_time":true}'::jsonb ELSE '{}'::jsonb END;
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
 observed_home_id uuid; home_context jsonb; by_time boolean;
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
   CASE WHEN by_time THEN 'No answer came in time, so your work counts as confirmed.' ELSE 'The poster confirmed your work. Well done!' END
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

-- Confirms one task whose time has come, in its poster's name: a free one at once, a paid one by the same prepared
-- approval that their own press makes, so that a press in the same moment, a second run or a lost answer charges once.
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
  -- Marked done with less than a day left on the old hold, it had no time: now it has three days.
  UPDATE public."Gig" SET confirm_by=public.gig_confirm_by(p.id,price,clock_timestamp()),confirm_told_at=NULL
   WHERE id=g.id AND status='completed' AND owner_confirmed_at IS NULL AND confirm_by IS NULL AND completion_problem_at IS NULL;
  UPDATE public."Gig" SET payment_status='authorized',updated_at=clock_timestamp() WHERE id=g.id AND payment_status IS DISTINCT FROM 'authorized' RETURNING * INTO g;
  IF NOT FOUND THEN SELECT * INTO g FROM public."Gig" WHERE id=p.gig_id; END IF;
 END IF;
 UPDATE public."GigLegacyAuthorization" SET intent_id=p_proof->>'id',provider_status='requires_capture',verified_at=clock_timestamp(),
  superseded=NOT takes,renewal_state=CASE WHEN takes THEN 'stands' ELSE 'ending' END WHERE id=a.id RETURNING * INTO a;
 RETURN jsonb_build_object('payment',to_jsonb(p),'attempt',to_jsonb(a),'gig',to_jsonb(g),'took_over',takes);
END $function$;

CREATE OR REPLACE FUNCTION public.start_gig_confirmation_by_time(p_gig_id uuid,p_review text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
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
  OR g.completion_problem_at IS NOT NULL OR g.confirm_by IS NULL OR g.confirm_by>clock_timestamp() OR g.confirm_told_at IS NULL
  OR clock_timestamp()<least(g.confirm_told_at+interval '12 hours',coalesce(hold_ends-interval '2 hours','infinity')) THEN
  RETURN jsonb_build_object('error','NOT_DUE'); END IF;
 PERFORM set_config('app.gig_confirmed_by_time','on',true);
 result:=CASE WHEN g.payment_id IS NULL THEN public.confirm_gig_completion(g.id,g.user_id,to_jsonb(g),NULL,NULL)
  ELSE public.prepare_gig_completion_original(g.id,g.user_id,to_jsonb(g),p_review,NULL,NULL) END;
 PERFORM set_config('app.gig_confirmed_by_time','off',true);
 RETURN result;
END $$;

-- A problem with finished work: from here on nothing is confirmed by itself. Its poster, whoever manages its tasks for a
-- business, or support (p_by_support). They can still confirm it themselves.
CREATE OR REPLACE FUNCTION public.report_gig_problem(p_gig_id uuid,p_actor_id uuid,p_by_support boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; first_time boolean;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT coalesce(p_by_support,false) AND NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) THEN
  RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id
   AND gig_completion_original->>'state'='pending') THEN RETURN jsonb_build_object('error','CONFIRMED'); END IF;
 IF g.status IS DISTINCT FROM 'completed' OR g.worker_completed_at IS NULL THEN RETURN jsonb_build_object('error','NOT_DONE'); END IF;
 first_time:=g.completion_problem_at IS NULL;
 UPDATE public."Gig" SET completion_problem_at=coalesce(completion_problem_at,clock_timestamp()),updated_at=clock_timestamp()
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',first_time);
END $$;

REVOKE ALL ON FUNCTION public.gig_confirm_by(uuid,numeric,timestamptz),public.gig_time_words(timestamptz),
 public.start_gig_confirmation_by_time(uuid,text),public.report_gig_problem(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gig_confirm_by(uuid,numeric,timestamptz),public.gig_time_words(timestamptz),
 public.start_gig_confirmation_by_time(uuid,text),public.report_gig_problem(uuid,uuid,boolean) TO service_role;

-- As before, for the server alone.
REVOKE ALL ON FUNCTION public.mark_gig_completed(uuid,uuid,jsonb,jsonb),
 public.prepare_gig_completion_original(uuid,uuid,jsonb,text,integer,text),
 public.confirm_gig_completion(uuid,uuid,jsonb,integer,text),
 public.record_legacy_gig_authorization(uuid,uuid,uuid,timestamp with time zone,jsonb,boolean,uuid),
 public.record_gig_hold_renewal(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_gig_completed(uuid,uuid,jsonb,jsonb),
 public.prepare_gig_completion_original(uuid,uuid,jsonb,text,integer,text),
 public.confirm_gig_completion(uuid,uuid,jsonb,integer,text),
 public.record_legacy_gig_authorization(uuid,uuid,uuid,timestamp with time zone,jsonb,boolean,uuid),
 public.record_gig_hold_renewal(uuid,jsonb) TO service_role;

COMMIT;
