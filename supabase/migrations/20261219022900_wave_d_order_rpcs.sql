-- Backwards compatible: yes. Additive only: four new service_role-only functions, and new bodies for six existing
-- service_role-only functions with the same names, arguments and answers. business_insights_action_queue answers one
-- more key (pending_orders), which the deployed backend passes through and the deployed apps ignore. The review
-- functions also accept source 'order'; no order exists until the storefront backend ships, so for every review and
-- job that exists today they answer exactly as before. No table, policy or client privilege changes.
--
-- Wave D (storefront orders; spec section 3, migration 3). Only the server calls these:
--
--   * place_business_order: one order and its lines in one transaction. A repeat of the same request answers the
--     order it made the first time; the same request id with another cart is refused. Stock of tracked items is
--     checked and taken under row locks, so two buyers of the last one cannot both get it.
--   * transition_business_order: one step of the order's life under its row lock. Stock taken by the order is given
--     back exactly once when it is declined, cancelled or expires.
--   * business_order_action_count: orders waiting for the business's answer, also in the Insights action queue.
--   * Reviews of a completed order. "Paid customer" still comes only from a captured payment of the reviewer's.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Placing an order ─────────────────────────────────────────────────────

/* How long a business has to answer an order: its commerce_settings.accept_timeout_minutes (1 to 120), else 15 minutes. */
CREATE OR REPLACE FUNCTION public.business_order_accept_timeout(p_business_user_id uuid)
 RETURNS interval
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT make_interval(mins => least(greatest(coalesce((
    SELECT CASE WHEN bp.commerce_settings->>'accept_timeout_minutes' ~ '^[0-9]{1,4}$'
                THEN (bp.commerce_settings->>'accept_timeout_minutes')::integer END
      FROM "BusinessProfile" bp WHERE bp.business_user_id = p_business_user_id), 15), 1), 120))
$function$;

/* Places one order. p_order holds the "BusinessOrder" columns by name (business_user_id, client_request_id,
   payment_mode and the money fields are required; status defaults to pending_payment for prepaid and placed for
   pay_at_pickup); p_items is 1 to 50 lines { catalog_item_id, quantity, unit_price_cents, modifiers_cents?,
   selected_modifiers?, item_note?, name_snapshot?, kind_snapshot?, external_item_id?, external_variation_id? }.
   Answers { ok: true, replayed, order, items }, or { ok: false, error } with
     ORDER_REQUEST_REUSED { order_id }  the request id already made an order with another buyer, cart or total
     OUT_OF_STOCK { items: [{ catalog_item_id, name, available, requested, reason }] }
     PRICE_CHANGED { items: [{ catalog_item_id, name, unit_price_cents, current_price_cents }] }
   and writes nothing when it refuses. A payload that cannot be an order (missing ids, sums that do not add up) raises.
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

  -- The day's next number at this business, one at a time: P-101, P-102, ...
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order-number:' || v_business::text || ':' || v_day::text, 0));
  SELECT coalesce(max(substring(b.order_number FROM '^P-([0-9]+)$')::integer), 100) + 1 INTO v_number
    FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND (b.created_at AT TIME ZONE 'UTC')::date = v_day;

  INSERT INTO "BusinessOrder" (order_number, business_user_id, location_id, customer_user_id, guest_email, guest_name,
    guest_token_hash, fulfillment_mode, payment_mode, status, currency, subtotal_cents, discount_cents, tax_cents,
    tip_cents, total_cents, fee_basis, way_in, coupon_redemption_id, prep_minutes, accept_deadline_at, placed_at,
    customer_note, client_request_id, created_at, updated_at)
  VALUES ('P-' || v_number, v_business, (p_order->>'location_id')::uuid, v_customer, v_guest_email,
    nullif(btrim(p_order->>'guest_name'), ''), p_order->>'guest_token_hash', v_fulfillment, v_payment_mode, v_status,
    coalesce(p_order->>'currency', 'USD'), v_subtotal, v_discount, v_tax, v_tip, v_total, p_order->>'fee_basis',
    p_order->>'way_in', (p_order->>'coupon_redemption_id')::uuid, (p_order->>'prep_minutes')::integer,
    CASE WHEN p_order->>'accept_deadline_at' IS NOT NULL THEN (p_order->>'accept_deadline_at')::timestamptz
         WHEN v_status = 'placed' THEN v_now + CASE WHEN p_order->>'accept_timeout_minutes' IS NOT NULL
           THEN make_interval(mins => least(greatest((p_order->>'accept_timeout_minutes')::integer, 1), 120))
           ELSE public.business_order_accept_timeout(v_business) END END,
    CASE WHEN v_status = 'placed' THEN v_now END,
    nullif(btrim(p_order->>'customer_note'), ''), v_request, v_now, v_now)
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

-- ── 2. Moving an order on ───────────────────────────────────────────────────

/* One step of an order's life, under its row lock. p_from_statuses: where it must be now (null or empty: anywhere the
   step is allowed from). p_to_status: where it goes (null: only the patch). p_patch: columns to set with the step.
   Answers { ok: true, changed: true, order, restored_items: [{ catalog_item_id, quantity }] };
           { ok: true, changed: false, order, restored_items: [] } when it is already there (nothing written);
           { ok: false, error: ORDER_NOT_FOUND | ORDER_ALREADY_CLOSED | ILLEGAL_TRANSITION, current_status, order }.
   Stock the order took goes back exactly once, when it is declined, cancelled or expires. */
CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_prep integer;
  v_now timestamptz := now();
BEGIN
  IF jsonb_typeof(p) <> 'object' THEN RAISE EXCEPTION 'transition_business_order: p_patch must be an object'; END IF;
  SELECT string_agg(k, ', ' ORDER BY k) INTO v_unknown FROM jsonb_object_keys(p) k
   WHERE k <> ALL (ARRAY['payment_id', 'coupon_redemption_id', 'prep_minutes', 'ready_by_at', 'accept_deadline_at',
     'sms_reminder_sent_at', 'accepted_by_user_id', 'decline_reason', 'external_provider', 'external_order_id',
     'external_sync_error', 'customer_user_id', 'guest_email', 'guest_name', 'guest_token_hash', 'location_id',
     'fee_basis', 'way_in']);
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
    placed_at = CASE WHEN p_to_status = 'placed' THEN coalesce(b.placed_at, v_now) ELSE b.placed_at END,
    accepted_at = CASE WHEN p_to_status = 'accepted' THEN v_now ELSE b.accepted_at END,
    ready_at = CASE WHEN p_to_status = 'ready' THEN v_now ELSE b.ready_at END,
    completed_at = CASE WHEN p_to_status = 'completed' THEN v_now ELSE b.completed_at END,
    closed_at = CASE WHEN p_to_status IN ('completed', 'declined', 'cancelled', 'expired', 'no_show') THEN v_now ELSE b.closed_at END,
    updated_at = v_now
  WHERE b.id = o.id RETURNING * INTO o;

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored);
END $function$;

-- ── 3. Orders waiting for the business ──────────────────────────────────────

