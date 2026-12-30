-- Backwards compatible: yes. Adds one opt-in service function. Existing callers,
-- receipt reads, and previously saved Home entries keep their current behavior.
-- A receipt stays private. Only the requester can ask to add the reviewed service
-- and date to its original Home. One Dispatch is one job, including its quote.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The service supplies the title and log category from the existing trade list.
-- No customer text, photos, entry instructions, payment or dispute data are copied.
CREATE FUNCTION public.dispatch_home_record(
  p_dispatch_id uuid, p_actor_id uuid, p_home_id uuid,
  p_trade text, p_title text, p_category text, p_review text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  d public."Dispatch"%ROWTYPE;
  resident public."HomeOccupancy"%ROWTYPE;
  owner_id_now uuid;
  ctx jsonb;
  readers jsonb;
  revision text;
  log_id uuid;
  linked_id uuid;
  denied CONSTANT jsonb := '{"result":"denied"}'::jsonb;
BEGIN
  SELECT * INTO d FROM public."Dispatch"
    WHERE id = p_dispatch_id AND origin_user_id = p_actor_id AND home_id = p_home_id
      AND origin_type IN ('user','household') AND dispatch_kind = 'service'
      AND route_mode <> 'crew_day' AND crew_day_group_id IS NULL
      AND status IN ('confirmed','recorded') AND confirmed_at IS NOT NULL
      AND accepted_fulfiller_id IS NOT NULL AND scope_packet->>'category' = p_trade
    FOR UPDATE;
  IF NOT FOUND OR nullif(trim(p_title),'') IS NULL OR p_category IS NULL THEN RETURN denied; END IF;

  -- Only a unique accepted quote between this requester and this business can
  -- identify the same job. Neither its invoices nor a newer visit is another key.
  IF d.linked_quote_id IS NOT NULL THEN
    PERFORM 1 FROM public."BusinessQuote" q
      JOIN public."DispatchInvite" i ON i.quote_id = q.id AND i.dispatch_id = d.id
      WHERE q.id = d.linked_quote_id AND q.customer_user_id = p_actor_id
        AND d.accepted_fulfiller_type = 'business' AND q.business_user_id = d.accepted_fulfiller_id
        AND i.status = 'accepted' AND i.candidate_type = 'business' AND i.candidate_id = q.business_user_id
      FOR SHARE OF q, i;
    IF NOT FOUND OR EXISTS (SELECT FROM public."Dispatch" other
        WHERE other.linked_quote_id = d.linked_quote_id AND other.id <> d.id)
      OR EXISTS (SELECT FROM public."DispatchInvite" other WHERE other.quote_id = d.linked_quote_id
        AND other.status = 'accepted' AND other.dispatch_id <> d.id) THEN RETURN denied; END IF;
  END IF;

  -- Keep the household still through the insert. An arriving member or a
  -- new override also needs a reference to the locked parent.
  SELECT owner_id INTO owner_id_now FROM public."Home" WHERE id = p_home_id FOR UPDATE;
  IF NOT FOUND THEN RETURN denied; END IF;
  PERFORM 1 FROM public."HomeOccupancy" WHERE home_id = p_home_id ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomeOwner" WHERE home_id = p_home_id ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomePermissionOverride" WHERE home_id = p_home_id ORDER BY id FOR SHARE;
  SELECT * INTO resident FROM public."HomeOccupancy"
    WHERE home_id = p_home_id AND user_id = p_actor_id AND is_active AND age_band = 'adult'
      AND verification_status = 'verified' AND verification_source NOT IN ('claim','household')
      AND coalesce(role_base, public.home_invite_role(role)) NOT IN ('guest','restricted_member','service_provider');
  IF NOT FOUND THEN RETURN denied; END IF;
  ctx := public.home_record_context(p_home_id, p_actor_id);
  IF NOT coalesce(ctx @> '{"allowed":true,"private":false}'
      AND ctx->'permissions' ?& ARRAY['home.view','maintenance.view','maintenance.edit'], false)
    THEN RETURN denied; END IF;

  -- Same ID as the original Dispatch writer. A retry cannot overwrite history,
  -- link another household's record or recreate an entry removed after a save.
  log_id := left(encode(sha256(convert_to('pantopus:dispatch-home-log:v1:' || d.id::text, 'UTF8')), 'hex'),32)::uuid;
  linked_id := coalesce(d.home_log_id, log_id);
  IF EXISTS (SELECT FROM public."HomeMaintenanceLog" l WHERE l.id = linked_id
      AND l.home_id = p_home_id AND l.created_by = p_actor_id) THEN
    RETURN jsonb_build_object('result','saved');
  END IF;
  IF d.home_log_id IS NOT NULL THEN RETURN denied; END IF;

  WITH candidates AS (
    SELECT user_id AS uid FROM public."HomeOccupancy" WHERE home_id = p_home_id
    UNION SELECT subject_id FROM public."HomeOwner"
      WHERE home_id = p_home_id AND subject_type = 'user' AND owner_status = 'verified'
    UNION SELECT owner_id_now
  ), access AS MATERIALIZED (
    SELECT uid, public.home_record_context(p_home_id,uid) AS grant_now
      FROM candidates WHERE uid IS NOT NULL AND uid <> p_actor_id
  )
  SELECT coalesce(jsonb_agg(uid ORDER BY uid),'[]') INTO readers FROM access
    WHERE grant_now @> '{"allowed":true,"private":false}'
      AND grant_now->'permissions' ? 'maintenance.view';

  -- Bind the exact readers, including a swap that leaves their count the same.
  -- Only their number goes to the client, never the internal household roster.
  revision := encode(sha256(convert_to(jsonb_build_array(d.id,p_actor_id,p_home_id,owner_id_now,
    resident.id,resident.updated_at,readers,p_trade,p_title,p_category,d.confirmed_at,d.linked_quote_id)::text,
    'UTF8')), 'hex');
  IF p_review IS NULL THEN
    RETURN jsonb_build_object('result','preview','review',revision,'other_readers',jsonb_array_length(readers),
      'service',p_title,'confirmed_at',d.confirmed_at);
  END IF;
  IF p_review IS DISTINCT FROM revision THEN RETURN '{"result":"changed"}'::jsonb; END IF;

  INSERT INTO public."HomeMaintenanceLog" (id, home_id, created_by, task, category, performed_at, status, recurrence)
    VALUES (log_id, p_home_id, p_actor_id, p_title, p_category, d.confirmed_at, 'completed', 'one_time')
    ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN denied; END IF;
  UPDATE public."Dispatch" SET home_log_id = log_id WHERE id = d.id;
  RETURN '{"result":"saved"}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_home_record(uuid,uuid,uuid,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_home_record(uuid,uuid,uuid,text,text,text,text) TO service_role;
COMMIT;
