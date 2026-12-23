-- Backwards compatible: yes. Two empty columns, two indexes, a new function, a card in the instant reservation when the
-- task has one, a trigger and a notice for a stop that only a new route starts, and other words in two notices. The
-- deployed backend reads and writes no new column and keeps working unchanged. Apply before the backend that uses it.
-- Rules: docs/product/gigs-set-prices/README.md.
SET LOCAL lock_timeout = '5s';

-- The task's price when the offer was made. Equal to bid_amount: a yes to that price. Less: the helper suggested more.
-- Empty on older bids and wherever the task had no set price.
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS posted_price numeric(10,2);
-- The poster's saved card a Need now task is held on when a helper accepts. Removing the card empties it, and the poster
-- then authorizes the payment themself, as before.
ALTER TABLE public."Gig" ADD COLUMN IF NOT EXISTS hold_payment_method_id uuid
  REFERENCES public."PaymentMethod"(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS gig_hold_payment_method_idx ON public."Gig"(hold_payment_method_id)
  WHERE hold_payment_method_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS gig_bid_waiting_expiry_idx ON public."GigBid"(expires_at) WHERE status = 'pending';

-- Like local_price_comparables for tasks, for finished tasks of about one length.
CREATE FUNCTION public.local_gig_price_comparables(
  p_category text, p_lat double precision, p_lng double precision, p_radius_meters double precision,
  p_min_hours double precision, p_max_hours double precision
) RETURNS TABLE (
  price numeric, status text, latitude double precision, longitude double precision,
  location_precision text, reveal_policy text, visibility_scope text, radius_miles numeric
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT g.price, g.status::text, ST_Y(g.exact_location::geometry), ST_X(g.exact_location::geometry),
    g.location_precision::text, g.reveal_policy::text, g.visibility_scope::text, g.radius_miles
  FROM public."Gig" g
  WHERE p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180 AND p_radius_meters > 0 AND p_radius_meters <= 165000
    AND g.category = p_category AND g.status = 'completed'
    AND g.estimated_duration > p_min_hours AND g.estimated_duration <= p_max_hours
    AND g.owner_confirmed_at >= now() - interval '180 days' AND g.price > 0
    AND g.pay_type = 'fixed' AND (g.pricing_mode IS NULL OR g.pricing_mode = 'fixed_total')
    AND g.visibility_scope IN ('city', 'radius', 'global')
    AND g.location_precision IN ('exact_place', 'approx_area')
    AND ST_DWithin(g.exact_location, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, p_radius_meters)
  ORDER BY g.owner_confirmed_at DESC, g.id LIMIT 1000;
$$;
REVOKE ALL ON FUNCTION public.local_gig_price_comparables(text,double precision,double precision,double precision,double precision,double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.local_gig_price_comparables(text,double precision,double precision,double precision,double precision,double precision) TO service_role;

-- As in 20261029055300_gig_instant_accept_reservation.sql, now with the card the poster chose for this task while posting,
-- when there is one. Choosing it was their consent to a hold while they are away, so the saved-card path that authorizes
-- upcoming tasks (services/legacyGigAuthorization.js, scheduler) may hold the money at once; that path asks for a start
-- time, and Need now starts when it is accepted. Without a card nothing changes.
CREATE OR REPLACE FUNCTION public.reserve_instant_gig(
 p_gig_id uuid, p_helper_id uuid, p_updated_at timestamptz,
 p_customer_id text DEFAULT NULL, p_platform_fee integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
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
   IF NOT EXISTS (SELECT 1 FROM public."StripeAccount" WHERE user_id=p_helper_id AND details_submitted) THEN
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
END $$;

-- A new price the poster agreed to (services/gigNewPrice.js) lets go of the hold for the old one with an ordinary stop whose
-- id is the change order's. The helper's offer comes back at the new price in that same transaction, whoever finishes the
-- stop, so it can never be picked at the old one. A Need now task has no offer to bring back and goes back on the list as a
-- set price, so that nobody else takes it first.
CREATE FUNCTION public.return_offer_at_agreed_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."GigChangeOrder"; g public."Gig"; amount numeric; until timestamptz;
BEGIN
 SELECT * INTO o FROM public."GigChangeOrder" WHERE id=NEW.id AND gig_id=NEW.gig_id AND status='approved' AND amount_change>0;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public."Gig" SET engagement_mode='curated_offers',pay_type='fixed'
  WHERE id=NEW.gig_id AND status='open' AND engagement_mode='instant_accept';
 SELECT * INTO g FROM public."Gig" WHERE id=NEW.gig_id;
 IF g.status<>'open' OR g.deadline<=clock_timestamp() THEN RETURN NULL; END IF;
 amount:=(NEW.terms->>'amountCents')::bigint/100.0+o.amount_change;
 until:=least(clock_timestamp()+interval '12 hours',g.deadline);
 UPDATE public."GigBid" SET bid_amount=amount,posted_price=amount,message=o.description,expires_at=until,updated_at=clock_timestamp()
  WHERE gig_id=g.id AND user_id=o.requested_by AND status IN ('pending','countered');
 IF NOT FOUND THEN
  INSERT INTO public."GigBid"(gig_id,user_id,bid_amount,posted_price,message,status,expires_at)
  VALUES(g.id,o.requested_by,amount,amount,o.description,'pending',until);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.return_offer_at_agreed_price() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER return_offer_at_agreed_price AFTER UPDATE OF state ON public."GigStopRequest"
 FOR EACH ROW WHEN (NEW.state='completed' AND OLD.state<>'completed' AND NEW.rollback_mode='payment_setup_aborted')
 EXECUTE FUNCTION public.return_offer_at_agreed_price();

-- As in 20260923000100_gig_fee_capture.sql, with words of its own for a new price the poster agreed to and for a helper who
-- left because the job was bigger than described.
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

-- As in 20261219032638_mismatch_errors_not_retried.sql, in words that fit a price nobody bid on.
CREATE OR REPLACE FUNCTION public.materialize_paid_gig_acceptance(p_attempt_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE a public."GigPaymentAcceptance"%ROWTYPE; g public."Gig"%ROWTYPE;
 room uuid; recipient record; event_id uuid; note_id uuid; note_title text; note_body text; note_icon text; note_link text;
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
  UNION SELECT a.payee_id,'payout_onboarding_nudge' WHERE NOT EXISTS
   (SELECT FROM public."StripeAccount" WHERE user_id=a.payee_id AND stripe_account_id IS NOT NULL)
 LOOP
  event_id:=NULL;
  INSERT INTO public."GigAcceptanceDelivery"(acceptance_id,user_id,kind)
   VALUES(a.id,recipient.user_id,recipient.kind) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  note_link:='/gigs/'||g.id;
  IF recipient.kind='bid_accepted' THEN
   note_title:='You were picked!'; note_body:='"'||g.title||'" is yours. Open the task to see the details.'; note_icon:='🎉';
  ELSIF recipient.kind='bid_on_standby' THEN
   note_title:='Someone else was picked for "'||g.title||'"';
   note_body:='Your offer still stands until it lapses, in case plans change. You can take it back any time.'; note_icon:='⏳';
  ELSE
   note_title:='Set up your payout account'; note_body:='Set up your payout account to withdraw your earnings from paid gigs.';
   note_icon:='💳'; note_link:='/app/settings/payments';
  END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
   VALUES(recipient.user_id,recipient.kind,note_title,note_body,note_icon,note_link,
    jsonb_build_object('gig_id',g.id,'acceptance_attempt_id',a.id,'address_unlocked',recipient.kind='bid_accepted'),
    'gig-acceptance:'||event_id) RETURNING id INTO note_id;
  UPDATE public."GigAcceptanceDelivery" SET notification_id=note_id WHERE id=event_id;
 END LOOP;
 RETURN room;
END $function$;

-- Replacing a function keeps its grants; said again here so that this file shows who may run them.
REVOKE ALL ON FUNCTION public.reserve_instant_gig(uuid,uuid,timestamptz,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_instant_gig(uuid,uuid,timestamptz,text,integer) TO service_role;
REVOKE ALL ON FUNCTION public.materialize_gig_stop_notices(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.materialize_paid_gig_acceptance(uuid) FROM PUBLIC,anon,authenticated;
