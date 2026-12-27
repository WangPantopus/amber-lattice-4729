-- Backwards compatible: yes. Empty columns, a trigger that only counts up on tasks that have the new list, two wider check
-- lists and two switches that are off. What a sale came to is the next step. The deployed backend reads and writes none of it and keeps working unchanged.
-- Apply before the backend that uses it. No new table. Rules: docs/product/deal-agent/02-pilot-contract.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. What a job must include ("Haul away all bags"): [{ "key", "by": "helper" | "poster" }], from the category's list
-- (backend/config/gigRequirements.js). NULL: a task from before, or from an app without the list. [] : the poster chose none.
ALTER TABLE public."Gig" ADD COLUMN IF NOT EXISTS requirements jsonb;
ALTER TABLE public."Gig" ADD CONSTRAINT gig_requirements_list
  CHECK (requirements IS NULL OR (jsonb_typeof(requirements) = 'array' AND jsonb_array_length(requirements) <= 6)) NOT VALID;
-- Goes up when what is asked changes (the trigger below), so a bid says which version it answered.
ALTER TABLE public."Gig" ADD COLUMN IF NOT EXISTS scope_version integer NOT NULL DEFAULT 1;

-- 2. A bid's time and answers: { "answers": [{ "key", "answer" }], "extras": [{ "key", "quantity", "amount_cents" }] }.
-- NULL: the helper's app didn't ask, and nothing is known. bid_amount stays the full total, extras included.
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS ends_at timestamptz;
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS scope jsonb;
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS scope_version integer;
-- What a counter-offer asks for beside its amount: ["yard_haul"]. A yes to the counter is a yes to these.
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS counter_include jsonb;
ALTER TABLE public."GigBid" ADD CONSTRAINT gig_bid_scope CHECK (
  (starts_at IS NULL OR ends_at IS NULL OR starts_at < ends_at)
  AND (scope IS NULL OR jsonb_typeof(scope) = 'object')
  AND (counter_include IS NULL OR (jsonb_typeof(counter_include) = 'array' AND jsonb_array_length(counter_include) <= 6))) NOT VALID;

-- Every way a task is edited counts, so this is the database's to do. Only while people can still bid, and only for a task
-- that has the list. A corrected title or description changes nothing that was answered.
CREATE FUNCTION public.count_gig_scope_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF OLD.status = 'open' AND (OLD.requirements IS NOT NULL OR NEW.requirements IS NOT NULL) AND (
   NEW.requirements IS DISTINCT FROM OLD.requirements OR NEW.category IS DISTINCT FROM OLD.category
   OR NEW.estimated_duration IS DISTINCT FROM OLD.estimated_duration OR NEW.schedule_type IS DISTINCT FROM OLD.schedule_type
   OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.time_window_start IS DISTINCT FROM OLD.time_window_start
   OR NEW.time_window_end IS DISTINCT FROM OLD.time_window_end) AND NEW.status = 'open' THEN
  -- Someone is paying for a bid on it as it was. Taking a bid locks this row first, so the two can't cross.
  IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = OLD.id AND status = 'pending_payment') THEN
   RAISE EXCEPTION 'GIG_SCOPE_CHECKOUT' USING ERRCODE = '23514';
  END IF;
  NEW.scope_version := OLD.scope_version + 1;
 ELSE
  NEW.scope_version := OLD.scope_version;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.count_gig_scope_version() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_gig_scope_version() TO service_role;
CREATE TRIGGER count_gig_scope_version BEFORE UPDATE OF requirements, scope_version, category, estimated_duration, schedule_type,
  scheduled_start, time_window_start, time_window_end ON public."Gig"
  FOR EACH ROW EXECUTE FUNCTION public.count_gig_scope_version();

-- 3. A deal's instruction is a standing rule of its own kind (backend/services/deals). `revision` goes up with every change of
-- its terms: a second device then can't save over the first. The other kinds stay at 1.
ALTER TABLE public."AgentRule" ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
-- Adds the new values to what is allowed now, whatever that is: another step may have widened the same lists meanwhile.
DO $$
DECLARE wanted record; allowed text[];
BEGIN
 FOR wanted IN SELECT * FROM (VALUES ('AgentRule_kind_check', 'kind', ARRAY['deal']), ('AgentRule_paused_reason_check', 'paused_reason', ARRAY['review', 'fulfilled', 'closed'])) v(con, col, vals) LOOP
  SELECT array_agg(DISTINCT m[1]) INTO allowed FROM pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
   WHERE c.conname = wanted.con AND c.conrelid = 'public."AgentRule"'::regclass;
  IF allowed IS NULL THEN RAISE EXCEPTION 'deal_agent_pilot: AgentRule has no % to widen', wanted.con; END IF;
  IF NOT wanted.vals <@ allowed THEN
   EXECUTE format('ALTER TABLE public."AgentRule" DROP CONSTRAINT %I', wanted.con);
   EXECUTE format('ALTER TABLE public."AgentRule" ADD CONSTRAINT %I CHECK (%I IS NULL OR %I IN (%s)) NOT VALID', wanted.con, wanted.col, wanted.col,
    (SELECT string_agg(quote_literal(v), ', ') FROM (SELECT DISTINCT unnest(allowed || wanted.vals) AS v) one));
  END IF;
 END LOOP;
END $$;
-- A deal always ends, and always says for whom it works.
ALTER TABLE public."AgentRule" ADD CONSTRAINT agent_rule_deal CHECK (
  kind <> 'deal' OR (ends_at IS NOT NULL AND coalesce(config->>'role', '') IN ('poster', 'helper', 'buyer', 'seller'))) NOT VALID;
-- One comparison for one task and person, however often a phone sends it.
CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_deal_gig_idx ON public."AgentRule" (user_id, (config->>'gig_id'))
  WHERE kind = 'deal' AND config->>'gig_id' IS NOT NULL;

-- 4. The switches, off for everyone. Only the founder turns them on.
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
 ('gig_scope', false, false, ARRAY[]::uuid[], 'What a job must include, answers in a bid, the take-home estimate and Compare bids. Needs open_gigs.'),
 ('deal_agent', false, false, ARRAY[]::uuid[], 'Let Pantopus handle it: watch, compare and draft for one goal. Needs gig_scope and taken_care_of.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
-- The checks above are for new rows at once; 20261229000550_deal_checks_read_once.sql reads the old ones.
