-- Backwards compatible: yes. One column is added, three functions keep their signature, grants and answers, and the
-- fields and states that apps read stay the same. A server from before this doesn't tell anyone that a repeat stopped;
-- the next one does.
--
-- A new person or a new day on the first task of a repeat counts for that task only. The repeat keeps the person and the
-- days it was started with, and goes on. Until now it stopped at its next run, also after "I'll do it" and "Move to
-- Saturday". A new title, description, budget or who may see it still stops it, as every other edit does.
--
-- * notes.assigned_to: whom it was started for. null: no one yet. No such key: not known, and none is made then.
-- * notes.untold: it stopped, and the person who started it hasn't been told yet, with the cause
--   (backend/services/homeTaskRecurrenceService.js tells them and takes it off).
SET LOCAL lock_timeout='5s';

ALTER TABLE public."HomeTaskRecurrence" ADD COLUMN notes jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT home_task_recurrence_notes CHECK(jsonb_typeof(notes)='object');
CREATE INDEX home_task_recurrence_untold ON public."HomeTaskRecurrence"(updated_at,id)
  WHERE state='needs_review' AND notes->>'untold' IS NOT NULL;

-- The rule until now, for the repeats that exist already.
CREATE FUNCTION pg_temp.source_hash_before(t public."HomeTask") RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to(((to_jsonb(t)-ARRAY['id','home_id','created_at','updated_at','completed_at','status','due_at'])
    ||jsonb_build_object('due_epoch',extract(epoch FROM t.due_at)))::text,'UTF8')),'hex')
$$;

-- What a person agreed to when they started the repeat, without whom it is for and its day. Named one by one, so that a
-- column added to a task later doesn't stop every repeat. Not in it: who made the task, which only ever changes by itself,
-- when their account goes. The viewers count as who they are, in no order.
CREATE OR REPLACE FUNCTION public.home_task_recurrence_source_hash(t public."HomeTask") RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
  SELECT encode(sha256(convert_to(jsonb_build_object('title',t.title,'description',t.description,'task_type',t.task_type,
    'priority',t.priority,'budget',t.budget,'details',t.details,'visibility',t.visibility,
    'viewer_user_ids',(SELECT coalesce(jsonb_agg(v ORDER BY v),'[]'::jsonb) FROM (SELECT DISTINCT unnest(t.viewer_user_ids)::text AS v) seen),
    'recurrence_rule',t.recurrence_rule,'is_recurring',t.is_recurring,'linked_gig_id',t.linked_gig_id,
    'converted_to_gig_id',t.converted_to_gig_id,'mail_id',t.mail_id,'source_mail_id',t.source_mail_id)::text,'UTF8')),'hex')
$$;

-- A repeat whose first task is as it was: today's person is the one it was started with. One that was changed already keeps
-- its old hash, which never matches the new rule, so it stops for review at its next run. One in review or paused stays so.
UPDATE public."HomeTaskRecurrence" s SET notes=jsonb_build_object('assigned_to',t.assigned_to),
    source_hash=public.home_task_recurrence_source_hash(t)
  FROM public."HomeTask" t WHERE s.state='active' AND t.id=s.source_task_id AND t.home_id=s.home_id
    AND pg_temp.source_hash_before(t)=s.source_hash;

