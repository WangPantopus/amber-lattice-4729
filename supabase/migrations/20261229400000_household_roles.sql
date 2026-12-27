BEGIN;

-- Backwards compatible: yes. What each role in a home may do, agreed on December 25, 2026.
--
--   member    also who lives there, the household's documents and the calendar; the documents not for whoever was
--             invited as "Tenant / Roommate", until somebody says which it is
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
--
-- A release after the server that limits these rights: a release runs the database steps before it starts the new server,
-- and the server before it opened the older list of private files and the home's bookings with docs.view and
-- calendar.view. That server is in production since version 3.0.0 (December 26, 2026); the rules it needs are in
-- 20261229200200_household_role_rules.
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

-- Somebody invited as "Tenant / Roommate" (the website's choice until December 26, 2026) is stored as a member, and only
-- the household knows which of the two they are. A tenant doesn't live with the owner, so the documents stay closed for
-- them until somebody who may manage members has said it: a refusal of docs.view that nobody's name is on. "Roommate"
-- gives them the member's role again, "Tenant" the lease_resident's; either way the refusal goes (mutate_home_member).
-- Who was invited as "Member" is a member. A right somebody already gave or took by hand stays as it is.

-- Whether an invitation with that choice, accepted by this person, is among a home's.
CREATE OR REPLACE FUNCTION public.home_accepted_as_tenant_or_roommate(p_home_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM public."HomeInvite" i WHERE i.home_id = p_home_id AND i.status = 'accepted'
    AND i.proposed_preset_key = 'tenant' AND (i.accepted_by_user_id = p_user_id OR (i.accepted_by_user_id IS NULL
      AND (i.invitee_user_id = p_user_id
        OR lower(i.invitee_email) = (SELECT lower(u.email) FROM public."User" u WHERE u.id = p_user_id)))));
$$;

-- Whether the invitation that let them in left it open, and nobody has chosen a role for them since.
CREATE OR REPLACE FUNCTION public.home_invited_as_tenant_or_roommate(p_home_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT FROM public."HomeOccupancy" o
    JOIN LATERAL (SELECT i.proposed_preset_key AS preset, i.accepted_at, coalesce(i.accepted_at, i.created_at) AS at
      FROM public."HomeInvite" i WHERE i.home_id = o.home_id AND i.status = 'accepted'
        AND (i.accepted_by_user_id = o.user_id OR (i.accepted_by_user_id IS NULL AND (i.invitee_user_id = o.user_id
          OR lower(i.invitee_email) = (SELECT lower(u.email) FROM public."User" u WHERE u.id = o.user_id))))
      ORDER BY coalesce(i.accepted_at, i.created_at) DESC, i.id DESC LIMIT 1) invited ON invited.preset = 'tenant'
    WHERE o.home_id = p_home_id AND o.user_id = p_user_id AND o.is_active
      AND coalesce(o.role_base, public.home_invite_role(o.role)) = 'member'
      -- They came back in another way than by that invitation.
      AND (invited.accepted_at IS NULL OR o.start_at IS NULL OR o.start_at <= invited.accepted_at + interval '1 hour')
      -- Somebody else has chosen since: on Members, or by answering their request.
      AND NOT EXISTS (SELECT FROM public."HomeAuditLog" a WHERE a.home_id = o.home_id AND a.action = 'member_role'
        AND a.target_type = 'HomeOccupancy' AND a.target_id = o.id AND a.actor_user_id <> o.user_id AND a.created_at >= invited.at)
      AND NOT EXISTS (SELECT FROM public."HomeResidencyClaim" c WHERE c.home_id = o.home_id AND c.user_id = o.user_id
        AND c.status = 'verified' AND c.reviewed_by <> o.user_id AND c.reviewed_at >= invited.at)
      AND NOT EXISTS (SELECT FROM public."Home" h WHERE h.id = o.home_id AND h.owner_id = o.user_id)
      AND NOT EXISTS (SELECT FROM public."HomeOwner" w WHERE w.home_id = o.home_id AND w.subject_type = 'user'
        AND w.subject_id = o.user_id AND w.owner_status = 'verified'));
$$;

-- For Members: whom to ask about. Whoever's documents somebody opened or closed by hand isn't among them.
CREATE OR REPLACE FUNCTION public.home_tenants_or_roommates(p_home_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(o.user_id ORDER BY o.user_id), '{}'::uuid[]) FROM public."HomeOccupancy" o
  JOIN public."HomePermissionOverride" p ON p.home_id = o.home_id AND p.user_id = o.user_id
    AND p.permission = 'docs.view' AND NOT p.allowed AND p.created_by IS NULL
  WHERE o.home_id = p_home_id AND public.home_invited_as_tenant_or_roommate(o.home_id, o.user_id);
$$;

INSERT INTO public."HomePermissionOverride" (home_id, user_id, permission, allowed)
SELECT o.home_id, o.user_id, 'docs.view', false FROM public."HomeOccupancy" o
WHERE o.is_active AND public.home_invited_as_tenant_or_roommate(o.home_id, o.user_id)
ON CONFLICT (home_id, user_id, permission) DO NOTHING;

-- An invitation from before, sent again, still carries the old choice: the same for whoever comes in by it.
CREATE OR REPLACE FUNCTION public.close_documents_until_tenant_or_roommate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public."HomePermissionOverride" (home_id, user_id, permission, allowed)
  SELECT o.home_id, o.user_id, 'docs.view', false FROM public."HomeOccupancy" o
  -- The same moment: this acceptance let them in, and they weren't there already.
  WHERE o.home_id = NEW.home_id AND o.user_id = NEW.accepted_by_user_id AND o.verified_at = NEW.accepted_at
    AND public.home_invited_as_tenant_or_roommate(o.home_id, o.user_id)
  ON CONFLICT (home_id, user_id, permission) DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS close_documents_until_tenant_or_roommate ON public."HomeInvite";
CREATE TRIGGER close_documents_until_tenant_or_roommate AFTER UPDATE OF status ON public."HomeInvite" FOR EACH ROW
WHEN (NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.proposed_preset_key = 'tenant')
EXECUTE FUNCTION public.close_documents_until_tenant_or_roommate();

-- A lease, a proof or an ownership claim can give another role, too. A refusal binds an owner as well, so it goes with
-- the member's role. Not with "member": a person can bring that about alone, by a postcard.
CREATE OR REPLACE FUNCTION public.open_documents_with_new_role() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM public."HomePermissionOverride" WHERE home_id = NEW.home_id AND user_id = NEW.user_id
    AND permission = 'docs.view' AND NOT allowed AND created_by IS NULL
    AND public.home_accepted_as_tenant_or_roommate(NEW.home_id, NEW.user_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS open_documents_with_new_role ON public."HomeOccupancy";
CREATE TRIGGER open_documents_with_new_role AFTER UPDATE OF role_base ON public."HomeOccupancy" FOR EACH ROW
WHEN (OLD.role_base IS DISTINCT FROM NEW.role_base AND NEW.role_base IN ('owner', 'admin', 'manager', 'lease_resident'))
EXECUTE FUNCTION public.open_documents_with_new_role();

-- As in 20261225235000, with one statement more: a chosen role answers the question.
CREATE OR REPLACE FUNCTION public.mutate_home_member(p_home_id uuid, p_actor_id uuid, p_target_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $$
DECLARE
  v_home public."Home"%ROWTYPE; v_target public."HomeOccupancy"%ROWTYPE;
  v_actor jsonb; v_actor_role public.home_role_base; v_target_role public.home_role_base;
  v_new_role public.home_role_base; v_preset public."HomeRolePreset"%ROWTYPE;
  v_permission public.home_permission; v_allowed boolean; v_self boolean;
  v_target_owner boolean; v_before text[]; v_after text[]; v_actor_perms text[];
  v_access jsonb; v_now timestamptz := clock_timestamp(); v_grant public.home_permission;
  v_notify uuid[] := '{}'::uuid[];
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_target_id IS NULL
    OR p_action NOT IN ('role','override','remove') OR p_action IS NULL
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok',false,'code','INVALID_AUTHORITY_REQUEST','status',400);
  END IF;
  SELECT * INTO v_home FROM public."Home" WHERE id=p_home_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
  LOCK TABLE public."HomeRolePermission", public."HomeRolePreset" IN SHARE MODE;
  PERFORM id FROM public."HomeOccupancy" WHERE home_id=p_home_id ORDER BY id FOR UPDATE;
  PERFORM id FROM public."HomeOwner" WHERE home_id=p_home_id ORDER BY id FOR UPDATE;
  PERFORM user_id FROM public."HomePermissionOverride" WHERE home_id=p_home_id ORDER BY user_id,permission FOR UPDATE;
  -- now() remains the transaction start across lock waits. Authority must still
  -- be current when this mutation is admitted, including an expiring actor.
  v_now := clock_timestamp();
  v_self := p_actor_id=p_target_id;
  IF NOT (p_action='remove' AND v_self) AND (
    v_home.home_status IN ('archived','merged')
    OR v_home.security_state IN ('frozen','frozen_silent','disputed') OR EXISTS (
      SELECT FROM public."HomeOccupancy" o WHERE o.home_id=p_home_id AND o.user_id=p_actor_id
        AND (o.start_at>v_now OR o.end_at<=v_now OR o.access_start_at>v_now OR o.access_end_at<=v_now))) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERS_MANAGE_REQUIRED','status',403);
  END IF;
  v_actor := public.home_effective_access(p_home_id,p_actor_id);
  -- A revoked ownership proof cannot leave implicit owner powers behind via a
  -- stale pointer/role. Historical revoked rows may coexist with a current
  -- verified owner; a former owner with independently granted admin rights also
  -- keeps those bounded rights rather than inheriting implicit ownership.
  IF NOT (p_action='remove' AND v_self) AND v_actor->>'is_owner'='true'
    AND EXISTS (SELECT FROM public."HomeOwner" o WHERE o.home_id=p_home_id AND o.subject_type='user'
      AND o.subject_id=p_actor_id AND o.owner_status IN ('revoked','disputed'))
    AND NOT EXISTS (SELECT FROM public."HomeOwner" o WHERE o.home_id=p_home_id AND o.subject_type='user'
      AND o.subject_id=p_actor_id AND o.owner_status='verified') THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERS_MANAGE_REQUIRED','status',403);
  END IF;
  v_actor_role := (v_actor->>'effective_role_base')::public.home_role_base;
  SELECT ARRAY(SELECT jsonb_array_elements_text(v_actor->'permissions')) INTO v_actor_perms;
  IF NOT (p_action='remove' AND v_self) AND NOT ('members.manage'=ANY(v_actor_perms)) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERS_MANAGE_REQUIRED','status',403);
  END IF;
  SELECT * INTO v_target FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_target_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','MEMBER_NOT_FOUND','status',404); END IF;
  v_target_role := v_target.role_base;
  IF v_target_role IS NULL THEN
    v_target_role := CASE v_target.role
      WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin' WHEN 'manager' THEN 'manager'
      WHEN 'property_manager' THEN 'manager' WHEN 'tenant' THEN 'lease_resident'
      WHEN 'renter' THEN 'lease_resident' WHEN 'lease_resident' THEN 'lease_resident'
      WHEN 'member' THEN 'member' WHEN 'family' THEN 'member' WHEN 'roommate' THEN 'member'
      WHEN 'restricted_member' THEN 'restricted_member' WHEN 'caregiver' THEN 'restricted_member'
      WHEN 'guest' THEN 'guest' WHEN 'service_provider' THEN 'service_provider' ELSE NULL END::public.home_role_base;
  END IF;
  IF v_target_role IS NULL AND NOT (p_action='remove' AND v_self) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBER_ROLE_UNKNOWN','status',409);
  END IF;
  v_target_owner := coalesce(v_home.owner_id=p_target_id,false) OR v_target_role='owner'
    OR EXISTS (SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
      AND subject_id=p_target_id AND owner_status='verified');
  IF NOT v_self AND (v_actor_role IS DISTINCT FROM 'owner')
    AND (v_target_owner OR public.home_role_rank(v_target_role)
      >=public.home_member_rank_ceiling(p_home_id,p_actor_id,v_actor_role,v_target.verification_source)) THEN
    RETURN jsonb_build_object('ok',false,'code','TARGET_RANK_FORBIDDEN','status',403);
  END IF;

  IF p_action='remove' THEN
    RETURN public.apply_home_member_removal(p_home_id,p_actor_id,p_target_id);
  ELSIF p_action='override' THEN
    IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>2
      OR NOT (p_payload ? 'permission' AND p_payload ? 'allowed')
      OR jsonb_typeof(p_payload->'allowed')<>'boolean' THEN
      RETURN jsonb_build_object('ok',false,'code','INVALID_AUTHORITY_REQUEST','status',400);
    END IF;
    BEGIN v_permission:=(p_payload->>'permission')::public.home_permission;
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('ok',false,'code','INVALID_PERMISSION','status',400);
    END;
    v_allowed := (p_payload->>'allowed')::boolean;
    IF v_permission IS NULL THEN RETURN jsonb_build_object('ok',false,'code','INVALID_PERMISSION','status',400); END IF;
    IF v_allowed AND (v_self OR NOT (v_permission::text=ANY(v_actor_perms))
      OR NOT public.home_authority_age_allows(v_target.age_band,v_permission)) THEN
      RETURN jsonb_build_object('ok',false,'code','PERMISSION_DELEGATION_FORBIDDEN','status',403);
    END IF;
    INSERT INTO public."HomePermissionOverride"(home_id,user_id,permission,allowed,created_by)
      VALUES(p_home_id,p_target_id,v_permission,v_allowed,p_actor_id)
      ON CONFLICT(home_id,user_id,permission) DO UPDATE SET allowed=EXCLUDED.allowed,created_by=p_actor_id,updated_at=v_now;
  ELSE
    IF EXISTS (SELECT FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('role_base','preset_key','start_at','end_at'))
      OR ((p_payload->>'role_base') IS NULL)=((p_payload->>'preset_key') IS NULL) THEN
      RETURN jsonb_build_object('ok',false,'code','INVALID_AUTHORITY_REQUEST','status',400);
    END IF;
    -- A role change cannot renew expired access or erase the existing schedule.
    IF (p_payload ? 'start_at' AND (p_payload->>'start_at')::timestamptz IS DISTINCT FROM v_target.start_at)
      OR (p_payload ? 'end_at' AND (p_payload->>'end_at')::timestamptz IS DISTINCT FROM v_target.end_at) THEN
      RETURN jsonb_build_object('ok',false,'code','ACCESS_WINDOW_CHANGE_FORBIDDEN','status',403);
    END IF;
    IF p_payload->>'preset_key' IS NOT NULL THEN
      SELECT * INTO v_preset FROM public."HomeRolePreset" WHERE key=p_payload->>'preset_key';
      IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','UNKNOWN_PRESET','status',400); END IF;
      v_new_role:=v_preset.role_base;
    ELSE
      BEGIN v_new_role:=(p_payload->>'role_base')::public.home_role_base;
      EXCEPTION WHEN invalid_text_representation THEN
        RETURN jsonb_build_object('ok',false,'code','INVALID_ROLE','status',400);
      END;
    END IF;
    IF v_self OR v_target_owner OR v_new_role='owner' THEN
      RETURN jsonb_build_object('ok',false,'code','OWNERSHIP_OR_SELF_ROLE_CHANGE_FORBIDDEN','status',403);
    END IF;
    IF (v_actor_role<>'owner' AND public.home_role_rank(v_new_role)
      >=public.home_member_rank_ceiling(p_home_id,p_actor_id,v_actor_role,v_target.verification_source))
      OR (v_target.age_band='child' AND public.home_role_rank(v_new_role)>20)
      OR (v_target.age_band='teen' AND public.home_role_rank(v_new_role)>30) THEN
      RETURN jsonb_build_object('ok',false,'code','PROPOSED_ROLE_FORBIDDEN','status',403);
    END IF;
    v_before:=public.home_member_policy_permissions(p_home_id,p_target_id,v_target_role,v_target.age_band);
    v_after:=public.home_member_policy_permissions(p_home_id,p_target_id,v_new_role,v_target.age_band,v_preset.key);
    IF EXISTS (SELECT FROM unnest(v_after) permission
      WHERE NOT (permission=ANY(v_before)) AND NOT (permission=ANY(v_actor_perms)))
      OR EXISTS (SELECT FROM unnest(v_preset.grant_perms) permission
        WHERE NOT (permission::text=ANY(v_actor_perms)) OR NOT public.home_authority_age_allows(v_target.age_band,permission)) THEN
      RETURN jsonb_build_object('ok',false,'code','PERMISSION_DELEGATION_FORBIDDEN','status',403);
    END IF;
    UPDATE public."HomeOccupancy" SET role_base=v_new_role,role=v_new_role::text,updated_at=v_now WHERE id=v_target.id;
    -- Adding a home writes that person a grant for every permission, in their own name (claim_home_private_setup). The
    -- role somebody now gives them is what they have: those go. Extras another person gave them, and every deny, stay.
    DELETE FROM public."HomePermissionOverride" WHERE home_id=p_home_id AND user_id=p_target_id AND allowed
      AND created_by=p_target_id;
    -- Whoever may choose a role has said which it is, also with "member" again: the documents this step closed for
    -- somebody invited as "Tenant / Roommate" go by the role from here on.
    DELETE FROM public."HomePermissionOverride" WHERE home_id=p_home_id AND user_id=p_target_id AND NOT allowed
      AND permission='docs.view' AND created_by IS NULL AND public.home_accepted_as_tenant_or_roommate(p_home_id,p_target_id);
    -- Presets add their exact changes. Existing explicit denies are never erased.
    FOREACH v_grant IN ARRAY coalesce(v_preset.grant_perms,'{}'::public.home_permission[]) LOOP
      INSERT INTO public."HomePermissionOverride"(home_id,user_id,permission,allowed,created_by)
        VALUES(p_home_id,p_target_id,v_grant,true,p_actor_id)
        ON CONFLICT(home_id,user_id,permission) DO NOTHING;
    END LOOP;
    FOREACH v_grant IN ARRAY coalesce(v_preset.deny_perms,'{}'::public.home_permission[]) LOOP
      INSERT INTO public."HomePermissionOverride"(home_id,user_id,permission,allowed,created_by)
        VALUES(p_home_id,p_target_id,v_grant,false,p_actor_id)
        ON CONFLICT(home_id,user_id,permission) DO UPDATE SET allowed=false,created_by=p_actor_id,updated_at=v_now;
    END LOOP;
  END IF;
  IF p_action<>'remove' THEN
    v_access:=public.home_effective_access(p_home_id,p_target_id);
    UPDATE public."HomeOccupancy" SET
      can_manage_home=(v_access->'permissions') ? 'home.edit',
      can_manage_access=(v_access->'permissions') ?| ARRAY['access.manage','members.manage'],
      can_manage_finance=(v_access->'permissions') ? 'finance.manage',
      can_manage_tasks=(v_access->'permissions') ?| ARRAY['tasks.edit','tasks.manage'],
      can_view_sensitive=(v_access->'permissions') ? 'sensitive.view' WHERE id=v_target.id;
  END IF;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,p_actor_id,'member_'||p_action,'HomeOccupancy',v_target.id,
      jsonb_build_object('user_id',p_target_id,'role_base',v_new_role,'preset_key',v_preset.key,'permission',v_permission,'allowed',v_allowed));
  RETURN jsonb_build_object('ok',true,'code','MEMBER_UPDATED','role_base',v_new_role,
    'preset_key',v_preset.key,'permission',v_permission,'allowed',v_allowed,
    'notify_user_ids',v_notify,'reconciled_stale_occupancy',p_action='remove' AND v_self AND NOT v_target.is_active);
END;
$$;

REVOKE ALL ON FUNCTION public.home_accepted_as_tenant_or_roommate(uuid, uuid),
  public.home_invited_as_tenant_or_roommate(uuid, uuid), public.home_tenants_or_roommates(uuid),
  public.close_documents_until_tenant_or_roommate(), public.open_documents_with_new_role(),
  public.mutate_home_member(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_accepted_as_tenant_or_roommate(uuid, uuid),
  public.home_invited_as_tenant_or_roommate(uuid, uuid), public.home_tenants_or_roommates(uuid),
  public.mutate_home_member(uuid, uuid, uuid, text, jsonb) TO service_role;

-- An open invitation keeps the rights its role had when it was sent, and answers INVITE_POLICY_CHANGED once the role
-- holds something else. Left waiting it could be neither accepted nor sent again, and would keep a new one from being
-- sent for up to seven days. It ends now instead, so the household can invite the person again at once.
UPDATE public."HomeInvite" i SET expires_at = now()
WHERE i.status = 'pending' AND (i.expires_at IS NULL OR i.expires_at > now()) AND i.admission_policy IS NOT NULL
  AND i.admission_policy->>'role_base' IN ('member', 'manager', 'admin')
  AND i.admission_policy IS DISTINCT FROM public.home_invite_policy(
    coalesce(i.proposed_role_base::text, i.proposed_role),
    CASE WHEN i.proposed_preset_key LIKE 'access_request:%' THEN NULL ELSE i.proposed_preset_key END);

NOTIFY pgrst, 'reload schema';
COMMIT;
