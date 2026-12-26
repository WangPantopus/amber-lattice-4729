-- Backwards compatible: yes. One index on a field the deployed backend doesn't write. No table, column or row changes.
-- Apply after 20261226042542_deal_private_switch.sql and before the backend that uses it.
SET LOCAL lock_timeout = '5s';
-- One instruction for one private thing and its owner, however often a phone sends it (as agent_rule_deal_listing_idx for a listing).
CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_deal_private_idx ON public."AgentRule" (user_id, (config->>'private_id'))
 WHERE kind = 'deal' AND config->>'role' = 'seller' AND config->>'private_id' IS NOT NULL;
