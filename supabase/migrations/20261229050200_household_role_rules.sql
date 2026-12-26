BEGIN;

-- Backwards compatible: yes. One function is new, four keep their signature. The rules that come before a home's roles hold
-- more (household_roles, in a later release): who keeps only the overview and Tasks, whatever their role holds. With today's rows
-- they change next to nothing, so this goes in with the server that knows them, and the rows follow in a release of their own.
SET LOCAL lock_timeout = '5s';

-- Somebody new proved the address by mail, and nobody at home answered in the seven days they had to object. They are let in
-- (promote_home_postcard_review), but no one who lives there has said yes to them: the last household may never have signed
-- out. Until somebody does, by "Yes, they live here" (confirm_home_claim_member) or by changing their role, they keep the
-- overview and Tasks, like a claim that steps back. Only while somebody who was there before them still is: an owner, or a
-- resident whose access isn't only a claim. The window's end is told by the occupancy itself, so nobody else is looked up.
CREATE OR REPLACE FUNCTION public.home_newcomer_unanswered(p_home_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM public."HomeOccupancy" o
    JOIN LATERAL (SELECT max(a.created_at) AS at FROM public."HomeAuditLog" a WHERE a.home_id = p_home_id
      AND a.action = 'CHALLENGE_WINDOW_EXPIRED_PROMOTED' AND a.target_type = 'HomeOccupancy' AND a.target_id = o.id) let_in
      ON let_in.at IS NOT NULL
    WHERE o.home_id = p_home_id AND o.user_id = p_user_id AND o.is_active
      AND o.verification_status = 'verified' AND o.verification_source = 'address'
      AND o.verified_at >= o.challenge_window_ends_at
      AND NOT EXISTS (SELECT FROM public."HomeAuditLog" a WHERE a.home_id = p_home_id
        AND a.action IN ('HOME_CLAIM_CONFIRMED', 'member_role') AND a.target_type = 'HomeOccupancy' AND a.target_id = o.id
        AND a.created_at >= let_in.at AND a.actor_user_id <> p_user_id)
      AND (EXISTS (SELECT FROM public."HomeOccupancy" p WHERE p.home_id = p_home_id AND p.user_id <> p_user_id
          AND p.is_active AND p.verification_status = 'verified' AND p.verification_source <> 'claim'
          AND coalesce(p.age_band::text, 'adult') = 'adult'
          AND coalesce(p.role_base, public.home_invite_role(p.role))::text IN ('owner', 'admin', 'manager', 'lease_resident', 'member')
          AND (p.start_at IS NULL OR p.start_at <= now()) AND (p.end_at IS NULL OR p.end_at > now())
          AND (p.access_start_at IS NULL OR p.access_start_at <= now()) AND (p.access_end_at IS NULL OR p.access_end_at > now())
          -- There before them: a later newcomer can't keep an earlier one waiting.
          AND p.created_at < let_in.at AND NOT EXISTS (SELECT FROM public."HomeAuditLog" a WHERE a.home_id = p_home_id
            AND a.action = 'CHALLENGE_WINDOW_EXPIRED_PROMOTED' AND a.target_id = p.id AND a.created_at >= let_in.at))
        OR EXISTS (SELECT FROM public."Home" h WHERE h.id = p_home_id AND h.owner_id <> p_user_id)
        OR EXISTS (SELECT FROM public."HomeOwner" w WHERE w.home_id = p_home_id AND w.subject_type = 'user'
          AND w.subject_id <> p_user_id AND w.owner_status = 'verified')))
$$;

