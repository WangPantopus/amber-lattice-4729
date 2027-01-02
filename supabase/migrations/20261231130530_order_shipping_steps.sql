-- An order the shop ships, from "accepted" to the buyer's hands (M19, M45; built with made-up orders). Nothing can place such an order yet.
--
--  * "BusinessOrder".delivery keeps where it stands, as for an order the shop brings: { rev, told, state, trips, left_at, back_at, why, how,
--    done_at, called_off_at, last, left_out }, and for one that is shipped { carrier, number, said_at, said_by, lost_at, confirmed_by }.
--    state: out (shipped), back (it came back to the shop), lost (the shop says it is lost), done (it arrived). `status` stays "ready" meanwhile.
--    Never an address or a name.
--  * move_order_shipping takes one step at a time under the order's lock, as move_order_delivery does for an order that is brought. What was
--    left out, its money, calling off and who was told stay in move_order_delivery, which takes an order that is shipped for those four alone.
--  * It arrived when its buyer says so, or when Pantopus's staff read it on the carrier's own page; who and when stands on the order. The shop's
--    word only asks the buyer. No clock, no number and no silence says it.
--  * An address goes 120 days after the parcel left, at the latest, if nothing ends the order before. A dispute or a return still keeps it.
--
-- Backwards compatible: yes. Two checks allow one more value each, and every row there is passes them. One new column, empty for every item. One new function for service_role
-- alone. move_order_delivery and correct_order_address are those of 20261229401000 with one condition each, which changes nothing for an order
-- that is brought. No deployed code can place an order that is shipped. No existing row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessCatalogItem" DROP CONSTRAINT IF EXISTS bci_fulfillment_modes_check;
ALTER TABLE public."BusinessCatalogItem" ADD CONSTRAINT bci_fulfillment_modes_check
  CHECK (fulfillment_modes <@ ARRAY['pickup', 'curbside', 'local_delivery', 'shipping']::text[]) NOT VALID;
ALTER TABLE public."BusinessCatalogItem" VALIDATE CONSTRAINT bci_fulfillment_modes_check;

-- What a big item costs to ship besides the shop's fee, for each one of it (docs/product/buying-journey/pricing.md). Null: nothing of its own.
ALTER TABLE public."BusinessCatalogItem" ADD COLUMN IF NOT EXISTS big_item_cents integer;
ALTER TABLE public."BusinessCatalogItem" DROP CONSTRAINT IF EXISTS bci_big_item;
ALTER TABLE public."BusinessCatalogItem" ADD CONSTRAINT bci_big_item CHECK (big_item_cents IS NULL OR big_item_cents BETWEEN 1 AND 1000000) NOT VALID;
ALTER TABLE public."BusinessCatalogItem" VALIDATE CONSTRAINT bci_big_item;

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_delivery;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_delivery CHECK (delivery IS NULL
  OR (jsonb_typeof(delivery) = 'object' AND (delivery->>'rev') IS NOT NULL
      AND ((fulfillment_mode = 'local_delivery' AND coalesce(delivery->>'state', 'here') IN ('here', 'out', 'back', 'done'))
        OR (fulfillment_mode = 'shipping' AND coalesce(delivery->>'state', 'here') IN ('here', 'out', 'back', 'lost', 'done'))))) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_delivery;

