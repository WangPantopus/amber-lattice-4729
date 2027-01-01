-- Backwards compatible: yes. One column holds larger numbers, one index is added, two functions keep their signatures and
-- grants, and one trigger is added. The deployed backend, web and apps keep working unchanged, and deploy order does not
-- matter: until the new backend is out, REQUEST_RECENTLY_DECLINED reads as "Could not confirm this invitation".
--
-- * "Home".bathrooms held at most 9.9, while the forms and update_home_settings accept 99, so a home with 10 or more
--   could never be saved. It also keeps quarter baths now (1.75, not 1.8). The rewrite of the table is brief.
-- * My Homes looks homes up by owner_id or created_by_user_id, and only the first had an index, so every read of the list
--   went through the whole table.
-- * mutate_home_record_before_assignment_delivery: the body of 20261222065900 with one change. A task or event given to
--   someone who has since left could not be changed or marked done by anyone. Only people a change adds are checked now,
--   or everyone when it changes who may see the record.
-- * write_home_invitation: the body of 20260910034500 with one change. After a person at the home declines a request to
--   join, the same account waits 30 days before asking again.
-- * An account's ownership of a home ends with the account. "HomeOwner" has no foreign key to "User" (a subject can also be
--   a business or a trust), so a deleted account stayed on the home as a verified owner: the next owner's claim read as a
--   challenge to them, and owner votes waited for their answer. If it held the primary place, which the account routes ask
--   people to hand over first when others live there, the oldest other verified owner takes it. Owners whose account is
--   already gone are retired the same way.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Home" ALTER COLUMN bathrooms TYPE numeric(4,2);

CREATE INDEX IF NOT EXISTS idx_home_created_by_user_id ON public."Home" (created_by_user_id);

