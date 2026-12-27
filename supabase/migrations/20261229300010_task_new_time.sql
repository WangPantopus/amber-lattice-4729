-- Moving a booked task is a suggestion (the founder, December 27, 2026): the old time stands until the helper says yes. It uses
-- "GigChangeOrder", which has asking, answering and taking back already: a kind of its own, `new_time`, and the time in
-- `proposed_start`. The order, the task and the hours in the picked offer change together or not at all.
-- Backwards compatible: yes. One column that may be empty, one more allowed kind, new functions for the server alone. No table.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public."GigChangeOrder" ADD COLUMN IF NOT EXISTS proposed_start timestamptz;
COMMENT ON COLUMN public."GigChangeOrder".proposed_start IS 'The suggested start, for the kind new_time only.';
ALTER TABLE public."GigChangeOrder" DROP CONSTRAINT IF EXISTS "GigChangeOrder_type_check";
ALTER TABLE public."GigChangeOrder" ADD CONSTRAINT "GigChangeOrder_type_check" CHECK (type = ANY (ARRAY['price_increase'::text,'price_decrease'::text,
  'scope_addition'::text,'scope_reduction'::text,'timeline_extension'::text,'other'::text,'new_time'::text])) NOT VALID;
ALTER TABLE public."GigChangeOrder" VALIDATE CONSTRAINT "GigChangeOrder_type_check";
-- One open suggestion for each task, also when two people of a business press at once.
CREATE UNIQUE INDEX IF NOT EXISTS gig_change_order_one_new_time ON public."GigChangeOrder"(gig_id) WHERE type='new_time' AND status='pending';

