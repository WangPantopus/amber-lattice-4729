-- Backwards compatible: yes. Adds sixteen rows to "BusinessRolePermission" for the four permissions the previous
-- migration added; no existing row, table or function changes. Deployed backends never ask for these permissions.
--
-- Wave C (business services), what each role holds before an owner changes it for one person:
--   quotes.manage, bookings.manage, gigs.bid   admin and editor
--   gigs.work                                  admin, editor and staff
-- Owners hold every permission in code (ALL_PERMS), and a viewer holds none of these.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."BusinessRolePermission" (role_base, permission, allowed)
VALUES
  ('admin',  'quotes.manage',   true),
  ('admin',  'bookings.manage', true),
  ('admin',  'gigs.bid',        true),
  ('admin',  'gigs.work',       true),
  ('editor', 'quotes.manage',   true),
  ('editor', 'bookings.manage', true),
  ('editor', 'gigs.bid',        true),
  ('editor', 'gigs.work',       true),
  ('staff',  'quotes.manage',   false),
  ('staff',  'bookings.manage', false),
  ('staff',  'gigs.bid',        false),
  ('staff',  'gigs.work',       true),
  ('viewer', 'quotes.manage',   false),
  ('viewer', 'bookings.manage', false),
  ('viewer', 'gigs.bid',        false),
  ('viewer', 'gigs.work',       false)
ON CONFLICT DO NOTHING;

COMMIT;
