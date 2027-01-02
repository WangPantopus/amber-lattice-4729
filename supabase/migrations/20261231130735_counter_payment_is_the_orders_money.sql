-- Backwards compatible: yes. Two new functions and one index; seven functions replaced with the same signature, owner and grants. An order with no
-- counter payment or payment link of its own (BusinessInvoice.business_order_id, 20261231130642) is treated and counted exactly as before.
--
-- A pay-at-pickup order that was paid at the counter's QR code or by a payment link opened from it:
--   it is not called off, or closed as not picked up, while that money is here: it is refunded first;
--   its money is not recorded a second time, and it is handed over as paid, unless all of that money is on its way back;
--   it is one sale everywhere, its payment, also after a refund: money the shop says it took counts only from after a refund in full;
--   a link nobody paid closes with the order.
-- Bodies from: transition_business_order 20261229401190; hand_over_business_order and record_counter_payment 20261229400610; business_sales 20261231130650;
-- business_insights_other_sales 20261227201500; business_insights_busy 20261229000650; business_mail_people 20261229400860.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS business_invoice_order_idx ON public."BusinessInvoice" (business_order_id) WHERE business_order_id IS NOT NULL;

-- The card payments that were opened from these orders, as they stand:
--   'moving'      held, or being charged now;
--   'paid'        in, and something of it stays;
--   'going_back'  nothing of it will stay, and the last of it isn't back yet: a refund of all that is left, or a hold that is being let go (paid_at
--                 is null then);
--   'back'        all of it returned, at back_at: when its last refund was made, or, where the bank took the rest in a dispute, when that was noted.
-- One never charged isn't here. No search_path of its own, so that the queries below can take it in.
CREATE OR REPLACE FUNCTION public.order_app_payments(p_order_ids uuid[])
RETURNS TABLE (order_id uuid, payment_id uuid, invoice_id uuid, state text, paid_at timestamptz, amount_cents bigint, refunded_cents bigint, back_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT i.business_order_id, p.id, i.id,
         CASE WHEN p.payment_status IN ('authorized', 'capture_pending') THEN 'moving'
              WHEN p.payment_status = 'refunded_full' OR coalesce(p.refunded_amount, 0) >= p.amount_total THEN 'back'
              WHEN p.payment_status = 'refund_pending' AND (p.captured_at IS NULL OR coalesce(p.refunded_amount, 0)
                + (SELECT coalesce(sum(r.amount_cents), 0) FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status IN ('pending', 'requires_action'))
                -- Asked for, and Stripe's answer not noted yet: once it is, the line above has it.
                + (SELECT coalesce(sum(q.amount_cents), 0) FROM public."PaymentRefundRequest" q WHERE q.payment_id = p.id AND q.operation = 'refund'
                     AND q.status IN ('pending', 'requires_action') AND NOT EXISTS (SELECT 1 FROM public."PaymentRefundReceipt" r WHERE r.request_id = q.id))
                >= p.amount_total) THEN 'going_back'
              ELSE 'paid' END,
         p.captured_at, p.amount_total::bigint, coalesce(p.refunded_amount, 0)::bigint,
         CASE WHEN p.payment_status = 'refunded_full' OR coalesce(p.refunded_amount, 0) >= p.amount_total THEN
           -- Stripe says it in whole seconds: the end of that second, or one made right after the handover would seem to come before it.
           coalesce((SELECT CASE WHEN sum(r.amount_cents) >= p.amount_total THEN max(r.provider_created_at) + interval '999 milliseconds' END
                       FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status = 'succeeded'), p.updated_at) END
    FROM public."BusinessInvoice" i JOIN public."Payment" p ON p.id = i.payment_id
   WHERE i.business_order_id = ANY (p_order_ids)
     AND (p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'refund_pending', 'disputed')
          OR (p.payment_status IN ('authorized', 'capture_pending') AND i.status <> 'void'))
