-- Handing over a pickup order (V2.1 M05, the founder, December 28, 2026): the customer says four digits and the shop types them; and money taken
-- at the counter is recorded on its own, once.
--
--   * An order placed with `pickup_code_required` is picked up only by its code, whichever app or endpoint asks. The mark is set as the order is
--     placed and never changes. Orders there are now, and those placed without it, are as they were: `false`, picked up with a tap.
--   * The code is never in the database. The server works it out from the order, `pickup_code_version` and its own key, compares it, and asks
--     hand_over_business_order, which counts the tries under the order's row lock: five wrong ones close it for 15 minutes.
--   * `pickup_proof` tells how an order came to be picked up: `code`; `none`, an order without a code; `unconfirmed`, one with a code that nobody
--     closed for a day. Null: before this migration. An unconfirmed one whose money was never recorded at the counter ends as `no_show`, so
--     no sale, visit, review or spending counts it anywhere; it isn't held against the customer either.
--
-- Backwards compatible: yes. New columns with constant defaults or none, three new functions, and new bodies for place_business_order and
-- transition_business_order with the same names, arguments, answers and privileges. A backend that sends none of the new keys gets what it always
-- got, plus `pickup_proof` 'none' on the orders it completes. No new table; the table stays closed to anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder"
  ADD COLUMN IF NOT EXISTS pickup_code_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pickup_code_version smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS pickup_code_tries smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pickup_code_locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS pickup_proof text,
  ADD COLUMN IF NOT EXISTS handed_over_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counter_paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS counter_paid_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL;
ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_pickup_proof;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_pickup_proof CHECK (pickup_proof IS NULL OR pickup_proof IN ('code', 'none', 'unconfirmed')) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_pickup_proof;
COMMENT ON COLUMN public."BusinessOrder".pickup_code_required IS 'Picked up only with the customer''s four digits. Set as the order is placed, for good.';
COMMENT ON COLUMN public."BusinessOrder".pickup_proof IS 'How it was picked up: code, none (an order without a code), unconfirmed (nobody closed it for a day).';
COMMENT ON COLUMN public."BusinessOrder".counter_paid_at IS 'When the shop recorded taking the money at the counter. Pantopus moved none of it.';