-- "Yes, they live here", as 20261026120000 left it, now also for a newcomer nobody answered: whoever proved the address says
-- it, or whoever answers requests to join. Not a newcomer who still waits for a yes. Same signature, answers and grants.
CREATE OR REPLACE FUNCTION public.confirm_home_claim_member(p_home_id uuid,p_actor_id uuid,p_target_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_home public."Home"%ROWTYPE; v_target public."HomeOccupancy"%ROWTYPE; v_label text; v_newcomer boolean;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_target_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','CLAIM_CONFIRM_INVALID','status',400); END IF;
  IF p_actor_id=p_target_id THEN
    RETURN jsonb_build_object('ok',false,'code','SELF_ADMISSION_FORBIDDEN','status',403); END IF;
  -- The member-authority lock order (Home, then people): a confirmation can't race a removal, a role change or a proof.
  SELECT * INTO v_home FROM public."Home" WHERE id=p_home_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
  PERFORM id FROM public."HomeOccupancy" WHERE home_id=p_home_id ORDER BY id FOR UPDATE;
  SELECT * INTO v_target FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_target_id;
  v_newcomer:=coalesce(v_target.verification_source='address',false);
  IF v_home.security_state IN ('frozen','frozen_silent') OR v_home.home_status IN ('merged','archived')
    OR public.home_newcomer_unanswered(p_home_id,p_actor_id)
    OR NOT (public.home_proof_holder(p_home_id,p_actor_id)
      OR (v_newcomer AND public.home_residency_review_authority(p_home_id,p_actor_id))) THEN
    RETURN jsonb_build_object('ok',false,'code','CLAIM_CONFIRM_PROOF_REQUIRED','status',403); END IF;
  IF v_target.id IS NULL OR v_target.is_active IS DISTINCT FROM true OR v_target.verification_status IS DISTINCT FROM 'verified'
    OR coalesce(v_target.verification_source NOT IN ('claim','address'),true) THEN
    RETURN jsonb_build_object('ok',false,'code','CLAIM_CONFIRM_NOT_CLAIM','status',409); END IF;
  v_label:=coalesce(v_home.name,v_home.address,'your home');
  IF v_newcomer AND NOT public.home_newcomer_unanswered(p_home_id,p_target_id) THEN
    IF NOT EXISTS (SELECT FROM public."HomeAuditLog" WHERE home_id=p_home_id AND action='HOME_CLAIM_CONFIRMED'
      AND target_type='HomeOccupancy' AND target_id=v_target.id) THEN
      RETURN jsonb_build_object('ok',false,'code','CLAIM_CONFIRM_NOT_CLAIM','status',409); END IF;
    RETURN jsonb_build_object('ok',true,'replayed',true,'target_id',p_target_id,'home_label',v_label); END IF;
  IF NOT v_newcomer AND NOT public.home_claim_set_aside(p_home_id,p_target_id) THEN
    RETURN jsonb_build_object('ok',true,'replayed',true,'target_id',p_target_id,'home_label',v_label); END IF;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,p_actor_id,'HOME_CLAIM_CONFIRMED','HomeOccupancy',v_target.id,jsonb_build_object('user_id',p_target_id));
  RETURN jsonb_build_object('ok',true,'replayed',false,'target_id',p_target_id,'home_label',v_label,'newcomer',v_newcomer);
END $$;

