-- Finished work counts as confirmed by itself half a day after the last reminder at the earliest, also when the hold on the
-- card ends soon. Where the hold doesn't last that long, support looks at the work instead. And it never counts by itself once
-- the end of the hold that is written down has passed, whatever the bank would still take.
-- Backwards compatible: yes. One function is replaced in place, with the same arguments, answers and grants. No table, no
-- column.
BEGIN;
SET LOCAL lock_timeout='5s';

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

REVOKE ALL ON FUNCTION public.start_gig_confirmation_by_time(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_gig_confirmation_by_time(uuid,text) TO service_role;

COMMIT;
