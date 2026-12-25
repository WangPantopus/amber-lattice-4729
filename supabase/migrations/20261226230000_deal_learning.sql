-- Backwards compatible: yes. Two wider check lists and a switch that is off. No table, no column, no row changes, and every value allowed
-- before is still allowed; the deployed backend writes none of the new ones. Apply after 20261226213000_item_automatic_yes.sql and before
-- the backend that uses it. Rules: docs/product/deal-agent/10-learning-contract.md.
--
--   AgentMemoryItem.kind 'preference'   something a person let Pantopus remember from what they chose themself ("You prefer delivery for large
--                                       items"), typed in `structured`. Saved only by their own tap, kept until they delete it.
--   AgentRule.kind 'deal_repeat'        "Repeat this": the clock, the end and the caps of a search or an instruction that comes again. It does
--                                       nothing itself but start the next one, as it was read.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Adds a value to what is allowed now, whatever that is: another step may have widened the same list meanwhile.
DO $$
DECLARE wanted record; allowed text[];
BEGIN
 FOR wanted IN SELECT * FROM (VALUES ('AgentMemoryItem', 'AgentMemoryItem_kind_check', 'preference'), ('AgentRule', 'AgentRule_kind_check', 'deal_repeat')) v(tab, con, val) LOOP
  SELECT array_agg(DISTINCT m[1]) INTO allowed FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
   WHERE c.conname = wanted.con AND c.conrelid = format('public.%I', wanted.tab)::regclass;
  IF allowed IS NULL THEN RAISE EXCEPTION 'deal_learning: % has no % to widen', wanted.tab, wanted.con; END IF;
  IF NOT wanted.val = ANY (allowed) THEN
   EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', wanted.tab, wanted.con);
   EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (kind IN (%s)) NOT VALID', wanted.tab, wanted.con,
    (SELECT string_agg(quote_literal(v), ', ') FROM unnest(allowed || wanted.val) v));
  END IF;
 END LOOP;
END $$;
-- One that repeats always ends, and always says for whom it works, as a deal does.
ALTER TABLE public."AgentRule" ADD CONSTRAINT agent_rule_deal_repeat CHECK (
  kind <> 'deal_repeat' OR (ends_at IS NOT NULL AND coalesce(config->>'role', '') IN ('poster', 'helper', 'buyer'))) NOT VALID;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_learning', false, false, ARRAY[]::uuid[], 'Preferences a person let Pantopus remember, repeating searches and the weekend plan. Needs deal_agent.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."AgentMemoryItem" VALIDATE CONSTRAINT "AgentMemoryItem_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal_repeat;
COMMIT;