-- A claim that steps back for somebody who proved the address doesn't gain any of this. The rest of the function is as
-- 20261026180000 left it; same signature, answer and grants.
CREATE OR REPLACE FUNCTION public.home_effective_access(p_home_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_denied constant jsonb := '{"role_base":null,"effective_role_base":null,"age_band":null,"has_access":false,"is_owner":false,"permissions":[]}';
  v_home public."Home"%ROWTYPE;
  v_occ public."HomeOccupancy"%ROWTYPE;
  v_has_occ boolean;
  v_role public.home_role_base;
  v_effective_role public.home_role_base;
  v_owner boolean := false;
  v_minor boolean := false;
  v_permissions text[];
  -- What a claim that steps back, and a newcomer nobody answered, keep of their role (homeAccessPolicy.claimKeeps).
  v_set_aside constant text[] := ARRAY['home.view', 'tasks.view', 'tasks.edit', 'ownership.view', 'dispute.view',
    'quorum.vote', 'quorum.propose'];
  v_age_ceiling text[] := ARRAY[
    'home.view', 'members.view', 'tasks.view', 'calendar.view', 'docs.view',
    'packages.view', 'maintenance.view', 'assets.view', 'devices.view', 'vendors.view'];
BEGIN
  IF p_home_id IS NULL OR p_user_id IS NULL THEN RETURN v_denied; END IF;
  IF p_user_id IS DISTINCT FROM auth.uid()
    AND coalesce(current_setting('role', true), '') <> 'service_role'
    AND NOT (coalesce(current_setting('role', true), 'none') = 'none'
      AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN v_denied;
  END IF;

  SELECT * INTO v_home FROM public."Home" WHERE id = p_home_id;
  IF NOT FOUND THEN RETURN v_denied; END IF;
  SELECT * INTO v_occ FROM public."HomeOccupancy"
    WHERE home_id = p_home_id AND user_id = p_user_id;
  v_has_occ := FOUND;
  IF v_has_occ THEN
    v_role := v_occ.role_base;
    IF v_role IS NULL THEN
      v_role := CASE v_occ.role
        WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin'
        WHEN 'manager' THEN 'manager' WHEN 'property_manager' THEN 'manager'
        WHEN 'tenant' THEN 'lease_resident' WHEN 'renter' THEN 'lease_resident'
        WHEN 'lease_resident' THEN 'lease_resident'
        WHEN 'member' THEN 'member' WHEN 'roommate' THEN 'member' WHEN 'family' THEN 'member'
        WHEN 'restricted_member' THEN 'restricted_member' WHEN 'caregiver' THEN 'restricted_member'
        WHEN 'guest' THEN 'guest' WHEN 'service_provider' THEN 'service_provider'
        ELSE NULL END;
    END IF;
    -- An existing revoked/invalid occupancy fences even legacy/verified owners.
    -- NULL verification status is historical unknown, not verified residency.
    IF v_occ.is_active IS DISTINCT FROM true OR v_role IS NULL
      OR v_occ.verification_status IS DISTINCT FROM 'verified'
      OR (v_occ.start_at IS NOT NULL AND v_occ.start_at > now())
      OR (v_occ.end_at IS NOT NULL AND v_occ.end_at <= now())
      OR (v_occ.access_start_at IS NOT NULL AND v_occ.access_start_at > now())
      OR (v_occ.access_end_at IS NOT NULL AND v_occ.access_end_at <= now()) THEN
      RETURN v_denied;
    END IF;
    v_minor := v_occ.age_band IN ('child', 'teen');
  END IF;

  v_owner := v_home.owner_id = p_user_id OR EXISTS (
    SELECT FROM public."HomeOwner" o WHERE o.home_id = p_home_id
      AND o.subject_type = 'user' AND o.subject_id = p_user_id AND o.owner_status = 'verified')
    OR (v_has_occ AND v_role = 'owner');
  v_owner := coalesce(v_owner, false);
  IF NOT v_has_occ AND NOT v_owner THEN RETURN v_denied; END IF;
  v_role := coalesce(v_role, 'owner'::public.home_role_base);
  v_effective_role := CASE WHEN v_owner THEN 'owner'::public.home_role_base ELSE v_role END;
  IF coalesce(v_minor, false) THEN
    IF v_occ.age_band = 'child' AND public.home_role_rank(v_effective_role) > 20 THEN
      v_effective_role := 'restricted_member';
    ELSIF v_occ.age_band = 'teen' AND public.home_role_rank(v_effective_role) > 30 THEN
      v_effective_role := 'member';
    END IF;
    IF v_occ.age_band = 'teen' THEN
      v_age_ceiling := v_age_ceiling || ARRAY[
        'tasks.edit', 'calendar.edit', 'docs.upload', 'maintenance.edit', 'packages.edit'];
    END IF;
  END IF;

  -- Preserve explicit user grants over role defaults. Owner entitlement uses
  -- owner defaults; a recorded member default cannot demote verified ownership.
  -- Explicit user denies win, then minor ceilings restrict every source.
  SELECT coalesce(array_agg(p::text ORDER BY p::text), '{}'::text[])
    INTO v_permissions
    FROM unnest(enum_range(NULL::public.home_permission)) AS p
    WHERE ((v_owner AND NOT EXISTS (
      SELECT FROM public."HomeRolePermission" r WHERE r.role_base = 'owner'
        AND r.permission = p AND NOT r.allowed)) OR (NOT v_owner AND EXISTS (
      SELECT FROM public."HomeRolePermission" r WHERE r.role_base = v_role
        AND r.permission = p AND r.allowed))
      OR EXISTS (SELECT FROM public."HomePermissionOverride" o
        WHERE o.home_id = p_home_id AND o.user_id = p_user_id AND o.permission = p AND o.allowed))
    AND NOT EXISTS (SELECT FROM public."HomePermissionOverride" o
      WHERE o.home_id = p_home_id AND o.user_id = p_user_id AND o.permission = p AND NOT o.allowed)
    AND (NOT coalesce(v_minor, false) OR p::text = ANY(v_age_ceiling));

  -- Home claims PR 3: a proof always beats a claim. While someone who proved the address lives here and hasn't said
  -- this person lives here too (home_claim_set_aside), a claim keeps only the overview and Tasks of its role (and its own
  -- denies): not the claim's grants, and not the names, documents and calendar a member of the household sees
  -- (homeAccessPolicy.claimKeeps). Someone who proved the address at a Home with a claim sees who lives there
  -- (members.view), so they can decide about it.
  IF NOT v_owner AND v_occ.verification_source = 'claim' AND public.home_claim_set_aside(p_home_id, p_user_id) THEN
    v_permissions := ARRAY(SELECT p FROM unnest(v_permissions) p WHERE EXISTS (SELECT FROM public."HomeRolePermission" r
      WHERE r.role_base = v_role AND r.permission::text = p AND r.allowed)
      AND (v_role NOT IN ('admin', 'manager', 'lease_resident', 'member') OR p = ANY(v_set_aside)) ORDER BY p);
  -- A newcomer nobody at home has said yes to (home_newcomer_unanswered) keeps the same, and what somebody gave them by hand.
  ELSIF NOT v_owner AND v_occ.verification_source = 'address' AND v_occ.verified_at >= v_occ.challenge_window_ends_at
    AND v_role IN ('admin', 'manager', 'lease_resident', 'member') AND public.home_newcomer_unanswered(p_home_id, p_user_id) THEN
    v_permissions := ARRAY(SELECT p FROM unnest(v_permissions) p WHERE p = ANY(v_set_aside)
      OR EXISTS (SELECT FROM public."HomePermissionOverride" o WHERE o.home_id = p_home_id AND o.user_id = p_user_id
        AND o.permission::text = p AND o.allowed) ORDER BY p);
  ELSIF v_occ.verification_source IN ('address', 'legacy') AND NOT 'members.view' = ANY(v_permissions)
    AND public.home_proof_holder(p_home_id, p_user_id)
    AND EXISTS (SELECT FROM public."HomeOccupancy" WHERE home_id = p_home_id AND user_id <> p_user_id
      AND verification_source = 'claim')
    AND NOT EXISTS (SELECT FROM public."HomePermissionOverride" o WHERE o.home_id = p_home_id
      AND o.user_id = p_user_id AND o.permission = 'members.view' AND NOT o.allowed) THEN
    v_permissions := ARRAY(SELECT p FROM unnest(v_permissions || 'members.view'::text) p ORDER BY p);
  END IF;

  -- Home claims PR 5: someone a household vote may remove keeps their access while the vote is open, but not the
  -- power to bring people in or decide about them (invite, answer a request to join, remove, change a role).
  IF NOT v_owner AND 'members.manage' = ANY(v_permissions)
    AND public.home_removal_vote_open(p_home_id, p_user_id) THEN
    v_permissions := array_remove(v_permissions, 'members.manage');
  END IF;

  RETURN jsonb_build_object('role_base', v_role, 'effective_role_base', v_effective_role,
    'age_band', v_occ.age_band, 'has_access', true,
    'is_owner', v_owner AND NOT coalesce(v_minor, false), 'permissions', v_permissions);
END;
$$;

-- Who may be added to a group chat follows the household, and living together is now narrower
-- (visibilityPolicy.homesLivedInTogether, the same rule): a guest and a service provider don't live in the home they
-- visit, an owner doesn't live with the tenant of their home, nor with anybody at a home that is rented out, and a newcomer
-- nobody there answered doesn't count yet. Groups that exist keep their people. Same signature, answer and grants.
CREATE OR REPLACE FUNCTION public.group_chat_people(p_user uuid, p_only uuid[] DEFAULT NULL) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH places AS (
    SELECT o.home_id, o.user_id, coalesce(o.role_base, public.home_invite_role(o.role))::text AS role,
           coalesce(o.role_base, public.home_invite_role(o.role)) IS NOT DISTINCT FROM 'owner' OR h.owner_id IS NOT DISTINCT FROM o.user_id
             OR EXISTS (SELECT FROM public."HomeOwner" w WHERE w.home_id = o.home_id AND w.subject_type = 'user'
               AND w.subject_id = o.user_id AND w.owner_status = 'verified') AS owns,
           coalesce(h.tenure_mode::text, 'unknown') IN ('rental', 'managed_property') AS rented_out
      FROM public."HomeOccupancy" o JOIN public."Home" h ON h.id = o.home_id
     WHERE o.home_id IN (SELECT m.home_id FROM public."HomeOccupancy" m WHERE m.user_id = p_user AND m.is_active)
       AND o.is_active AND o.end_at IS NULL AND (o.access_end_at IS NULL OR o.access_end_at > now())
       AND o.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND o.verification_source <> 'probation'
       AND NOT (o.verification_source = 'address' AND public.home_newcomer_unanswered(o.home_id, o.user_id))
       AND coalesce(o.role_base, public.home_invite_role(o.role)) IS DISTINCT FROM 'guest'
       AND coalesce(o.role_base, public.home_invite_role(o.role)) IS DISTINCT FROM 'service_provider'
  ), known AS (
    SELECT CASE WHEN r.requester_id = p_user THEN r.addressee_id ELSE r.requester_id END AS id
      FROM public."Relationship" r
     WHERE r.status = 'accepted' AND (r.requester_id = p_user OR r.addressee_id = p_user)
    UNION
    SELECT theirs.user_id FROM places mine JOIN places theirs ON theirs.home_id = mine.home_id
     WHERE mine.user_id = p_user AND theirs.user_id <> p_user
       AND ((NOT mine.owns AND NOT theirs.owns)
         OR (NOT mine.rented_out
           AND NOT (mine.owns AND theirs.role IS NOT DISTINCT FROM 'lease_resident')
           AND NOT (theirs.owns AND mine.role IS NOT DISTINCT FROM 'lease_resident')))
  )
  SELECT coalesce(array_agg(u.id), '{}') FROM known JOIN public."User" u ON u.id = known.id
   WHERE u.id <> p_user AND u.account_type = 'individual' AND (p_only IS NULL OR u.id = ANY(p_only))
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = p_user AND b.blocked_user_id = u.id)
          OR (b.blocker_user_id = u.id AND b.blocked_user_id = p_user));
