-- Backwards compatible: yes. Adds eight rows to "BusinessRolePermission" for the two permissions the previous
-- migration added; no existing row, table or function changes. Deployed backends never ask for these permissions.
--
-- Wave C (business services), what each role holds before an owner changes it for one person:
-- admin and editor hold both, staff and viewers neither. Owners hold every permission in code (ALL_PERMS).
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."BusinessRolePermission" (role_base, permission, allowed)
VALUES
  ('admin',  'quotes.manage',   true),
  ('admin',  'bookings.manage', true),
  ('editor', 'quotes.manage',   true),
  ('editor', 'bookings.manage', true),
  ('staff',  'quotes.manage',   false),
  ('staff',  'bookings.manage', false),
  ('viewer', 'quotes.manage',   false),
  ('viewer', 'bookings.manage', false)
ON CONFLICT DO NOTHING;

COMMIT;
