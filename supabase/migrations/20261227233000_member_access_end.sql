BEGIN;

-- Backwards compatible: yes. Three things: a function that sets the day, an owner's access never carries one, and group
-- chats no longer count somebody whose day has passed as household.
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
  -- A lease that let them in decides when their access ends; ending the lease finds them by this membership's version.
  IF EXISTS (SELECT FROM public."HomeLease" l WHERE l.home_id = p_home_id AND l.state = 'active'
    AND l.primary_resident_user_id = p_target_id AND l.metadata->'landlord_decision'->>'owns_membership' = 'true'
    AND l.metadata->'landlord_decision'->>'occupancy_id' = v_target.id::text
    AND l.metadata->'landlord_decision'->>'membership_version' = v_target.membership_version::text) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LEASE_SETS_ACCESS_END', 'status', 409); END IF;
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

  -- end_at is an older kind of end day on some current memberships; where there is one, the two stay together.
  UPDATE public."HomeOccupancy" SET access_end_at = p_ends_at,
    end_at = CASE WHEN v_target.end_at IS NOT NULL THEN p_ends_at END, updated_at = v_now WHERE id = v_target.id;
  INSERT INTO public."HomeAuditLog"(home_id, actor_user_id, action, target_type, target_id, metadata)
    VALUES (p_home_id, p_actor_id, 'member_access_end', 'HomeOccupancy', v_target.id,
      jsonb_build_object('user_id', p_target_id, 'from', v_before, 'to', p_ends_at));
  RETURN jsonb_build_object('ok', true, 'changed', true, 'access_end_at', p_ends_at);
END;
$$;

REVOKE ALL ON FUNCTION public.set_home_member_access_end(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_home_member_access_end(uuid, uuid, uuid, timestamptz) TO service_role;

-- An owner's access has no end day. Somebody whose access was to end and who is then confirmed as an owner keeps the
-- home, whichever way they were confirmed (a claim, a merged claim, an invitation or a transfer all write this row).
CREATE OR REPLACE FUNCTION public.clear_owner_access_end() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public."HomeOccupancy" SET access_end_at = NULL, end_at = NULL, updated_at = clock_timestamp()
    WHERE home_id = NEW.home_id AND user_id = NEW.subject_id AND is_active
      AND (access_end_at IS NOT NULL OR end_at IS NOT NULL);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_owner_access_end() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clear_owner_access_end ON public."HomeOwner";
CREATE TRIGGER clear_owner_access_end AFTER INSERT OR UPDATE OF owner_status ON public."HomeOwner"
  FOR EACH ROW WHEN (NEW.owner_status = 'verified' AND NEW.subject_type = 'user')
  EXECUTE FUNCTION public.clear_owner_access_end();

-- As 20261226021500 left it, and nobody whose access has ended by its day (visibilityPolicy.isHomeMember says the same).
CREATE OR REPLACE FUNCTION public.group_chat_people(p_user uuid, p_only uuid[] DEFAULT NULL) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH known AS (
    SELECT CASE WHEN r.requester_id = p_user THEN r.addressee_id ELSE r.requester_id END AS id
      FROM public."Relationship" r
     WHERE r.status = 'accepted' AND (r.requester_id = p_user OR r.addressee_id = p_user)
    UNION
    SELECT theirs.user_id FROM public."HomeOccupancy" mine
      JOIN public."HomeOccupancy" theirs ON theirs.home_id = mine.home_id AND theirs.is_active AND theirs.end_at IS NULL
       AND (theirs.access_end_at IS NULL OR theirs.access_end_at > now())
       AND theirs.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND theirs.verification_source <> 'probation'
     WHERE mine.user_id = p_user AND mine.is_active AND mine.end_at IS NULL
       AND (mine.access_end_at IS NULL OR mine.access_end_at > now())
       AND mine.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND mine.verification_source <> 'probation'
  )
  SELECT coalesce(array_agg(u.id), '{}') FROM known JOIN public."User" u ON u.id = known.id
   WHERE u.id <> p_user AND u.account_type = 'individual' AND (p_only IS NULL OR u.id = ANY(p_only))
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = p_user AND b.blocked_user_id = u.id)
          OR (b.blocker_user_id = u.id AND b.blocked_user_id = p_user));
$$;

REVOKE ALL ON FUNCTION public.group_chat_people(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.group_chat_people(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