CREATE OR REPLACE FUNCTION public.set_home_task_recurrence(p_home_id uuid, p_actor_id uuid, p_task_id uuid, p_request_id uuid, p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r jsonb; c jsonb; s public."HomeTaskRecurrence"; t public."HomeTask";
  receipt public."HomeTaskRecurrenceCommand"; h text; action text; next_at timestamptz; old_revision bigint;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_task_id IS NULL OR p_request_id IS NULL
    OR jsonb_typeof(p_command) IS DISTINCT FROM 'object'
    OR EXISTS(SELECT FROM jsonb_object_keys(p_command) k WHERE k NOT IN
      ('action','expected_revision','expected_task_updated_at','frequency','interval','timezone'))
    OR p_command->>'action' IS NULL OR p_command->>'action' NOT IN ('start','pause')
    OR jsonb_typeof(p_command->'expected_revision') IS DISTINCT FROM 'number'
    OR (p_command->>'expected_revision') !~ '^[0-9]{1,15}$' THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  action:=p_command->>'action';
  IF action='pause' AND EXISTS(SELECT FROM jsonb_object_keys(p_command) k WHERE k NOT IN ('action','expected_revision')) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
  IF r->>'can_manage' IS DISTINCT FROM 'true' THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_WRITE_DENIED","status":403}'::jsonb; END IF;
  -- get_home_records already acquired Home/authority -> source-Mail -> task.
  SELECT * INTO t FROM public."HomeTask" WHERE id=p_task_id AND home_id=p_home_id FOR UPDATE;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE source_task_id=p_task_id AND home_id=p_home_id FOR UPDATE;
  old_revision:=coalesce(s.revision,0);
  c:=public.home_record_context(p_home_id,p_actor_id);
  h:=encode(sha256(convert_to(jsonb_build_object('task_id',p_task_id,'command',p_command)::text,'UTF8')),'hex');
  SELECT * INTO receipt FROM public."HomeTaskRecurrenceCommand" WHERE home_id=p_home_id
    AND actor_user_id=p_actor_id AND request_id=p_request_id FOR UPDATE;
  IF FOUND THEN
    IF receipt.request_hash<>h THEN RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_CONFLICT","status":409}'::jsonb; END IF;
    -- A replay proves the old operation; it NEVER reapplies it over a later pause.
    RETURN r||jsonb_build_object('replayed',true,'receipt',jsonb_build_object('request_id',p_request_id,
      'actor_id',p_actor_id,'home_id',p_home_id,'task_id',p_task_id,'action',receipt.action,
      'revision',receipt.revision,'request_hash',receipt.request_hash,'created_at',receipt.created_at));
  END IF;
  IF (p_command->>'expected_revision')::bigint<>old_revision THEN
    RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_STALE","status":409}'::jsonb; END IF;
  IF action='start' THEN
    IF jsonb_typeof(p_command->'expected_task_updated_at') IS DISTINCT FROM 'string'
      OR (p_command->>'expected_task_updated_at')::timestamptz IS DISTINCT FROM t.updated_at THEN
      RETURN '{"ok":false,"code":"HOME_TASK_RECURRENCE_STALE","status":409}'::jsonb; END IF;
    IF t.due_at IS NULL OR t.status='canceled' OR t.source_mail_id IS NOT NULL OR t.mail_id IS NOT NULL
      OR t.linked_gig_id IS NOT NULL OR t.converted_to_gig_id IS NOT NULL
      OR t.details ?| ARRAY['source','sourceMailId','source_mail_id','sourceMailType','sourceObjectId']
      OR jsonb_typeof(p_command->'interval') IS DISTINCT FROM 'number'
      OR (p_command->>'interval') !~ '^[0-9]{1,3}$' THEN
      RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    SELECT w.next_due INTO next_at FROM public.home_task_recurrence_window(t.due_at,p_command->>'timezone',
      p_command->>'frequency',(p_command->>'interval')::integer,clock_timestamp()) w;
    INSERT INTO public."HomeTaskRecurrence"(home_id,source_task_id,actor_user_id,private_setup,revision,state,
      frequency,step,timezone,anchor_at,source_hash,next_due_at,notes)
      VALUES(p_home_id,p_task_id,p_actor_id,c->>'private'='true',old_revision+1,'active',p_command->>'frequency',
        (p_command->>'interval')::integer,p_command->>'timezone',t.due_at,public.home_task_recurrence_source_hash(t),next_at,
        jsonb_build_object('assigned_to',t.assigned_to))
      ON CONFLICT(source_task_id) DO UPDATE SET actor_user_id=excluded.actor_user_id,private_setup=excluded.private_setup,
        revision=excluded.revision,state='active',reason=NULL,frequency=excluded.frequency,step=excluded.step,
        timezone=excluded.timezone,anchor_at=excluded.anchor_at,source_hash=excluded.source_hash,
        next_due_at=excluded.next_due_at,notes=excluded.notes,updated_at=clock_timestamp();
  ELSIF s.id IS NOT NULL THEN
    UPDATE public."HomeTaskRecurrence" SET state='paused',reason=NULL,next_due_at=NULL,
      revision=revision+1,updated_at=clock_timestamp() WHERE id=s.id;
  END IF;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  INSERT INTO public."HomeTaskRecurrenceCommand"(home_id,actor_user_id,request_id,source_task_id,private_setup,request_hash,action,revision)
    VALUES(p_home_id,p_actor_id,p_request_id,p_task_id,c->>'private'='true',h,action,(r->>'revision')::bigint) RETURNING * INTO receipt;
  r:=public.get_home_task_recurrence(p_home_id,p_actor_id,p_task_id);
  IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'can_manage' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Home recurrence authority changed' USING ERRCODE='PT409'; END IF;
  RETURN r||jsonb_build_object('replayed',false,'receipt',jsonb_build_object('request_id',p_request_id,
    'actor_id',p_actor_id,'home_id',p_home_id,'task_id',p_task_id,'action',receipt.action,
    'revision',receipt.revision,'request_hash',receipt.request_hash,'created_at',receipt.created_at));
END $function$;
REVOKE ALL ON FUNCTION public.set_home_task_recurrence(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.generate_home_task_recurrence(p_id uuid, p_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE s public."HomeTaskRecurrence"; t public."HomeTask"; r jsonb; c jsonb; v_reason text; v_tell text;
  due_at timestamptz; next_at timestamptz; request_id uuid; payload jsonb; v_now timestamptz;
BEGIN
  -- Unlocked routing read, then the same global lock order as task mutations.
  IF p_revision IS NULL OR p_revision<1 THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE id=p_id;
  IF NOT FOUND THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  IF NOT public.lock_home_record_scope(s.home_id) THEN RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  SELECT * INTO t FROM public."HomeTask" WHERE id=s.source_task_id AND home_id=s.home_id;
  PERFORM id FROM public."Mail" WHERE id=t.source_mail_id FOR SHARE;
  SELECT * INTO t FROM public."HomeTask" WHERE id=s.source_task_id AND home_id=s.home_id FOR UPDATE;
  SELECT * INTO s FROM public."HomeTaskRecurrence" WHERE id=p_id FOR UPDATE;
  v_now:=clock_timestamp();
  IF NOT FOUND OR s.state<>'active' OR s.revision<>p_revision OR s.next_due_at>v_now THEN
    RETURN '{"outcome":"unchanged"}'::jsonb; END IF;
  c:=public.home_record_context(s.home_id,s.actor_user_id);
  IF t.id IS NULL THEN v_reason:='source_changed';v_tell:='deleted';
  ELSIF t.status='canceled' THEN v_reason:='source_changed';v_tell:='canceled';
  -- Without a person or a "no one yet" to go by, none is made: it could only be for nobody.
  ELSIF public.home_task_recurrence_source_hash(t)<>s.source_hash OR NOT s.notes ? 'assigned_to' THEN v_reason:='source_changed';v_tell:='changed';
  ELSIF NOT EXISTS(SELECT FROM auth.users WHERE id=s.actor_user_id AND deleted_at IS NULL
      AND (banned_until IS NULL OR banned_until<=clock_timestamp()))
    OR NOT coalesce(public.home_task_readable(t,s.actor_user_id),false)
    OR NOT coalesce(c->'permissions' ? 'tasks.manage' OR (c->'permissions' ? 'tasks.edit' AND t.created_by=s.actor_user_id),false)
    THEN v_reason:='access_changed';v_tell:='starter'; END IF;
  IF v_reason IS NOT NULL THEN
    UPDATE public."HomeTaskRecurrence" SET state='needs_review',reason=v_reason,next_due_at=NULL,
      notes=notes||jsonb_build_object('untold',v_tell),
      revision=revision+1,updated_at=v_now WHERE id=p_id;
    RETURN jsonb_build_object('outcome','paused','reason',v_reason);
  END IF;
  SELECT w.previous_due,w.next_due INTO due_at,next_at FROM public.home_task_recurrence_window(
    s.anchor_at,s.timezone,s.frequency,s.step,v_now) w;
  IF due_at IS NULL OR due_at<s.next_due_at THEN RAISE EXCEPTION 'Home recurrence date mismatch'; END IF;
  -- Coalesce missed dates into the latest due occurrence; advance directly to
  -- the future. The original creation receipt protects its UUID after deletion.
  request_id:=md5(s.id::text||':'||s.revision::text||':'||extract(epoch FROM due_at)::text)::uuid;
  payload:=jsonb_build_object('title',t.title,'description',t.description,'task_type',t.task_type,
    'assigned_to',s.notes->'assigned_to','priority',t.priority,'budget',t.budget,'visibility',t.visibility,
    'viewer_user_ids',t.viewer_user_ids,'due_at',due_at,'status','open','recurrence_rule',NULL,'is_recurring',false);
  r:=public.create_home_task_with_receipt(s.home_id,s.actor_user_id,request_id,payload);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN
    IF r->>'code' IN ('HOME_RECORD_DENIED','HOME_RECORD_WRITE_DENIED','HOME_RECORD_RECIPIENT_DENIED','HOME_TASK_SOURCE_DENIED') THEN
      -- The person it was started for, or somebody who sees it, may be gone: whoever started it hears which.
      v_tell:=CASE WHEN r->>'code'<>'HOME_RECORD_RECIPIENT_DENIED' THEN 'starter'
        WHEN s.notes->>'assigned_to' IS NOT NULL AND NOT coalesce(public.home_record_recipient(s.home_id,
          (s.notes->>'assigned_to')::uuid,'task',t.visibility),false) THEN 'person' ELSE 'viewers' END;
      UPDATE public."HomeTaskRecurrence" SET state='needs_review',reason='access_changed',next_due_at=NULL,
        notes=notes||jsonb_build_object('untold',v_tell),
        revision=revision+1,updated_at=clock_timestamp() WHERE id=p_id;
      RETURN '{"outcome":"paused","reason":"access_changed"}'::jsonb;
    END IF;
    RAISE EXCEPTION 'Home recurrence creation unresolved' USING ERRCODE='PT409';
  END IF;
  UPDATE public."HomeTaskRecurrence" SET next_due_at=next_at,last_due_at=due_at,last_task_id=(r->'record'->>'id')::uuid,
    generated_count=generated_count+1,updated_at=clock_timestamp() WHERE id=p_id;
  RETURN jsonb_build_object('outcome','generated','task_id',r->'record'->>'id','due_at',due_at,'next_due_at',next_at);
END $function$;
REVOKE ALL ON FUNCTION public.generate_home_task_recurrence(uuid,bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.home_task_recurrence_source_hash(public."HomeTask") FROM PUBLIC, anon, authenticated;
