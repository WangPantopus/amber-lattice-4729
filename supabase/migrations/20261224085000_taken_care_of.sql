-- Backwards compatible: yes. Adds an off switch that deployed apps never ask about, and one empty column that deployed
-- servers neither read nor write. No table, function, index or policy changes, and no existing row changes.
--
-- The first part of the simpler Today (docs/product/autopilot-v2/09-build-plan-first-part.md):
--   * the switch `taken_care_of`: one Ask bar on Today, one thing at a time in Needs you, and the page "Taken care of".
--     Off for everyone until the founder turns it on, first for their own account;
--   * UserNotificationPreferences.autopilot_paused_at: when the person tapped "Pause all" on that page. Empty: not paused.
--     GET and PUT /api/hub/preferences leave it out, so installed apps see the row they always did.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."UserNotificationPreferences"
  ADD COLUMN IF NOT EXISTS autopilot_paused_at timestamptz;
COMMENT ON COLUMN public."UserNotificationPreferences".autopilot_paused_at IS
  'When the person paused everything Pantopus does for them on its own ("Pause all" on Taken care of); null: not paused.';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('taken_care_of', false, false, ARRAY[]::uuid[],
  'The simpler Today: one Ask bar, one thing at a time in Needs you, and the page Taken care of with Pause all. Turning it off ends every pause. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
