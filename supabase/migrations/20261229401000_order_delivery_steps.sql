-- From "accepted" to the door: how a shop's own delivery goes on, step by step (M18; the founder, December 30, 2026: to build and test with
-- made-up orders). Nothing can place such an order yet.
--
--  * "BusinessOrder".delivery keeps where it stands: { rev, told, state, by, from, trips, left_at, back_at, why, how, done_at, called_off_at, last, left_out }.
--    state: out (on its way), back (it came back), done (delivered). `status` stays "ready" while it is out or back, so every list of open
--    orders and every older app goes on as it was. It never holds an address, a name or a place.
--  * move_order_delivery takes one step at a time, under the order's lock. Each step names the `rev` the person's screen showed: an old
--    screen, or somebody who had it before, changes nothing. The right to run the shop's orders is asked again here, for who taps and for who
--    is to bring it. The shop's log is written in the same step.
--  * An order that is brought or sent is "completed" only by that step. No clock, no older app and no other code can say it was delivered.
--  * One that was called off after it had left keeps its address 30 days; one that never left 7, as before.
--
-- Backwards compatible: yes. One new column, empty for every order there is, and a guard that fires only on orders with fulfillment_terms,
-- which no deployed code can place. order_address_guard is that of 20261229400940 with the one line about an order that had left.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS delivery jsonb;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_delivery;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_delivery CHECK (delivery IS NULL
  OR (fulfillment_mode = 'local_delivery' AND jsonb_typeof(delivery) = 'object' AND (delivery->>'rev') IS NOT NULL
      AND coalesce(delivery->>'state', 'here') IN ('here', 'out', 'back', 'done'))) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_delivery;

CREATE OR REPLACE FUNCTION public.order_delivery_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.delivery->>'state' IS DISTINCT FROM 'done' THEN
    RAISE EXCEPTION 'order_delivery: only its own step says that this order was delivered' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS order_delivery_guard ON public."BusinessOrder";
CREATE TRIGGER order_delivery_guard BEFORE UPDATE ON public."BusinessOrder"
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.fulfillment_terms IS NOT NULL)
  EXECUTE FUNCTION public.order_delivery_guard();