CREATE OR REPLACE FUNCTION public.business_order_action_count(p_business_user_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT count(*)::integer FROM "BusinessOrder" b WHERE b.business_user_id = p_business_user_id AND b.status = 'placed'
$function$;

-- As 20261212100000_wave_f_business_metrics_and_crm.sql, with pending_orders.
CREATE OR REPLACE FUNCTION public.business_insights_action_queue(p_business_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'unread_messages', (SELECT COALESCE(sum(cp.unread_count), 0) FROM "ChatParticipant" cp
                         WHERE cp.user_id = p_business_user_id AND cp.is_active = true),
    'pending_quotes', (SELECT count(*) FROM "BusinessQuote" q
                        WHERE q.business_user_id = p_business_user_id AND q.status = 'sent' AND q.expires_at > now()),
    'matched_pulse_asks', public.business_open_matched_ask_count(p_business_user_id),
    'unreplied_reviews', (SELECT count(*) FROM "Review" r WHERE r.reviewee_id = p_business_user_id AND r.owner_response IS NULL),
    'live_moments', public.business_live_moment_count(p_business_user_id),
    'pending_orders', public.business_order_action_count(p_business_user_id)
  );
$$;

-- ── 4. Reviews of an order ──────────────────────────────────────────────────
-- The five functions below are 20261216025000_phase_a_reviews_and_ownership.sql's, with the order source added: its
-- branch in reviewable_jobs, and "Review".order_id wherever a job's earlier review is looked for.

CREATE OR REPLACE FUNCTION public.reviewable_jobs(p_user_id uuid, p_business_user_id uuid DEFAULT NULL::uuid, p_source text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(source text, source_id uuid, business_user_id uuid, happened_at timestamp with time zone, closes_at timestamp with time zone, amount_cents integer, paid_customer boolean, refusal text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH jobs AS (
    -- opens_at: from when it can be reviewed, for 60 days. paid_only: only while the business holds money for it.
    SELECT 'invoice'::text AS source, i.id AS source_id, i.business_user_id, i.paid_at AS happened_at, i.paid_at AS opens_at,
           ARRAY[i.payment_id] AS payment_ids, NULL::uuid AS package_payment_id, true AS paid_only,
           CASE WHEN i.status <> 'paid' OR i.paid_at IS NULL THEN 'NOT_PAID' END AS not_yet
      FROM "BusinessInvoice" i
     WHERE i.recipient_user_id = p_user_id
       AND (p_source IS NULL OR p_source = 'invoice')
       AND (p_source_id IS NULL OR i.id = p_source_id)
       AND (p_business_user_id IS NULL OR i.business_user_id = p_business_user_id)
       AND i.plan_post_id IS NULL AND (i.way_in IS NULL OR i.way_in IN ('invoice', 'pay_link', 'counter_qr'))
       AND i.quote_part IS NULL AND NOT EXISTS (SELECT 1 FROM "Booking" k WHERE k.balance_invoice_id = i.id)
       -- A task's bill is the task's review (POST /api/reviews with gig_id): one job, one review.
       AND i.gig_id IS NULL
    UNION ALL
    SELECT 'booking', k.id, k.owner_user_id, k.end_at, k.end_at, ARRAY[k.payment_id, i.payment_id], c.payment_id,
           k.invitee_user_id IS DISTINCT FROM p_user_id, CASE WHEN k.status <> 'completed' THEN 'NOT_COMPLETED' END
      FROM (SELECT g.id FROM "Booking" g WHERE g.invitee_user_id = p_user_id
            UNION SELECT g.id FROM "BusinessInvoice" b JOIN "Booking" g ON g.balance_invoice_id = b.id
                   WHERE b.recipient_user_id = p_user_id) mine
      JOIN "Booking" k ON k.id = mine.id
      LEFT JOIN "BusinessInvoice" i ON i.id = k.balance_invoice_id
      LEFT JOIN "PackageCredit" c ON c.id = k.package_credit_id AND c.buyer_user_id = p_user_id
     WHERE k.owner_type = 'business' AND k.cohost_of_booking_id IS NULL AND k.policy_snapshot->>'quote_id' IS NULL
       AND (p_source IS NULL OR p_source = 'booking')
       AND (p_source_id IS NULL OR k.id = p_source_id)
       AND (p_business_user_id IS NULL OR k.owner_user_id = p_business_user_id)
    UNION ALL
    SELECT 'quote', w.id, w.business_user_id, CASE WHEN w.status = 'done' THEN w.closed_at ELSE d.paid_at END, o.opens_at,
           ARRAY(SELECT i.payment_id FROM "BusinessInvoice" i WHERE i.quote_id = w.id AND i.paid_at IS NOT NULL), NULL, w.status <> 'done',
           CASE WHEN o.opens_at IS NULL OR o.opens_at > now() THEN 'NOT_COMPLETED' END
      FROM "BusinessQuote" w
      LEFT JOIN "BusinessInvoice" d ON d.quote_id = w.id AND d.quote_part = 'deposit' AND d.status = 'paid' AND w.status = 'accepted'
      LEFT JOIN "Booking" v ON v.id = w.booking_id AND v.status NOT IN ('cancelled', 'declined')
      -- A time that had passed before the deposit was paid says nothing about when the job is.
      CROSS JOIN LATERAL (SELECT CASE WHEN w.status = 'done' THEN w.closed_at
        WHEN coalesce(v.start_at, w.start_at) > d.paid_at THEN coalesce(v.start_at, w.start_at) + interval '3 days'
        ELSE d.paid_at + interval '14 days' END AS opens_at) o
     WHERE w.customer_user_id = p_user_id
       AND (p_source IS NULL OR p_source = 'quote')
       AND (p_source_id IS NULL OR w.id = p_source_id)
       AND (p_business_user_id IS NULL OR w.business_user_id = p_business_user_id)
    UNION ALL
    -- A business's plan someone paid for (their spot, and their check there), once it is over and they were in it.
    SELECT 'plan', r.id, l.business_user_id, t.ends_at, t.ends_at,
           ARRAY[r.payment_id] || ARRAY(SELECT i.payment_id FROM "BusinessInvoice" i
             WHERE i.plan_post_id = r.post_id AND i.plan_request_id = r.id AND i.recipient_user_id = p_user_id AND i.paid_at IS NOT NULL), NULL, true,
           CASE WHEN r.status <> 'accepted' OR l.status = 'cancelled' OR t.ends_at IS NULL OR t.ends_at > now() THEN 'NOT_COMPLETED' END
      FROM "PlanRequest" r
      JOIN "Plan" l ON l.post_id = r.post_id AND l.business_user_id IS NOT NULL
      JOIN "Post" p ON p.id = r.post_id
      CROSS JOIN LATERAL (SELECT coalesce(p.event_end_date, p.event_date) AS ends_at) t
     WHERE r.user_id = p_user_id
       AND (r.payment_id IS NOT NULL OR EXISTS (SELECT 1 FROM "BusinessInvoice" i
         WHERE i.plan_post_id = r.post_id AND i.plan_request_id = r.id AND i.recipient_user_id = p_user_id AND i.paid_at IS NOT NULL))
       AND (p_source IS NULL OR p_source = 'plan')
       AND (p_source_id IS NULL OR r.id = p_source_id)
       AND (p_business_user_id IS NULL OR l.business_user_id = p_business_user_id)
    UNION ALL
    -- A package someone bought: from its first used session, or two weeks after buying it. One whose sessions were booked
    -- online is reviewed as those visits.
    SELECT 'package', c.id, g.owner_user_id, c.purchased_at, o.opens_at, ARRAY[c.payment_id], NULL, true,
           CASE WHEN o.opens_at > now() THEN 'NOT_COMPLETED' END
      FROM "PackageCredit" c
      JOIN "BookingPackage" g ON g.id = c.package_id AND g.owner_type = 'business'
      CROSS JOIN LATERAL (SELECT c.purchased_at + CASE WHEN c.remaining < c.total THEN interval '0' ELSE interval '14 days' END AS opens_at) o
     WHERE c.buyer_user_id = p_user_id AND c.payment_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "Booking" k WHERE k.package_credit_id = c.id AND k.invitee_user_id = p_user_id)
       AND (p_source IS NULL OR p_source = 'package')
       AND (p_source_id IS NULL OR c.id = p_source_id)
       AND (p_business_user_id IS NULL OR g.owner_user_id = p_business_user_id)
    UNION ALL
    -- A storefront order, once it was picked up. One paid for online is reviewed while the business holds its money
    -- (the payment the order names, captured, the reviewer's own); one paid at pickup has no payment here, so it can
    -- be reviewed but never earns the paid-customer mark.
    SELECT 'order', s.id, s.business_user_id, s.completed_at, s.completed_at, ARRAY[s.payment_id], NULL, s.payment_mode = 'prepaid',
           CASE WHEN s.status <> 'completed' OR s.completed_at IS NULL THEN 'NOT_COMPLETED' END
      FROM "BusinessOrder" s
     WHERE s.customer_user_id = p_user_id
       AND (p_source IS NULL OR p_source = 'order')
       AND (p_source_id IS NULL OR s.id = p_source_id)
       AND (p_business_user_id IS NULL OR s.business_user_id = p_business_user_id)
  )
  SELECT j.source, j.source_id, j.business_user_id, j.happened_at, j.opens_at + interval '60 days', m.amount_cents,
    m.held OR EXISTS (SELECT 1 FROM "Payment" pk WHERE pk.id = j.package_payment_id
      AND pk.payer_id = p_user_id AND pk.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
        'transferred', 'refunded_partial', 'succeeded', 'partially_refunded')),
    CASE
      -- First, since a full refund also voids the invoice.
      WHEN m.disputed THEN 'DISPUTED'
      WHEN m.given_back AND NOT m.held THEN 'REFUNDED'
      WHEN j.not_yet IS NOT NULL THEN j.not_yet
      WHEN j.paid_only AND NOT m.held THEN 'NOT_PAID'
      WHEN j.opens_at <= now() - interval '60 days' THEN 'REVIEW_CLOSED'
    END
  FROM jobs j JOIN "User" b ON b.id = j.business_user_id AND b.account_type = 'business'
  -- The person's own payments for the job: one, or a quote's or a booking's deposit and final bill.
  CROSS JOIN LATERAL (
    SELECT coalesce(bool_or(s.captured AND NOT s.given_back), false) AS held,
           coalesce(bool_or(s.given_back), false) AS given_back, coalesce(bool_or(s.disputed), false) AS disputed,
           (sum(s.amount_total) FILTER (WHERE s.captured AND NOT s.given_back))::integer AS amount_cents
      FROM (SELECT p.amount_total,
          -- A refund still going through leaves the payment captured unless it gives everything back (given_back).
          p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial',
            'refund_pending', 'succeeded', 'partially_refunded') AS captured,
          -- Given back in full: what was refunded, and while a refund is going through what it asks for, comes to all of it.
          p.payment_status IN ('refunded_full', 'refunded')
            OR (p.amount_total > 0 AND coalesce(p.refunded_amount, 0) + CASE WHEN p.payment_status = 'refund_pending' THEN
                (SELECT coalesce(sum(q.amount_cents), 0) FROM "PaymentRefundRequest" q
                  WHERE q.payment_id = p.id AND q.status IN ('pending', 'requires_action'))
              ELSE 0 END >= p.amount_total) AS given_back,
          p.payment_status = 'disputed' OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won') AS disputed
        FROM "Payment" p WHERE p.id = ANY (j.payment_ids) AND p.payer_id = p_user_id) s
  ) m
$function$;

CREATE OR REPLACE FUNCTION public.can_review_job(p_user_id uuid, p_source text, p_source_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id) j
    WHERE j.refusal IS NULL AND public.may_review_business(p_user_id, j.business_user_id)
      AND public.recent_business_review(p_user_id, j.business_user_id) IS NULL
      AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
        AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id OR r.order_id = j.source_id)))