$$;
REVOKE ALL ON FUNCTION public.order_app_payments(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_app_payments(uuid[]) TO service_role;

-- Asked right before the card is charged (orderPayment.checkOpen). It waits for whoever is calling the order off or recording its money this moment,
-- and they wait for it: of the two, the later one always sees the other.
CREATE OR REPLACE FUNCTION public.order_for_its_card(p_order_id uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
  SELECT jsonb_build_object('status', o.status, 'counter_paid_at', o.counter_paid_at, 'pickup_code_required', o.pickup_code_required)
    FROM public."BusinessOrder" o WHERE o.id = p_order_id FOR SHARE
$$;
REVOKE ALL ON FUNCTION public.order_for_its_card(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_for_its_card(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_back jsonb; v_prep integer;
  v_deadline timestamptz;
  v_intent text;
  v_payment_status text;
  v_claim public."OfferRedemption";
  v_moving boolean; v_going boolean; v_closed jsonb := '[]'::jsonb; v_app jsonb;
  v_now timestamptz := now(); v_stale boolean := coalesce((p_patch->>'nobody_closed_it')::boolean, false);
BEGIN
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'transition_business_order: p_patch must be an object'; END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown FROM jsonb_object_keys(p) k
   WHERE k <> ALL (ARRAY['payment_id', 'coupon_redemption_id', 'prep_minutes', 'ready_by_at', 'accept_deadline_at',
     'sms_reminder_sent_at', 'accepted_by_user_id', 'decline_reason', 'external_provider', 'external_order_id',
     'external_sync_error', 'customer_user_id', 'guest_email', 'guest_name', 'guest_token_hash', 'location_id',
     'fee_basis', 'way_in', 'handed_over_by_user_id', 'nobody_closed_it']);
  IF v_unknown IS NOT NULL THEN RAISE EXCEPTION 'transition_business_order: p_patch cannot set %', v_unknown; END IF;
  IF p_to_status IS NOT NULL AND p_to_status NOT IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready',
      'completed', 'declined', 'cancelled', 'expired', 'no_show') THEN
    RAISE EXCEPTION 'transition_business_order: % is not an order status', p_to_status; END IF;

  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  -- Already there (a webhook and the buyer's own confirmation, two taps): nothing more to do, and nothing to do twice.
  IF o.status = p_to_status THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o), 'restored_items', '[]'::jsonb); END IF;
  IF coalesce(cardinality(p_from_statuses), 0) > 0 AND NOT (o.status = ANY (p_from_statuses)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  IF p_to_status IS NOT NULL THEN
    v_legal := CASE o.status
      WHEN 'pending_payment' THEN p_to_status IN ('placed', 'expired', 'cancelled')
      WHEN 'placed' THEN p_to_status IN ('accepted', 'declined', 'expired', 'cancelled')
      WHEN 'accepted' THEN p_to_status IN ('preparing', 'ready', 'cancelled')
      WHEN 'preparing' THEN p_to_status IN ('ready', 'cancelled')
      -- Only an order to be paid at pickup can be a no-show: a prepaid one is already paid for.
      WHEN 'ready' THEN p_to_status IN ('completed', 'cancelled') OR (p_to_status = 'no_show' AND o.payment_mode = 'pay_at_pickup')
      ELSE false END;
    IF NOT v_legal THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  END IF;

  -- An order with a pickup code is picked up by its code (hand_over_business_order) and in no other way, whoever asks. The clock alone may
  -- close one that nobody did, a day after it was accepted and past its pickup time, as never confirmed; and as completed only when
  -- its money is known to be in: by card or gift card, or recorded at the counter.
  IF v_stale AND NOT (o.pickup_code_required AND o.accepted_at <= v_now - interval '1 day'
                      AND coalesce(o.pickup_window_end_at, o.accepted_at) <= v_now - interval '1 day') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_STALE', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  IF p_to_status = 'completed' AND o.pickup_code_required
     AND NOT (v_stale AND (o.payment_mode = 'prepaid' OR o.counter_paid_at IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.order_app_payments(ARRAY[o.id]) a WHERE a.state = 'paid'))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PICKUP_CODE_REQUIRED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  -- Money taken at the counter is given back, and taken off the order, before the order can end without it.
  IF p_to_status IN ('cancelled', 'no_show') AND o.counter_paid_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COUNTER_PAID', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  -- Its own counter payment or payment link (BusinessInvoice.business_order_id). Money that came in by it goes back first, by a refund; one that
  -- is being charged this moment ends first; one that nobody paid is closed with the order, and a charge that still gets through is given back.
  IF o.payment_mode = 'pay_at_pickup' AND p_to_status IN ('completed', 'cancelled', 'no_show', 'declined', 'expired') THEN
    PERFORM 1 FROM public."BusinessInvoice" i WHERE i.business_order_id = o.id AND i.status <> 'void' FOR UPDATE;
    SELECT (jsonb_agg(to_jsonb(a)) FILTER (WHERE a.state = 'paid'))->0, coalesce(bool_or(a.state = 'moving'), false), coalesce(bool_or(a.state = 'going_back'), false) INTO v_app, v_moving, v_going
      FROM public.order_app_payments(ARRAY[o.id]) a;
    IF v_app IS NOT NULL AND p_to_status <> 'completed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PAID_IN_APP', 'current_status', o.status, 'order', to_jsonb(o), 'app_payment', v_app); END IF;
    IF v_app IS NULL AND v_going THEN
      RETURN jsonb_build_object('ok', false, 'error', 'REFUND_IN_PROGRESS', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
    IF v_moving AND NOT v_stale THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_IN_PROGRESS', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
    IF p_to_status <> 'completed' THEN
      WITH shut AS (
        UPDATE public."BusinessInvoice" i SET status = 'void', checkout_hold_until = NULL
         WHERE i.business_order_id = o.id AND i.status IN ('sent', 'viewed', 'overdue') RETURNING i.id, i.payment_id)
      SELECT coalesce(jsonb_agg(to_jsonb(shut)), '[]'::jsonb) INTO v_closed FROM shut;
    END IF;
  END IF;


  -- Bind a scheduled coupon to the actual order before releasing it to the shop.
  -- The existing payment webhook can also finish a charge that happened before
  -- placement. It must still match this sale, but it needs no new reservation.
  IF p_to_status = 'placed' AND o.scheduled_for_at IS NOT NULL
     AND (o.coupon_redemption_id IS NOT NULL OR p->>'coupon_redemption_id' IS NOT NULL) THEN
    IF o.payment_mode IS DISTINCT FROM 'prepaid'
       OR p ?| ARRAY['payment_id','coupon_redemption_id','customer_user_id','location_id','prep_minutes'] THEN
      RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
    END IF;
    SELECT pay.stripe_payment_intent_id, pay.payment_status INTO v_intent, v_payment_status
      FROM public."Payment" pay
     WHERE pay.id = o.payment_id AND pay.dispute_id IS NULL AND coalesce(pay.refunded_amount, 0) = 0
       AND pay.sold_type = 'catalog_order' AND pay.sold_id = o.id
       AND pay.payee_id = o.business_user_id AND pay.payer_id = o.customer_user_id
       AND pay.amount_total = o.total_cents - coalesce(o.gift_card_applied_cents, 0) AND pay.amount_total > 0
       AND pay.metadata->>'type' = 'catalog_order' AND pay.metadata->>'order_id' = o.id::text
       AND pay.metadata->>'offer_redemption_id' = o.coupon_redemption_id::text
       AND pay.metadata->>'business_user_id' = o.business_user_id::text
       FOR UPDATE;
    -- A pending processor result is not a lost coupon. The caller cancels
    -- on COUPON_INVALID, so return the pending order for a later read.
    IF FOUND AND (v_payment_status IS NULL OR v_payment_status IN ('authorize_pending', 'capture_pending')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_IN_PROGRESS', 'current_status', o.status, 'order', to_jsonb(o));
    END IF;
    IF NOT FOUND OR nullif(btrim(v_intent), '') IS NULL OR v_payment_status NOT IN
       ('authorized', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
    END IF;
    IF v_payment_status = 'authorized' THEN
      v_deadline := (p->>'accept_deadline_at')::timestamptz;
      SELECT * INTO v_claim FROM public."OfferRedemption" WHERE id = o.coupon_redemption_id FOR UPDATE;
      IF NOT FOUND OR v_claim.merchant_id IS DISTINCT FROM o.business_user_id
         OR v_claim.status IS DISTINCT FROM 'reserved' OR v_claim.reserved_payment_intent_id IS DISTINCT FROM v_intent
         OR v_deadline IS NULL OR v_deadline <= clock_timestamp() OR v_deadline > clock_timestamp() + interval '5 days'
         OR o.prep_minutes IS NULL OR o.prep_minutes < 1
         OR v_deadline > o.scheduled_for_at - make_interval(mins => o.prep_minutes) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'COUPON_INVALID', 'current_status', o.status);
      END IF;
      -- While authorization stands the original claim survives the short
      -- checkout timer. Never reacquire an expired or replaced claim.
      UPDATE public."OfferRedemption"
         SET reserved_until = greatest(reserved_until, v_deadline + interval '10 minutes')
       WHERE id = v_claim.id;
    END IF;
  END IF;

  -- An order that a gift card pays, whole or in part, is accepted only while that card's purchase stands. The purchase is
  -- held against a change until this step is saved: a refund is either seen here, or comes after the accept.
  IF p_to_status = 'accepted' AND o.gift_card_id IS NOT NULL AND o.gift_card_applied_cents > 0
     AND NOT public.gift_card_purchase_stands(o.gift_card_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'GIFT_CARD_ENDED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;

  IF p_to_status IN ('declined', 'cancelled', 'expired') THEN
    -- The same lock order as place_business_order: catalog rows by id.
    PERFORM 1 FROM "BusinessCatalogItem" c
      WHERE c.id IN (SELECT i.catalog_item_id FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented)
      ORDER BY c.id FOR UPDATE;
    SELECT jsonb_agg(jsonb_build_object('catalog_item_id', i.catalog_item_id, 'quantity', i.quantity, 'selected_modifiers', i.selected_modifiers))
      INTO v_back FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented AND i.catalog_item_id IS NOT NULL;
    -- An item that counts each size (or place) by itself gets back only what still has a count there: a size that is gone takes nothing back.
    WITH back AS (
      SELECT l.catalog_item_id AS item_id, sum(l.quantity) FILTER (WHERE s.split IS NULL OR w.cell IS NOT NULL)::integer AS quantity,
          public.catalog_stock_moved(s.split, v_back, l.catalog_item_id, o.location_id, 1) AS split
        FROM jsonb_to_recordset(v_back) AS l(catalog_item_id uuid, quantity integer, selected_modifiers jsonb)
        JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id
        CROSS JOIN LATERAL (SELECT public.catalog_stock_split(c) AS split) s
        CROSS JOIN LATERAL public.catalog_stock_cell(s.split, l.selected_modifiers, o.location_id) w
       GROUP BY l.catalog_item_id, s.split),
    given AS (
      -- An item this order (or another) emptied is on sale again once something is back.
      UPDATE "BusinessCatalogItem" c
         SET stock_quantity = c.stock_quantity + b.quantity, updated_at = now(),
             details = CASE WHEN b.split IS NULL THEN c.details ELSE jsonb_set(c.details, '{stock_split}', b.split) END,
             in_stock = c.in_stock OR (b.split IS NULL AND c.stock_quantity = 0)
               OR (b.split IS NOT NULL AND NOT public.catalog_stock_sellable(c.details->'stock_split', c.modifiers) AND public.catalog_stock_sellable(b.split, c.modifiers))
        FROM back b WHERE b.quantity > 0 AND c.id = b.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL
      RETURNING c.id, b.quantity)
    SELECT coalesce(jsonb_agg(jsonb_build_object('catalog_item_id', g.id, 'quantity', g.quantity) ORDER BY g.id), '[]'::jsonb)
      INTO v_restored FROM given g;
    -- The mark that makes it once: a line gives its stock back and is never asked again.
    UPDATE "BusinessOrderItem" i SET stock_decremented = false WHERE i.order_id = o.id AND i.stock_decremented;
  END IF;

  v_prep := CASE WHEN p ? 'prep_minutes' THEN (p->>'prep_minutes')::integer ELSE o.prep_minutes END;
  UPDATE "BusinessOrder" b SET
    status = coalesce(p_to_status, b.status),
    payment_id = CASE WHEN p ? 'payment_id' THEN (p->>'payment_id')::uuid ELSE b.payment_id END,
    coupon_redemption_id = CASE WHEN p ? 'coupon_redemption_id' THEN (p->>'coupon_redemption_id')::uuid ELSE b.coupon_redemption_id END,
    prep_minutes = v_prep,
    ready_by_at = CASE WHEN p ? 'ready_by_at' THEN (p->>'ready_by_at')::timestamptz
      WHEN p_to_status = 'accepted' AND v_prep IS NOT NULL THEN v_now + make_interval(mins => v_prep) ELSE b.ready_by_at END,
    accept_deadline_at = CASE WHEN p ? 'accept_deadline_at' THEN (p->>'accept_deadline_at')::timestamptz
      WHEN p_to_status = 'placed' THEN coalesce(b.accept_deadline_at, v_now + public.business_order_accept_timeout(b.business_user_id))
      ELSE b.accept_deadline_at END,
    sms_reminder_sent_at = CASE WHEN p ? 'sms_reminder_sent_at' THEN (p->>'sms_reminder_sent_at')::timestamptz ELSE b.sms_reminder_sent_at END,
    accepted_by_user_id = CASE WHEN p ? 'accepted_by_user_id' THEN (p->>'accepted_by_user_id')::uuid ELSE b.accepted_by_user_id END,
    decline_reason = CASE WHEN p ? 'decline_reason' THEN p->>'decline_reason' ELSE b.decline_reason END,
    external_provider = CASE WHEN p ? 'external_provider' THEN p->>'external_provider' ELSE b.external_provider END,
    external_order_id = CASE WHEN p ? 'external_order_id' THEN p->>'external_order_id' ELSE b.external_order_id END,
    external_sync_error = CASE WHEN p ? 'external_sync_error' THEN p->>'external_sync_error' ELSE b.external_sync_error END,
    customer_user_id = CASE WHEN p ? 'customer_user_id' THEN (p->>'customer_user_id')::uuid ELSE b.customer_user_id END,
    guest_email = CASE WHEN p ? 'guest_email' THEN p->>'guest_email' ELSE b.guest_email END,
    guest_name = CASE WHEN p ? 'guest_name' THEN p->>'guest_name' ELSE b.guest_name END,
    guest_token_hash = CASE WHEN p ? 'guest_token_hash' THEN p->>'guest_token_hash' ELSE b.guest_token_hash END,
    location_id = CASE WHEN p ? 'location_id' THEN (p->>'location_id')::uuid ELSE b.location_id END,
    fee_basis = CASE WHEN p ? 'fee_basis' THEN p->>'fee_basis' ELSE b.fee_basis END,
    way_in = CASE WHEN p ? 'way_in' THEN p->>'way_in' ELSE b.way_in END,
    pickup_proof = CASE WHEN v_stale AND p_to_status IN ('completed', 'no_show') THEN 'unconfirmed' WHEN p_to_status = 'completed' THEN 'none' ELSE b.pickup_proof END,
    handed_over_by_user_id = CASE WHEN p ? 'handed_over_by_user_id' THEN (p->>'handed_over_by_user_id')::uuid ELSE b.handed_over_by_user_id END,
    placed_at = CASE WHEN p_to_status = 'placed' THEN coalesce(b.placed_at, v_now) ELSE b.placed_at END,
    accepted_at = CASE WHEN p_to_status = 'accepted' THEN v_now ELSE b.accepted_at END,
    ready_at = CASE WHEN p_to_status = 'ready' THEN v_now ELSE b.ready_at END,
    completed_at = CASE WHEN p_to_status = 'completed' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_to_status IN ('completed', 'declined', 'cancelled', 'expired', 'no_show') THEN v_now ELSE b.closed_at END,
    updated_at = v_now
  WHERE b.id = o.id RETURNING * INTO o;

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored, 'closed_invoices', v_closed);
END $function$;

CREATE OR REPLACE FUNCTION public.hand_over_business_order(p_order_id uuid, p_matches boolean, p_code_version integer, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  o "BusinessOrder"; v_now timestamptz; v_until timestamptz; v_why text;
BEGIN
  IF p_matches IS NULL OR p_code_version IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'hand_over_business_order: p_matches, p_code_version and p_actor are required'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  -- Asked again now that the order is locked: someone taken off the team a moment ago hands nothing over.
  IF NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;
  v_now := clock_timestamp();
  IF NOT o.pickup_code_required THEN RETURN jsonb_build_object('ok', false, 'error', 'NO_CODE', 'current_status', o.status); END IF;
  -- The same tap again, or a lost answer: it was handed over with this very code, and nothing happens twice.
  IF o.status = 'completed' AND o.pickup_proof = 'code' AND p_matches AND p_code_version = o.pickup_code_version THEN
    RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status IN ('accepted', 'preparing') THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_READY', 'current_status', o.status); END IF;
  IF o.status <> 'ready' THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status); END IF;
  -- Closed for a while: not even the right code is told from a wrong one.
  IF o.pickup_code_locked_until > v_now THEN RETURN jsonb_build_object('ok', false, 'error', 'CODE_LOCKED', 'locked_until', to_jsonb(o.pickup_code_locked_until)); END IF;
  IF o.payment_mode = 'pay_at_pickup' AND o.counter_paid_at IS NULL THEN
    -- Paid by card (order_app_payments), and that money stays: nothing to record. On its way back, or still being charged, it is not handed over.
    SELECT CASE WHEN bool_or(a.state = 'paid') THEN NULL WHEN bool_or(a.state = 'going_back') THEN 'REFUND_IN_PROGRESS'
                WHEN bool_or(a.state = 'moving') THEN 'PAYMENT_IN_PROGRESS' ELSE 'PAYMENT_NOT_RECORDED' END INTO v_why
      FROM public.order_app_payments(ARRAY[o.id]) a;
    IF v_why IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v_why, 'current_status', o.status); END IF;
  END IF;
  IF NOT p_matches OR p_code_version <> o.pickup_code_version THEN
    IF o.pickup_code_tries >= 4 THEN
      v_until := v_now + interval '15 minutes';
      UPDATE "BusinessOrder" SET pickup_code_tries = 0, pickup_code_locked_until = v_until WHERE id = o.id;
      RETURN jsonb_build_object('ok', false, 'error', 'CODE_LOCKED', 'locked_until', to_jsonb(v_until), 'just_now', true);
    END IF;
    UPDATE "BusinessOrder" SET pickup_code_tries = o.pickup_code_tries + 1, pickup_code_locked_until = NULL WHERE id = o.id;
    RETURN jsonb_build_object('ok', false, 'error', 'WRONG_CODE', 'tries_left', 4 - o.pickup_code_tries);
  END IF;
  UPDATE "BusinessOrder" SET status = 'completed', pickup_proof = 'code', handed_over_by_user_id = p_actor, completed_at = v_now, closed_at = v_now,
    pickup_code_tries = 0, pickup_code_locked_until = NULL, updated_at = v_now WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

CREATE OR REPLACE FUNCTION public.record_counter_payment(p_order_id uuid, p_actor uuid, p_paid boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder"; v_app jsonb; v_moving boolean; v_going boolean;
BEGIN
  IF p_actor IS NULL OR p_paid IS NULL THEN RAISE EXCEPTION 'record_counter_payment: p_actor and p_paid are required'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  -- Asked again now that the order is locked: someone taken off the team a moment ago records nothing.
  IF NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;
  -- An order from before the codes keeps its one tap, which already says it was paid: nothing is recorded beside it.
  IF NOT o.pickup_code_required THEN RETURN jsonb_build_object('ok', false, 'error', 'NO_CODE', 'current_status', o.status); END IF;
  IF o.payment_mode <> 'pay_at_pickup' THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AT_PICKUP', 'current_status', o.status); END IF;
  IF (o.counter_paid_at IS NOT NULL) = p_paid THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status); END IF;
  -- Its card payment has it paid already, or is about to: money is not taken twice.
  IF p_paid THEN
    SELECT (jsonb_agg(to_jsonb(a)) FILTER (WHERE a.state = 'paid'))->0, coalesce(bool_or(a.state = 'moving'), false), coalesce(bool_or(a.state = 'going_back'), false) INTO v_app, v_moving, v_going
      FROM public.order_app_payments(ARRAY[o.id]) a;
    IF v_app IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'PAID_IN_APP', 'current_status', o.status, 'app_payment', v_app); END IF;
    IF v_going THEN RETURN jsonb_build_object('ok', false, 'error', 'REFUND_IN_PROGRESS', 'current_status', o.status); END IF;
    IF v_moving THEN RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_IN_PROGRESS', 'current_status', o.status); END IF;
  END IF;
  UPDATE "BusinessOrder" SET counter_paid_at = CASE WHEN p_paid THEN clock_timestamp() END, counter_paid_by_user_id = CASE WHEN p_paid THEN p_actor END,
    updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

CREATE OR REPLACE FUNCTION public.business_sales(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_user_id uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, sold_at timestamptz, kind text, gross_cents bigint, kept_cents bigint, gift_cents bigint,
               visit text, sold_type text, order_id uuid, booking_id uuid)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  -- The mail aggregate has the same pickup rule. Its helper is private to
  -- its owner, so keep this invoker's grants and apply the rule here once.
  -- A null proof on a completed order predates handover recording. A code
  -- or a staff handover still counts after the normal deadline. Allow the
  -- same minute of clock skew as orderViews.unconfirmed.
  WITH orders AS NOT MATERIALIZED (
    SELECT o.*,
           o.fulfillment_mode NOT IN ('pickup', 'curbside') OR (
             o.status = 'completed' AND (
               o.pickup_proof IS NULL OR o.pickup_proof = 'code'
               OR (o.pickup_proof = 'none' AND (
                 o.handed_over_by_user_id IS NOT NULL OR o.completed_at IS NULL
                 OR coalesce(o.completed_at < greatest(o.accepted_at, o.pickup_window_end_at) + interval '1439 minutes', false)
               ))
             )
           ) AS counts_as_visit
      FROM public."BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id
  ), paid AS (
    -- What was taken: of a task that ended with a late-cancel or no-show fee, the fee and not the whole hold.
    SELECT p.*, f.took, COALESCE(p.captured_at, p.payment_succeeded_at, p.created_at) AS at
      FROM "Payment" p
      CROSS JOIN LATERAL (
        SELECT CASE WHEN p.metadata #>> '{gig_fee,state}' = 'captured' AND p.amount_to_payee IS NOT NULL AND p.amount_total > 0
                     AND jsonb_typeof(p.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND p.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (p.metadata #>> '{gig_fee,fee_cents}')::bigint ELSE p.amount_total END AS took
      ) f
     WHERE (p.payee_id = p_business_user_id
            OR ((p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id))
       AND p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial',
                                'refunded_full', 'refund_pending', 'disputed')
       AND (p_user_id IS NULL OR p.payer_id = p_user_id)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at IS NULL AND p_user_id IS NOT NULL))
  )
  SELECT p.payer_id, p.at, 'payment',
         COALESCE(p.took, 0)::bigint,
         CASE WHEN p.payment_status = 'refunded_full' THEN 0 ELSE GREATEST(0, COALESCE(p.took, 0) - COALESCE(p.refunded_amount, 0)) END::bigint,
         0::bigint,
         CASE
           WHEN p.sold_type IN ('tip', 'plan_tip', 'invoice_tip', 'booking_tip') OR p.payment_type = 'tip' THEN NULL
           WHEN p.payment_status NOT IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
             OR COALESCE(p.took, 0) - COALESCE(p.refunded_amount, 0) <= 0 THEN NULL
           -- A card capture is still a receipt. Only the matching order
           -- can establish a visit, even for a repeated payment attempt.
           WHEN p.sold_type = 'catalog_order' AND purchase.counts_as_visit IS NOT TRUE THEN NULL
           -- Paid at the counter or by a link that was opened from an order: that order is the visit, once it was picked up.
           WHEN bill.business_order_id IS NOT NULL THEN CASE WHEN collected.counts_as_visit AND collected.status = 'completed' THEN 'order:' || collected.id END
           WHEN bill.quote_id IS NOT NULL THEN 'quote:' || bill.quote_id
           WHEN COALESCE(p.booking_id, booked.id) IS NOT NULL THEN 'booking:' || COALESCE(p.booking_id, booked.id)
           ELSE 'payment:' || p.id
         END,
         p.sold_type,
         CASE WHEN p.sold_type = 'catalog_order' THEN p.sold_id ELSE bill.business_order_id END,
         COALESCE(p.booking_id, booked.id)
    FROM paid p
    LEFT JOIN orders purchase ON p.sold_type = 'catalog_order' AND purchase.id = p.sold_id AND purchase.payment_id = p.id
      AND purchase.customer_user_id IS NOT DISTINCT FROM p.payer_id
    LEFT JOIN "BusinessInvoice" bill ON p.sold_type IN ('invoice', 'pay_link') AND bill.id = p.sold_id
    LEFT JOIN orders collected ON collected.id = bill.business_order_id
    LEFT JOIN LATERAL (
      SELECT b.id FROM "Booking" b
       WHERE bill.id IS NOT NULL AND bill.quote_id IS NULL AND b.owner_type = 'business' AND b.owner_id = p_business_user_id
         AND b.balance_invoice_id = bill.id LIMIT 1
    ) booked ON true
  UNION ALL
  SELECT o.customer_user_id, o.completed_at, 'pickup', o.total_cents::bigint, o.total_cents::bigint, 0::bigint,
         'order:' || o.id, 'catalog_order', o.id, NULL::uuid
    FROM orders o
   WHERE o.counts_as_visit AND o.payment_mode = 'pay_at_pickup' AND o.status = 'completed'
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.completed_at >= p_from AND o.completed_at < p_to
     -- Not one that was paid in the app: its payment is above. Given back in full, only money the shop took after that counts here.
     AND NOT EXISTS (SELECT 1 FROM public.order_app_payments(ARRAY[o.id]) a WHERE a.state = 'paid' OR (a.state = 'going_back' AND a.paid_at IS NOT NULL) OR (a.state = 'back' AND a.back_at >= coalesce(o.counter_paid_at, o.completed_at)))
  UNION ALL
  -- Preserve the gift redemption at acceptance, independently of pickup.
  SELECT o.customer_user_id, o.accepted_at, 'covered', 0::bigint, 0::bigint, o.gift_card_applied_cents::bigint,
         CASE WHEN o.counts_as_visit THEN 'order:' || o.id END, 'catalog_order', o.id, NULL::uuid
    FROM orders o
   WHERE o.payment_mode = 'prepaid' AND o.payment_id IS NULL
     AND o.status IN ('accepted', 'preparing', 'ready', 'completed') AND o.gift_card_applied_cents >= o.total_cents
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.accepted_at >= p_from AND o.accepted_at < p_to;
$$;

CREATE OR REPLACE FUNCTION public.business_insights_other_sales(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'pickup_cents', COALESCE(sum(s.gross_cents) FILTER (WHERE s.kind = 'pickup'), 0),
    'pickup_orders', count(*) FILTER (WHERE s.kind = 'pickup'),
    'covered_orders', count(*) FILTER (WHERE s.kind = 'covered'),
    'covered_cents', COALESCE(sum(s.gift_cents) FILTER (WHERE s.kind = 'covered'), 0),
    'previous_pickup_cents', (SELECT COALESCE(sum(o.total_cents), 0) FROM "BusinessOrder" o
                               WHERE o.business_user_id = p_business_user_id AND o.payment_mode = 'pay_at_pickup'
                                 AND o.status = 'completed' AND o.completed_at >= p_prev_from AND o.completed_at < p_prev_to
                                 AND NOT EXISTS (SELECT 1 FROM public.order_app_payments(ARRAY[o.id]) a WHERE a.state = 'paid' OR (a.state = 'going_back' AND a.paid_at IS NOT NULL) OR (a.state = 'back' AND a.back_at >= coalesce(o.counter_paid_at, o.completed_at))))
  ) FROM public.business_sales(p_business_user_id, p_from, p_to) s;
$$;

CREATE OR REPLACE FUNCTION public.business_insights_busy(p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH came AS (
    SELECT COALESCE(o.scheduled_for_at, o.placed_at) AS at FROM "BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id AND o.status IN ('accepted', 'preparing', 'ready', 'completed')
       AND o.placed_at >= p_from AND o.placed_at < p_to
    UNION ALL
    SELECT b.start_at FROM "Booking" b
     WHERE b.owner_type = 'business' AND b.owner_id = p_business_user_id AND b.cohost_of_booking_id IS NULL
       AND b.status IN ('confirmed', 'completed', 'no_show') AND b.start_at >= p_from AND b.start_at < p_to
    UNION ALL
    SELECT s.sold_at FROM public.business_sales(p_business_user_id, p_from, p_to) s
     WHERE s.kind = 'payment' AND s.visit IS NOT NULL AND s.sold_type = 'pay_link' AND s.booking_id IS NULL AND s.order_id IS NULL
  ),
  away AS (
    SELECT o.placed_at AS at FROM "BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id AND o.status IN ('declined', 'expired') AND o.placed_at >= p_from AND o.placed_at < p_to
  )
  SELECT jsonb_build_object(
    'came', COALESCE((SELECT jsonb_agg(jsonb_build_array(x.dow, x.hour, x.n)) FROM (
        SELECT extract(dow FROM at AT TIME ZONE p_tz)::int AS dow, extract(hour FROM at AT TIME ZONE p_tz)::int AS hour, count(*) AS n
          FROM came GROUP BY 1, 2) x), '[]'::jsonb),
    'away', COALESCE((SELECT jsonb_agg(jsonb_build_array(x.dow, x.hour, x.n)) FROM (
        SELECT extract(dow FROM at AT TIME ZONE p_tz)::int AS dow, extract(hour FROM at AT TIME ZONE p_tz)::int AS hour, count(*) AS n
          FROM away GROUP BY 1, 2) x), '[]'::jsonb),
    'hours', COALESCE((SELECT jsonb_agg(jsonb_build_array(h.day_of_week, to_char(h.open_time, 'HH24:MI'), to_char(h.close_time, 'HH24:MI'), h.is_closed))
        FROM "BusinessHours" h JOIN "BusinessLocation" l ON l.id = h.location_id
       WHERE l.business_user_id = p_business_user_id AND l.is_active = true), '[]'::jsonb)
  );
$$;

CREATE OR REPLACE FUNCTION public.business_mail_people(p_business_user_id uuid, p_since timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH orders AS (
    SELECT DISTINCT ON (coupon_redemption_id, payment_id) coupon_redemption_id, payment_id, id, customer_user_id
    FROM public."BusinessOrder" WHERE business_user_id = p_business_user_id AND coupon_redemption_id IS NOT NULL
    ORDER BY coupon_redemption_id, payment_id, created_at DESC, id
  ),
  uses AS (
    SELECT r.id, coalesce(p.payer_id, o.customer_user_id, r.user_id) AS user_id, r.redeemed_at AS at, r.payment_id, r.booking_id, o.id AS order_id,
      r.verified_by_user_id IS NOT NULL AS in_store
    FROM public.business_mail_kept_uses(p_business_user_id, p_since, NULL, NULL) kept
    JOIN public."OfferRedemption" r ON r.id = kept.redemption_id
    LEFT JOIN public."Payment" p ON p.id = r.payment_id
    LEFT JOIN orders o ON o.coupon_redemption_id = r.id AND o.payment_id IS NOT DISTINCT FROM r.payment_id
  ),
  online AS (SELECT * FROM uses WHERE NOT in_store AND user_id IS NOT NULL),
  people AS (SELECT DISTINCT user_id FROM online),
  -- Everything those people did with this business, whenever: once each, with the coupon use it belongs to.
  buys AS (
    SELECT p.payer_id AS user_id, coalesce(p.captured_at, p.payment_succeeded_at, p.created_at) AS at,
      (p.amount_total - coalesce(p.refunded_amount, 0))::bigint AS cents,
      EXISTS (SELECT 1 FROM public."OfferRedemption" x WHERE x.payment_id = p.id AND x.status = 'redeemed')
        OR EXISTS (SELECT 1 FROM public."BusinessOrder" o WHERE o.payment_id = p.id AND (o.discount_cents > 0 OR o.loyalty_reward_applied))
        OR coalesce(named.discount_cents > 0 OR named.loyalty_reward_applied, false) AS discounted,
      p.id AS payment_id, named.id AS order_id, NULL::uuid AS booking_id
    FROM public."Payment" p JOIN people q ON q.user_id = p.payer_id
    -- Paid at the counter or by a link that was opened from an order: it is that order.
    LEFT JOIN public."BusinessInvoice" bill ON bill.id = p.sold_id AND bill.payment_id = p.id AND bill.business_order_id IS NOT NULL
    LEFT JOIN public."BusinessOrder" named ON named.id = bill.business_order_id AND named.business_user_id = p_business_user_id
    WHERE (p.payee_id = p_business_user_id OR p.metadata->>'business_user_id' = p_business_user_id::text)
      AND p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
      AND p.amount_total - coalesce(p.refunded_amount, 0) > 0
      -- The same pickup rule applies to purchases before and after first use.
      AND NOT EXISTS (
        SELECT 1 FROM public."BusinessOrder" o
        WHERE o.payment_id = p.id AND o.business_user_id = p_business_user_id
          AND NOT public.business_mail_picked_up(o)
      )
      AND (named.id IS NULL OR public.business_mail_picked_up(named))
    UNION ALL
    SELECT o.customer_user_id, coalesce(o.completed_at, o.closed_at, o.created_at), o.total_cents::bigint,
      o.discount_cents > 0 OR coalesce(o.loyalty_reward_applied, false), NULL, o.id, NULL
    FROM public."BusinessOrder" o JOIN people q ON q.user_id = o.customer_user_id
    WHERE o.business_user_id = p_business_user_id AND o.payment_id IS NULL AND public.business_mail_picked_up(o)
      -- One paid in the app is its payment, above.
      AND NOT EXISTS (SELECT 1 FROM public.order_app_payments(ARRAY[o.id]) a WHERE a.state = 'paid' OR (a.state = 'going_back' AND a.paid_at IS NOT NULL) OR (a.state = 'back' AND a.back_at >= coalesce(o.counter_paid_at, o.completed_at, o.closed_at)))
    UNION ALL
    SELECT b.invitee_user_id, b.end_at, 0::bigint, false, NULL, NULL, b.id
    FROM public."Booking" b JOIN people q ON q.user_id = b.invitee_user_id
    WHERE b.owner_id = p_business_user_id AND b.status::text = 'completed' AND b.payment_id IS NULL
    UNION ALL
    -- A stamp given for an order or a payment is that order or payment, already counted above.
    SELECT c.user_id, (t.e->>'at')::timestamptz, 0::bigint, false, NULL, NULL, NULL
    FROM public."CustomerLoyaltyCard" c JOIN people q ON q.user_id = c.user_id
    CROSS JOIN LATERAL jsonb_array_elements(c.recent_events) AS t(e)
    WHERE c.business_user_id = p_business_user_id AND t.e->>'kind' = 'credit' AND NOT t.e ? 'reversed_at' AND t.e->>'at' IS NOT NULL
      AND coalesce(t.e->>'ref', '') !~ '^(order|payment):'
  ),
  -- The order and the later bill of a coupon's own purchase are that purchase, not a visit after it.
  own AS (
    SELECT u.id, u.user_id, u.at, u.payment_id, u.booking_id, u.order_id,
      (SELECT i.payment_id FROM public."Booking" b JOIN public."BusinessInvoice" i ON i.id = b.balance_invoice_id WHERE b.id = u.booking_id) AS rest_payment_id
    FROM online u
  ),
  marked AS (
    SELECT w.id, w.user_id, w.at,
      EXISTS (SELECT 1 FROM buys b WHERE b.user_id = w.user_id AND b.at < w.at
        AND b.payment_id IS DISTINCT FROM coalesce(w.payment_id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND (b.order_id IS NULL OR b.order_id IS DISTINCT FROM w.order_id)
        AND (b.booking_id IS NULL OR b.booking_id IS DISTINCT FROM w.booking_id)) AS known,
      row_number() OVER (PARTITION BY w.user_id ORDER BY w.at, w.id) AS nth,
      w.payment_id, w.rest_payment_id, w.order_id, w.booking_id
    FROM own w
  ),
  back AS (
    SELECT f.user_id, f.at, f.id, f.known,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '30 days') AS in30,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '30 days' AND NOT b.discounted) AS in30_plain,
      coalesce(sum(b.cents) FILTER (WHERE b.at <= f.at + interval '30 days'), 0)::bigint AS cents30,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '60 days') AS in60,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '90 days') AS in90
    FROM marked f
    LEFT JOIN buys b ON b.user_id = f.user_id AND b.at > f.at
      AND (b.payment_id IS NULL OR (b.payment_id IS DISTINCT FROM f.payment_id AND b.payment_id IS DISTINCT FROM f.rest_payment_id))
      AND (b.order_id IS NULL OR b.order_id IS DISTINCT FROM f.order_id)
      AND (b.booking_id IS NULL OR b.booking_id IS DISTINCT FROM f.booking_id)
    WHERE f.nth = 1
    GROUP BY f.user_id, f.at, f.id, f.known
  ),
  whole AS (
    SELECT (count(*) FILTER (WHERE at <= now() - interval '30 days')) / 10 * 10 AS n30, (count(*) FILTER (WHERE at <= now() - interval '60 days')) / 10 * 10 AS n60,
      (count(*) FILTER (WHERE at <= now() - interval '90 days')) / 10 * 10 AS n90
    FROM back
  ),
  ranked AS (SELECT b.*, row_number() OVER (ORDER BY b.at, b.id) AS place FROM back b)
  SELECT jsonb_build_object(
    'online', (SELECT count(*) FROM online), 'in_store', (SELECT count(*) FROM uses) - (SELECT count(*) FROM online),
    'new_people', count(*) FILTER (WHERE NOT known), 'known_people', count(*) FILTER (WHERE known),
    'd30_people', count(*) FILTER (WHERE place <= n30),
    'd30_back', count(*) FILTER (WHERE place <= n30 AND in30 > 0),
    'd30_plain', count(*) FILTER (WHERE place <= n30 AND in30_plain > 0),
    'd30_spent_cents', coalesce(sum(cents30) FILTER (WHERE place <= n30), 0)::bigint,
    'd60_people', count(*) FILTER (WHERE place <= n60),
    'd60_back', count(*) FILTER (WHERE place <= n60 AND in60 > 0),
    'd90_people', count(*) FILTER (WHERE place <= n90),
    'd90_back', count(*) FILTER (WHERE place <= n90 AND in90 > 0))
  FROM ranked CROSS JOIN whole;
$$;

REVOKE ALL ON FUNCTION public.business_mail_people(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_mail_people(uuid, timestamptz) TO service_role;

COMMIT;
