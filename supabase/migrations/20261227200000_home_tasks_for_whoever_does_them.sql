BEGIN;

-- Backwards compatible: yes. Two functions keep their signature, answer and grants; one trigger is added, no column.
--
-- A household task given to nobody is for whoever does it: everybody at home who may work on tasks can mark it started,
-- done or open again. Until now only its writer and the people who manage tasks could, although it stood on everybody's
-- list. Changing its words, day or person, and deleting it, stay with them. A home that is still being set up is
-- unchanged: only its owner sees its tasks.
--
-- Somebody's open tasks go back to the household when their place there ends (they leave, are removed, move out, or the
-- account goes): given to nobody, so the others see them as open to take. What they finished keeps their name. A repeat
-- started for them still stops by itself at its next run and tells whoever started it, as before.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.read_home_records(p_home_id uuid, p_actor_id uuid, p_kind text, p_record_id uuid DEFAULT NULL::uuid, p_start_after timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_mail_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE c jsonb; v_records jsonb:='[]'::jsonb; v_attendees jsonb:='[]'::jsonb; v_edit boolean; v_manage boolean;
  v_visible public.home_record_visibility[];
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('task','event') OR p_actor_id IS NULL
    OR NOT isfinite(p_start_after) OR NOT isfinite(p_start_before)
    OR p_start_after>p_start_before THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  IF NOT EXISTS(SELECT FROM public."Home" WHERE id=p_home_id) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  c:=public.home_record_context(p_home_id,p_actor_id);
  IF c->>'allowed' IS DISTINCT FROM 'true' OR NOT c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.view' ELSE 'calendar.view' END) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
  v_edit:=c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.edit' ELSE 'calendar.edit' END);
  v_manage:=c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.manage' ELSE 'calendar.manage' END);
  -- home_record_visible depends on the record only through its visibility and, in a private setup, its author.
  v_visible:=ARRAY(SELECT v FROM unnest(enum_range(NULL::public.home_record_visibility)) v
    WHERE public.home_record_visible(c,p_kind,p_actor_id,v));
  IF p_kind='task' THEN
    SELECT coalesce(jsonb_agg(
        -- The task is authorized below. Expose schedule status without command receipts, activating identities or another
        -- task's identifier.
        to_jsonb(t)||jsonb_build_object('media',coalesce(files.media,'[]'::jsonb),'capabilities',jsonb_build_object(
          'can_edit',v_manage OR (v_edit AND coalesce(t.created_by=p_actor_id,false)),
          'can_complete',v_manage OR (v_edit AND (coalesce(t.created_by=p_actor_id,false) OR t.assigned_to IS NULL OR t.assigned_to=p_actor_id)),
          'can_delete',(v_manage OR (v_edit AND coalesce(t.created_by=p_actor_id,false)))
            AND NOT EXISTS(SELECT FROM public."HomeTaskMedia" WHERE task_id=t.id AND private_upload_id IS NULL),
          'can_upload',v_manage OR (v_edit AND coalesce(t.created_by=p_actor_id,false))))
        ||jsonb_build_object('automatic_recurrence',CASE WHEN s.id IS NOT NULL THEN jsonb_build_object(
          'state',CASE WHEN s.state='active' AND (t.status='canceled'
            OR public.home_task_recurrence_source_hash(t)<>s.source_hash) THEN 'needs_review' ELSE s.state END,
          'frequency',s.frequency,'interval',s.step,'timezone',s.timezone,
          'next_due_at',CASE WHEN s.state='active' AND t.status<>'canceled'
            AND public.home_task_recurrence_source_hash(t)=s.source_hash THEN s.next_due_at END) END)
        ||CASE WHEN p_mail_only THEN jsonb_build_object('mail_preview',m.subject,
          'mail_sender',coalesce(m.sender_display,m.sender_business_name)) ELSE '{}'::jsonb END
        ORDER BY t.created_at DESC,t.id),'[]'::jsonb) INTO v_records
      FROM public."HomeTask" t
      LEFT JOIN public."Mail" m ON m.id=t.source_mail_id
      LEFT JOIN public."HomeTaskRecurrence" s ON s.source_task_id=t.id AND s.home_id=p_home_id
      LEFT JOIN (SELECT f.task_id,jsonb_agg(CASE WHEN i.id IS NOT NULL AND i.state='ready' THEN public.home_task_media_projection(i)
          ELSE jsonb_build_object('id',f.id,'home_id',f.home_id,'task_id',f.task_id,'uploaded_by',f.uploaded_by,
            'file_name',coalesce(f.file_name,'Attachment'),'file_type',f.file_type,'mime_type',f.mime_type,
            'file_size',coalesce(f.file_size,0),'created_at',f.created_at,'state','legacy',
            'available',false,'availability_code','HOME_TASK_MEDIA_REUPLOAD_REQUIRED') END ORDER BY f.created_at,f.id) AS media
        FROM public."HomeTaskMedia" f LEFT JOIN public."HomeTaskMediaIntent" i ON i.id=f.private_upload_id
          AND i.home_id=f.home_id AND i.task_id=f.task_id
        WHERE f.home_id=p_home_id AND (p_record_id IS NULL OR f.task_id=p_record_id) GROUP BY f.task_id) files ON files.task_id=t.id
      WHERE t.home_id=p_home_id AND (p_record_id IS NULL OR t.id=p_record_id)
        AND (NOT p_mail_only OR t.source_mail_id IS NOT NULL)
        AND t.visibility=ANY(v_visible) AND (c->>'private'='false' OR t.created_by=p_actor_id)
        -- A task made from a letter follows the letter: only someone who may read it sees the task.
        AND CASE WHEN t.source_mail_id IS NULL THEN NOT coalesce(t.details ?| ARRAY['sourceMailId','source_mail_id'],false)
          ELSE public.home_task_source_readable(m,p_home_id,p_actor_id) END;
  ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('capabilities',jsonb_build_object(
        'can_edit',v_manage OR (v_edit AND coalesce(e.created_by=p_actor_id,false)),'can_delete',v_manage OR (v_edit AND coalesce(e.created_by=p_actor_id,false)),
        'can_rsvp',e.request_rsvp)) ORDER BY e.start_at,e.id),'[]'::jsonb) INTO v_records
      FROM public."HomeCalendarEvent" e WHERE e.home_id=p_home_id AND (p_record_id IS NULL OR e.id=p_record_id)
        AND (p_start_after IS NULL OR e.start_at>=p_start_after) AND (p_start_before IS NULL OR e.start_at<=p_start_before)
        AND e.visibility=ANY(v_visible) AND (c->>'private'='false' OR e.created_by=p_actor_id);
    IF p_record_id IS NOT NULL AND jsonb_array_length(v_records)>0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'rsvp_status',rsvp_status,'updated_at',updated_at) ORDER BY user_id),'[]')
        INTO v_attendees FROM public."HomeCalendarEventAttendee" WHERE event_id=p_record_id;
    END IF;
    -- Booking rows must agree on both owner and exact Home identity. EventType
    -- names also require the same Home; a foreign reference never leaks names.
    IF p_record_id IS NULL AND c->>'private'='false' THEN
      SELECT v_records||coalesce(jsonb_agg(jsonb_build_object('id',b.id,'home_id',p_home_id,
          'event_type',CASE WHEN b.resource_id IS NULL THEN 'appointment' ELSE 'resource_booking' END,
          'title',coalesce(n.name,CASE WHEN b.event_type_id IS NULL THEN 'Resource booking' ELSE 'Appointment' END)
            ||CASE WHEN b.invitee_name IS NOT NULL AND b.invitee_name<>'' THEN ' — '||b.invitee_name ELSE '' END,
          'description',NULL,'start_at',b.start_at,'end_at',b.end_at,'location_notes',b.location_detail,
          'recurrence_rule',NULL,'assigned_to',CASE WHEN b.host_user_id IS NULL THEN NULL ELSE ARRAY[b.host_user_id] END,
          'alerts_enabled',true,'created_by',b.created_by,'visibility','members','source','booking',
          'booking_id',b.id,'booking_status',b.status,'capabilities',jsonb_build_object('can_edit',false,'can_delete',false,'can_rsvp',false))
          ORDER BY b.start_at,b.id),'[]'::jsonb) INTO v_records
        FROM public."Booking" b LEFT JOIN public."EventType" n ON n.id=b.event_type_id AND n.home_id=p_home_id
          AND n.owner_type='home' AND n.owner_id=p_home_id
        WHERE b.home_id=p_home_id AND b.owner_type='home' AND b.owner_id=p_home_id
          AND b.cohost_of_booking_id IS NULL AND b.status IN ('pending','confirmed')
          AND (p_start_after IS NULL OR b.start_at>=p_start_after) AND (p_start_before IS NULL OR b.start_at<=p_start_before);
    END IF;
  END IF;
  -- No partial result if access expires while building the projection.
  c:=public.home_record_context(p_home_id,p_actor_id);
  IF c->>'allowed' IS DISTINCT FROM 'true' OR NOT c->'permissions' ? (CASE p_kind WHEN 'task' THEN 'tasks.view' ELSE 'calendar.view' END) THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_DENIED","status":403}'::jsonb; END IF;
  IF p_record_id IS NOT NULL AND jsonb_array_length(v_records)=0 THEN
    RETURN '{"ok":false,"code":"HOME_RECORD_NOT_FOUND","status":404}'::jsonb; END IF;
  -- Derive collection creation from the same final current context as the
  -- records. This preserves the explicit private-creator exception without
  -- introducing a role default or relying on generic Home membership.
  RETURN jsonb_build_object('ok',true,'records',v_records,'attendees',v_attendees,
    'can_create',coalesce(c->'permissions' ?| CASE p_kind
      WHEN 'task' THEN ARRAY['tasks.edit','tasks.manage']
      ELSE ARRAY['calendar.edit','calendar.manage'] END,false));