CREATE OR REPLACE FUNCTION public.mutate_home_record_before_assignment_delivery(p_home_id uuid, p_actor_id uuid, p_kind text, p_action text, p_record_id uuid DEFAULT NULL::uuid, p_payload jsonb DEFAULT '{}'::jsonb, p_source_mail_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE t public."HomeTask"%ROWTYPE; e public."HomeCalendarEvent"%ROWTYPE; m public."Mail"%ROWTYPE;
  c jsonb; v_now timestamptz; v_created_by uuid; v_visibility public.home_record_visibility;
  v_targets uuid[]; v_target uuid; v_edit boolean; v_manage boolean; v_status_only boolean;
  v_row jsonb; v_event_id uuid; v_action text; v_event_type text; v_kept uuid[]; v_shown public.home_record_visibility;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('task','event') OR p_action IS NULL
    OR p_action NOT IN ('create','update','delete','rsvp','authorize_attachment','authorize_publication') OR (p_action='rsvp' AND p_kind<>'event')
    OR (p_action IN ('authorize_attachment','authorize_publication') AND p_kind<>'task')
    OR (p_action='create') IS DISTINCT FROM (p_record_id IS NULL)
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR (p_source_mail_id IS NOT NULL AND (p_kind<>'task' OR p_action<>'create')) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  IF NOT public.lock_home_record_scope(p_home_id) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  -- Source mail locks precede task locks, matching Mail deletion's SET NULL FK.
  -- The retained provenance remains immutable when mail_id is cleared by it.
  IF p_source_mail_id IS NOT NULL THEN
    SELECT * INTO m FROM public."Mail" WHERE id=p_source_mail_id FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"ok":false,"code":"HOME_TASK_SOURCE_DENIED","status":403}'::jsonb; END IF;
  ELSIF p_kind='task' AND p_record_id IS NOT NULL THEN
    SELECT source_mail_id INTO v_event_id FROM public."HomeTask" WHERE home_id=p_home_id AND id=p_record_id;
    PERFORM id FROM public."Mail" WHERE id=v_event_id FOR SHARE;
  END IF;
  IF p_action<>'create' THEN
    IF p_kind='task' THEN
      SELECT * INTO t FROM public."HomeTask" WHERE home_id=p_home_id AND id=p_record_id FOR UPDATE;
      IF NOT FOUND THEN RETURN '{"ok":false,"code":"HOME_RECORD_NOT_FOUND","status":404}'::jsonb; END IF;
      IF NOT public.home_task_readable(t,p_actor_id) THEN RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
      v_created_by:=t.created_by;v_shown:=t.visibility;
      v_kept:=array_remove(coalesce(t.viewer_user_ids,'{}'::uuid[])||t.assigned_to,NULL);
    ELSE
      SELECT * INTO e FROM public."HomeCalendarEvent" WHERE home_id=p_home_id AND id=p_record_id FOR UPDATE;
      IF NOT FOUND THEN RETURN '{"ok":false,"code":"HOME_RECORD_NOT_FOUND","status":404}'::jsonb; END IF;
      v_created_by:=e.created_by;v_shown:=e.visibility;v_kept:=coalesce(e.assigned_to,'{}'::uuid[]);
    END IF;
  END IF;
  c:=public.home_record_context(p_home_id,p_actor_id);
  IF c->>'allowed' IS DISTINCT FROM 'true' OR NOT c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.view' ELSE 'calendar.view' END)
    OR (p_action<>'create' AND p_kind='event' AND NOT public.home_record_visible(c,'event',e.created_by,e.visibility)) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
  -- The enum uses calendar.*, while task permissions use the plural tasks.*.
  v_edit:=c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.edit' ELSE 'calendar.edit' END);
  v_manage:=c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.manage' ELSE 'calendar.manage' END);
  IF p_action='rsvp' THEN
    IF e.request_rsvp IS DISTINCT FROM true OR p_payload->>'status' NOT IN ('going','maybe','declined','pending')
      OR p_payload->>'status' IS NULL OR EXISTS(SELECT FROM jsonb_object_keys(p_payload) k WHERE k<>'status') THEN
      RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    IF c->>'private'='true' AND e.created_by IS DISTINCT FROM p_actor_id THEN RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
    INSERT INTO public."HomeCalendarEventAttendee"(event_id,user_id,rsvp_status)
      VALUES(e.id,p_actor_id,(p_payload->>'status')::public.booking_rsvp_status)
      ON CONFLICT(event_id,user_id) DO UPDATE SET rsvp_status=excluded.rsvp_status,updated_at=clock_timestamp()
      RETURNING jsonb_build_object('user_id',user_id,'rsvp_status',rsvp_status) INTO v_row;
    RETURN jsonb_build_object('ok',true,'attendee',v_row);
  END IF;
  v_status_only:=p_kind='task' AND p_action='update' AND t.assigned_to=p_actor_id AND v_edit
    AND p_payload ? 'status' AND p_payload->>'status' IN ('open','in_progress','done')
    AND NOT EXISTS(SELECT FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('status','completed_at'));
  IF NOT (v_manage OR (v_edit AND (p_action='create' OR coalesce(v_created_by=p_actor_id,false))) OR coalesce(v_status_only,false)) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_WRITE_DENIED","status":403}'::jsonb; END IF;
  IF c->>'private'='true' AND p_action<>'create' AND v_created_by IS DISTINCT FROM p_actor_id THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_WRITE_DENIED","status":403}'::jsonb; END IF;
  IF p_action IN ('authorize_attachment','authorize_publication') THEN
    IF p_payload<>'{}'::jsonb THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    RETURN jsonb_build_object('ok',false,'status',409,'code',CASE p_action WHEN 'authorize_attachment'
      THEN 'HOME_TASK_PRIVATE_STORAGE_REQUIRED' ELSE 'HOME_TASK_GIG_FLOW_REQUIRED' END);
  END IF;
  IF p_action='delete' THEN
    IF p_payload<>'{}'::jsonb THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    IF p_kind='task' AND EXISTS(SELECT FROM public."HomeTaskMedia" WHERE task_id=t.id) THEN
      RETURN '{"ok":false,"code":"HOME_TASK_MEDIA_CLEANUP_REQUIRED","status":409}'::jsonb; END IF;
    v_row:=CASE p_kind WHEN 'task' THEN to_jsonb(t) ELSE to_jsonb(e) END;
    IF p_kind='task' THEN
      -- Keep the established source-before-task order for the normal API path.
      -- The FK also clears backlinks during an authorized whole-Home cascade.
      UPDATE public."Mail" SET linked_task_id=NULL WHERE id=t.source_mail_id AND linked_task_id=t.id;
      DELETE FROM public."HomeTask" WHERE id=t.id;
    ELSE DELETE FROM public."HomeCalendarEvent" WHERE id=e.id; END IF;
  ELSE
    IF p_kind='task' THEN
      IF EXISTS(SELECT FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('task_type','title','description','assigned_to',
        'due_at','recurrence_rule','priority','budget','details','visibility','viewer_user_ids','status','completed_at','is_recurring'))
        OR (p_payload ? 'details' AND (jsonb_typeof(p_payload->'details') IS DISTINCT FROM 'object'
          OR p_payload->'details' ?| ARRAY['source','sourceMailId','source_mail_id','sourceMailType','sourceObjectId'])) THEN
        RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
      IF p_action='create' THEN
        t.home_id:=p_home_id;t.created_by:=p_actor_id;t.task_type:='chore';t.status:='open';t.priority:='medium';
        t.visibility:='members';t.details:='{}'::jsonb;t.viewer_user_ids:='{}'::uuid[];t.is_recurring:=false;
      END IF;
      t:=jsonb_populate_record(t,p_payload);
      IF t.title IS NULL OR length(btrim(t.title)) NOT BETWEEN 1 AND 255 OR length(t.description)>10000
        OR t.task_type IS NULL OR t.task_type NOT IN ('chore','shopping','project','reminder','repair')
        OR t.status IS NULL OR t.status NOT IN ('open','in_progress','done','canceled')
        OR t.priority IS NULL OR t.priority NOT IN ('low','medium','high','urgent') OR t.visibility IS NULL
        OR t.budget<0 OR t.budget>9999999999.99 OR length(t.recurrence_rule)>1000
        OR NOT isfinite(t.due_at)
        OR jsonb_typeof(t.details) IS DISTINCT FROM 'object' OR pg_column_size(t.details)>32768
        OR cardinality(t.viewer_user_ids)>100 THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
      t.title:=btrim(t.title);
      IF p_action='create' THEN t.source_mail_id:=p_source_mail_id;t.mail_id:=p_source_mail_id; END IF;
      IF NOT coalesce(public.home_task_source_access(p_home_id,p_actor_id,t.source_mail_id),false) THEN
        RETURN '{"ok":false,"code":"HOME_TASK_SOURCE_DENIED","status":403}'::jsonb; END IF;
      v_created_by:=t.created_by;v_visibility:=t.visibility;
      v_targets:=array_remove(coalesce(t.viewer_user_ids,'{}'::uuid[])||t.assigned_to,NULL);
      IF p_action='create' OR p_payload ? 'status' THEN
        t.completed_at:=CASE WHEN t.status='done' THEN coalesce(CASE WHEN p_action='update' THEN
          (SELECT completed_at FROM public."HomeTask" WHERE id=t.id AND status='done') END,clock_timestamp()) ELSE NULL END;
      ELSIF p_payload ? 'completed_at' THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
    ELSE
      IF EXISTS(SELECT FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('event_type','title','description','start_at','end_at',
        'location_notes','recurrence_rule','assigned_to','alerts_enabled','request_rsvp','reminders','timezone','visibility')) THEN
        RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
      IF p_action='create' THEN
        e.home_id:=p_home_id;e.created_by:=p_actor_id;e.event_type:='other';e.visibility:='members';
        e.alerts_enabled:=true;e.request_rsvp:=false;e.reminders:='[]'::jsonb;
      END IF;
      v_event_type:=e.event_type;
      -- The phone apps clear an end time with an empty string.
      e:=jsonb_populate_record(e,CASE WHEN p_payload->>'end_at'='' THEN p_payload||'{"end_at":null}'::jsonb ELSE p_payload END);
      -- The phones show several types under one name and send that name back with every save: a guest or a vendor as
      -- 'visit', trash_recycling as 'trash', an appointment as 'medical', and house, other and resource_booking, or an
      -- event nobody picked a category for, as 'generic'. That is not a choice, so the type stays as it was.
      IF e.event_type IN ('visit','trash','generic') OR (e.event_type='medical' AND v_event_type='appointment') THEN
        e.event_type:=v_event_type; END IF;
      IF e.title IS NULL OR length(btrim(e.title)) NOT BETWEEN 1 AND 255 OR length(e.description)>10000
        OR e.event_type IS NULL OR e.event_type NOT IN ('guest','vendor','maintenance','trash_recycling','chore','appointment','resource_booking','house','other',
          'family','meal','school','medical')
        OR e.start_at IS NULL OR NOT isfinite(e.start_at) OR NOT isfinite(e.end_at) OR e.end_at<=e.start_at
        OR e.visibility IS NULL OR length(e.location_notes)>2000 OR length(e.recurrence_rule)>1000
        OR e.request_rsvp IS NULL OR cardinality(e.assigned_to)>100 OR jsonb_typeof(e.reminders) IS DISTINCT FROM 'array'
        OR jsonb_array_length(e.reminders)>20 OR pg_column_size(e.reminders)>8192
        OR (e.timezone IS NOT NULL AND NOT EXISTS(SELECT FROM pg_timezone_names WHERE name=e.timezone)) THEN
        RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
      e.title:=btrim(e.title);
      IF e.recurrence_rule IS NOT NULL AND e.timezone IS NULL THEN
        SELECT timezone INTO e.timezone FROM public."AvailabilitySchedule" WHERE user_id=p_actor_id AND is_default LIMIT 1;
        e.timezone:=coalesce(e.timezone,'UTC');
      END IF;
      v_created_by:=e.created_by;v_visibility:=e.visibility;v_targets:=coalesce(e.assigned_to,'{}'::uuid[]);
    END IF;
    FOREACH v_target IN ARRAY v_targets LOOP
      -- Someone already on the record stays as they were: a person who has left the household never blocks marking
      -- it done. Reading still checks everyone's access now. A person this change adds is checked, and so is everyone
      -- when it changes who may see the record.
      CONTINUE WHEN v_target=ANY(v_kept) AND v_visibility IS NOT DISTINCT FROM v_shown;
      IF v_target IS NULL OR (c->>'private'='true' AND v_target<>p_actor_id)
        OR (c->>'private'<>'true' AND NOT public.home_record_recipient(p_home_id,v_target,p_kind,v_visibility))
        OR (p_kind='task' AND NOT coalesce(public.home_task_source_access(p_home_id,v_target,t.source_mail_id),false)) THEN
        RETURN '{"ok":false,"code":"HOME_RECORD_RECIPIENT_DENIED","status":403}'::jsonb; END IF;
    END LOOP;
    c:=public.home_record_context(p_home_id,p_actor_id);
    IF NOT public.home_record_visible(c,p_kind,v_created_by,v_visibility)
      OR (c->>'private'='true' AND p_source_mail_id IS NOT NULL) THEN
      RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
    v_now:=clock_timestamp();
    IF p_kind='task' THEN
      IF p_action='create' THEN
        IF m.linked_task_id IS NOT NULL THEN
          SELECT * INTO t FROM public."HomeTask" WHERE id=m.linked_task_id AND home_id=p_home_id
            AND created_by=p_actor_id AND source_mail_id=p_source_mail_id FOR UPDATE;
          IF NOT FOUND OR NOT public.home_task_readable(t,p_actor_id) THEN
            RETURN '{"ok":false,"code":"HOME_TASK_SOURCE_ALREADY_LINKED","status":409}'::jsonb; END IF;
          RETURN jsonb_build_object('ok',true,'record',to_jsonb(t),'replayed',true);
        END IF;
        INSERT INTO public."HomeTask"(home_id,created_by,task_type,title,description,assigned_to,due_at,recurrence_rule,
          status,priority,budget,details,visibility,viewer_user_ids,completed_at,is_recurring,mail_id)
          VALUES(p_home_id,p_actor_id,t.task_type,t.title,t.description,t.assigned_to,t.due_at,t.recurrence_rule,
            t.status,t.priority,t.budget,t.details,t.visibility,t.viewer_user_ids,t.completed_at,t.is_recurring,p_source_mail_id)
          RETURNING * INTO t;
        IF p_source_mail_id IS NOT NULL THEN UPDATE public."Mail" SET linked_task_id=t.id WHERE id=p_source_mail_id; END IF;
      ELSE
        UPDATE public."HomeTask" SET task_type=t.task_type,title=t.title,description=t.description,assigned_to=t.assigned_to,
          due_at=t.due_at,recurrence_rule=t.recurrence_rule,status=t.status,priority=t.priority,budget=t.budget,
          details=t.details,visibility=t.visibility,viewer_user_ids=t.viewer_user_ids,completed_at=t.completed_at,
          is_recurring=t.is_recurring,updated_at=v_now WHERE id=t.id RETURNING * INTO t;
      END IF;
      v_row:=to_jsonb(t);
    ELSE
      IF p_action='create' THEN
        INSERT INTO public."HomeCalendarEvent"(home_id,created_by,event_type,title,description,start_at,end_at,
          location_notes,recurrence_rule,assigned_to,alerts_enabled,request_rsvp,reminders,timezone,visibility)
          VALUES(p_home_id,p_actor_id,e.event_type,e.title,e.description,e.start_at,e.end_at,e.location_notes,
            e.recurrence_rule,e.assigned_to,e.alerts_enabled,e.request_rsvp,e.reminders,e.timezone,e.visibility) RETURNING * INTO e;
      ELSE
        UPDATE public."HomeCalendarEvent" SET event_type=e.event_type,title=e.title,description=e.description,start_at=e.start_at,
          end_at=e.end_at,location_notes=e.location_notes,recurrence_rule=e.recurrence_rule,assigned_to=e.assigned_to,
          alerts_enabled=e.alerts_enabled,request_rsvp=e.request_rsvp,reminders=e.reminders,timezone=e.timezone,
          visibility=e.visibility,updated_at=v_now WHERE id=e.id RETURNING * INTO e;
      END IF;
      v_row:=to_jsonb(e);
    END IF;
  END IF;
  v_action:='home_'||CASE p_kind WHEN 'task' THEN 'task' ELSE 'calendar' END||'_'||p_action||'d';
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,p_actor_id,v_action,CASE p_kind WHEN 'task' THEN 'HomeTask' ELSE 'HomeCalendarEvent' END,
      (v_row->>'id')::uuid,jsonb_build_object('private_setup',c->>'private'='true','created_by',v_row->'created_by','visibility',v_row->'visibility'));
  RETURN jsonb_build_object('ok',true,'record',v_row,'replayed',false,
    'notify_user_id',CASE WHEN p_kind='task' AND p_action='create' AND t.assigned_to IS DISTINCT FROM p_actor_id THEN t.assigned_to END);