-- Steps of the team. Each needs orders.manage at this moment, and `p_seen`, the rev their screen showed:
--   leave { by? }      it leaves the shop: first time or again. `by`: who brings it, else who taps.
--   hand_on { by }     somebody else on the team has it now.
--   back { why }       it came back: nobody_there, wrong_address, not_taken, not_left (a slip: it never left), other.
--   done { how }       handed (to a person) or at_door, while it is out; collected (the customer came for it) while it is at the shop.
--   call_off { on }    it is being called off: from now on it neither leaves nor counts as delivered, while its money goes back; on: false,
--                      when the money couldn't go back after all.
--   left_out { request, items: [{ line, quantity, cents }], cents, known }   what isn't in it, before its money goes back. Never more pieces
--                      than were ordered, never all of them. `known`: how many such entries the sums were worked out with. Needs finance.manage too.
-- Steps of the server alone, with no right asked:
--   left_out_money { request, how, given? }   back, none (it couldn't be given back here), or part, with how much did go back.
--   call_off { on: false } with nobody named: the clock, for one whose money isn't on its way after all.
--   told               the first who asks tells people about this rev; nobody after.
CREATE OR REPLACE FUNCTION public.move_order_delivery(p_order_id uuid, p_step text, p_seen integer, p_actor uuid, p_more jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  o "BusinessOrder"; d jsonb; v_now timestamptz; v_rev integer; v_state text; v_by uuid; v_more jsonb := coalesce(p_more, '{}'::jsonb);
  v_why text := v_more->>'why'; v_how text := v_more->>'how'; v_on boolean := (v_more->>'on')::boolean; v_same jsonb; v_out jsonb;
BEGIN
  IF p_order_id IS NULL OR p_step IS NULL OR p_step NOT IN ('leave', 'hand_on', 'back', 'done', 'call_off', 'left_out', 'left_out_money', 'told') THEN
    RAISE EXCEPTION 'move_order_delivery: % is not a step', p_step; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.fulfillment_mode <> 'local_delivery' OR o.fulfillment_terms IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_A_DELIVERY'); END IF;
  v_now := clock_timestamp();
  d := coalesce(o.delivery, jsonb_build_object('rev', 0));
  v_rev := (d->>'rev')::integer;
  v_state := coalesce(d->>'state', 'here');
  v_out := coalesce(d->'left_out', '[]'::jsonb);

  IF p_step = 'told' THEN
    IF p_seen IS DISTINCT FROM v_rev OR coalesce((d->>'told')::integer, 0) >= v_rev THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
    UPDATE "BusinessOrder" SET delivery = d || jsonb_build_object('told', v_rev) WHERE id = o.id RETURNING * INTO o;
    RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
  END IF;
  IF p_step = 'left_out_money' THEN
    IF v_how IS NULL OR v_how NOT IN ('back', 'none', 'part') OR (v_how = 'part') <> (v_more ? 'given') THEN RAISE EXCEPTION 'move_order_delivery: left_out_money needs how'; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x WHERE x->>'request' = v_more->>'request' AND x->>'money' = 'due') THEN
      RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
    SELECT jsonb_agg(CASE WHEN x->>'request' = v_more->>'request' THEN x || jsonb_strip_nulls(jsonb_build_object('money', v_how, 'given', (v_more->>'given')::integer)) ELSE x END ORDER BY n) INTO v_out
      FROM jsonb_array_elements(v_out) WITH ORDINALITY AS t(x, n);
    UPDATE "BusinessOrder" SET delivery = d || jsonb_build_object('left_out', v_out), updated_at = v_now WHERE id = o.id RETURNING * INTO o;
    RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
  END IF;

  -- Whoever may refund an order may end it by that, so either right is enough to call one off.
  IF NOT (p_step = 'call_off' AND ((p_actor IS NULL AND NOT v_on) OR (p_actor IS NOT NULL AND business_has_permission(o.business_user_id, 'finance.manage', p_actor))))
     AND (p_actor IS NULL OR NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;

  IF p_step = 'left_out' THEN
    IF NOT business_has_permission(o.business_user_id, 'finance.manage', p_actor) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;
    IF coalesce(v_more->>'request', '') = '' OR jsonb_typeof(v_more->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(v_more->'items') = 0
      OR (v_more->>'cents')::integer IS NULL OR (v_more->>'cents')::integer < 0 THEN RAISE EXCEPTION 'move_order_delivery: left_out needs request, items and cents'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x WHERE x->>'request' = v_more->>'request') THEN
      RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
    IF o.status NOT IN ('accepted', 'preparing', 'ready') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
    IF d->>'called_off_at' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'CALLED_OFF', 'order', to_jsonb(o)); END IF;
    IF (v_more->>'known')::integer IS DISTINCT FROM jsonb_array_length(v_out) THEN RETURN jsonb_build_object('ok', false, 'error', 'DELIVERY_MOVED_ON', 'order', to_jsonb(o)); END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object('request', v_more->>'request', 'items', v_more->'items', 'cents', (v_more->>'cents')::integer,
      'money', CASE WHEN (v_more->>'cents')::integer > 0 THEN 'due' ELSE 'back' END, 'actor', p_actor, 'at', v_now));
    -- Under the lock, over all entries: each line exists, no line has more left out than was ordered, and something is still brought.
    IF EXISTS (
      SELECT 1 FROM (SELECT y->>'line' AS line, sum((y->>'quantity')::integer) AS gone, min((y->>'quantity')::integer) AS least
                       FROM jsonb_array_elements(v_out) x, jsonb_array_elements(x->'items') y GROUP BY 1) g
        LEFT JOIN "BusinessOrderItem" i ON i.order_id = o.id AND i.id::text = g.line
       WHERE i.id IS NULL OR g.least < 1 OR g.gone > i.quantity)
      OR NOT EXISTS (
      SELECT 1 FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.quantity > coalesce((
        SELECT sum((y->>'quantity')::integer) FROM jsonb_array_elements(v_out) x, jsonb_array_elements(x->'items') y WHERE y->>'line' = i.id::text), 0)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_IN_IT', 'order', to_jsonb(o)); END IF;
    UPDATE "BusinessOrder" SET delivery = d || jsonb_build_object('left_out', v_out), updated_at = v_now WHERE id = o.id RETURNING * INTO o;
    INSERT INTO "BusinessAuditLog"(business_user_id, actor_user_id, action, target_type, target_id, metadata)
      VALUES (o.business_user_id, p_actor, 'orders.delivery_left_out', 'BusinessOrder', o.id, jsonb_build_object('order_number', o.order_number, 'items', v_more->'items', 'cents', (v_more->>'cents')::integer));
    RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
  END IF;

  IF p_step = 'leave' THEN v_by := coalesce((v_more->>'by')::uuid, p_actor); ELSIF p_step = 'hand_on' THEN v_by := (v_more->>'by')::uuid; END IF;
  IF p_step = 'hand_on' AND v_by IS NULL THEN RAISE EXCEPTION 'move_order_delivery: hand_on needs who it goes to'; END IF;
  IF p_step = 'back' AND (v_why IS NULL OR v_why NOT IN ('nobody_there', 'wrong_address', 'not_taken', 'not_left', 'other')) THEN RAISE EXCEPTION 'move_order_delivery: back needs why'; END IF;
  IF p_step = 'done' AND (v_how IS NULL OR v_how NOT IN ('handed', 'at_door', 'collected')) THEN RAISE EXCEPTION 'move_order_delivery: done needs how'; END IF;

  -- The same tap again, or its answer was lost: it is done, and nothing happens twice.
  IF p_step = 'call_off' AND v_on IS NULL THEN RAISE EXCEPTION 'move_order_delivery: call_off needs on'; END IF;
  v_same := jsonb_strip_nulls(jsonb_build_object('step', p_step, 'actor', p_actor, 'by', v_by, 'why', v_why, 'how', v_how, 'on', v_on));
  IF p_seen = v_rev - 1 AND d->'last' = v_same THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  IF p_step = 'call_off' THEN
    -- Whoever calls it off does so whatever their screen showed; the money is asked for right after. Tried again: its time starts anew.
    IF v_on AND d->>'called_off_at' IS NOT NULL THEN
      UPDATE "BusinessOrder" SET delivery = d || jsonb_build_object('called_off_at', v_now), updated_at = v_now WHERE id = o.id RETURNING * INTO o; END IF;
    IF v_on = (d->>'called_off_at' IS NOT NULL) THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  ELSE
    IF d->>'called_off_at' IS NOT NULL AND p_step <> 'back' THEN RETURN jsonb_build_object('ok', false, 'error', 'CALLED_OFF', 'order', to_jsonb(o)); END IF;
    IF p_seen IS DISTINCT FROM v_rev THEN RETURN jsonb_build_object('ok', false, 'error', 'DELIVERY_MOVED_ON', 'order', to_jsonb(o)); END IF;
    IF (p_step = 'leave' AND v_state = 'out') OR (p_step IN ('hand_on', 'back') AND v_state <> 'out')
       OR (p_step = 'done' AND (v_how = 'collected') = (v_state = 'out')) OR (p_step = 'hand_on' AND d->>'by' = v_by::text) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'WRONG_STEP', 'order', to_jsonb(o)); END IF;
    -- Whoever is to bring it must be allowed to see where it goes, at this moment.
    IF v_by IS NOT NULL AND v_by <> p_actor AND NOT business_has_permission(o.business_user_id, 'orders.manage', v_by) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PERSON_NOT_ALLOWED', 'order', to_jsonb(o)); END IF;
  END IF;

  d := d || jsonb_build_object('rev', v_rev + 1, 'last', v_same, 'from', NULL) || CASE p_step
    WHEN 'leave' THEN jsonb_build_object('state', 'out', 'by', v_by, 'trips', coalesce((d->>'trips')::integer, 0) + 1, 'left_at', v_now, 'back_at', NULL, 'why', NULL)
    WHEN 'hand_on' THEN jsonb_build_object('by', v_by, 'from', d->'by')
    WHEN 'call_off' THEN jsonb_build_object('called_off_at', CASE WHEN v_on THEN v_now END)
    -- A slip isn't a trip: it never left.
    WHEN 'back' THEN CASE WHEN v_why = 'not_left' THEN jsonb_build_object('state', 'here', 'by', NULL, 'trips', (d->>'trips')::integer - 1, 'left_at', NULL)
      ELSE jsonb_build_object('state', 'back', 'back_at', v_now, 'why', v_why) END
    ELSE jsonb_build_object('state', 'done', 'how', v_how, 'done_at', v_now) END;
  UPDATE "BusinessOrder" b SET delivery = d, updated_at = v_now,
    status = CASE WHEN p_step = 'done' THEN 'completed' WHEN p_step = 'leave' THEN 'ready' ELSE b.status END,
    ready_at = CASE WHEN p_step IN ('leave', 'done') THEN coalesce(b.ready_at, v_now) ELSE b.ready_at END,
    completed_at = CASE WHEN p_step = 'done' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_step = 'done' THEN v_now ELSE b.closed_at END,
    -- As for a pickup without a code: somebody said so, and it stands who.
    pickup_proof = CASE WHEN p_step = 'done' THEN 'none' ELSE b.pickup_proof END,
    handed_over_by_user_id = CASE WHEN p_step = 'done' THEN p_actor ELSE b.handed_over_by_user_id END
   WHERE b.id = o.id RETURNING * INTO o;
  INSERT INTO "BusinessAuditLog"(business_user_id, actor_user_id, action, target_type, target_id, metadata)
    VALUES (o.business_user_id, p_actor, 'orders.delivery_' || p_step, 'BusinessOrder', o.id,
      jsonb_strip_nulls(jsonb_build_object('order_number', o.order_number, 'by', v_by, 'why', v_why, 'how', v_how, 'on', v_on, 'trip', d->'trips')));
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