$function$;

CREATE OR REPLACE FUNCTION public.review_eligibility(p_user_id uuid, p_business_user_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'business', (SELECT public.review_business_json(id) FROM "User" WHERE id = p_business_user_id AND account_type = 'business'),
    'my_review', (SELECT jsonb_build_object('id', r.id, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
          'paid_customer', r.paid_customer, 'owner_response', r.owner_response)
        FROM "Review" r WHERE r.reviewer_id = p_user_id AND r.reviewee_id = p_business_user_id
       ORDER BY r.created_at DESC, r.id DESC LIMIT 1),
    'eligible', CASE
      WHEN NOT public.may_review_business(p_user_id, p_business_user_id) THEN '[]'::jsonb
      WHEN public.recent_business_review(p_user_id, p_business_user_id) IS NOT NULL THEN '[]'::jsonb
      ELSE coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.happened_at DESC, x.source_id) FROM (
        SELECT j.source, j.source_id, j.happened_at, j.closes_at, j.amount_cents, j.paid_customer,
               j.source = 'quote' AND EXISTS (SELECT 1 FROM "BusinessQuote" w WHERE w.id = j.source_id AND w.status = 'done') AS quote_done
          FROM public.reviewable_jobs(p_user_id, p_business_user_id) j
         WHERE j.refusal IS NULL
           AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
             AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id OR r.order_id = j.source_id))
         ORDER BY j.happened_at DESC, j.source_id LIMIT 10) x), '[]'::jsonb) END)