-- place_business_order: one more key, `pickup_code_required`. Nothing else in it changes.
CREATE OR REPLACE FUNCTION public.place_business_order(p_order jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_business uuid := (p_order->>'business_user_id')::uuid;
  v_request uuid := (p_order->>'client_request_id')::uuid;
  v_customer uuid := (p_order->>'customer_user_id')::uuid;
  v_guest_email text := nullif(btrim(p_order->>'guest_email'), '');
  v_payment_mode text := p_order->>'payment_mode';
  v_fulfillment text := coalesce(p_order->>'fulfillment_mode', 'pickup');
  v_status text;
  v_subtotal integer := (p_order->>'subtotal_cents')::integer;
  v_discount integer := coalesce((p_order->>'discount_cents')::integer, 0);
  v_tax integer := coalesce((p_order->>'tax_cents')::integer, 0);
  v_tip integer := coalesce((p_order->>'tip_cents')::integer, 0);
  v_total integer := (p_order->>'total_cents')::integer;
  v_now timestamptz := now();
  v_utc_day date := (now() AT TIME ZONE 'UTC')::date;
  v_day date := coalesce((p_order->>'order_day')::date, (now() AT TIME ZONE 'UTC')::date);
  v_lines jsonb; v_print jsonb; v_earlier_print jsonb; v_refused jsonb; v_number integer;
  earlier "BusinessOrder"; o "BusinessOrder";
BEGIN
  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' OR v_business IS NULL OR v_request IS NULL THEN
    RAISE EXCEPTION 'place_business_order: business_user_id and client_request_id are required'; END IF;
  IF v_payment_mode IS NULL OR v_payment_mode NOT IN ('prepaid', 'pay_at_pickup') THEN
    RAISE EXCEPTION 'place_business_order: payment_mode must be prepaid or pay_at_pickup'; END IF;
  v_status := coalesce(p_order->>'status', CASE WHEN v_payment_mode = 'prepaid' THEN 'pending_payment' ELSE 'placed' END);
  IF v_status <> (CASE WHEN v_payment_mode = 'prepaid' THEN 'pending_payment' ELSE 'placed' END) THEN
    RAISE EXCEPTION 'place_business_order: a % order cannot start as %', v_payment_mode, v_status; END IF;
  IF (v_customer IS NULL) = (v_guest_email IS NULL) THEN
    RAISE EXCEPTION 'place_business_order: exactly one of customer_user_id and guest_email is required'; END IF;
  IF v_subtotal IS NULL OR v_total IS NULL OR v_total <> v_subtotal - v_discount + v_tax + v_tip THEN
    RAISE EXCEPTION 'place_business_order: total_cents must be subtotal_cents - discount_cents + tax_cents + tip_cents'; END IF;
  -- A day somewhere on Earth is never more than one day from the UTC day.
  IF abs(v_day - v_utc_day) > 1 THEN
    RAISE EXCEPTION 'place_business_order: order_day must be the business''s own day today'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'place_business_order: p_items must be an array of 1 to 50 lines'; END IF;

  -- The lines, in the order given, with what may be left out filled in.
  SELECT jsonb_agg(jsonb_build_object(
      'ord', t.ord, 'catalog_item_id', t.e->>'catalog_item_id', 'quantity', (t.e->>'quantity')::integer,
      'unit_price_cents', (t.e->>'unit_price_cents')::integer, 'modifiers_cents', coalesce((t.e->>'modifiers_cents')::integer, 0),
      'selected_modifiers', coalesce(nullif(t.e->'selected_modifiers', 'null'::jsonb), '[]'::jsonb),
      'item_note', nullif(btrim(t.e->>'item_note'), ''), 'name_snapshot', nullif(btrim(t.e->>'name_snapshot'), ''),
      'kind_snapshot', nullif(btrim(t.e->>'kind_snapshot'), ''), 'external_item_id', t.e->>'external_item_id',
      'external_variation_id', t.e->>'external_variation_id') ORDER BY t.ord)
    INTO v_lines FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(e, ord);
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer, unit_price_cents integer, modifiers_cents integer)
              WHERE l.catalog_item_id IS NULL OR l.quantity IS NULL OR l.quantity NOT BETWEEN 1 AND 99
                 OR l.unit_price_cents IS NULL OR l.unit_price_cents < 0 OR l.modifiers_cents < 0) THEN
    RAISE EXCEPTION 'place_business_order: every line needs catalog_item_id, quantity 1 to 99 and unit_price_cents'; END IF;
  IF v_subtotal IS DISTINCT FROM (SELECT sum((l.unit_price_cents + l.modifiers_cents) * l.quantity)::integer
      FROM jsonb_to_recordset(v_lines) AS l(quantity integer, unit_price_cents integer, modifiers_cents integer)) THEN
    RAISE EXCEPTION 'place_business_order: subtotal_cents must be the sum of the lines'; END IF;
  -- What makes two carts the same, whatever order their lines come in.
  SELECT jsonb_agg(s.x ORDER BY s.x::text) INTO v_print
    FROM (SELECT jsonb_build_array(l.catalog_item_id, l.quantity, l.unit_price_cents, l.modifiers_cents, l.selected_modifiers, l.item_note) AS x
            FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer, unit_price_cents integer,
              modifiers_cents integer, selected_modifiers jsonb, item_note text)) s;

  -- One answer for a request id at a business: a double tap, a retry and a second device wait here in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order:' || v_business::text || ':' || v_request::text, 0));
  SELECT * INTO earlier FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND b.client_request_id = v_request;
  IF FOUND THEN
    SELECT jsonb_agg(s.x ORDER BY s.x::text) INTO v_earlier_print
      FROM (SELECT jsonb_build_array(i.catalog_item_id, i.quantity, i.unit_price_cents, i.modifiers_cents, i.selected_modifiers, i.item_note) AS x
              FROM "BusinessOrderItem" i WHERE i.order_id = earlier.id) s;
    IF earlier.customer_user_id IS DISTINCT FROM v_customer OR lower(earlier.guest_email) IS DISTINCT FROM lower(v_guest_email) THEN
      -- Someone else's order: its id is not theirs to learn.
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', NULL);
    END IF;
    IF earlier.payment_mode <> v_payment_mode OR earlier.fulfillment_mode <> v_fulfillment
       OR earlier.subtotal_cents <> v_subtotal OR earlier.discount_cents <> v_discount OR earlier.tax_cents <> v_tax
       OR earlier.tip_cents <> v_tip OR earlier.total_cents <> v_total OR v_earlier_print IS DISTINCT FROM v_print THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', earlier.id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'order', to_jsonb(earlier),
      'items', (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) FROM "BusinessOrderItem" i WHERE i.order_id = earlier.id));
  END IF;

  -- The catalog rows of the cart, locked in id order (as transition_business_order locks them) until this commits.
  PERFORM 1 FROM "BusinessCatalogItem" c
    WHERE c.id IN (SELECT l.catalog_item_id FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid))
    ORDER BY c.id FOR UPDATE;

  -- Every item that cannot be had, with what is left of it. An item on two lines is counted once, for both.
  SELECT jsonb_agg(jsonb_build_object('catalog_item_id', n.item_id, 'name', coalesce(c.name, n.name),
      'available', CASE WHEN c.id IS NULL OR c.status <> 'active' OR NOT c.is_orderable OR NOT c.in_stock THEN 0 ELSE c.stock_quantity END,
      'requested', n.quantity,
      'reason', CASE WHEN c.id IS NULL OR c.status <> 'active' OR NOT c.is_orderable OR NOT c.in_stock THEN 'unavailable' ELSE 'insufficient_stock' END)
      ORDER BY n.ord)
    INTO v_refused
    FROM (SELECT l.catalog_item_id AS item_id, sum(l.quantity)::integer AS quantity, min(l.ord) AS ord, min(l.name_snapshot) AS name
            FROM jsonb_to_recordset(v_lines) AS l(ord integer, catalog_item_id uuid, quantity integer, name_snapshot text) GROUP BY l.catalog_item_id) n
    LEFT JOIN "BusinessCatalogItem" c ON c.id = n.item_id AND c.business_user_id = v_business
   WHERE c.id IS NULL OR c.status <> 'active' OR NOT c.is_orderable OR NOT c.in_stock
      OR (c.track_inventory AND c.stock_quantity IS NOT NULL AND c.stock_quantity < n.quantity);
  IF v_refused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'OUT_OF_STOCK', 'items', v_refused); END IF;

  -- The price the buyer was shown is the price now.
  SELECT jsonb_agg(DISTINCT jsonb_build_object('catalog_item_id', c.id, 'name', c.name,
      'unit_price_cents', l.unit_price_cents, 'current_price_cents', c.price_cents))
    INTO v_refused
    FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, unit_price_cents integer)
    JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id
   WHERE c.price_cents IS DISTINCT FROM l.unit_price_cents;
  IF v_refused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'PRICE_CHANGED', 'items', v_refused); END IF;

  -- Take the stock of tracked items; the last one taken marks the item sold out.
  UPDATE "BusinessCatalogItem" c
     SET stock_quantity = c.stock_quantity - n.quantity, in_stock = c.stock_quantity - n.quantity > 0, updated_at = now()
    FROM (SELECT l.catalog_item_id AS item_id, sum(l.quantity)::integer AS quantity
            FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer) GROUP BY l.catalog_item_id) n
   WHERE c.id = n.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL;

  -- The next number of the business's own day, one at a time: P-101, P-102, ...
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order-number:' || v_business::text || ':' || v_day::text, 0));
  SELECT coalesce(max(substring(b.order_number FROM '^P-([0-9]+)$')::integer), 100) + 1 INTO v_number
    FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND b.order_day = v_day;

  INSERT INTO "BusinessOrder" (order_number, order_day, business_user_id, location_id, customer_user_id, guest_email, guest_name,
    guest_token_hash, fulfillment_mode, payment_mode, status, currency, subtotal_cents, discount_cents, tax_cents,
    tip_cents, total_cents, fee_basis, way_in, coupon_redemption_id, prep_minutes, accept_deadline_at, placed_at,
    customer_note, client_request_id, pickup_code_required, created_at, updated_at)
  VALUES ('P-' || v_number, v_day, v_business, (p_order->>'location_id')::uuid, v_customer, v_guest_email,
    nullif(btrim(p_order->>'guest_name'), ''), p_order->>'guest_token_hash', v_fulfillment, v_payment_mode, v_status,
    coalesce(p_order->>'currency', 'USD'), v_subtotal, v_discount, v_tax, v_tip, v_total, p_order->>'fee_basis',
    p_order->>'way_in', (p_order->>'coupon_redemption_id')::uuid, (p_order->>'prep_minutes')::integer,
    CASE WHEN p_order->>'accept_deadline_at' IS NOT NULL THEN (p_order->>'accept_deadline_at')::timestamptz
         WHEN v_status = 'placed' THEN v_now + CASE WHEN p_order->>'accept_timeout_minutes' IS NOT NULL
           THEN make_interval(mins => least(greatest((p_order->>'accept_timeout_minutes')::integer, 1), 120))
           ELSE public.business_order_accept_timeout(v_business) END END,
    CASE WHEN v_status = 'placed' THEN v_now END,
    nullif(btrim(p_order->>'customer_note'), ''), v_request,
    -- Fixed for good as the order is placed: nothing turns it off later.
    coalesce((p_order->>'pickup_code_required')::boolean, false), v_now, v_now)
  RETURNING * INTO o;

  -- A line's created_at keeps the order the lines were given in.
  INSERT INTO "BusinessOrderItem" (order_id, catalog_item_id, name_snapshot, kind_snapshot, unit_price_cents, quantity,
    selected_modifiers, modifiers_cents, line_total_cents, item_note, stock_decremented, external_item_id,
    external_variation_id, created_at)
  SELECT o.id, c.id, coalesce(l.name_snapshot, c.name), coalesce(l.kind_snapshot, c.kind), l.unit_price_cents, l.quantity,
    l.selected_modifiers, l.modifiers_cents, (l.unit_price_cents + l.modifiers_cents) * l.quantity, l.item_note,
    c.track_inventory AND c.stock_quantity IS NOT NULL, coalesce(l.external_item_id, c.external_id),
    coalesce(l.external_variation_id, c.external_variation_id), v_now + l.ord * interval '1 microsecond'
    FROM jsonb_to_recordset(v_lines) AS l(ord integer, catalog_item_id uuid, quantity integer, unit_price_cents integer,
      modifiers_cents integer, selected_modifiers jsonb, item_note text, name_snapshot text, kind_snapshot text,
      external_item_id text, external_variation_id text)
    JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id;

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'order', to_jsonb(o),
    'items', (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) FROM "BusinessOrderItem" i WHERE i.order_id = o.id));
