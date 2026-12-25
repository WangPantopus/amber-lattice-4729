-- Backwards compatible: yes. One switch that is off; no table, column or existing row changes. The deployed backend doesn't read it.
-- Rules: docs/product/deal-agent/08-private-matches-contract.md, section 2.
SET LOCAL lock_timeout = '5s';
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_private', false, false, ARRAY[]::uuid[], 'Private matches beside public listings: one search, one inbox, the seller chooses who can see it. Needs deal_items and real_world_dispatch; changes nobody''s audience.')
ON CONFLICT (flag_name) DO NOTHING;