$function$;

CREATE OR REPLACE FUNCTION public.create_business_review(p_user_id uuid, p_source text, p_source_id uuid, p_rating integer, p_comment text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE job record; earlier "Review"; new_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_source_id IS NULL OR p_source NOT IN ('invoice', 'booking', 'quote', 'plan', 'package', 'order') THEN
    RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;
  -- One of a person's reviews at a time: two taps, two devices or a retry are answered in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('review:' || p_user_id::text, 0));

  SELECT * INTO job FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;

  SELECT * INTO earlier FROM "Review" r WHERE r.reviewer_id = p_user_id
     AND ((p_source = 'invoice' AND r.invoice_id = p_source_id) OR (p_source = 'booking' AND r.booking_id = p_source_id)
       OR (p_source = 'quote' AND r.quote_id = p_source_id) OR (p_source = 'plan' AND r.plan_request_id = p_source_id)
       OR (p_source = 'package' AND r.package_credit_id = p_source_id) OR (p_source = 'order' AND r.order_id = p_source_id));
  IF FOUND THEN
    IF earlier.rating = p_rating AND earlier.comment IS NOT DISTINCT FROM p_comment THEN
      RETURN jsonb_build_object('review', public.review_public_json(earlier.id), 'created', false,
        'business', public.review_business_json(job.business_user_id)); END IF;
    RETURN jsonb_build_object('error', 'ALREADY_REVIEWED', 'review', public.review_public_json(earlier.id)); END IF;

  IF public.business_insider(job.business_user_id, p_user_id) THEN RETURN jsonb_build_object('error', 'OWN_BUSINESS'); END IF;
  IF NOT public.may_review_business(p_user_id, job.business_user_id) THEN RETURN jsonb_build_object('error', 'REVIEW_NOT_ALLOWED'); END IF;
  IF job.refusal IS NOT NULL THEN RETURN jsonb_build_object('error', job.refusal); END IF;
  new_id := public.recent_business_review(p_user_id, job.business_user_id);
  IF new_id IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'REVIEWED_RECENTLY', 'review', public.review_public_json(new_id)); END IF;

  INSERT INTO "Review" (source, invoice_id, booking_id, quote_id, plan_request_id, package_credit_id, order_id, reviewer_id, reviewee_id, rating, comment, paid_customer)
  VALUES (p_source, CASE WHEN p_source = 'invoice' THEN p_source_id END, CASE WHEN p_source = 'booking' THEN p_source_id END,
    CASE WHEN p_source = 'quote' THEN p_source_id END, CASE WHEN p_source = 'plan' THEN p_source_id END,
    CASE WHEN p_source = 'package' THEN p_source_id END, CASE WHEN p_source = 'order' THEN p_source_id END,
    p_user_id, job.business_user_id, p_rating, p_comment, job.paid_customer)
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('review', public.review_public_json(new_id), 'created', true,
    'business', public.review_business_json(job.business_user_id));