END $function$;

-- transition_business_order: the two refusals, and how an order was picked up. Nothing else in it changes.
CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_prep integer;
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
     AND NOT (v_stale AND (o.payment_mode = 'prepaid' OR o.counter_paid_at IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PICKUP_CODE_REQUIRED', 'current_status', o.status, 'order', to_jsonb(o)); END IF;
  -- Money taken at the counter is given back, and taken off the order, before the order can end without it.
  IF p_to_status IN ('cancelled', 'no_show') AND o.counter_paid_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'COUNTER_PAID', 'current_status', o.status, 'order', to_jsonb(o)); END IF;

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
    WITH back AS (
      SELECT i.catalog_item_id AS item_id, sum(i.quantity)::integer AS quantity
        FROM "BusinessOrderItem" i WHERE i.order_id = o.id AND i.stock_decremented AND i.catalog_item_id IS NOT NULL
       GROUP BY i.catalog_item_id),
    given AS (
      -- An item this order (or another) emptied is on sale again once something is back.
      UPDATE "BusinessCatalogItem" c
         SET stock_quantity = c.stock_quantity + b.quantity, in_stock = c.in_stock OR c.stock_quantity = 0, updated_at = now()
        FROM back b WHERE c.id = b.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL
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

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored);
END $function$;

-- The handover. p_matches: whether what staff typed is this order's code at p_code_version, which only the server can tell. A code that was
-- replaced meanwhile counts as a wrong one.
CREATE OR REPLACE FUNCTION public.hand_over_business_order(p_order_id uuid, p_matches boolean, p_code_version integer, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  o "BusinessOrder"; v_now timestamptz; v_until timestamptz;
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
  IF o.payment_mode = 'pay_at_pickup' AND o.counter_paid_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_NOT_RECORDED', 'current_status', o.status); END IF;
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

-- Cash or the shop's own card reader, for an order paid at pickup: recorded once (p_paid), or taken off again before the handover.
CREATE OR REPLACE FUNCTION public.record_counter_payment(p_order_id uuid, p_actor uuid, p_paid boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  IF p_actor IS NULL OR p_paid IS NULL THEN RAISE EXCEPTION 'record_counter_payment: p_actor and p_paid are required'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  -- Asked again now that the order is locked: someone taken off the team a moment ago records nothing.
  IF NOT business_has_permission(o.business_user_id, 'orders.manage', p_actor) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_ALLOWED'); END IF;
  IF o.payment_mode <> 'pay_at_pickup' THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AT_PICKUP', 'current_status', o.status); END IF;
  IF (o.counter_paid_at IS NOT NULL) = p_paid THEN RETURN jsonb_build_object('ok', true, 'changed', false, 'order', to_jsonb(o)); END IF;
  IF o.status NOT IN ('accepted', 'preparing', 'ready') THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status); END IF;
  UPDATE "BusinessOrder" SET counter_paid_at = CASE WHEN p_paid THEN clock_timestamp() END, counter_paid_by_user_id = CASE WHEN p_paid THEN p_actor END,
    updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o));