END $function$;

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
  v_status_only:=p_kind='task' AND p_action='update' AND (t.assigned_to IS NULL OR t.assigned_to=p_actor_id) AND v_edit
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

REVOKE ALL ON FUNCTION public.read_home_records(uuid, uuid, text, uuid, timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_home_records(uuid, uuid, text, uuid, timestamptz, timestamptz, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.mutate_home_record_before_assignment_delivery(uuid, uuid, text, text, uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.give_back_home_tasks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- A home being deleted takes its tasks with it.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT FROM public."Home" WHERE id = OLD.home_id) THEN RETURN NULL; END IF;
  UPDATE public."HomeTask" SET assigned_to = NULL
   WHERE home_id = OLD.home_id AND assigned_to = OLD.user_id AND status IN ('open', 'in_progress');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.give_back_home_tasks() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER give_back_home_tasks_on_end AFTER UPDATE OF is_active ON public."HomeOccupancy"
  FOR EACH ROW WHEN (OLD.is_active IS TRUE AND NEW.is_active IS NOT TRUE) EXECUTE FUNCTION public.give_back_home_tasks();
CREATE TRIGGER give_back_home_tasks_on_delete AFTER DELETE ON public."HomeOccupancy"
  FOR EACH ROW WHEN (OLD.is_active IS TRUE) EXECUTE FUNCTION public.give_back_home_tasks();

-- The open tasks of people who left before this.
UPDATE public."HomeTask" t SET assigned_to = NULL
  FROM public."HomeOccupancy" o
 WHERE o.home_id = t.home_id AND o.user_id = t.assigned_to AND o.is_active IS NOT TRUE
   AND t.status IN ('open', 'in_progress');

COMMIT;
