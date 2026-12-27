-- Finished work whose card hold ends too soon never counts as confirmed by itself. When nobody has confirmed it by the last
-- day of the hold, support may decide it, like work with a reported problem: it counts and is charged, or the money goes
-- back. Nothing is charged by itself. `Gig.ending->>'last_day'` says when the hold ends; the server writes it once.
-- Backwards compatible: yes. One function is replaced in place, with the same arguments, answers and grants. No table, no
-- column.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.decide_gig_ending(p_gig_id uuid, p_admin_id uuid, p_what text, p_note text, p_review text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE g public."Gig"%ROWTYPE; observed_home_id uuid; note text:=nullif(btrim(left(coalesce(p_note,''),500)),''); held boolean; result jsonb;
BEGIN
 -- The same order of locks as the confirmation itself: the home, then the task.
 SELECT origin_home_id INTO observed_home_id FROM public."Gig" WHERE id=p_gig_id;
 IF observed_home_id IS NOT NULL THEN PERFORM public.lock_home_record_scope(observed_home_id); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id=p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
 IF NOT EXISTS(SELECT FROM public."User" WHERE id=p_admin_id AND role='admin') THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
 IF p_what IS NULL OR p_what NOT IN ('end','confirm','go_on') THEN RETURN jsonb_build_object('error','INVALID'); END IF;
 -- The same decision again, after a lost answer.
 IF p_what<>'go_on' AND g.ending->>'decision'=p_what AND g.ending->>'decided_by'=p_admin_id::text THEN RETURN jsonb_build_object('gig',to_jsonb(g),'first',false); END IF;
 IF g.owner_confirmed_at IS NOT NULL OR g.status NOT IN ('in_progress','completed')
  OR NOT (coalesce(g.ending->>'state','') IN ('asked','with_support') OR (g.completion_problem_at IS NOT NULL AND coalesce(g.ending->>'state','')<>'agreed')
   -- Finished work that never counts by itself, on the last day of its hold (services/gigEnding.js, passLastDays).
   OR (g.status='completed' AND g.ending->>'last_day' IS NOT NULL AND g.confirm_by IS NULL AND coalesce(g.ending->>'state','')<>'agreed'
    AND NOT (coalesce(g.ending->>'state','')='goes_on' AND coalesce(g.ending->>'done','')='true')))
  OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND gig_completion_original->>'state'='pending') THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 IF note IS NULL THEN RETURN jsonb_build_object('error','NOTE'); END IF;
 held:=g.payment_id IS NULL OR EXISTS(SELECT FROM public."Payment" WHERE id=g.payment_id AND payment_status='authorized' AND authorization_expires_at>clock_timestamp());
 IF p_what='confirm' AND (g.status<>'completed' OR g.worker_completed_at IS NULL) THEN RETURN jsonb_build_object('error','NOT_DONE'); END IF;
 IF p_what='confirm' AND NOT held THEN RETURN jsonb_build_object('error','NOT_HELD'); END IF;
 IF p_what='go_on' AND g.status='completed' AND held THEN RETURN jsonb_build_object('error','NOT_OPEN'); END IF;
 UPDATE public."Gig" SET updated_at=clock_timestamp(),
  ending=jsonb_build_object('request_id',gen_random_uuid())||coalesce(ending,'{}'::jsonb)
   ||jsonb_build_object('by_support',true,'decision',p_what,'decided_by',p_admin_id,'decided_at',clock_timestamp(),'decision_note',note)
   ||CASE WHEN p_what='end' THEN jsonb_build_object('state','agreed','agreed_by',p_admin_id,'agreed_at',clock_timestamp()) ELSE jsonb_build_object('state','goes_on','done',status='completed') END,
  completion_problem_at=CASE WHEN p_what='end' THEN completion_problem_at END,
  confirm_by=CASE WHEN p_what='end' OR status<>'completed' THEN confirm_by END,
  confirm_told_at=CASE WHEN p_what='end' THEN confirm_told_at END
  WHERE id=g.id RETURNING * INTO g;
 IF p_what='confirm' THEN
  PERFORM set_config('app.gig_confirmed_by_support','on',true);
  result:=CASE WHEN g.payment_id IS NULL THEN public.confirm_gig_completion(g.id,g.user_id,to_jsonb(g),NULL,NULL)
   ELSE public.prepare_gig_completion_original(g.id,g.user_id,to_jsonb(g),p_review,NULL,NULL) END;
  PERFORM set_config('app.gig_confirmed_by_support','off',true);
  -- Nothing of the decision stays when the approval can't be prepared.
  IF result ? 'error' THEN RAISE EXCEPTION 'GIG_DECISION_%',result->>'error' USING ERRCODE='PT409'; END IF;
  SELECT * INTO g FROM public."Gig" WHERE id=g.id;
 END IF;
 RETURN jsonb_build_object('gig',to_jsonb(g),'first',true);
END $function$;

REVOKE ALL ON FUNCTION public.decide_gig_ending(uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_gig_ending(uuid,uuid,text,text,text) TO service_role;

COMMIT;
