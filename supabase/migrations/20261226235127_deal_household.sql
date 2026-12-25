-- Backwards compatible: yes. One wider check list, two small indexes and a switch that is off. No table, no column, no row changes; the deployed
-- backend writes none of the new kind. Apply after 20261226233512_deal_private_goals.sql and before the backend that uses it.
-- Rules: docs/product/deal-agent/11-household-search-contract.md.
--
--   AgentRule.kind 'deal_home'   a search somebody shared with the people they live with (role 'shares', the owner's own row), and each person at home
--                                who joined it (role 'joined', theirs). It does nothing by itself and holds no terms: what may be seen of the search
--                                is read from it each time. Without a row of the owner's, a search is theirs alone and nothing at home knows of it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Adds a value to what is allowed now, whatever that is: another step may have widened the same list meanwhile.
DO $$
DECLARE allowed text[];
BEGIN
 SELECT array_agg(DISTINCT m[1]) INTO allowed FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  WHERE c.conname = 'AgentRule_kind_check' AND c.conrelid = 'public."AgentRule"'::regclass;
 IF allowed IS NULL THEN RAISE EXCEPTION 'deal_household: AgentRule has no AgentRule_kind_check to widen'; END IF;
 IF NOT 'deal_home' = ANY (allowed) THEN
  ALTER TABLE public."AgentRule" DROP CONSTRAINT "AgentRule_kind_check";
  EXECUTE format('ALTER TABLE public."AgentRule" ADD CONSTRAINT "AgentRule_kind_check" CHECK (kind IN (%s)) NOT VALID',
   (SELECT string_agg(quote_literal(v), ', ') FROM unnest(allowed || 'deal_home'::text) v));
 END IF;
END $$;
-- Always about one home and one search; and who joined says which sharing they joined, so that a later one is another.
ALTER TABLE public."AgentRule" ADD CONSTRAINT agent_rule_deal_home CHECK (
  kind <> 'deal_home' OR (home_id IS NOT NULL AND coalesce(config->>'deal_id', '') <> ''
   AND (coalesce(config->>'role', '') = 'shares' OR (coalesce(config->>'role', '') = 'joined' AND coalesce(config->>'share_id', '') <> '')))) NOT VALID;

-- One for each person and search; and everything a home has.
CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_deal_home_idx ON public."AgentRule" (user_id, (config->>'deal_id')) WHERE kind = 'deal_home';
CREATE INDEX IF NOT EXISTS agent_rule_deal_home_at_idx ON public."AgentRule" (home_id) WHERE kind = 'deal_home';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_household', false, false, ARRAY[]::uuid[], 'A search for an item can be shared with the people one lives with. Needs deal_items and deal_agent.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal_home;
COMMIT;