-- When the two agreed that work starts, in the same order as services/gigAgreedStart.js: the hours of the picked offer, the end
-- of the task's window, the task's own time.
CREATE OR REPLACE FUNCTION public.gig_agreed_start(p_gig_id uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce((SELECT b.starts_at FROM public."GigBid" b WHERE b.gig_id=g.id AND b.user_id=g.accepted_by AND b.status IN ('accepted','assigned')
   AND b.starts_at IS NOT NULL ORDER BY b.updated_at DESC NULLS LAST LIMIT 1),
  CASE WHEN g.time_window_end<g.scheduled_start THEN NULL ELSE g.time_window_end END,g.scheduled_start,g.time_window_start)
 FROM public."Gig" g WHERE g.id=p_gig_id
$$;

-- Until when a suggestion can be answered: the old start, or the suggested one when that comes first or no time was agreed.
CREATE OR REPLACE FUNCTION public.gig_new_time_ends(p_gig_id uuid,p_start timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT least(p_start,public.gig_agreed_start(p_gig_id)) $$;

CREATE OR REPLACE FUNCTION public.suggest_gig_new_time(p_gig_id uuid,p_actor_id uuid,p_start timestamptz,p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; o public."GigChangeOrder"%ROWTYPE; agreed timestamptz; note text:=coalesce(btrim(left(p_note,500)),'');
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false) OR p_actor_id=g.accepted_by THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF g.status IS DISTINCT FROM 'assigned' OR g.accepted_by IS NULL THEN RETURN jsonb_build_object('error','NOT_BOOKED'); END IF;
 agreed:=public.gig_agreed_start(g.id);
 IF g.started_at IS NOT NULL OR agreed<=clock_timestamp() THEN RETURN jsonb_build_object('error','STARTED'); END IF;
 IF p_start IS NULL OR p_start<=clock_timestamp() THEN RETURN jsonb_build_object('error','PAST'); END IF;
 IF p_start=agreed THEN RETURN jsonb_build_object('error','SAME'); END IF;
 SELECT * INTO o FROM public."GigChangeOrder" WHERE gig_id=g.id AND type='new_time' AND status='pending' FOR UPDATE;
 IF FOUND THEN
  -- Sent again after a lost answer: the one that stands. Another time takes its place.
  IF o.proposed_start=p_start AND o.description=note AND o.created_at>=g.accepted_at THEN RETURN jsonb_build_object('gig',to_jsonb(g),'order',to_jsonb(o),'first',false); END IF;
  UPDATE public."GigChangeOrder" SET status='withdrawn',rejection_reason='changed',updated_at=clock_timestamp() WHERE id=o.id;
 END IF;
 INSERT INTO public."GigChangeOrder"(gig_id,requested_by,type,description,proposed_start,status,created_at,updated_at)
  VALUES(g.id,p_actor_id,'new_time',note,p_start,'pending',clock_timestamp(),clock_timestamp()) RETURNING * INTO o;
 RETURN jsonb_build_object('gig',to_jsonb(g),'order',to_jsonb(o),'first',true);
END $$;

-- 'yes' and 'no' are the helper's, 'withdraw' is the poster's side.
CREATE OR REPLACE FUNCTION public.answer_gig_new_time(p_gig_id uuid,p_order_id uuid,p_actor_id uuid,p_answer text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE g public."Gig"%ROWTYPE; o public."GigChangeOrder"%ROWTYPE; helper boolean; wanted text;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 SELECT * INTO o FROM public."GigChangeOrder" WHERE id=p_order_id AND gig_id=p_gig_id AND type='new_time' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF p_answer IS NULL OR p_answer NOT IN ('yes','no','withdraw') THEN RETURN jsonb_build_object('error','INVALID'); END IF;
 helper:=coalesce(p_actor_id=g.accepted_by,false);
 IF (p_answer='withdraw' AND (helper OR NOT coalesce(public.paid_gig_actor_allowed(g.user_id,p_actor_id),false))) OR (p_answer<>'withdraw' AND NOT helper) THEN
  RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 wanted:=CASE p_answer WHEN 'yes' THEN 'approved' WHEN 'no' THEN 'rejected' ELSE 'withdrawn' END;
 -- The same answer again, after a lost one.
 IF o.status=wanted AND o.reviewed_by=p_actor_id THEN RETURN jsonb_build_object('gig',to_jsonb(g),'order',to_jsonb(o),'first',false); END IF;
 IF o.status<>'pending' THEN RETURN jsonb_build_object('error','ANSWERED','order',to_jsonb(o)); END IF;
 IF g.status IS DISTINCT FROM 'assigned' OR g.started_at IS NOT NULL OR o.created_at<g.accepted_at
  OR public.gig_new_time_ends(g.id,o.proposed_start)<=clock_timestamp() THEN RETURN jsonb_build_object('error','OVER'); END IF;
 UPDATE public."GigChangeOrder" SET status=wanted,reviewed_by=p_actor_id,reviewed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=o.id RETURNING * INTO o;
 IF p_answer='yes' THEN
  -- The hours of the offer move with it, as long as they were. The helper's reminders begin anew for the new time.
  UPDATE public."GigBid" SET ends_at=o.proposed_start+(ends_at-starts_at),starts_at=o.proposed_start,updated_at=clock_timestamp()
   WHERE gig_id=g.id AND user_id=g.accepted_by AND status IN ('accepted','assigned') AND starts_at IS NOT NULL;
  UPDATE public."Gig" SET scheduled_start=o.proposed_start,time_window_start=o.proposed_start,time_window_end=NULL,schedule_type='scheduled',
   worker_ack_status=NULL,worker_ack_eta_minutes=NULL,worker_ack_note=NULL,auto_reminder_count=0,last_worker_reminder_at=NULL,updated_at=clock_timestamp()
   WHERE id=g.id RETURNING * INTO g;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'order',to_jsonb(o),'first',true);
END $$;

-- Suggestions whose time to answer has passed, or whose task has moved on: over, and the old time stays.
CREATE OR REPLACE FUNCTION public.end_gig_new_times(p_limit integer DEFAULT 100) RETURNS SETOF public."GigChangeOrder"
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
 UPDATE public."GigChangeOrder" x SET status='withdrawn',updated_at=clock_timestamp(),
  rejection_reason=CASE WHEN g.status='assigned' AND g.started_at IS NULL AND x.created_at>=g.accepted_at THEN 'no_answer' ELSE 'over' END
 FROM public."Gig" g WHERE g.id=x.gig_id AND x.id IN (SELECT o.id FROM public."GigChangeOrder" o JOIN public."Gig" t ON t.id=o.gig_id
   WHERE o.type='new_time' AND o.status='pending' AND (t.status IS DISTINCT FROM 'assigned' OR t.started_at IS NOT NULL OR o.created_at<t.accepted_at
    OR public.gig_new_time_ends(t.id,o.proposed_start)<=clock_timestamp())
   ORDER BY o.created_at LIMIT least(greatest(p_limit,1),500) FOR UPDATE OF o SKIP LOCKED)
 RETURNING x.*
$$;

REVOKE ALL ON FUNCTION public.gig_agreed_start(uuid),public.gig_new_time_ends(uuid,timestamptz),public.suggest_gig_new_time(uuid,uuid,timestamptz,text),
 public.answer_gig_new_time(uuid,uuid,uuid,text),public.end_gig_new_times(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_agreed_start(uuid),public.gig_new_time_ends(uuid,timestamptz),public.suggest_gig_new_time(uuid,uuid,timestamptz,text),
 public.answer_gig_new_time(uuid,uuid,uuid,text),public.end_gig_new_times(integer) TO service_role;

COMMIT;
