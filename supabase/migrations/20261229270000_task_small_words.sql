-- Three small things about tasks. A suggestion to end started work that its own side took back can be made once more, and
-- then support looks at it at once: made and taken back again and again, it would hold up the three days for good. And the
-- notices about a task that was called off or given back name the task and say what it means for the person who reads them.
-- Backwards compatible: yes. Three functions are replaced in place, with the same arguments, answers and grants. No table, no
-- column; `Gig.ending` keeps which side took a suggestion back.
BEGIN;
SET LOCAL lock_timeout='5s';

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
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=jsonb_build_object('side',side,'asked_by',p_actor_id,'taken_back',coalesce(ending->'taken_back','[]'::jsonb),
  'asked_at',clock_timestamp(),'reason',left(p_reason,60),'note',nullif(btrim(left(coalesce(p_note,''),1000)),''),'request_id',gen_random_uuid())
  -- Suggested before by the same side and taken back: a second time support looks at it at once, so that it can't go on and on.
  ||CASE WHEN coalesce(ending->'taken_back','[]'::jsonb) ? side THEN jsonb_build_object('state','with_support','why','again','support_at',clock_timestamp())
   ELSE '{"state":"asked"}'::jsonb END
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $$;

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
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=CASE p_answer WHEN 'withdraw' THEN jsonb_build_object('taken_back',coalesce(ending->'taken_back','[]'::jsonb)||to_jsonb(side))
   WHEN 'agree' THEN ending||jsonb_build_object('state','agreed','agreed_by',p_actor_id,'agreed_at',clock_timestamp())
   ELSE ending||jsonb_build_object('state','with_support','why','declined','support_at',clock_timestamp()) END
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $$;

CREATE OR REPLACE FUNCTION public.materialize_gig_stop_notices(p_request_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public."GigStopRequest"; recipient uuid; event_id uuid; n public."Notification"; kind text; fee_line text:=''; new_price text; named text;
BEGIN
 SELECT * INTO r FROM public."GigStopRequest" WHERE id=p_request_id FOR UPDATE;
 IF r.state IS DISTINCT FROM 'completed' OR r.receipt IS NULL THEN RAISE EXCEPTION 'Completed stop receipt required' USING ERRCODE='23514'; END IF;
 SELECT '“'||coalesce(nullif(title,''),'your task')||'”' INTO named FROM public."Gig" WHERE id=r.gig_id;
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
  VALUES(recipient,kind,left(CASE WHEN new_price IS NOT NULL THEN 'New price agreed: '||new_price
    WHEN r.reason='bigger_than_described' THEN 'Your helper left '||named||' before starting'
    WHEN r.action='agreed_end' THEN named||' has ended'
    WHEN r.action IN ('cancel','close') THEN named||' was called off'
    WHEN r.rollback_mode='payment_setup_aborted' THEN 'Nobody is picked for '||named||' yet'
    WHEN recipient=(r.terms->>'workerId')::uuid THEN CASE WHEN r.action='worker_release' THEN 'You’re off '||named ELSE 'You’re no longer the helper for '||named END
    WHEN r.action='worker_release' THEN 'Your helper left '||named||' before starting'
    ELSE named||' is open for offers again' END,255),
   CASE WHEN r.action='agreed_end' THEN CASE WHEN r.reason='ended_by_support' THEN 'Support looked at it and ended this task.'||(SELECT public.gig_support_words(ending) FROM public."Gig" WHERE id=r.gig_id) ELSE 'You both agreed to end this task.' END
     ||CASE WHEN r.payment_id IS NULL THEN '' WHEN recipient=(r.terms->>'workerId')::uuid THEN ' The money that was held for it goes back to the poster. Nobody pays a fee.' ELSE ' The hold on your card is released, and nothing was charged. Nobody pays a fee.' END
   WHEN r.action IN ('cancel','close') THEN 'It was called off before work started.'
    ||CASE WHEN fee_line<>'' AND (recipient=(r.terms->>'workerId')::uuid OR recipient=(r.terms->>'ownerId')::uuid
     OR coalesce(public.paid_gig_actor_allowed((r.terms->>'ownerId')::uuid,recipient),false)) THEN fee_line ELSE '' END
   WHEN new_price IS NOT NULL THEN 'Wait until the new amount is held before you start. We''ll tell you when it is.'
   WHEN r.rollback_mode='payment_setup_aborted' THEN 'Payment setup was stopped. The accepted bid is pending again.'
   WHEN r.reason='bigger_than_described' THEN 'They said the job is bigger than described. It is open for offers again, and nothing was charged.'
   WHEN recipient=(r.terms->>'workerId')::uuid THEN CASE WHEN r.action='worker_release' THEN 'We told the poster. Nobody pays a fee.' ELSE 'The poster opened it for offers again before work started. Nobody pays a fee.' END
   WHEN r.payment_id IS NULL THEN 'It’s open for offers again.' ELSE 'It’s open for offers again, and the hold is released. Nothing was charged.' END,
   'ℹ️','/gigs/'||r.gig_id,jsonb_build_object('gig_id',r.gig_id,'stop_request_id',r.id),'gig-stop:'||r.id||':'||recipient) RETURNING * INTO n;
  UPDATE public."GigStopDelivery" SET notification_id=n.id,notification_snapshot=public.gig_expiry_note_snapshot(n) WHERE id=event_id;
 END LOOP;
END $function$;

REVOKE ALL ON FUNCTION public.ask_gig_ending(uuid,uuid,text,text),public.answer_gig_ending(uuid,uuid,text),
 public.materialize_gig_stop_notices(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ask_gig_ending(uuid,uuid,text,text),public.answer_gig_ending(uuid,uuid,text),
 public.materialize_gig_stop_notices(uuid) TO service_role;

COMMIT;
