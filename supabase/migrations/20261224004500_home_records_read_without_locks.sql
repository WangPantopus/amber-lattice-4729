-- Backwards compatible: yes. Two functions are added and two keep their signature, grants and answers. The deployed
-- backend, web and apps keep working unchanged. The new backend calls read_home_records, so this goes first, as every
-- release does.
--
-- Reading a home's tasks or calendar took the locks a change takes (the home, its members, owners, claims, files and
-- every history row), and it worked out the person's whole access again for each task. Two people opening one home waited
-- for each other, and a home with thousands of tasks took seconds.
--
-- * read_home_records: the same answer as get_home_records, from one look at the person's access and one query, with no
--   locks. The app's reads use it.
-- * get_home_records keeps its locks, because other functions here call it inside their own change and rely on them. After
--   taking them it answers with read_home_records, so there is one set of rules for what a person sees.
-- * home_task_source_readable: the mail rule home_task_source_access already had, as a function of the letter itself.
--   home_task_source_access still locks the letter first and then asks it.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.home_task_source_readable(m public."Mail", p_home_id uuid, p_user_id uuid, p_external boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_now timestamptz:=clock_timestamp();
BEGIN
  IF m.id IS NULL THEN RETURN false; END IF;
  IF m.expires_at<=v_now OR m.time_limited_expires_at<=v_now OR m.lifecycle='shredded'
    OR m.access_count_max IS NOT NULL OR m.privacy IS NULL OR m.privacy NOT IN ('private_to_person','shared_household')
    OR m.recipient_home_id IS NOT NULL AND m.recipient_home_id<>p_home_id
    OR m.address_home_id IS NOT NULL AND m.address_home_id<>p_home_id
    OR m.address_id IS NOT NULL AND m.address_id<>p_home_id
    OR m.delivery_target_type='home' AND m.delivery_target_id IS DISTINCT FROM p_home_id
    OR m.recipient_type='home' AND m.recipient_id IS DISTINCT FROM p_home_id THEN RETURN false; END IF;
  IF p_external THEN
    RETURN m.recipient_home_id=p_home_id AND m.recipient_user_id IS NULL AND m.attn_user_id IS NULL
      AND (m.recipient_type IS NULL OR m.recipient_type='home')
      AND (m.delivery_target_type IS NULL OR m.delivery_target_type='home')
      AND (m.recipient_id IS NULL OR m.recipient_id=p_home_id)
      AND (m.delivery_target_id IS NULL OR m.delivery_target_id=p_home_id)
      AND m.privacy='shared_household' AND coalesce(m.delivery_visibility,'home_members')='home_members';
  END IF;
  IF p_user_id IS NULL THEN RETURN false; END IF;
  IF (m.recipient_user_id IS NOT NULL AND m.recipient_user_id<>p_user_id)
    OR (m.attn_user_id IS NOT NULL AND m.attn_user_id<>p_user_id)
    OR (m.recipient_type='user' AND m.recipient_id IS DISTINCT FROM p_user_id)
    OR (m.delivery_target_type='user' AND m.delivery_target_id IS DISTINCT FROM p_user_id)
    OR (m.delivery_visibility IN ('attn_only','attn_plus_admins') AND m.attn_user_id IS DISTINCT FROM p_user_id) THEN RETURN false; END IF;
  IF m.recipient_user_id IS NOT NULL THEN RETURN true; END IF;
  IF m.attn_user_id IS NOT NULL OR m.delivery_visibility IN ('attn_only','attn_plus_admins') THEN
    -- Administrative Home authority never substitutes for the actual addressee.
    RETURN m.attn_user_id=p_user_id;
  END IF;
  -- v1 letters sent to a Home keep the column default privacy
  -- 'private_to_person'. With no personal recipient or attention person they
  -- are household letters, as the Home mail rule (utils/homeMailAccess) reads them.
  RETURN m.recipient_home_id=p_home_id AND m.privacy IN ('shared_household','private_to_person')
    AND coalesce(m.delivery_visibility,'home_members')='home_members';
END $function$;

CREATE OR REPLACE FUNCTION public.home_task_source_access(p_home_id uuid,p_user_id uuid,p_source_mail_id uuid,
  p_external boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE m public."Mail"%ROWTYPE;
BEGIN
  IF p_source_mail_id IS NULL THEN RETURN true; END IF;
  SELECT * INTO m FROM public."Mail" WHERE id=p_source_mail_id FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.home_task_source_readable(m,p_home_id,p_user_id,p_external);
END $$;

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
          'can_complete',v_manage OR (v_edit AND (coalesce(t.created_by=p_actor_id,false) OR t.assigned_to IS NOT DISTINCT FROM p_actor_id)),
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

CREATE OR REPLACE FUNCTION public.get_home_records(p_home_id uuid, p_actor_id uuid, p_kind text, p_record_id uuid DEFAULT NULL::uuid, p_start_after timestamp with time zone DEFAULT NULL::timestamp with time zone, p_start_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_mail_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE v_source uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('task','event') OR p_actor_id IS NULL
    OR NOT isfinite(p_start_after) OR NOT isfinite(p_start_before)
    OR p_start_after>p_start_before THEN RETURN '{"ok":false,"code":"HOME_RECORD_INVALID","status":400}'::jsonb; END IF;
  IF NOT public.lock_home_record_scope(p_home_id) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  -- Lock original sources before tasks, matching Mail's SET NULL FK order.
  IF p_kind='task' THEN
    FOR v_source IN SELECT DISTINCT source_mail_id FROM public."HomeTask" WHERE home_id=p_home_id
      AND (p_record_id IS NULL OR id=p_record_id) AND source_mail_id IS NOT NULL ORDER BY source_mail_id LOOP
      PERFORM id FROM public."Mail" WHERE id=v_source FOR SHARE;
    END LOOP;
    PERFORM id FROM public."HomeTask" WHERE home_id=p_home_id AND (p_record_id IS NULL OR id=p_record_id) ORDER BY id FOR SHARE;
    PERFORM m.id FROM public."HomeTaskMedia" m JOIN public."HomeTask" r ON r.id=m.task_id AND r.home_id=m.home_id
      WHERE r.home_id=p_home_id AND (p_record_id IS NULL OR r.id=p_record_id) ORDER BY m.id FOR SHARE OF m;
  ELSE
    PERFORM id FROM public."HomeCalendarEvent" WHERE home_id=p_home_id AND (p_record_id IS NULL OR id=p_record_id) ORDER BY id FOR SHARE;
    PERFORM a.id FROM public."HomeCalendarEventAttendee" a JOIN public."HomeCalendarEvent" r ON r.id=a.event_id
      WHERE r.home_id=p_home_id AND (p_record_id IS NULL OR r.id=p_record_id) ORDER BY a.id FOR SHARE OF a;
    IF p_record_id IS NULL THEN
      PERFORM id FROM public."Booking" WHERE home_id=p_home_id AND owner_type='home' AND owner_id=p_home_id ORDER BY id FOR SHARE;
      PERFORM id FROM public."EventType" WHERE home_id=p_home_id AND owner_type='home' AND owner_id=p_home_id ORDER BY id FOR SHARE;
    END IF;
  END IF;
  -- With everything above held still, the answer is the one every read gets.
  RETURN public.read_home_records(p_home_id,p_actor_id,p_kind,p_record_id,p_start_after,p_start_before,p_mail_only);
END $function$;

REVOKE ALL ON FUNCTION public.home_task_source_readable(public."Mail",uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.home_task_source_readable(public."Mail",uuid,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.home_task_source_access(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.home_task_source_access(uuid,uuid,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.read_home_records(uuid,uuid,text,uuid,timestamptz,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_home_records(uuid,uuid,text,uuid,timestamptz,timestamptz,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.get_home_records(uuid,uuid,text,uuid,timestamptz,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_home_records(uuid,uuid,text,uuid,timestamptz,timestamptz,boolean) TO service_role;