END $function$;

CREATE OR REPLACE FUNCTION public.write_home_invitation(p_home_id uuid,p_actor_id uuid,p_action text,
  p_payload jsonb DEFAULT '{}',p_token text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_home public."Home"%ROWTYPE; v_request public."HomeHouseholdAccessRequest"%ROWTYPE;
  v_invite public."HomeInvite"%ROWTYPE; v_actor public."User"%ROWTYPE; v_policy jsonb; v_target_policy jsonb;
  v_role text; v_preset text; v_email text; v_target_id uuid; v_delivery_email text; v_hash text;
  v_start timestamptz; v_end timestamptz; v_now timestamptz; v_recipients uuid[];
BEGIN
  IF p_actor_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create','request','approve_request','reject_request')
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
  IF NOT public.lock_home_invitation_scope(p_home_id) THEN
    RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
  SELECT * INTO v_home FROM public."Home" WHERE id=p_home_id;
  SELECT * INTO v_actor FROM public."User" WHERE id=p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','USER_NOT_FOUND','status',404); END IF;
  v_now:=clock_timestamp();
  IF p_action='request' THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR p_payload->>'requested_identity' IS NULL
      OR p_payload->>'requested_identity' NOT IN ('owner','resident','household_member','guest') THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
    IF v_home.security_state IN ('frozen','frozen_silent') OR v_home.home_status IN ('merged','archived') THEN
      RETURN jsonb_build_object('ok',false,'code','HOME_ADMISSION_CLOSED','status',403); END IF;
    IF public.home_is_active_member(p_home_id,p_actor_id) THEN
      RETURN jsonb_build_object('ok',false,'code','MEMBER_ALREADY_EXISTS','status',409); END IF;
    SELECT coalesce(array_agg(subject_id),'{}'::uuid[]) INTO v_recipients FROM public."HomeOwner"
      WHERE home_id=p_home_id AND subject_type='user' AND owner_status='verified' AND subject_id<>p_actor_id
        AND public.home_invite_authority(p_home_id,subject_id) IS NOT NULL;
    IF cardinality(v_recipients)=0 THEN
      RETURN jsonb_build_object('ok',false,'code','VERIFIED_OWNER_REQUIRED','status',409); END IF;
    SELECT * INTO v_request FROM public."HomeHouseholdAccessRequest"
      WHERE home_id=p_home_id AND requester_user_id=p_actor_id AND status='pending';
    IF FOUND THEN
      UPDATE public."HomeHouseholdAccessRequest" SET requested_identity=p_payload->>'requested_identity',updated_at=v_now
        WHERE id=v_request.id RETURNING * INTO v_request;
    ELSIF EXISTS(SELECT FROM public."HomeHouseholdAccessRequest" WHERE home_id=p_home_id AND requester_user_id=p_actor_id
      AND status='rejected' AND resolved_by IS NOT NULL AND resolved_at>v_now-interval '30 days') THEN
      -- A person said no. Asking again waits 30 days; the household can still invite them at any time. Requests closed
      -- because nobody was left to answer (no resolved_by) don't count.
      RETURN jsonb_build_object('ok',false,'code','REQUEST_RECENTLY_DECLINED','status',409);
    ELSE
      INSERT INTO public."HomeHouseholdAccessRequest"(home_id,requester_user_id,requested_identity)
        VALUES(p_home_id,p_actor_id,p_payload->>'requested_identity') RETURNING * INTO v_request;
    END IF;
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(p_home_id,p_actor_id,'HOUSEHOLD_ACCESS_REQUESTED','HomeHouseholdAccessRequest',v_request.id,
        jsonb_build_object('requested_identity',v_request.requested_identity,'notified_owner_count',cardinality(v_recipients)));
    RETURN jsonb_build_object('ok',true,'replayed',false,'request_id',v_request.id,'notify_user_ids',v_recipients,
      'actor_name',coalesce(v_actor.name,v_actor.first_name,v_actor.username,'Someone'),
      'home_label',coalesce(v_home.name,'the home'));
  END IF;
  IF public.home_invite_authority(p_home_id,p_actor_id) IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERS_MANAGE_REQUIRED','status',403); END IF;
  IF p_action IN ('approve_request','reject_request') THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>1 OR p_payload->>'request_id' IS NULL THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
    SELECT * INTO v_request FROM public."HomeHouseholdAccessRequest"
      WHERE id=(p_payload->>'request_id')::uuid AND home_id=p_home_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','REQUEST_NOT_FOUND','status',404); END IF;
    IF v_request.status<>'pending' THEN
      IF v_request.resolved_by=p_actor_id AND ((p_action='reject_request' AND v_request.status='rejected')
        OR (p_action='approve_request' AND v_request.status='approved')) THEN
        RETURN jsonb_build_object('ok',true,'replayed',true); END IF;
      RETURN jsonb_build_object('ok',false,'code','REQUEST_NOT_PENDING','status',409); END IF;
    v_target_id:=v_request.requester_user_id;
    IF v_target_id=p_actor_id THEN RETURN jsonb_build_object('ok',false,'code','SELF_ADMISSION_FORBIDDEN','status',403); END IF;
    IF p_action='reject_request' THEN
      UPDATE public."HomeHouseholdAccessRequest" SET status='rejected',resolved_by=p_actor_id,
        resolved_at=v_now,updated_at=v_now WHERE id=v_request.id;
      INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
        VALUES(p_home_id,p_actor_id,'HOUSEHOLD_ACCESS_REJECTED','HomeHouseholdAccessRequest',v_request.id,
          jsonb_build_object('requester_user_id',v_target_id));
      RETURN jsonb_build_object('ok',true,'replayed',false,'target_id',v_target_id,
        'actor_name',coalesce(v_actor.name,v_actor.first_name,v_actor.username,'A home manager'),
        'home_label',coalesce(v_home.name,'the home'));
    END IF;
    IF v_request.requested_identity='owner' THEN
      RETURN jsonb_build_object('ok',false,'code','OWNERSHIP_FLOW_REQUIRED','status',409); END IF;
    v_role:=CASE v_request.requested_identity WHEN 'resident' THEN 'lease_resident' WHEN 'guest' THEN 'guest' ELSE 'member' END;
  ELSE
    IF EXISTS(SELECT FROM jsonb_object_keys(p_payload) k WHERE k NOT IN
      ('email','user_id','relationship','preset_key','start_at','end_at','message','username'))
      OR EXISTS(SELECT FROM jsonb_each(p_payload) e WHERE jsonb_typeof(e.value) NOT IN ('string','null')) THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
    v_role:=coalesce(nullif(p_payload->>'relationship',''),'member');
    v_preset:=nullif(p_payload->>'preset_key','');
    IF v_preset LIKE 'claim_merge:%' THEN
      RETURN jsonb_build_object('ok',false,'code','CLAIM_MERGE_PRESET_FORBIDDEN','status',400); END IF;
    IF public.home_invite_role(v_role)='owner' THEN
      RETURN jsonb_build_object('ok',false,'code','OWNER_INVITE_FORBIDDEN','status',400); END IF;
    v_target_id:=nullif(p_payload->>'user_id','')::uuid;
    v_email:=nullif(lower(btrim(p_payload->>'email')),'');
    IF length(v_email)>254 OR (v_email IS NOT NULL AND v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
      OR length(p_payload->>'message')>2000 THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
    -- Dates must be unambiguous instants. Web converts local date inputs to
    -- explicit UTC instants; the backend never silently interprets a local day.
    IF EXISTS(SELECT FROM jsonb_each_text(p_payload) e WHERE e.key IN ('start_at','end_at')
      AND e.value IS NOT NULL AND e.value !~ 'T[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}:[0-9]{2})$') THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_DATES_INVALID','status',400); END IF;
    v_start:=(p_payload->>'start_at')::timestamptz; v_end:=(p_payload->>'end_at')::timestamptz;
    IF v_end<=v_now OR v_start>=v_end THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_DATES_INVALID','status',400); END IF;
  END IF;
  IF v_target_id IS NOT NULL THEN
    SELECT u.email INTO v_delivery_email FROM auth.users u JOIN public."User" p ON p.id=u.id WHERE u.id=v_target_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','USER_NOT_FOUND','status',404); END IF;
    IF v_email IS NOT NULL AND v_email IS DISTINCT FROM lower(btrim(v_delivery_email)) THEN
      RETURN jsonb_build_object('ok',false,'code','INVITE_RECIPIENT_MISMATCH','status',400); END IF;
  ELSIF v_email IS NOT NULL THEN
    -- Email-only invitations bind to the verified auth identity, never a
    -- mutable public-profile email. Unregistered recipients remain email-bound.
    SELECT u.id INTO v_target_id FROM auth.users u JOIN public."User" p ON p.id=u.id
      WHERE lower(btrim(u.email))=v_email AND u.email_confirmed_at IS NOT NULL;
    v_delivery_email:=v_email;
  END IF;
  v_policy:=public.home_invite_policy(v_role,v_preset);
  v_target_policy:=public.home_invite_target_policy(p_home_id,p_actor_id,v_target_id,v_policy,v_start,v_end);
  IF v_target_policy->>'ok'<>'true' THEN RETURN v_target_policy; END IF;
  IF v_target_policy->>'existing_verified'='true' THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBER_ALREADY_EXISTS','status',409); END IF;
  IF v_target_id IS NULL AND v_email IS NULL AND v_policy->>'role_base' IN ('manager','service_provider') THEN
    RETURN jsonb_build_object('ok',false,'code','TARGETED_INVITE_REQUIRED','status',400); END IF;
  IF EXISTS(SELECT FROM public."HomeInvite" WHERE home_id=p_home_id AND status='pending'
    AND (expires_at IS NULL OR expires_at>v_now) AND
      ((v_target_id IS NOT NULL AND invitee_user_id=v_target_id) OR
       (v_email IS NOT NULL AND invitee_user_id IS NULL AND lower(btrim(invitee_email))=v_email))) THEN
    RETURN jsonb_build_object('ok',false,'code','INVITE_ALREADY_PENDING','status',409); END IF;
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok',false,'code','INVITE_INVALID','status',400); END IF;
  v_hash:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  INSERT INTO public."HomeInvite"(home_id,invited_by,invitee_email,invitee_user_id,proposed_role,
    proposed_role_base,proposed_preset_key,token,token_hash,is_open_invite,expires_at,admission_policy,
    access_start_at,access_end_at,source_request_id)
    VALUES(p_home_id,p_actor_id,v_email,v_target_id,v_policy->>'role_base',(v_policy->>'role_base')::public.home_role_base,
      v_preset,v_hash,v_hash,v_email IS NULL AND v_target_id IS NULL,v_now+interval '7 days',v_policy,v_start,v_end,v_request.id)
    RETURNING * INTO v_invite;
  IF p_action='approve_request' THEN
    UPDATE public."HomeHouseholdAccessRequest" SET status='approved',resolved_by=p_actor_id,
      resolved_at=v_now,updated_at=v_now WHERE id=v_request.id;
  END IF;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,p_actor_id,'HOME_INVITE_CREATED','HomeInvite',v_invite.id,
      jsonb_build_object('target_id',v_target_id,'role_base',v_policy->>'role_base','source_request_id',v_request.id));
  RETURN jsonb_build_object('ok',true,'replayed',false,
    'invitation',(to_jsonb(v_invite)-ARRAY['token','token_hash','admission_policy'])||jsonb_build_object('token',p_token),
    'delivery_email',v_delivery_email,'actor_name',coalesce(v_actor.name,v_actor.first_name,v_actor.username,'Someone'),
    'home_label',coalesce(v_home.name,v_home.address,'A home'),'home_city',concat_ws(', ',v_home.city,v_home.state));
END $$;

CREATE FUNCTION public.retire_home_ownership_of_account(p_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_home uuid; v_primary boolean; v_next public."HomeOwner"%ROWTYPE;
BEGIN
  FOR v_home IN SELECT DISTINCT home_id FROM public."HomeOwner" WHERE subject_type='user' AND subject_id=p_user_id
    AND owner_status<>'revoked' ORDER BY home_id LOOP
    -- The order every ownership change takes: the Home, then its owners.
    PERFORM 1 FROM public."Home" WHERE id=v_home FOR UPDATE;
    PERFORM id FROM public."HomeOwner" WHERE home_id=v_home ORDER BY id FOR UPDATE;
    SELECT EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=v_home AND subject_type='user' AND subject_id=p_user_id
      AND is_primary_owner) INTO v_primary;
    -- A revoked row gives up the primary place too (homeowner_primary_unique counts revoked rows).
    UPDATE public."HomeOwner" SET owner_status='revoked',is_primary_owner=false,updated_at=clock_timestamp()
      WHERE home_id=v_home AND subject_type='user' AND subject_id=p_user_id AND owner_status<>'revoked';
    UPDATE public."Home" SET owner_id=NULL,updated_at=clock_timestamp() WHERE id=v_home AND owner_id=p_user_id;
    v_next:=NULL;
    IF v_primary THEN
      SELECT o.* INTO v_next FROM public."HomeOwner" o JOIN public."User" u ON u.id=o.subject_id
        WHERE o.home_id=v_home AND o.subject_type='user' AND o.owner_status='verified' ORDER BY o.created_at,o.id LIMIT 1;
      IF v_next.id IS NOT NULL THEN
        UPDATE public."HomeOwner" SET is_primary_owner=true,updated_at=clock_timestamp() WHERE id=v_next.id;
        UPDATE public."Home" SET owner_id=v_next.subject_id,updated_at=clock_timestamp() WHERE id=v_home AND owner_id IS NULL;
      END IF;
    END IF;
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(v_home,NULL,'OWNER_ACCOUNT_DELETED','HomeOwner',v_next.id,jsonb_build_object('was_primary',v_primary,
        'primary_passed_on',v_next.id IS NOT NULL));
    PERFORM public.reconcile_home_claim_review(v_home);
  END LOOP;
END $$;

CREATE FUNCTION public.retire_home_ownership_with_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM public.retire_home_ownership_of_account(OLD.id);
  RETURN OLD;
END $$;

CREATE TRIGGER retire_home_ownership_with_account BEFORE DELETE ON public."User"
  FOR EACH ROW EXECUTE FUNCTION public.retire_home_ownership_with_account();

DO $$ DECLARE v_user uuid; BEGIN
  FOR v_user IN SELECT DISTINCT o.subject_id FROM public."HomeOwner" o WHERE o.subject_type='user' AND o.owner_status<>'revoked'
    AND NOT EXISTS(SELECT FROM public."User" u WHERE u.id=o.subject_id) LOOP
    PERFORM public.retire_home_ownership_of_account(v_user);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.mutate_home_record_before_assignment_delivery(uuid,uuid,text,text,uuid,jsonb,uuid),
  public.retire_home_ownership_of_account(uuid), public.retire_home_ownership_with_account()
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.write_home_invitation(uuid,uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.write_home_invitation(uuid,uuid,text,jsonb,text) TO service_role;
