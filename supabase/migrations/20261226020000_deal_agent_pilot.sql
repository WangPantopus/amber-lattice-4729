-- Backwards compatible: yes. Empty columns, a trigger that only counts up on tasks that have the new list, two wider check
-- lists and two switches that are off. The deployed backend reads and writes none of it and keeps working unchanged.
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
ALTER TABLE public."AgentRule" DROP CONSTRAINT IF EXISTS "AgentRule_kind_check";
ALTER TABLE public."AgentRule" ADD CONSTRAINT "AgentRule_kind_check"
  CHECK (kind IN ('plan_repeat', 'pickup_reminder', 'item_floor', 'deal')) NOT VALID;
ALTER TABLE public."AgentRule" DROP CONSTRAINT IF EXISTS "AgentRule_paused_reason_check";
ALTER TABLE public."AgentRule" ADD CONSTRAINT "AgentRule_paused_reason_check"
  CHECK (paused_reason IS NULL OR paused_reason IN ('nobody_came', 'cannot_post', 'ended', 'member_left',
    -- Autopilot's, from 20261225191842: this list replaces that one, so it keeps them.
    'missing_key', 'user_paused', 'mandate_paused',
    'review', 'fulfilled', 'closed')) NOT VALID;
-- A deal always ends, and always says for whom it works.
ALTER TABLE public."AgentRule" ADD CONSTRAINT agent_rule_deal CHECK (
  kind <> 'deal' OR (ends_at IS NOT NULL AND coalesce(config->>'role', '') IN ('poster', 'helper', 'buyer', 'seller'))) NOT VALID;
-- One comparison for one task and person, however often a phone sends it.
CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_deal_gig_idx ON public."AgentRule" (user_id, (config->>'gig_id'))
  WHERE kind = 'deal' AND config->>'gig_id' IS NOT NULL;

-- 4. What a completed Marketplace sale came to, on the offer itself. Nothing reads these yet; they are the price record later
-- comparisons need, so they must say how sure each one is.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_item_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_delivery_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_fee_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS payment_evidence text;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS sale_payment_id uuid REFERENCES public."Payment"(id) ON DELETE SET NULL;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS reversed_at timestamptz;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS reversal text;
ALTER TABLE public."ListingOffer" ADD CONSTRAINT listing_offer_sale_record CHECK (
  coalesce(final_item_cents, 0) >= 0 AND coalesce(final_delivery_cents, 0) >= 0 AND coalesce(final_fee_cents, 0) >= 0
  AND (payment_evidence IS NULL OR payment_evidence IN ('confirmed', 'self_reported', 'unknown'))
  AND (reversal IS NULL OR reversal IN ('refunded', 'part_refunded', 'disputed', 'cancelled'))) NOT VALID;
CREATE INDEX IF NOT EXISTS listing_offer_sale_payment_idx ON public."ListingOffer" (sale_payment_id) WHERE sale_payment_id IS NOT NULL;

-- Money that went back changes what a sale is worth as evidence, whichever way it went back (an admin, Stripe, the bank), so the
-- database notes it. A dispute that was won stands as the sale it was.
CREATE FUNCTION public.note_listing_sale_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE kind text := CASE NEW.payment_status::text
  WHEN 'refunded_full' THEN 'refunded' WHEN 'refund_pending' THEN 'refunded' WHEN 'refunded_partial' THEN 'part_refunded'
  WHEN 'disputed' THEN 'disputed' WHEN 'canceled' THEN 'cancelled' END;
BEGIN
 UPDATE public."ListingOffer" SET reversal = kind, reversed_at = CASE WHEN kind IS NULL THEN NULL ELSE coalesce(reversed_at, clock_timestamp()) END
  WHERE sale_payment_id = NEW.id AND reversal IS DISTINCT FROM kind;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.note_listing_sale_reversal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_listing_sale_reversal() TO service_role;
CREATE TRIGGER note_listing_sale_reversal AFTER UPDATE OF payment_status ON public."Payment"
  FOR EACH ROW WHEN (NEW.payment_status IS DISTINCT FROM OLD.payment_status) EXECUTE FUNCTION public.note_listing_sale_reversal();

-- 5. The switches, off for everyone. Only the founder turns them on.
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
 ('gig_scope', false, false, ARRAY[]::uuid[], 'What a job must include, answers in a bid, the take-home estimate and Compare bids. Needs open_gigs.'),
 ('deal_agent', false, false, ARRAY[]::uuid[], 'Let Pantopus handle it: watch, compare and draft for one goal. Needs gig_scope and taken_care_of.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;

-- The checks above are for new rows at once. Reading the old rows needs no lock that stops anyone, so it has a transaction of its own.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."Gig" VALIDATE CONSTRAINT gig_requirements_list;
ALTER TABLE public."GigBid" VALIDATE CONSTRAINT gig_bid_scope;
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_paused_reason_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal;
ALTER TABLE public."ListingOffer" VALIDATE CONSTRAINT listing_offer_sale_record;
COMMIT;
