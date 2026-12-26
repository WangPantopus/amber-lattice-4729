-- Backwards compatible: yes. Three indexes on columns the deployed backend doesn't write. No table, column or row changes.
-- Apply after 20261229000120_listing_fact_questions.sql and before the backend that uses it.
SET LOCAL lock_timeout = '5s';
-- One instruction for one item and seller, however often a phone sends it.
CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_deal_listing_idx ON public."AgentRule" (user_id, (config->>'listing_id'))
 WHERE kind = 'deal' AND config->>'role' = 'seller';
-- Items of a kind, for what they sold for and what is asked.
CREATE INDEX IF NOT EXISTS listing_item_kind_idx ON public."Listing" ((item_facts->>'kind'), status) WHERE item_facts IS NOT NULL;
CREATE INDEX IF NOT EXISTS listing_offer_confirmed_sale_idx ON public."ListingOffer" (completed_at DESC) WHERE status = 'completed' AND payment_evidence = 'confirmed' AND reversal IS NULL;
