BEGIN;

-- Backwards compatible: yes. One time: clears grants that stayed after a person's role in a home was lowered.
--
-- Adding a home writes the person a grant for every permission, in their own name (claim_home_private_setup). Handing
-- the home over, removing an owner or changing a member's role left those standing until 20261225235000 and
-- routes/homeOwnership.js. This clears them for the people it had already happened to:
--   - their ownership was revoked, or an owner changed their role, after the grants were written;
--   - they haven't set the home up for themselves again since (HOME_CLAIMED; it doesn't renew the date of a grant that is
--     still there, so the grant's own date can't tell);
--   - they don't own the home now.
-- Extras another person gave them and every deny stay.
--
-- Each person and home gets one HomeAuditLog row, HOME_GRANTS_CLEARED, with the permissions. To put them back:
--   INSERT INTO public."HomePermissionOverride" (home_id, user_id, permission, allowed, created_by)
--   SELECT l.home_id, (l.metadata->>'user_id')::uuid, p::public.home_permission, true, (l.metadata->>'user_id')::uuid
--     FROM public."HomeAuditLog" l, jsonb_array_elements_text(l.metadata->'permissions') p
--    WHERE l.action = 'HOME_GRANTS_CLEARED' ON CONFLICT (home_id, user_id, permission) DO NOTHING;
-- and then the UPDATE of "HomeOccupancy" below for the same people.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE v_people integer; v_homes integer; v_grants integer;
BEGIN
  CREATE TEMP TABLE cleared_home_grants ON COMMIT DROP AS
  WITH lowered AS (
    SELECT o.home_id, o.user_id, greatest(
        (SELECT max(w.updated_at) FROM public."HomeOwner" w WHERE w.home_id = o.home_id AND w.subject_type = 'user'
          AND w.subject_id = o.user_id AND w.owner_status = 'revoked'),
        (SELECT max(l.created_at) FROM public."HomeAuditLog" l WHERE l.home_id = o.home_id AND l.action = 'member_role'
          AND l.metadata->>'user_id' = o.user_id::text)) AS at
      FROM public."HomeOccupancy" o JOIN public."Home" h ON h.id = o.home_id
     WHERE h.owner_id IS DISTINCT FROM o.user_id
       AND coalesce(o.role_base::text, o.role) IS DISTINCT FROM 'owner'
       AND NOT EXISTS (SELECT FROM public."HomeOwner" w WHERE w.home_id = o.home_id AND w.subject_type = 'user'
         AND w.subject_id = o.user_id AND w.owner_status = 'verified')
  ), gone AS (
    DELETE FROM public."HomePermissionOverride" g USING lowered e
     WHERE g.home_id = e.home_id AND g.user_id = e.user_id AND g.allowed AND g.created_by = g.user_id
       AND g.created_at <= e.at
       AND NOT EXISTS (SELECT FROM public."HomeAuditLog" l WHERE l.home_id = e.home_id AND l.action = 'HOME_CLAIMED'
         AND l.actor_user_id = e.user_id AND l.created_at > e.at)
    RETURNING g.home_id, g.user_id, g.permission
  )
  SELECT home_id, user_id, jsonb_agg(permission::text ORDER BY permission::text) AS permissions FROM gone GROUP BY 1, 2;

  INSERT INTO public."HomeAuditLog" (home_id, actor_user_id, action, target_type, target_id, metadata)
  SELECT c.home_id, NULL, 'HOME_GRANTS_CLEARED', 'HomeOccupancy', o.id,
      jsonb_build_object('user_id', c.user_id, 'permissions', c.permissions)
    FROM cleared_home_grants c JOIN public."HomeOccupancy" o ON o.home_id = c.home_id AND o.user_id = c.user_id;

  -- The occupancy's own summary of what they may do, as mutate_home_member writes it.
  UPDATE public."HomeOccupancy" o SET
    can_manage_home = a.permissions ? 'home.edit',
    can_manage_access = a.permissions ?| ARRAY['access.manage', 'members.manage'],
    can_manage_finance = a.permissions ? 'finance.manage',
    can_manage_tasks = a.permissions ?| ARRAY['tasks.edit', 'tasks.manage'],
    can_view_sensitive = a.permissions ? 'sensitive.view'
  FROM (SELECT c.home_id, c.user_id, public.home_effective_access(c.home_id, c.user_id)->'permissions' AS permissions
    FROM cleared_home_grants c) a
  WHERE o.home_id = a.home_id AND o.user_id = a.user_id;

  SELECT count(DISTINCT user_id), count(DISTINCT home_id), coalesce(sum(jsonb_array_length(permissions)), 0)
    INTO v_people, v_homes, v_grants FROM cleared_home_grants;
  RAISE NOTICE 'Grants left after a role was lowered: cleared % for % people in % homes', v_grants, v_people, v_homes;
END $$;

COMMIT;