-- The buyer puts the address right (orderAddress.correct): sealed again by the server, while it isn't on its way and only over the one that was
-- read (`p_before`). It counts as a step, so a screen that still shows the old address can't say "it leaves".
CREATE OR REPLACE FUNCTION public.correct_order_address(p_order_id uuid, p_sealed text, p_before text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  IF p_sealed IS NULL OR p_before IS NULL THEN RAISE EXCEPTION 'correct_order_address: both sealed addresses are required'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.fulfillment_mode <> 'local_delivery' OR o.fulfillment_terms IS NULL OR o.address_sealed IS NULL OR o.status NOT IN ('placed', 'accepted', 'preparing', 'ready')
    OR o.delivery->>'called_off_at' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_MOVED_ON'); END IF;
  IF o.delivery->>'state' = 'out' THEN RETURN jsonb_build_object('ok', false, 'error', 'ON_ITS_WAY'); END IF;
  IF o.address_sealed <> p_before THEN RETURN jsonb_build_object('ok', false, 'error', 'CHANGED_MEANWHILE'); END IF;
  UPDATE "BusinessOrder" SET address_sealed = p_sealed, updated_at = clock_timestamp(),
    delivery = coalesce(o.delivery, '{}'::jsonb) || jsonb_build_object('rev', coalesce((o.delivery->>'rev')::integer, 0) + 1, 'last', jsonb_build_object('step', 'address'), 'from', NULL)
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(o));
END $function$;

