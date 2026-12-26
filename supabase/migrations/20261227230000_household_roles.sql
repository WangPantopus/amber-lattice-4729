BEGIN;

-- Backwards compatible: yes. What each role in a home may do, agreed on December 25, 2026.
--
--   member    also who lives there, the household's documents and the calendar
--   manager   what a member has, and the repairs, the bills and changing the calendar
--   admin     everything except ownership: not ownership.manage, ownership.transfer, dispute.manage or
--             verification.manage, which decide about owners
--
-- Tenants (lease_resident), restricted members, guests, service providers and owners keep their rows. Emergency
-- information is a right of its own the server works out from the role (emergency.view in homeAccessPolicy.js): it has no
-- row here, because sensitive.view would also open what is marked "sensitive".
--
-- Role rows somebody already set, refusals included, and every change made for one person stay as they are. Ages, end
-- dates, visibility and the source-mail rule still apply on top. Invitations keep the terms they were sent with, so open
-- ones for a member, a manager or an admin end here (last statement) and are sent again.
SET LOCAL lock_timeout = '5s';

INSERT INTO public."HomeRolePermission" (role_base, permission, allowed) VALUES
  ('member', 'members.view', true), ('member', 'docs.view', true), ('member', 'calendar.view', true),

  ('manager', 'members.view', true), ('manager', 'docs.view', true), ('manager', 'calendar.view', true),
  ('manager', 'calendar.edit', true), ('manager', 'calendar.manage', true), ('manager', 'maintenance.view', true),
  ('manager', 'maintenance.edit', true), ('manager', 'maintenance.manage', true),
  ('manager', 'finance.view', true), ('manager', 'finance.manage', true),

  ('admin', 'home.edit', true), ('admin', 'members.view', true), ('admin', 'members.manage', true),
  ('admin', 'access.view_wifi', true), ('admin', 'access.view_codes', true), ('admin', 'access.manage', true),
  ('admin', 'docs.view', true), ('admin', 'docs.upload', true), ('admin', 'docs.manage', true),
  ('admin', 'calendar.view', true), ('admin', 'calendar.edit', true), ('admin', 'calendar.manage', true),
  ('admin', 'tasks.manage', true), ('admin', 'maintenance.view', true), ('admin', 'maintenance.edit', true),
  ('admin', 'maintenance.manage', true), ('admin', 'assets.view', true), ('admin', 'assets.manage', true),
  ('admin', 'devices.view', true), ('admin', 'devices.manage', true), ('admin', 'vendors.view', true),
  ('admin', 'vendors.manage', true), ('admin', 'packages.view', true), ('admin', 'packages.edit', true),
  ('admin', 'packages.manage', true), ('admin', 'mailbox.view', true), ('admin', 'mailbox.manage', true),
  ('admin', 'finance.view', true), ('admin', 'finance.manage', true), ('admin', 'sensitive.view', true),
  ('admin', 'security.manage', true)
ON CONFLICT (role_base, permission) DO NOTHING;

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
      AND (v_role NOT IN ('admin', 'manager', 'member') OR p = ANY(ARRAY['home.view', 'tasks.view', 'tasks.edit',
        'ownership.view', 'dispute.view', 'quorum.vote', 'quorum.propose'])) ORDER BY p);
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
-- visit, and an owner doesn't live with the tenant of their home, nor with anybody at a home that is rented out. Groups
-- that exist keep their people. Same signature, answer and grants.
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

-- The occupancy's own summary of what an admin or a manager may do, as mutate_home_member writes it: the phones read it to
-- say who can see a door code.
UPDATE public."HomeOccupancy" o SET
  can_manage_home = a.permissions ? 'home.edit',
  can_manage_access = a.permissions ?| ARRAY['access.manage', 'members.manage'],
  can_manage_finance = a.permissions ? 'finance.manage',
  can_manage_tasks = a.permissions ?| ARRAY['tasks.edit', 'tasks.manage'],
  can_view_sensitive = a.permissions ? 'sensitive.view'
FROM (SELECT id, public.home_effective_access(home_id, user_id)->'permissions' AS permissions FROM public."HomeOccupancy"
  WHERE is_active AND verification_status = 'verified' AND coalesce(role_base, public.home_invite_role(role)) IN ('admin', 'manager')) a
WHERE o.id = a.id AND jsonb_array_length(a.permissions) > 0;

-- An open invitation keeps the rights its role had when it was sent, and answers INVITE_POLICY_CHANGED once the role
-- holds something else. Left waiting it could be neither accepted nor sent again, and would keep a new one from being
-- sent for up to seven days. It ends now instead, so the household can invite the person again at once.
UPDATE public."HomeInvite" i SET expires_at = now()
WHERE i.status = 'pending' AND (i.expires_at IS NULL OR i.expires_at > now()) AND i.admission_policy IS NOT NULL
  AND i.admission_policy->>'role_base' IN ('member', 'manager', 'admin')
  AND i.admission_policy IS DISTINCT FROM public.home_invite_policy(
    coalesce(i.proposed_role_base::text, i.proposed_role),
    CASE WHEN i.proposed_preset_key LIKE 'access_request:%' THEN NULL ELSE i.proposed_preset_key END);

REVOKE ALL ON FUNCTION public.home_effective_access(uuid, uuid), public.group_chat_people(uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_effective_access(uuid, uuid), public.group_chat_people(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