$$;

-- A home whose last day is over isn't one of the person's places any more: not for "My place" in a plan, nor to start Pulse
-- at. The rest as the baseline has it, 082 included; same signature, answer and grants.
CREATE OR REPLACE FUNCTION public.get_user_home_locations(p_user_id uuid)
RETURNS TABLE(home_id uuid, home_name text, address character varying, city character varying, state character varying,
  zipcode character varying, latitude double precision, longitude double precision)
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT
    h.id, h.name, h.address, h.city, h.state, h.zipcode,
    COALESCE(CASE WHEN h.location IS NOT NULL THEN ST_Y(h.location::geometry) END, h.map_center_lat),
    COALESCE(CASE WHEN h.location IS NOT NULL THEN ST_X(h.location::geometry) END, h.map_center_lng)
  FROM "HomeOccupancy" ho
  JOIN "Home" h ON ho.home_id = h.id
  WHERE ho.user_id = p_user_id
    AND ho.is_active = TRUE
    AND (ho.end_at IS NULL OR ho.end_at > now()) AND (ho.access_end_at IS NULL OR ho.access_end_at > now())
  ORDER BY ho.created_at ASC;  -- the oldest first
END;
$$;

REVOKE ALL ON FUNCTION public.home_effective_access(uuid, uuid), public.group_chat_people(uuid, uuid[]),
  public.home_newcomer_unanswered(uuid, uuid), public.confirm_home_claim_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_effective_access(uuid, uuid), public.group_chat_people(uuid, uuid[]),
  public.home_newcomer_unanswered(uuid, uuid), public.confirm_home_claim_member(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
