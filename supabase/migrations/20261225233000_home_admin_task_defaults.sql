-- Backwards compatible: yes. A partner or co-admin invited as admin gets the
-- same basic Task permissions a member and a manager already have: they could
-- open the Home but not its Tasks. No task-management, document, access,
-- finance, member-management or sensitive-data permission is added.
-- Preserve explicit role denies and every per-person override. Existing
-- admission, age, expiry, visibility and source-Mail checks still apply.
-- Pending invitation policy snapshots are not rewritten: affected invitations
-- must be reissued through the existing INVITE_POLICY_CHANGED flow.
SET LOCAL lock_timeout = '5s';

INSERT INTO public."HomeRolePermission" (role_base, permission, allowed)
VALUES ('admin', 'tasks.view', true),
       ('admin', 'tasks.edit', true)
ON CONFLICT (role_base, permission) DO NOTHING;
