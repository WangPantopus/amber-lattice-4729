-- Backwards compatible: yes. Adds two switches, both off, and one small index on rows only new servers write. No table,
-- column, function or policy changes, and no existing row changes.
--
-- Ordering with a yes each time (docs/product/autopilot-v2/14-ordering-contract.md): "Something was wrong" with an order and
-- asking the shop for the money back, and answering a new time a business suggested for a booking. Off for everyone until the
-- founder turns them on. A switch asks for the customer, never for the shop. Nothing here moves money by itself.
--
-- The index finds the open requests of one shop: refunds asked for, and tables (contract 15).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS agent_request_business_idx
  ON public."AgentRequest" ((subject->>'id'), due_at)
  WHERE kind IN ('refund_ask', 'table_ask');

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('order_help', false, false, ARRAY[]::uuid[],
    'Something was wrong with an order: a note to the shop, or asking it for a refund. The shop decides, and the refund is the one it has today. Off stops only new requests. Off until the founder turns it on.'),
  ('booking_new_time', false, false, ARRAY[]::uuid[],
    'A business suggested another time for a booking: the customer says yes or no in the app. Needs public_scheduling on too. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
