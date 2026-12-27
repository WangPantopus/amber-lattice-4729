-- While a suggestion to end finished work is open, nothing is confirmed by itself, and its poster reads that they have a day
-- to answer. When the suggestion is taken back, the time from which the work counts as confirmed is given anew: the poster
-- has at least a day again and a new last reminder, or it doesn't count by itself at all.
-- Backwards compatible: yes. One function is replaced in place, with the same arguments, answers and grants. No table, no
-- column.
BEGIN;
SET LOCAL lock_timeout='5s';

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

REVOKE ALL ON FUNCTION public.answer_gig_ending(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_gig_ending(uuid,uuid,text) TO service_role;

COMMIT;
