-- Backwards compatible: yes. Adds one switch, off, that deployed apps and servers never ask about. No table, column,
-- function, index or policy changes, and no existing row changes.
--
-- "Your week" (docs/product/autopilot-v2/12-your-week-contract.md): on Sunday evening a few jobs for the house that one tap
-- adds, and the question whether someone at home can take the bins. Off for everyone until the founder turns it on, first for
-- their own account. The privacy page has to name it before it goes past chosen accounts.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('your_week', false, false, ARRAY[]::uuid[],
  'Your week: on Sunday evening a few jobs for the house, and asking someone at home to take the bins. The apps show it only with taken_care_of on too. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