END $function$;

/* What someone can review at businesses now: the newest job at each, newest first. */
CREATE OR REPLACE FUNCTION public.reviews_waiting(p_user_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(source text, source_id uuid, business_user_id uuid, happened_at timestamptz, closes_at timestamptz, amount_cents integer,
   paid_customer boolean, quote_done boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT x.* FROM (
    SELECT DISTINCT ON (j.business_user_id) j.source, j.source_id, j.business_user_id, j.happened_at, j.closes_at, j.amount_cents, j.paid_customer,
      j.source = 'quote' AND EXISTS (SELECT 1 FROM "BusinessQuote" w WHERE w.id = j.source_id AND w.status = 'done')
      FROM public.reviewable_jobs(p_user_id) j
     WHERE j.refusal IS NULL AND public.may_review_business(p_user_id, j.business_user_id)
       AND public.recent_business_review(p_user_id, j.business_user_id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
         AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id OR r.order_id = j.source_id))
     ORDER BY j.business_user_id, j.happened_at DESC, j.source_id) x
  ORDER BY x.happened_at DESC, x.source_id
  LIMIT greatest(1, least(p_limit, 50))
$function$;

-- ── 5. Only the server calls these ──────────────────────────────────────────

REVOKE ALL ON FUNCTION public.business_order_accept_timeout(uuid), public.place_business_order(jsonb, jsonb),
  public.transition_business_order(uuid, text[], text, jsonb), public.business_order_action_count(uuid),
  public.business_insights_action_queue(uuid), public.reviewable_jobs(uuid, uuid, text, uuid),
  public.can_review_job(uuid, text, uuid), public.review_eligibility(uuid, uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.reviews_waiting(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_order_accept_timeout(uuid), public.place_business_order(jsonb, jsonb),
  public.transition_business_order(uuid, text[], text, jsonb), public.business_order_action_count(uuid),
  public.business_insights_action_queue(uuid), public.reviewable_jobs(uuid, uuid, text, uuid),
  public.can_review_job(uuid, text, uuid), public.review_eligibility(uuid, uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.reviews_waiting(uuid, integer)
  TO service_role;

COMMIT;
