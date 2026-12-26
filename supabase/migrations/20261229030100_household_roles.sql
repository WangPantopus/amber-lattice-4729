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
--
-- NOT INTO dev BEFORE THE SERVER OF claude/audit-fixes RUNS IN PRODUCTION, not only on staging, and only on the founder's
-- word. A release runs the database steps before it starts the new server. One promotion from dev with both would hand
-- the new rights to the old server for some minutes, and that one opens the older list of private files and the home's
-- bookings with docs.view and calendar.view. The rules the new server needs are in 20261229030000_household_role_rules.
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