-- Steps of the team. Each needs orders.manage at this moment, and `p_seen`, the rev their screen showed:
--   ship { carrier, number? }     it left the shop: first time, or again after it came back or was lost.
--   number { carrier, number }    the number put right while it is under way. What the shop said of the old one doesn't count any more.
--   said                          the carrier says it was delivered. Only with a number; the buyer and Pantopus's staff are asked, nothing else.
--   back { why }                  undeliverable, refused, wrong_address, damaged, other; not_sent (a slip: it never left).
--   lost                          the shop gives it up as lost.
-- Not the team's:
--   arrived { how }               buyer: p_actor is the order's buyer; guest: nobody is named, and the server has proven the email; staff: p_actor is
--                                 an admin, who read it on the carrier's page, so it has a number. Also for one that was given up as lost. `p_seen` isn't asked.
CREATE OR REPLACE FUNCTION public.move_order_shipping(p_order_id uuid, p_step text, p_seen integer, p_actor uuid, p_more jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  o "BusinessOrder"; d jsonb; v_now timestamptz; v_rev integer; v_state text; v_more jsonb := coalesce(p_more, '{}'::jsonb);
  v_carrier text := v_more->>'carrier'; v_number text := v_more->>'number'; v_why text := v_more->>'why'; v_how text := v_more->>'how'; v_same jsonb;
BEGIN
  IF p_order_id IS NULL OR p_step IS NULL OR p_step NOT IN ('ship', 'number', 'said', 'back', 'lost', 'arrived') THEN
    RAISE EXCEPTION 'move_order_shipping: % is not a step', p_step; END IF;
  IF p_step IN ('ship', 'number') AND (v_carrier IS NULL OR v_carrier NOT IN ('usps', 'ups', 'fedex', 'dhl', 'other')
    OR (v_number IS NULL AND p_step = 'number') OR v_number !~ '^[A-Z0-9]{6,40}$') THEN
    RAISE EXCEPTION 'move_order_shipping: % needs a carrier and a number that can be one', p_step; END IF;
  IF p_step = 'back' AND (v_why IS NULL OR v_why NOT IN ('undeliverable', 'refused', 'wrong_address', 'damaged', 'not_sent', 'other')) THEN
    RAISE EXCEPTION 'move_order_shipping: back needs why'; END IF;
  IF p_step = 'arrived' AND (v_how IS NULL OR v_how NOT IN ('buyer', 'guest', 'staff')) THEN RAISE EXCEPTION 'move_order_shipping: arrived needs how'; END IF;

  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF o.fulfillment_mode <> 'shipping' OR o.fulfillment_terms IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_SHIPPED'); END IF;
  v_now := clock_timestamp();
  d := coalesce(o.delivery, jsonb_build_object('rev', 0));
  v_rev := (d->>'rev')::integer;
  v_state := coalesce(d->>'state', 'here');

  IF p_step = 'arrived' THEN
    -- Staff never confirm for a shop of their own.
    IF NOT (CASE v_how WHEN 'buyer' THEN p_actor IS NOT NULL AND p_actor IS NOT DISTINCT FROM o.customer_user_id
                       WHEN 'guest' THEN p_actor IS NULL AND o.customer_user_id IS NULL AND o.guest_email IS NOT NULL
                       ELSE p_actor IS NOT NULL AND EXISTS (SELECT 1 FROM "User" u WHERE u.id = p_actor AND u.role::text = 'admin')
                         AND NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor) END) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;
    IF o.status = 'completed' THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  ELSIF p_actor IS NULL OR NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;

  -- The same tap again, or its answer was lost: it is done, and nothing happens twice.
  v_same := jsonb_strip_nulls(jsonb_build_object('step', p_step, 'actor', p_actor, 'carrier', v_carrier, 'number', v_number, 'why', v_why, 'how', v_how));
  IF p_seen = v_rev - 1 AND d->'last' = v_same THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  -- Its money is going back: it only comes back to the shop.
  IF d->>'called_off_at' IS NOT NULL AND p_step <> 'back' THEN RETURN jsonb_build_object('ok', false, 'error', 'CALLED_OFF', 'order', to_jsonb(o)); END IF;
  IF p_step <> 'arrived' AND p_seen IS DISTINCT FROM v_rev THEN RETURN jsonb_build_object('ok', false, 'error', 'SHIPPING_MOVED_ON', 'order', to_jsonb(o)); END IF;
  IF (p_step = 'ship' AND v_state = 'out') OR (p_step IN ('number', 'said', 'lost') AND v_state <> 'out') OR (p_step IN ('back', 'arrived') AND v_state NOT IN ('out', 'lost'))
     OR (p_step = 'back' AND v_why = 'not_sent' AND v_state <> 'out') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'WRONG_STEP', 'order', to_jsonb(o)); END IF;
  -- Without a number there is no carrier's page that anybody could have read.
  IF (p_step = 'said' OR (p_step = 'arrived' AND v_how = 'staff')) AND d->>'number' IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NUMBER_NEEDED', 'order', to_jsonb(o)); END IF;
  IF p_step = 'ship' AND o.address_sealed IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NO_ADDRESS', 'order', to_jsonb(o)); END IF;

  d := d || jsonb_build_object('rev', v_rev + 1, 'last', v_same) || CASE p_step
    WHEN 'ship' THEN jsonb_build_object('state', 'out', 'carrier', v_carrier, 'number', v_number, 'trips', coalesce((d->>'trips')::integer, 0) + 1, 'left_at', v_now,
      'back_at', NULL, 'why', NULL, 'lost_at', NULL, 'said_at', NULL, 'said_by', NULL)
    WHEN 'number' THEN jsonb_build_object('carrier', v_carrier, 'number', v_number, 'said_at', NULL, 'said_by', NULL)
    WHEN 'said' THEN jsonb_build_object('said_at', v_now, 'said_by', p_actor)
    WHEN 'lost' THEN jsonb_build_object('state', 'lost', 'lost_at', v_now)
    WHEN 'back' THEN CASE WHEN v_why = 'not_sent'
      THEN jsonb_build_object('state', 'here', 'trips', (d->>'trips')::integer - 1, 'left_at', NULL, 'carrier', NULL, 'number', NULL, 'said_at', NULL, 'said_by', NULL)
      ELSE jsonb_build_object('state', 'back', 'back_at', v_now, 'why', v_why, 'said_at', NULL, 'said_by', NULL) END
    ELSE jsonb_build_object('state', 'done', 'how', v_how, 'done_at', v_now, 'confirmed_by', p_actor) END;
  UPDATE "BusinessOrder" b SET delivery = d, updated_at = v_now,
    status = CASE WHEN p_step = 'arrived' THEN 'completed' WHEN p_step = 'ship' THEN 'ready' ELSE b.status END,
    ready_at = CASE WHEN p_step IN ('ship', 'arrived') THEN coalesce(b.ready_at, v_now) ELSE b.ready_at END,
    completed_at = CASE WHEN p_step = 'arrived' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_step = 'arrived' THEN v_now ELSE b.closed_at END,
    pickup_proof = CASE WHEN p_step = 'arrived' THEN 'none' ELSE b.pickup_proof END,
    -- The outer limit, so that a forgotten order doesn't keep an address for ever. An end of its own sets an earlier one (order_address_guard).
    address_clear_after = CASE WHEN p_step = 'ship' THEN v_now + interval '120 days' WHEN p_step = 'back' AND v_why = 'not_sent' THEN NULL ELSE b.address_clear_after END
   WHERE b.id = o.id RETURNING * INTO o;
  -- The number isn't in the log: with a ZIP code it opens the carrier's page about somebody's home.
  INSERT INTO "BusinessAuditLog"(business_user_id, actor_user_id, action, target_type, target_id, metadata)
    VALUES (o.business_user_id, p_actor, 'orders.shipping_' || p_step, 'BusinessOrder', o.id,
      jsonb_strip_nulls(jsonb_build_object('order_number', o.order_number, 'carrier', v_carrier, 'why', v_why, 'how', v_how, 'trip', d->'trips')));
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

