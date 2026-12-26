-- Backwards compatible: yes. One switch that is off; no table, column or existing row changes. The deployed backend doesn't read it.
-- Rules: docs/product/deal-agent/08-private-matches-contract.md, section 2. The founder's review of December 25, 2026: changing something that is up
-- between public and private comes later, in its own step.
SET LOCAL lock_timeout = '5s';
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_audience_change', false, false, ARRAY[]::uuid[], 'Changing something that is up between a public listing and a private match. Needs deal_private. Off: it is chosen before it goes up, and a change that was begun can still be finished.')
ON CONFLICT (flag_name) DO NOTHING;
