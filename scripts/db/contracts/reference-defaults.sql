-- Required static rows and safe defaults for a newly installed baseline.
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL ROLE service_role;
DO $$ BEGIN
  IF (SELECT count(*) FROM public."HomeRolePermission") <> 79
    OR (SELECT count(*) FROM public."PostCategoryTTL") <> 20
    OR (SELECT count(*) FROM public."AddressCalendarRule") <> 111
    OR (SELECT count(*) FROM public."CountyRadonZone") <> 3143
    OR (SELECT count(*) FROM public."HudFmr") <> 3223 THEN
    RAISE EXCEPTION 'Required static references were not installed';
  END IF;
  IF NOT EXISTS (SELECT FROM public."HomeRolePermission"
    WHERE role_base = 'owner' AND permission = 'ownership.manage' AND allowed) THEN
    RAISE EXCEPTION 'Existing owner permission was lost';
  END IF;
  IF EXISTS (SELECT FROM public."HomeRolePermission"
    WHERE role_base = 'admin' AND permission = 'ownership.manage' AND allowed) THEN
    RAISE EXCEPTION 'Baseline introduced new permission grants';
  END IF;
  -- Household roles (20261227234000): an admin has everything except deciding about owners, and nobody gets the home's
  -- sensitive records with living there.
  IF (SELECT array_agg(p::text ORDER BY p::text) FROM unnest(enum_range(NULL::public.home_permission)) p
      WHERE NOT EXISTS (SELECT FROM public."HomeRolePermission" r WHERE r.role_base = 'admin' AND r.permission = p AND r.allowed))
      IS DISTINCT FROM ARRAY['dispute.manage','ownership.manage','ownership.transfer','verification.manage']
    OR EXISTS (SELECT FROM public."HomeRolePermission" WHERE permission = 'sensitive.view' AND role_base NOT IN ('admin', 'owner')) THEN
    RAISE EXCEPTION 'Household role defaults differ from what was agreed';
  END IF;
  -- Exactly the reviewed business role defaults: 148 rows, 82 grants. 116 rows and 64 grants come from
  -- 20261020210000_business_role_defaults.sql; 20261113061000_plans_business.sql adds plans.post and plans.manage
  -- (granted to admin and editor, refused to staff and viewer); 20261207100100_wave_b_pulse_replies_and_moments.sql
  -- adds pulse.reply, moments.post (admin and editor) and inbox.reply (admin, editor, staff);
  -- 20261209100100_wave_c_business_role_defaults.sql adds quotes.manage and bookings.manage (admin and editor);
  -- 20261219022800_wave_d_catalog_commerce_schema.sql adds orders.manage (admin, editor and staff).
  IF (SELECT md5(string_agg(role_base || ':' || permission || '=' || allowed, ',' ORDER BY role_base, permission))
    FROM public."BusinessRolePermission") IS DISTINCT FROM '9b51738a1e30f5f7b947d23b620f4e87' THEN
    RAISE EXCEPTION 'Business role defaults differ from the reviewed matrix';
  END IF;
  IF NOT EXISTS (SELECT FROM public."PostCategoryTTL" WHERE post_type = 'personal_update' AND ttl_days = 7) THEN
    RAISE EXCEPTION 'Post expiry reference changed';
  END IF;
  IF NOT EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = 'audience_profile'
    AND enabled_globally = false AND enabled_for_internal_team = false
    AND cardinality(beta_user_ids) = 0) THEN
    RAISE EXCEPTION 'A fresh install must require explicit Beacon activation';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: required references, preserved permissions and disabled fresh Beacon flag' AS result;