END $function$;

-- A new code for an open order: the one before stops working at once. A lock stays, unless Pantopus support lifts it (p_unlock).
CREATE OR REPLACE FUNCTION public.replace_pickup_code(p_order_id uuid, p_unlock boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE o "BusinessOrder";
BEGIN
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  IF NOT o.pickup_code_required THEN RETURN jsonb_build_object('ok', false, 'error', 'NO_CODE', 'current_status', o.status); END IF;
  IF o.status NOT IN ('placed', 'accepted', 'preparing', 'ready') THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CLOSED', 'current_status', o.status); END IF;
  IF o.pickup_code_version >= 1000 THEN RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY', 'current_status', o.status); END IF;
  UPDATE "BusinessOrder" SET pickup_code_version = o.pickup_code_version + 1,
    pickup_code_tries = CASE WHEN p_unlock THEN 0 ELSE o.pickup_code_tries END,
    pickup_code_locked_until = CASE WHEN p_unlock THEN NULL ELSE o.pickup_code_locked_until END, updated_at = clock_timestamp()
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('ok', true, 'order', to_jsonb(o));
END $function$;

REVOKE ALL ON FUNCTION public.place_business_order(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_business_order(jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.transition_business_order(uuid, text[], text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_business_order(uuid, text[], text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.hand_over_business_order(uuid, boolean, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hand_over_business_order(uuid, boolean, integer, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.record_counter_payment(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_counter_payment(uuid, uuid, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.replace_pickup_code(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_pickup_code(uuid, boolean) TO service_role;

COMMIT;