-- That of 20261229401000, which also takes an order that is shipped for left_out, left_out_money, told and call_off.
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
  -- One that is sent goes on by move_order_shipping; what is left out of it, calling it off and who was told are the same here.
  IF NOT (o.fulfillment_mode = 'local_delivery' OR (o.fulfillment_mode = 'shipping' AND p_step IN ('left_out', 'left_out_money', 'told', 'call_off')))
    OR o.fulfillment_terms IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_A_DELIVERY'); END IF;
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

-- That of 20261229401000, also for an order that is shipped: while it isn't under way.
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
  IF o.fulfillment_mode NOT IN ('local_delivery', 'shipping') OR o.fulfillment_terms IS NULL OR o.address_sealed IS NULL OR o.status NOT IN ('placed', 'accepted', 'preparing', 'ready')
    OR o.delivery->>'called_off_at' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_MOVED_ON'); END IF;
  IF o.delivery->>'state' = 'out' THEN RETURN jsonb_build_object('ok', false, 'error', 'ON_ITS_WAY'); END IF;
  IF o.address_sealed <> p_before THEN RETURN jsonb_build_object('ok', false, 'error', 'CHANGED_MEANWHILE'); END IF;
  UPDATE "BusinessOrder" SET address_sealed = p_sealed, updated_at = clock_timestamp(),
    delivery = coalesce(o.delivery, '{}'::jsonb) || jsonb_build_object('rev', coalesce((o.delivery->>'rev')::integer, 0) + 1, 'last', jsonb_build_object('step', 'address'), 'from', NULL)
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(o));
END $function$;

REVOKE ALL ON FUNCTION public.move_order_shipping(uuid, text, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_order_shipping(uuid, text, integer, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.move_order_delivery(uuid, text, integer, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_order_delivery(uuid, text, integer, uuid, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.correct_order_address(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_order_address(uuid, text, text) TO service_role;

COMMIT;
