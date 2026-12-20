-- Backwards compatible: yes. Sub-Wave 2C of Real-World Dispatch Stage 2 (goods and rentals): no new table, no new
-- column, no function. One flag row, one wider check list, two indexes. No existing row changes and every value
-- allowed before is still allowed; older servers never write the new value. The stamp is the UTC time this file was
-- finished, after the newest migration on dev.
--
-- 1. FeatureFlag row real_world_dispatch_paid_goods, off: the money side of 2C (selling an item, renting one out)
--    stays off until counsel has looked at peer rentals and at sales tax on person-to-person sales, and the founder
--    turns it on. Free and lent items follow real_world_dispatch alone. It also needs real_world_dispatch on.
-- 2. "AgentRule".kind gains 'item_floor': the one standing price floor a seller sets for an item (the row's config is
--    { dispatch_id, floor_cents }). Policy code reads it when an offer arrives; no job runs it (the rule jobs ask by
--    kind). The assistant's own rule list must read only its two kinds before any such row is written, so that a
--    floor is never shown, counted or switched there: that guard is its own change (services/ai/rules.js, PR #6224)
--    and is on dev before the code that writes a floor.
-- 3. One floor an item: a unique index on the item's id inside config, for that kind only.
-- 4. Matching reads the items that are open, by mode.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, description)
VALUES ('real_world_dispatch_paid_goods', false,
        'Stage 2 dispatch, paid goods (2C): selling an item and renting one out. Needs real_world_dispatch on as well. Off until counsel reviews peer rental and sales tax.')
ON CONFLICT (flag_name) DO NOTHING;

-- A wider check list: every value allowed before is still allowed.
ALTER TABLE public."AgentRule" DROP CONSTRAINT "AgentRule_kind_check";
ALTER TABLE public."AgentRule" ADD CONSTRAINT "AgentRule_kind_check"
  CHECK (kind IN ('plan_repeat', 'pickup_reminder', 'item_floor'));

CREATE UNIQUE INDEX IF NOT EXISTS agent_rule_item_floor_dispatch_idx
  ON public."AgentRule" ((config->>'dispatch_id'))
  WHERE kind = 'item_floor';

CREATE INDEX IF NOT EXISTS idx_dispatch_item_open
  ON public."Dispatch" (route_mode, status)
  WHERE dispatch_kind = 'item' AND status IN ('routing', 'offers_ready');

COMMIT;