-- That of 20261229400940, with the line about an order that had left.
CREATE OR REPLACE FUNCTION public.order_address_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_now timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.address_cleared_at IS NOT NULL THEN
    IF NEW.address_sealed IS NOT NULL THEN RAISE EXCEPTION 'order_address: this address was removed' USING ERRCODE = 'PT409'; END IF;
    NEW.address_cleared_at := OLD.address_cleared_at;
    NEW.address_clear_after := NULL;
    RETURN NEW;
  END IF;
  -- Taken out by hand or by the clearing: that it is gone stands on the order from then on.
  IF TG_OP = 'UPDATE' AND OLD.address_sealed IS NOT NULL AND NEW.address_sealed IS NULL THEN
    NEW.address_cleared_at := v_now;
    NEW.address_clear_after := NULL;
    NEW.address_holds := '{}';
    RETURN NEW;
  END IF;
  -- A new address belongs only on an order that is still on its way to the shop.
  IF (TG_OP = 'INSERT' OR OLD.address_sealed IS NULL) AND NEW.status NOT IN ('pending_payment', 'placed') THEN
    RAISE EXCEPTION 'order_address: a % order takes no address', NEW.status USING ERRCODE = 'PT409'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status IN ('declined', 'expired') OR (NEW.status IN ('cancelled', 'no_show') AND NEW.accepted_at IS NULL) THEN
      NEW.address_sealed := NULL;
      NEW.address_cleared_at := v_now;
      NEW.address_clear_after := NULL;
      NEW.address_holds := '{}';
    ELSIF NEW.status = 'completed' THEN
      NEW.address_clear_after := v_now + interval '30 days';
    ELSIF NEW.status IN ('cancelled', 'no_show') THEN
      -- Long enough to call off a label or a driver. One that had left the shop and came back: as long as a delivered one.
      NEW.address_clear_after := v_now + CASE WHEN coalesce((NEW.delivery->>'trips')::integer, 0) > 0 THEN interval '30 days' ELSE interval '7 days' END;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public.order_address_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_delivery_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.move_order_delivery(uuid, text, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_order_delivery(uuid, text, integer, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.correct_order_address(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_order_address(uuid, text, text) TO service_role;

COMMIT;
