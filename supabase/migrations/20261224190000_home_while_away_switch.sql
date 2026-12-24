-- Backwards compatible: yes. Adds one switch, off, that deployed apps and servers never ask about. No table, column, function, index or
-- policy changes, and no existing row changes.
--
-- Home while you're away (docs/product/autopilot-v2/16-home-while-away-contract.md): what falls at home in the days a person gave in
-- Mail, who has it, and what nobody has yet. Nobody but that person learns that they are away, and nothing is sent before a tap. Off
-- for everyone until the founder turns it on.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('home_while_away', false, false, ARRAY[]::uuid[],
    'Home while you''re away: what falls at home during someone''s travel dates, for that person alone, and the clock at home. Needs taken_care_of on too, and Mail. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
