-- Backwards compatible: yes. Empty columns on the questions people already ask about a listing, and two indexes on the new ones.
-- The deployed backend writes none of it. Apply after 20261226171500_item_facts_and_terms.sql and before the backend that uses it.
--
-- One question for one missing fact, for everyone who wants to know (docs/product/deal-agent/07-items-contract.md, section 6). Each person who
-- asks is a row of their own. `asked_by` holds the seller, whose question it is to answer: who wants to know stands only in `wanted_by`,
-- so no older read of this table can ever name them.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."ListingQuestion" ADD COLUMN IF NOT EXISTS fact_key text;
ALTER TABLE public."ListingQuestion" ADD COLUMN IF NOT EXISTS wanted_by uuid REFERENCES public."User"(id) ON DELETE CASCADE;
-- asked: it waits. answered: with `answer` in words and `fact_value`. unsure: the seller doesn't know. skipped: they'd rather not say.
ALTER TABLE public."ListingQuestion" ADD COLUMN IF NOT EXISTS fact_state text;
ALTER TABLE public."ListingQuestion" ADD COLUMN IF NOT EXISTS fact_value jsonb;
ALTER TABLE public."ListingQuestion" ADD CONSTRAINT listing_question_fact CHECK (
  (fact_key IS NULL AND wanted_by IS NULL AND fact_state IS NULL AND fact_value IS NULL)
  OR (fact_key IS NOT NULL AND char_length(fact_key) BETWEEN 1 AND 40 AND wanted_by IS NOT NULL AND coalesce(fact_state IN ('asked', 'answered', 'unsure', 'skipped'), false))) NOT VALID;
-- One person asks one thing about one item once, however often a phone sends it. (A free question has neither, and never meets another.)
CREATE UNIQUE INDEX IF NOT EXISTS listing_question_fact_once ON public."ListingQuestion" (listing_id, fact_key, wanted_by);
CREATE INDEX IF NOT EXISTS listing_question_wanted_idx ON public."ListingQuestion" (wanted_by, created_at DESC) WHERE wanted_by IS NOT NULL;
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."ListingQuestion" VALIDATE CONSTRAINT listing_question_fact;
COMMIT;
