-- Backwards compatible: yes. Additive only: a new body for place_business_order with the SAME name, arguments
-- (p_order jsonb, p_items jsonb) and answers, so there is one function before and after and no overload; and one new
-- service_role-only read function. The body differs only for a p_order that carries scheduled_for_at /
-- pickup_window_end_at, which no released backend sends: for every order placed today it does exactly what it did.
-- No table, column, index, policy or client privilege changes (the three "BusinessOrder" columns this writes and
-- reads are 20261219080114_phase_c1_schema_and_rpcs.sql's, which sorts before this file).
--
-- Phase C1, pickup at a chosen later time (Track B spec 3.2 and 4.2; follow-up to the Phase C1 schema migration):
--
--   * place_business_order also keeps the pickup window an order was placed for (p_order.scheduled_for_at and
--     p_order.pickup_window_end_at, both or neither). Where the business set a limit of orders per pickup time
--     (commerce_settings.max_orders_per_slot, 1 to 100), the slot is counted under a transaction lock and a full one
--     is refused: { ok: false, error: 'SLOT_FULL', scheduled_for_at, limit }, nothing written. The same request id
--     sent again for another pickup time is ORDER_REQUEST_REUSED, like any other changed order.
--   * business_pickup_slot_counts: how many orders hold each pickup time of a location in a range, in one grouped
--     read, for the list of times a buyer chooses from.
--
-- Nothing here raises SQLSTATE 40001.
BEGIN;
SET LOCAL lock_timeout = '5s';

/* Places one order. p_order holds the "BusinessOrder" columns by name (business_user_id, client_request_id,
   payment_mode and the money fields are required; status defaults to pending_payment for prepaid and placed for
   pay_at_pickup; scheduled_for_at and pickup_window_end_at, both or neither, name a later pickup time); p_items is
   1 to 50 lines { catalog_item_id, quantity, unit_price_cents, modifiers_cents?, selected_modifiers?, item_note?,
   name_snapshot?, kind_snapshot?, external_item_id?, external_variation_id? }.
   Answers { ok: true, replayed, order, items }, or { ok: false, error } with
     ORDER_REQUEST_REUSED { order_id }  the request id already made an order with another buyer, cart, total or pickup time
     SLOT_FULL { scheduled_for_at, limit }  the pickup time already holds as many orders as the business takes
     OUT_OF_STOCK { items: [{ catalog_item_id, name, available, requested, reason }] }
     PRICE_CHANGED { items: [{ catalog_item_id, name, unit_price_cents, current_price_cents }] }
   and writes nothing when it refuses. A payload that cannot be an order (missing ids, sums that do not add up, a
   pickup time in the past) raises. That the pickup time is one of the business's own slots is the caller's to prove
   (the server reads its hours just before it calls); that the slot is not full is proved here, under its lock.
   A line's base price is proved here, under the item's lock. Its option prices (modifiers_cents, selected_modifiers)
   are the caller's to prove: the server prices them from the item's modifiers just before it calls. */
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
  v_day date := (now() AT TIME ZONE 'UTC')::date;
  v_location uuid := (p_order->>'location_id')::uuid;
  v_scheduled timestamptz := (p_order->>'scheduled_for_at')::timestamptz;
  v_window_end timestamptz := (p_order->>'pickup_window_end_at')::timestamptz;
  v_slot_limit integer; v_slot_orders integer;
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
  IF (v_scheduled IS NULL) <> (v_window_end IS NULL) OR v_window_end < v_scheduled THEN
    RAISE EXCEPTION 'place_business_order: scheduled_for_at and pickup_window_end_at go together, the end not before the start'; END IF;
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
       OR earlier.tip_cents <> v_tip OR earlier.total_cents <> v_total OR v_earlier_print IS DISTINCT FROM v_print
       OR earlier.scheduled_for_at IS DISTINCT FROM v_scheduled OR earlier.pickup_window_end_at IS DISTINCT FROM v_window_end THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', earlier.id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'order', to_jsonb(earlier),
      'items', (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) FROM "BusinessOrderItem" i WHERE i.order_id = earlier.id));
  END IF;

  -- A pickup time takes only as many orders as the business set (max_orders_per_slot; none set: no limit). Counted
  -- here, under a lock on the slot that is held until this commits, so two buyers cannot both take its last place.
  -- An order still at its card counts: its place is kept while its buyer pays (it ends by itself if they never do).
  IF v_scheduled IS NOT NULL THEN
    IF v_scheduled <= v_now THEN RAISE EXCEPTION 'place_business_order: scheduled_for_at must be in the future'; END IF;
    SELECT CASE WHEN bp.commerce_settings->>'max_orders_per_slot' ~ '^[0-9]{1,3}$'
                THEN (bp.commerce_settings->>'max_orders_per_slot')::integer END
      INTO v_slot_limit FROM "BusinessProfile" bp WHERE bp.business_user_id = v_business;
    IF v_slot_limit BETWEEN 1 AND 100 THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('business-order-slot:' || v_business::text || ':'
        || coalesce(v_location::text, '') || ':' || (extract(epoch FROM v_scheduled) * 1000)::bigint::text, 0));
      SELECT count(*)::integer INTO v_slot_orders FROM "BusinessOrder" b
       WHERE b.business_user_id = v_business AND b.location_id IS NOT DISTINCT FROM v_location
         AND b.scheduled_for_at = v_scheduled AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing');
      IF v_slot_orders >= v_slot_limit THEN
        RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'scheduled_for_at', v_scheduled, 'limit', v_slot_limit);
      END IF;
    END IF;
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

  -- The day's next number at this business, one at a time: P-101, P-102, ...
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order-number:' || v_business::text || ':' || v_day::text, 0));
  SELECT coalesce(max(substring(b.order_number FROM '^P-([0-9]+)$')::integer), 100) + 1 INTO v_number
    FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND (b.created_at AT TIME ZONE 'UTC')::date = v_day;

  INSERT INTO "BusinessOrder" (order_number, business_user_id, location_id, customer_user_id, guest_email, guest_name,
    guest_token_hash, fulfillment_mode, payment_mode, status, currency, subtotal_cents, discount_cents, tax_cents,
    tip_cents, total_cents, fee_basis, way_in, coupon_redemption_id, prep_minutes, accept_deadline_at, placed_at,
    customer_note, client_request_id, scheduled_for_at, pickup_window_end_at, created_at, updated_at)
  VALUES ('P-' || v_number, v_business, v_location, v_customer, v_guest_email,
    nullif(btrim(p_order->>'guest_name'), ''), p_order->>'guest_token_hash', v_fulfillment, v_payment_mode, v_status,
    coalesce(p_order->>'currency', 'USD'), v_subtotal, v_discount, v_tax, v_tip, v_total, p_order->>'fee_basis',
    p_order->>'way_in', (p_order->>'coupon_redemption_id')::uuid, (p_order->>'prep_minutes')::integer,
    CASE WHEN p_order->>'accept_deadline_at' IS NOT NULL THEN (p_order->>'accept_deadline_at')::timestamptz
         WHEN v_status = 'placed' THEN v_now + CASE WHEN p_order->>'accept_timeout_minutes' IS NOT NULL
           THEN make_interval(mins => least(greatest((p_order->>'accept_timeout_minutes')::integer, 1), 120))
           ELSE public.business_order_accept_timeout(v_business) END END,
    CASE WHEN v_status = 'placed' THEN v_now END,
    nullif(btrim(p_order->>'customer_note'), ''), v_request, v_scheduled, v_window_end, v_now, v_now)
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

/* How many orders hold each pickup time of one location, for times in [p_from, p_to]: the orders a slot's limit
   counts (still at the card, waiting for the business, accepted, being prepared). One row per time that has any. */
CREATE OR REPLACE FUNCTION public.business_pickup_slot_counts(p_business_user_id uuid, p_location_id uuid,
  p_from timestamptz, p_to timestamptz)
 RETURNS TABLE (scheduled_for_at timestamptz, orders integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT b.scheduled_for_at, count(*)::integer
    FROM "BusinessOrder" b
   WHERE b.business_user_id = p_business_user_id AND b.location_id IS NOT DISTINCT FROM p_location_id
     AND b.scheduled_for_at >= p_from AND b.scheduled_for_at <= p_to
     AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing')
   GROUP BY b.scheduled_for_at
$function$;

-- Only the server calls these.
REVOKE ALL ON FUNCTION public.place_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) TO service_role;

COMMIT;
