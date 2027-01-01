-- Keep existing shared records. A new entry needs a separate, explicit choice.
-- Backwards compatible: yes. Same signature, grants, locks, recovery and notifications as
-- 20261229250000 for existing callers, including time and support decisions.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
 observed_home_id uuid; by_time boolean; by_support boolean;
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
 -- A job receipt is private. Neither confirming the work nor recovering a
 -- payment authorizes sharing work, worker or price with a household.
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

REVOKE ALL ON FUNCTION public.confirm_gig_completion(uuid,uuid,jsonb,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_gig_completion(uuid,uuid,jsonb,integer,text) TO service_role;
COMMIT;
