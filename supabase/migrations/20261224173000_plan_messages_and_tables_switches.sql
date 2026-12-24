-- Backwards compatible: yes. Adds two switches, both off, that deployed apps and servers never ask about. No table, column,
-- function, index or policy changes, and no existing row changes. (The index for requests to a business came with order help.)
--
-- Friends, plans and a table (docs/product/autopilot-v2/15-friends-and-plans-contract.md): telling the people in a plan's chat
-- with the exact words on the screen, a question on a friend's page after a change, and asking a café on Pantopus for a table.
-- Nothing is sent before a tap, and no money moves. A switch asks for the person, never for the café. Off for everyone until
-- the founder turns them on.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('plan_messages', false, false, ARRAY[]::uuid[],
    'Tell the group: what the forecast says for a plan, a message for its chat and who it reaches, and "Still coming?" on the page of a friend without an account. Needs taken_care_of on too. Off until the founder turns it on.'),
  ('table_requests', false, false, ARRAY[]::uuid[],
    'Asking a cafe or restaurant on Pantopus for a table. The cafe answers, and nothing is charged. Off stops only new requests. Needs taken_care_of on too. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
