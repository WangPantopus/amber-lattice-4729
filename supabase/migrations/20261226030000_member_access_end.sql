BEGIN;

-- Backwards compatible: yes. One new function; nothing existing changes.
--
-- The day somebody's access to a home ends (HomeOccupancy.access_end_at) could only be given with their invitation:
-- a role change refuses dates on purpose, and nothing else set them. Whoever may remove a person now may also say on
-- which day their access ends, move that day, or take it away.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.set_home_member_access_end(
  p_home_id uuid, p_actor_id uuid, p_target_id uuid, p_ends_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  v_may jsonb;
  v_target public."HomeOccupancy"%ROWTYPE;
  v_actor_perms text[];
  v_before timestamptz;
  v_now timestamptz;
BEGIN
  IF p_actor_id IS NULL OR p_target_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_AUTHORITY_REQUEST', 'status', 400); END IF;
  IF p_actor_id = p_target_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OWN_ACCESS_END_FORBIDDEN', 'status', 403); END IF;

  -- The rule for removing somebody, with the home and its members locked: owners are for the ownership flow, and
  -- nobody else changes a person of their own rank or above.
  v_may := public.home_member_removal_context(p_home_id, p_actor_id, p_target_id);
  IF v_may->>'ok' IS DISTINCT FROM 'true' THEN RETURN v_may; END IF;
  v_now := clock_timestamp();
  SELECT ARRAY(SELECT jsonb_array_elements_text(
    public.home_effective_access(p_home_id, p_actor_id)->'permissions')) INTO v_actor_perms;
  -- Someone who proved the address may remove a claim without members.manage; dates need members.manage.
  IF NOT ('members.manage' = ANY(v_actor_perms)) OR EXISTS (SELECT FROM public."Home" WHERE id = p_home_id
    AND (home_status IN ('archived', 'merged') OR security_state = 'disputed')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MEMBERS_MANAGE_REQUIRED', 'status', 403); END IF;

  SELECT * INTO STRICT v_target FROM public."HomeOccupancy" WHERE id = (v_may->>'occupancy_id')::uuid;
  v_before := least(v_target.end_at, v_target.access_end_at);
  -- Access that is over comes back only with a new invitation, which the person accepts.
  IF v_target.is_active IS NOT TRUE OR v_target.verification_status IS DISTINCT FROM 'verified' OR v_before <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MEMBER_ACCESS_NOT_CURRENT', 'status', 409); END IF;
  IF p_ends_at IS NOT NULL AND (NOT isfinite(p_ends_at) OR p_ends_at <= v_now
    OR coalesce(p_ends_at <= greatest(v_target.start_at, v_target.access_start_at), false)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ACCESS_END_INVALID', 'status', 400); END IF;
  IF p_ends_at IS NOT DISTINCT FROM v_before THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'access_end_at', v_before); END IF;
  -- Longer access is access given, so the giver must hold what it opens, as with an invitation.
  IF v_before IS NOT NULL AND (p_ends_at IS NULL OR p_ends_at > v_before) AND EXISTS (
    SELECT FROM unnest(public.home_member_policy_permissions(p_home_id, p_target_id,
      (v_may->'target'->>'role_base')::public.home_role_base, v_target.age_band)) p
    WHERE NOT (p = ANY(v_actor_perms))) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LONGER_ACCESS_FORBIDDEN', 'status', 403); END IF;

  -- On a current membership end_at is an older kind of end day: the new one takes its place.
  UPDATE public."HomeOccupancy" SET access_end_at = p_ends_at, end_at = NULL, updated_at = v_now WHERE id = v_target.id;
  INSERT INTO public."HomeAuditLog"(home_id, actor_user_id, action, target_type, target_id, metadata)
    VALUES (p_home_id, p_actor_id, 'member_access_end', 'HomeOccupancy', v_target.id,
      jsonb_build_object('user_id', p_target_id, 'from', v_before, 'to', p_ends_at));
  RETURN jsonb_build_object('ok', true, 'changed', true, 'access_end_at', p_ends_at);
END;
$$;

REVOKE ALL ON FUNCTION public.set_home_member_access_end(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_home_member_access_end(uuid, uuid, uuid, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
