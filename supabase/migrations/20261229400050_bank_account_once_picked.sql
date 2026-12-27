-- The bank account of somebody who helps with paid tasks is asked for once they were picked (services/payoutSetup.js).
-- 1. reserve_instant_gig, as in 20261223215000_gig_set_prices: taking a first-come task no longer needs a finished setup. Only somebody whom Stripe
--    has refused for good can't, the same as payeeRefusal in services/gigEligibility.js.
-- 2. materialize_paid_gig_acceptance, as there: "You were picked!" says to add a bank account when there is none that can be paid out to, instead of
--    a second notice of its own.
-- 3. wallet_income_says_bank_account, a trigger before "$34.00 credited to your wallet" is written (settle_paid_gig_wallet_income and
--    settle_gig_fee_wallet_income write it, and stay as they are): for somebody without a bank account it says that the money waits there. Only the words.
-- The money waits in the helper's wallet as before, and taking it out needs the bank account as before.
-- Backwards compatible: yes. The backend before this one still asks for the setup itself, before it calls the first function, and both keep their form.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reserve_instant_gig(p_gig_id uuid, p_helper_id uuid, p_updated_at timestamp with time zone, p_customer_id text DEFAULT NULL::text, p_platform_fee integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"; p public."Payment"; m public."PaymentMethod"; due boolean := false; amount_cents integer; reused boolean := false; auth_result jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('code','not_found'); END IF;
 IF g.engagement_mode <> 'instant_accept' OR g.engagement_mode IS NULL THEN
  RETURN jsonb_build_object('code','wrong_mode');
 END IF;
 IF public.paid_gig_actor_allowed(g.user_id,p_helper_id) THEN
  RETURN jsonb_build_object('code','self_accept');
 END IF;
 IF EXISTS (SELECT 1 FROM public."UserBlock" WHERE
   (blocker_user_id=g.user_id AND blocked_user_id=p_helper_id) OR
   (blocker_user_id=p_helper_id AND blocked_user_id=g.user_id)) THEN
  RETURN jsonb_build_object('code','blocked');
 END IF;
 IF g.status='assigned' AND g.accepted_by=p_helper_id THEN
  IF g.price > 0 THEN
   SELECT * INTO p FROM public."Payment" WHERE id=g.payment_id;
   IF NOT FOUND OR p.payee_id<>p_helper_id OR p.payer_id<>g.user_id
      OR p.metadata->>'instant_accept_v1' IS DISTINCT FROM 'true' THEN
    RETURN jsonb_build_object('code','assigned');
   END IF;
  END IF;
  reused := true;
 ELSE
  IF g.status<>'open' THEN RETURN jsonb_build_object('code','assigned'); END IF;
  IF g.updated_at IS DISTINCT FROM p_updated_at THEN RETURN jsonb_build_object('code','changed'); END IF;
  IF g.deadline <= now() THEN RETURN jsonb_build_object('code','expired'); END IF;
  IF g.payment_id IS NOT NULL OR g.accepted_by IS NOT NULL
     OR EXISTS (SELECT 1 FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN ('initializing','pending','canceling'))
     OR EXISTS (SELECT 1 FROM public."Payment" WHERE gig_id=g.id AND payment_type='gig_payment'
                AND payment_status NOT IN ('canceled','refunded_full')) THEN
   RETURN jsonb_build_object('code','payment_pending');
  END IF;
  IF g.price IS NULL OR g.price<0 OR g.price>999999.99 OR g.price*100<>round(g.price*100) THEN
   RETURN jsonb_build_object('code','invalid_price');
  END IF;
  amount_cents := round(g.price*100)::integer;
  IF amount_cents>0 THEN
   IF amount_cents<50 OR p_platform_fee IS NULL OR p_platform_fee<0 OR p_platform_fee>amount_cents
      OR p_customer_id IS NULL OR NOT EXISTS (SELECT 1 FROM public."User" WHERE id=g.user_id AND stripe_customer_id=p_customer_id) THEN
    RETURN jsonb_build_object('code','payment_pending');
   END IF;
   IF EXISTS (SELECT 1 FROM public."StripeAccount" WHERE user_id=p_helper_id AND requirements->>'disabled_reason' LIKE 'rejected%') THEN
    RETURN jsonb_build_object('code','payout_required');
   END IF;
   SELECT * INTO m FROM public."PaymentMethod" WHERE id=g.hold_payment_method_id AND user_id=g.user_id
    AND stripe_customer_id=p_customer_id AND payment_method_type='card';
   INSERT INTO public."Payment" (gig_id,payer_id,payee_id,amount_total,amount_subtotal,amount_to_payee,amount_platform_fee,currency,
     payment_type,payment_status,stripe_customer_id,stripe_payment_method_id,home_id,metadata)
   VALUES (g.id,g.user_id,p_helper_id,amount_cents,amount_cents,amount_cents-p_platform_fee,p_platform_fee,'usd',
     'gig_payment','ready_to_authorize',p_customer_id,m.stripe_payment_method_id,g.origin_home_id,jsonb_build_object('instant_accept_v1',true))
   RETURNING * INTO p;
  END IF;
  UPDATE public."Gig" SET status='assigned',accepted_by=p_helper_id,accepted_at=now(),
    payment_id=p.id,payment_status=CASE WHEN p.id IS NOT NULL THEN 'ready_to_authorize' ELSE NULL END,
    scheduled_start=CASE WHEN m.id IS NOT NULL THEN coalesce(scheduled_start,now()) ELSE scheduled_start END,
    updated_at=now() WHERE id=g.id RETURNING * INTO g;
  -- Without a card, preserve on-session checkout even if the scheduler observes the reservation before the owner opens
  -- it: no off-session consent was provided. With one, the server may hold the money now, or the hourly job will, a day
  -- before a later start.
  due := m.id IS NOT NULL AND g.scheduled_start<=now()+interval '24 hours';
  IF p.id IS NOT NULL AND (m.id IS NULL OR due) THEN
   auth_result := CASE WHEN due THEN public.begin_legacy_gig_authorization(g.id,NULL,true,false)
    ELSE public.begin_legacy_gig_authorization(g.id,g.user_id,false,false) END;
   IF auth_result ? 'error' THEN RAISE EXCEPTION 'Could not reserve owner authorization'; END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('reused',reused,'onCard',due,'gig',jsonb_build_object(
   'id',g.id,'status',g.status,'accepted_by',g.accepted_by,'accepted_at',g.accepted_at,
   'title',g.title,'user_id',g.user_id,'price',g.price,'payment_id',g.payment_id,'payment_status',g.payment_status));
END $function$;

CREATE OR REPLACE FUNCTION public.materialize_paid_gig_acceptance(p_attempt_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE a public."GigPaymentAcceptance"%ROWTYPE; g public."Gig"%ROWTYPE;
 room uuid; recipient record; event_id uuid; note_id uuid; note_title text; note_body text; note_icon text; note_link text; cents integer;
BEGIN
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id;
 SELECT * INTO g FROM public."Gig" WHERE id=a.gig_id FOR UPDATE;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id FOR UPDATE;
 IF a.state IS DISTINCT FROM 'accepted' OR g.payment_id IS DISTINCT FROM a.payment_id
 OR g.accepted_by IS DISTINCT FROM a.payee_id OR g.user_id IS DISTINCT FROM a.payer_id THEN
 RAISE EXCEPTION 'Acceptance effects do not match the assignment' USING ERRCODE='PT409'; END IF;
 IF a.room_id IS NOT NULL THEN RETURN a.room_id; END IF;
 SELECT id INTO room FROM public."ChatRoom" WHERE gig_id=g.id AND type='gig' ORDER BY created_at,id LIMIT 1;
 IF room IS NULL THEN
  INSERT INTO public."ChatRoom"(type,gig_id,name) VALUES('gig',g.id,left('Gig: '||g.title,255)) RETURNING id INTO room;
 END IF;
 INSERT INTO public."ChatParticipant"(room_id,user_id,role,is_active) VALUES
 (room,a.payer_id,'owner',true),(room,a.payee_id,'member',true)
 ON CONFLICT(room_id,user_id) DO UPDATE SET is_active=true,left_at=NULL;
 IF NOT EXISTS(SELECT FROM public."ChatMessage" WHERE room_id=room AND metadata->>'acceptance_attempt_id'=a.id::text) THEN
  INSERT INTO public."ChatMessage"(room_id,user_id,type,message,metadata)
  VALUES(room,a.payer_id,'gig_offer','Offer accepted for "'||g.title||'" • Budget: $'||(a.amount/100.0)::numeric(12,2)||' • Open gig: /gigs/'||g.id,
   jsonb_build_object('gigId',g.id,'gig_id',g.id,'title',g.title,'category',g.category,'status','assigned',
    'price',a.amount/100.0,'auto_generated',true,'acceptance_attempt_id',a.id));
 END IF;
 UPDATE public."GigPaymentAcceptance" SET room_id=room WHERE id=a.id;
 IF a.effects_preexisting THEN RETURN room; END IF;
 FOR recipient IN
  SELECT a.payee_id AS user_id,'bid_accepted'::text AS kind
  UNION SELECT b.user_id,'bid_on_standby' FROM public."GigBid" b
   WHERE b.gig_id=g.id AND b.status IN ('pending','countered') AND b.user_id<>a.payee_id
 LOOP
  event_id:=NULL;
  INSERT INTO public."GigAcceptanceDelivery"(acceptance_id,user_id,kind)
   VALUES(a.id,recipient.user_id,recipient.kind) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  note_link:='/gigs/'||g.id;
  IF recipient.kind='bid_accepted' THEN
   note_title:='You were picked!'; note_body:='"'||g.title||'" is yours. Open the task to see the details.'; note_icon:='🎉';
   -- Asked for only now, and once: somebody who can't be paid out yet reads it here and on the task's page.
   IF NOT EXISTS(SELECT FROM public."StripeAccount" WHERE user_id=a.payee_id AND payouts_enabled) THEN
    SELECT amount_to_payee INTO cents FROM public."Payment" WHERE id=a.payment_id;
    note_body:='"'||g.title||'" is yours. Open the task and add your bank account, so you can '||CASE WHEN cents>0
     THEN 'get your $'||regexp_replace(to_char(cents/100.0,'FM999999990.00'),'\.00$','')||'.' ELSE 'be paid.' END;
   END IF;
  ELSE
   note_title:='Someone else was picked for "'||g.title||'"';
   note_body:='Your offer still stands until it lapses, in case plans change. You can take it back any time.'; note_icon:='⏳';
  END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
   VALUES(recipient.user_id,recipient.kind,note_title,note_body,note_icon,note_link,
    jsonb_build_object('gig_id',g.id,'acceptance_attempt_id',a.id,'address_unlocked',recipient.kind='bid_accepted'),
    'gig-acceptance:'||event_id) RETURNING id INTO note_id;
  UPDATE public."GigAcceptanceDelivery" SET notification_id=note_id WHERE id=event_id;
 END LOOP;
 RETURN room;
END $function$;

CREATE FUNCTION public.wallet_income_says_bank_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $function$
BEGIN
 IF NOT EXISTS(SELECT FROM public."StripeAccount" WHERE user_id = NEW.user_id AND payouts_enabled) THEN
  NEW.body := 'It waits there for you. Add your bank account to get it.';
 END IF;
 RETURN NEW;
END
$function$;
CREATE TRIGGER wallet_income_says_bank_account BEFORE INSERT ON public."Notification" FOR EACH ROW
 WHEN (NEW.type = 'payout_sent' AND NEW.metadata ? 'wallet_settlement_id') EXECUTE FUNCTION public.wallet_income_says_bank_account();

REVOKE ALL ON FUNCTION public.reserve_instant_gig(uuid,uuid,timestamptz,text,integer), public.materialize_paid_gig_acceptance(uuid), public.wallet_income_says_bank_account() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_instant_gig(uuid,uuid,timestamptz,text,integer), public.materialize_paid_gig_acceptance(uuid) TO service_role;

COMMIT;
