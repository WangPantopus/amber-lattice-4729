-- Backwards compatible: yes. Reads old rows once and changes none: the checks of the steps before it are for new rows at once. No lock here stops anybody
-- who reads or writes. It can be run again. Apply after every step that adds one of these checks.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."AgentMemoryItem" VALIDATE CONSTRAINT "AgentMemoryItem_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_kind_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT "AgentRule_paused_reason_check";
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal;
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal_repeat;
ALTER TABLE public."AgentRule" VALIDATE CONSTRAINT agent_rule_deal_home;
ALTER TABLE public."Gig" VALIDATE CONSTRAINT gig_requirements_list;
ALTER TABLE public."GigBid" VALIDATE CONSTRAINT gig_bid_scope;
ALTER TABLE public."Listing" VALIDATE CONSTRAINT listing_item_facts;
ALTER TABLE public."ListingOffer" VALIDATE CONSTRAINT listing_offer_sale_record;
ALTER TABLE public."ListingOffer" VALIDATE CONSTRAINT listing_offer_terms;
ALTER TABLE public."ListingQuestion" VALIDATE CONSTRAINT listing_question_fact;
COMMIT;
