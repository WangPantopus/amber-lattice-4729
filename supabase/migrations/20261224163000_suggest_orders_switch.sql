-- Backwards compatible: yes. Adds one switch, off, that deployed apps and servers never ask about. No table, column,
-- function, index or policy changes, and no existing row changes.
--
-- One order to look at (docs/product/autopilot-v2/14-ordering-contract.md, sections 4 and 5): a thing a shop nearby sells for
-- pickup right now, priced, with a link that opens the shop's own checkout filled in. Nothing is ordered before the person
-- pays, or sends it, there. Needs finding_things on too. Off for everyone until the founder turns it on.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('suggest_orders', false, false, ARRAY[]::uuid[],
  'One order to look at: something a shop nearby sells for pickup right now, priced, with a filled-in checkout. Nothing is ordered before the person does it there. Needs finding_things on too. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
