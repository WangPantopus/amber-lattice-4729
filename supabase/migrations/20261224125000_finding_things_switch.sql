-- Backwards compatible: yes. Adds one switch, off, that deployed apps and servers never ask about. No table, column,
-- function, index or policy changes, and no existing row changes.
--
-- "Finding things" (docs/product/autopilot-v2/11-finding-things-contract.md): one good idea on the first visit, on
-- Around you and on a quiet Today. Off for everyone until the founder turns it on, first for their own account.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('finding_things', false, false, ARRAY[]::uuid[],
  'Finding things: one good idea on the first visit, on Around you and on a quiet Today. The apps show it only with taken_care_of on too. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
