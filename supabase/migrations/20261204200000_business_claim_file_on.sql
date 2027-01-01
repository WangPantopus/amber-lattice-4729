-- Backwards compatible: yes. Turns on the last switches still off from the past week's builds, for everyone; no
-- schema, permissions or API shapes change.
--
-- Founder direction, December 4: promote dev to production with everything built in the last week turned on,
-- nothing off. business_claim (find your business, the proof ladder, the claim banner and public trust lines) and
-- business_file (the business file and its notices) shipped off on December 2; pulse_reinvented is already on in
-- production and is upserted here only so no environment is left with it off. Upserts so an environment that never
-- seeded a row still gets it on.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_claim', true, false, ARRAY[]::uuid[],
   'Fast business onboarding: Find your business, Is this you?, the instant proof ladder, and licence, bond and insurance trust lines on public business pages. On for everyone (founder, December 4).'),
  ('business_file', true, false, ARRAY[]::uuid[],
   'The owner''s business file (confirm, fix or hide each public fact) and its licence, bond and insurance expiry alerts. On for everyone (founder, December 4).'),
  ('pulse_reinvented', true, false, ARRAY[]::uuid[],
   'Pulse, reinvented: the Studio camera, stamps, the 15-minute edit and the five signals. On for everyone (founder, December 4).')
ON CONFLICT (flag_name) DO UPDATE
SET enabled_globally = true,
    updated_at = now(),
    description = EXCLUDED.description;

COMMIT;
