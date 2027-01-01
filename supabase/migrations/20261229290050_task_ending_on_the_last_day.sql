-- A suggestion to end finished work waits a day for an answer. On the last day of the card hold that is too long: support
-- gets it at once, or as soon as that day begins. The other side can still agree. Nothing is charged by itself.
-- Backwards compatible: yes. Two functions are replaced in place, with the same arguments, answers and grants. No table, no
-- column; `Gig.ending->>'why'` can say 'last_day'.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.ask_gig_ending(p_gig_id uuid, p_actor_id uuid, p_reason text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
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
   -- Finished work on the last day of its hold: a day to answer would be too long.
   WHEN g.status='completed' AND EXISTS(SELECT FROM public."Payment" p WHERE p.id=g.payment_id AND p.payment_status='authorized' AND p.authorization_expires_at<=clock_timestamp()+interval '24 hours')
    THEN jsonb_build_object('state','with_support','why','last_day','support_at',clock_timestamp())
   ELSE '{"state":"asked"}'::jsonb END
  WHERE id=g.id RETURNING * INTO g;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $function$;

CREATE OR REPLACE FUNCTION public.pass_gig_endings_to_support(p_limit integer DEFAULT 100)
 RETURNS SETOF "Gig"
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
 UPDATE public."Gig" SET updated_at=clock_timestamp(),ending=ending||jsonb_build_object('state','with_support','support_at',clock_timestamp(),
  'why',CASE WHEN (ending->>'asked_at')::timestamptz<=clock_timestamp()-interval '24 hours' THEN 'no_answer' ELSE 'last_day' END)
 WHERE id IN (SELECT g.id FROM public."Gig" g WHERE ending->>'state'='asked' AND ((ending->>'asked_at')::timestamptz<=clock_timestamp()-interval '24 hours'
    OR (g.status='completed' AND EXISTS(SELECT FROM public."Payment" p WHERE p.id=g.payment_id AND p.payment_status='authorized' AND p.authorization_expires_at<=clock_timestamp()+interval '24 hours')))
   AND status IN ('in_progress','completed') AND owner_confirmed_at IS NULL ORDER BY ending->>'asked_at' LIMIT least(greatest(p_limit,1),500) FOR UPDATE SKIP LOCKED)
 RETURNING *
$function$;

REVOKE ALL ON FUNCTION public.ask_gig_ending(uuid,uuid,text,text),public.pass_gig_endings_to_support(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ask_gig_ending(uuid,uuid,text,text),public.pass_gig_endings_to_support(integer) TO service_role;

COMMIT;
