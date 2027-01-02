-- Backwards compatible: yes. One switch that is off; no table, column, function, policy or existing row changes. Older servers don't read it.
-- The admin route changes only a switch that has its row (backend/routes/featureFlags.js).
SET LOCAL lock_timeout = '5s';
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('business_ask_actions', false, false, ARRAY[]::uuid[],
  'Inside a business, Pantopus suggests another time for one visit, and moves it only after a team member who may run bookings approves. Off: no button, and its routes answer 404.')
ON CONFLICT (flag_name) DO NOTHING;
