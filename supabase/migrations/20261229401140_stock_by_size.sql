-- A count for each size of an item that a shop counts by hand (V2.2 M16), and for each of its places when that is built.
--
--   BusinessCatalogItem.details.stock_split = { group_id, cells: [{ option_id, place_id, left }] }
--
--   * `stock_quantity` stays the item's total, so whatever reads it stays right. A cell is what is left of one size, at one place; either of the two
--     may be missing, and then the cell is for all of them. An item without `stock_split` is taken from and given back to exactly as before.
--   * place_business_order checks and takes the cell of each line's size and the order's place under the row lock it holds already, and never more than
--     the total either. transition_business_order gives back to the same cell. A size that is gone by then takes nothing back, nor does the total.
--   * It is not used where a register sends the count, nor while the item has a batch, nor while the item isn't counted, nor once its group of options is
--     not on the item any more (a backend from before this can take it away): then the item has one count, its total.
--
-- Backwards compatible: yes. No new table or column, the same names, arguments, answers and privileges of the two functions, and four small new ones. A
-- backend from before this sends the size with each line already, and gets OUT_OF_STOCK for a size that is gone, which it knows.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The item's split, or null where it isn't used.
CREATE OR REPLACE FUNCTION public.catalog_stock_split(p_item public."BusinessCatalogItem")
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_item.track_inventory AND p_item.stock_quantity IS NOT NULL AND jsonb_typeof(p_item.details #> '{stock_split,cells}') = 'array'
      AND NOT (p_item.details ? 'batch') AND coalesce(p_item.external_provider, '') NOT IN ('square', 'shopify')
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_item.modifiers) = 'array' THEN p_item.modifiers ELSE '[]'::jsonb END) AS g(e)
                   WHERE g.e->>'id' = p_item.details #>> '{stock_split,group_id}') THEN p_item.details->'stock_split' END
$function$;

-- The one cell a line takes from: of the choice it was ordered with, at the order's place. Always one row; `cell` is null where there is none.
CREATE OR REPLACE FUNCTION public.catalog_stock_cell(p_split jsonb, p_selected jsonb, p_place uuid, OUT cell integer, OUT cell_left integer, OUT option_id text, OUT option_name text)
 LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_split IS NULL THEN RETURN; END IF;
  SELECT s.e->>'option_id', s.e->>'option_name' INTO option_id, option_name
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_selected) = 'array' THEN p_selected ELSE '[]'::jsonb END) AS s(e)
   WHERE s.e->>'group_id' = p_split->>'group_id' LIMIT 1;
  SELECT (t.ord - 1)::integer, greatest((t.e->>'left')::integer, 0) INTO cell, cell_left
    FROM jsonb_array_elements(p_split->'cells') WITH ORDINALITY AS t(e, ord)
   WHERE (t.e->>'option_id' IS NULL OR t.e->>'option_id' = catalog_stock_cell.option_id)
     AND (t.e->>'place_id' IS NULL OR t.e->>'place_id' = p_place::text)
   ORDER BY t.ord LIMIT 1;
END $function$;

-- The split after an order's lines (those of this item) are taken from it (p_sign -1) or given back to it (1).
CREATE OR REPLACE FUNCTION public.catalog_stock_moved(p_split jsonb, p_lines jsonb, p_item uuid, p_place uuid, p_sign integer)
 RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v jsonb := p_split; r record;
BEGIN
  IF v IS NULL THEN RETURN NULL; END IF;
  FOR r IN SELECT w.cell, sum(l.quantity)::integer AS quantity
             FROM jsonb_to_recordset(p_lines) AS l(catalog_item_id uuid, quantity integer, selected_modifiers jsonb)
             CROSS JOIN LATERAL public.catalog_stock_cell(p_split, l.selected_modifiers, p_place) w
            WHERE l.catalog_item_id = p_item AND w.cell IS NOT NULL GROUP BY w.cell LOOP
    v := jsonb_set(v, ARRAY['cells', r.cell::text, 'left'], to_jsonb(greatest(coalesce((v #>> ARRAY['cells', r.cell::text, 'left'])::integer, 0) + p_sign * r.quantity, 0)));
  END LOOP;
  RETURN v;
END $function$;

-- Whether anything of it can still be chosen: a cell with something left, whose size the shop hasn't marked sold out.
CREATE OR REPLACE FUNCTION public.catalog_stock_sellable(p_split jsonb, p_modifiers jsonb)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(p_split->'cells') AS t(e)
    WHERE (t.e->>'left')::integer > 0 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_modifiers) = 'array' THEN p_modifiers ELSE '[]'::jsonb END) AS g(e)
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(g.e->'options') = 'array' THEN g.e->'options' ELSE '[]'::jsonb END) AS x(e)
       WHERE g.e->>'id' = p_split->>'group_id' AND x.e->>'id' = t.e->>'option_id' AND x.e->'sold_out' = 'true'::jsonb))
$function$;

-- place_business_order: checks and takes the count of the size (and place) each line is of. Nothing else in it changes.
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
  -- What bringing or sending it costs: the shop's flat fee, and the charges that belong to single lines. Zero for pickup, always.
  v_fee integer := coalesce((p_order->>'fulfillment_fee_cents')::integer, 0);
  v_charges integer := coalesce((p_order->>'item_charges_cents')::integer, 0);
  v_terms jsonb := nullif(p_order->'fulfillment_terms', 'null'::jsonb);
  -- What was decided about sales tax for exactly this order (S0's contract), kept as it was. NULL where nothing was decided.
  v_tax_terms jsonb := nullif(p_order->'tax_terms', 'null'::jsonb);
  v_now timestamptz := now();
  v_utc_day date := (now() AT TIME ZONE 'UTC')::date;
  v_day date := coalesce((p_order->>'order_day')::date, (now() AT TIME ZONE 'UTC')::date);
  v_place uuid := (p_order->>'location_id')::uuid;
  v_lines jsonb; v_print jsonb; v_earlier_print jsonb; v_refused jsonb; v_short jsonb; v_number integer;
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
  IF v_subtotal IS NULL OR v_total IS NULL OR v_total <> v_subtotal - v_discount + v_tax + v_tip + v_fee + v_charges THEN
    RAISE EXCEPTION 'place_business_order: total_cents must be subtotal_cents - discount_cents + tax_cents + tip_cents, and what bringing or sending it costs'; END IF;
  IF v_fulfillment IN ('pickup', 'curbside') THEN
    IF v_fee <> 0 OR v_charges <> 0 OR v_terms IS NOT NULL THEN RAISE EXCEPTION 'place_business_order: a % order has no delivery or shipping charge', v_fulfillment; END IF;
  ELSIF v_fulfillment IN ('local_delivery', 'shipping') THEN
    IF v_fee < 0 OR v_charges < 0 THEN RAISE EXCEPTION 'place_business_order: a charge is never below zero'; END IF;
  ELSE RAISE EXCEPTION 'place_business_order: % is not a way to get an order', v_fulfillment; END IF;
  IF v_tax_terms IS NOT NULL AND NOT public.order_tax_terms_fit(v_tax_terms, v_tax, v_fee, v_charges, v_day) THEN
    RAISE EXCEPTION 'place_business_order: tax_terms do not fit this order'; END IF;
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
      'external_variation_id', t.e->>'external_variation_id',
      'fulfillment_charge_cents', coalesce((t.e->>'fulfillment_charge_cents')::integer, 0)) ORDER BY t.ord)
    INTO v_lines FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(e, ord);
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer, unit_price_cents integer, modifiers_cents integer)
              WHERE l.catalog_item_id IS NULL OR l.quantity IS NULL OR l.quantity NOT BETWEEN 1 AND 99
                 OR l.unit_price_cents IS NULL OR l.unit_price_cents < 0 OR l.modifiers_cents < 0) THEN
    RAISE EXCEPTION 'place_business_order: every line needs catalog_item_id, quantity 1 to 99 and unit_price_cents'; END IF;
  IF v_subtotal IS DISTINCT FROM (SELECT sum((l.unit_price_cents + l.modifiers_cents) * l.quantity)::integer
      FROM jsonb_to_recordset(v_lines) AS l(quantity integer, unit_price_cents integer, modifiers_cents integer)) THEN
    RAISE EXCEPTION 'place_business_order: subtotal_cents must be the sum of the lines'; END IF;
  -- A line's own charge, for all of its pieces together: they add up to what the order says.
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(v_lines) AS l(fulfillment_charge_cents integer) WHERE l.fulfillment_charge_cents < 0)
     OR v_charges IS DISTINCT FROM (SELECT sum(l.fulfillment_charge_cents)::integer FROM jsonb_to_recordset(v_lines) AS l(fulfillment_charge_cents integer)) THEN
    RAISE EXCEPTION 'place_business_order: item_charges_cents must be the sum of the lines'' own charges'; END IF;
  -- What makes two carts the same, whatever order their lines come in.
  SELECT jsonb_agg(s.x ORDER BY s.x::text) INTO v_print
    FROM (SELECT jsonb_build_array(l.catalog_item_id, l.quantity, l.unit_price_cents, l.modifiers_cents, l.selected_modifiers, l.item_note, l.fulfillment_charge_cents) AS x
            FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer, unit_price_cents integer,
              modifiers_cents integer, selected_modifiers jsonb, item_note text, fulfillment_charge_cents integer)) s;

  -- One answer for a request id at a business: a double tap, a retry and a second device wait here in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order:' || v_business::text || ':' || v_request::text, 0));
  SELECT * INTO earlier FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND b.client_request_id = v_request;
  IF FOUND THEN
    SELECT jsonb_agg(s.x ORDER BY s.x::text) INTO v_earlier_print
      FROM (SELECT jsonb_build_array(i.catalog_item_id, i.quantity, i.unit_price_cents, i.modifiers_cents, i.selected_modifiers, i.item_note, i.fulfillment_charge_cents) AS x
              FROM "BusinessOrderItem" i WHERE i.order_id = earlier.id) s;
    IF earlier.customer_user_id IS DISTINCT FROM v_customer OR lower(earlier.guest_email) IS DISTINCT FROM lower(v_guest_email) THEN
      -- Someone else's order: its id is not theirs to learn.
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', NULL);
    END IF;
    IF earlier.payment_mode <> v_payment_mode OR earlier.fulfillment_mode <> v_fulfillment
       OR earlier.subtotal_cents <> v_subtotal OR earlier.discount_cents <> v_discount OR earlier.tax_cents <> v_tax
       OR earlier.tip_cents <> v_tip OR earlier.total_cents <> v_total
       OR earlier.fulfillment_fee_cents <> v_fee OR earlier.item_charges_cents <> v_charges OR earlier.fulfillment_terms IS DISTINCT FROM v_terms OR v_earlier_print IS DISTINCT FROM v_print
       -- A renewed decision (another quote_id, looked up later) is no other order. Another collector, place or split of the tax is, also
       -- when it comes to the same total. Asked only where both have one: an order from before has none, and gets none later.
       OR (earlier.tax_terms IS NOT NULL AND v_tax_terms IS NOT NULL
         AND earlier.tax_terms - ARRAY['quote_id', 'version', 'checked_at', 'effective_from', 'effective_through']
           IS DISTINCT FROM v_tax_terms - ARRAY['quote_id', 'version', 'checked_at', 'effective_from', 'effective_through']) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', earlier.id);
    END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'order', to_jsonb(earlier),
      'items', (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) FROM "BusinessOrderItem" i WHERE i.order_id = earlier.id));
  END IF;

  -- Asked of a new order only: a request from before this is answered above, as it was placed.
  IF v_fulfillment IN ('local_delivery', 'shipping') THEN
    IF v_payment_mode <> 'prepaid' THEN RAISE EXCEPTION 'place_business_order: a % order is paid by card', v_fulfillment; END IF;
    IF jsonb_typeof(v_terms) IS DISTINCT FROM 'object' OR jsonb_typeof(v_terms->'version') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'place_business_order: a % order needs its charges and the terms the buyer saw', v_fulfillment; END IF;
    -- Without a decision about its sales tax nothing is brought or sent; no rate and no collector is assumed.
    IF v_tax_terms IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'TAX_UNDECIDED'); END IF;
  END IF;
  -- One decision serves one order. (A retry of the same request is answered above, with the terms it was placed with.)
  IF v_tax_terms IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('business-order-tax:' || (v_tax_terms->>'quote_id'), 0));
    IF EXISTS (SELECT 1 FROM "BusinessOrder" b WHERE b.tax_terms->>'quote_id' = v_tax_terms->>'quote_id') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'TAX_QUOTE_USED'); END IF;
  END IF;

  -- The catalog rows of the cart, locked in id order (as transition_business_order locks them) until this commits.
  PERFORM 1 FROM "BusinessCatalogItem" c
    WHERE c.id IN (SELECT l.catalog_item_id FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid))
    ORDER BY c.id FOR UPDATE;

  -- An item that counts each size (or place) by itself: the one count each line takes from, two lines of the same one together. One entry an item, named
  -- with the first size that is short.
  SELECT jsonb_agg(short.one ORDER BY short.ord) INTO v_short FROM (
    SELECT min(s.ord) AS ord, jsonb_build_object('catalog_item_id', s.item_id,
        'name', (array_agg(s.item_name || coalesce(', ' || s.option_name, '') ORDER BY s.ord))[1],
        'available', (array_agg(s.available ORDER BY s.ord))[1], 'requested', (array_agg(s.quantity ORDER BY s.ord))[1], 'reason', 'insufficient_stock',
        'option_id', (array_agg(s.option_id ORDER BY s.ord))[1], 'option_name', (array_agg(s.option_name ORDER BY s.ord))[1],
        'options', jsonb_agg(jsonb_build_object('option_id', s.option_id, 'option_name', s.option_name, 'available', s.available, 'requested', s.quantity) ORDER BY s.ord)) AS one
      FROM (
        SELECT c.id AS item_id, c.name AS item_name, w.option_id, min(w.option_name) AS option_name, min(l.ord) AS ord, sum(l.quantity)::integer AS quantity,
            least(coalesce(max(w.cell_left), 0), c.stock_quantity) AS available
          FROM jsonb_to_recordset(v_lines) AS l(ord integer, catalog_item_id uuid, quantity integer, selected_modifiers jsonb)
          JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id
          CROSS JOIN LATERAL public.catalog_stock_cell(public.catalog_stock_split(c), l.selected_modifiers, v_place) w
         WHERE public.catalog_stock_split(c) IS NOT NULL AND c.business_user_id = v_business AND c.status = 'active' AND c.is_orderable AND c.in_stock
         GROUP BY c.id, c.name, c.stock_quantity, w.cell, w.option_id) s
     WHERE s.available < s.quantity GROUP BY s.item_id) short;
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
   WHERE (c.id IS NULL OR c.status <> 'active' OR NOT c.is_orderable OR NOT c.in_stock
      OR (c.track_inventory AND c.stock_quantity IS NOT NULL AND c.stock_quantity < n.quantity))
     AND NOT coalesce(v_short, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('catalog_item_id', n.item_id));
  IF v_short IS NOT NULL THEN v_refused := v_short || coalesce(v_refused, '[]'::jsonb); END IF;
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
     SET stock_quantity = c.stock_quantity - n.quantity, updated_at = now(),
         details = CASE WHEN n.split IS NULL THEN c.details ELSE jsonb_set(c.details, '{stock_split}', n.split) END,
         in_stock = c.stock_quantity - n.quantity > 0 AND (n.split IS NULL OR public.catalog_stock_sellable(n.split, c.modifiers))
    FROM (SELECT t.item_id, t.quantity, public.catalog_stock_moved(public.catalog_stock_split(i), v_lines, i.id, v_place, -1) AS split FROM (SELECT l.catalog_item_id AS item_id, sum(l.quantity)::integer AS quantity
            FROM jsonb_to_recordset(v_lines) AS l(catalog_item_id uuid, quantity integer) GROUP BY l.catalog_item_id) t
            JOIN "BusinessCatalogItem" i ON i.id = t.item_id) n
   WHERE c.id = n.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL;

  -- The next number of the business's own day, one at a time: P-101, P-102, ...
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order-number:' || v_business::text || ':' || v_day::text, 0));
  SELECT coalesce(max(substring(b.order_number FROM '^P-([0-9]+)$')::integer), 100) + 1 INTO v_number
    FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND b.order_day = v_day;

  INSERT INTO "BusinessOrder" (order_number, order_day, business_user_id, location_id, customer_user_id, guest_email, guest_name,
    guest_token_hash, fulfillment_mode, payment_mode, status, currency, subtotal_cents, discount_cents, tax_cents,
    tip_cents, total_cents, fee_basis, way_in, coupon_redemption_id, prep_minutes, accept_deadline_at, placed_at,
    customer_note, client_request_id, pickup_code_required, fulfillment_fee_cents, item_charges_cents, fulfillment_terms, tax_terms, created_at, updated_at)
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
    coalesce((p_order->>'pickup_code_required')::boolean, false), v_fee, v_charges, v_terms, v_tax_terms, v_now, v_now)
  RETURNING * INTO o;

  -- A line's created_at keeps the order the lines were given in.
  INSERT INTO "BusinessOrderItem" (order_id, catalog_item_id, name_snapshot, kind_snapshot, unit_price_cents, quantity,
    selected_modifiers, modifiers_cents, line_total_cents, item_note, stock_decremented, external_item_id,
    external_variation_id, fulfillment_charge_cents, created_at)
  SELECT o.id, c.id, coalesce(l.name_snapshot, c.name), coalesce(l.kind_snapshot, c.kind), l.unit_price_cents, l.quantity,
    l.selected_modifiers, l.modifiers_cents, (l.unit_price_cents + l.modifiers_cents) * l.quantity, l.item_note,
    c.track_inventory AND c.stock_quantity IS NOT NULL, coalesce(l.external_item_id, c.external_id),
    coalesce(l.external_variation_id, c.external_variation_id), l.fulfillment_charge_cents, v_now + l.ord * interval '1 microsecond'
    FROM jsonb_to_recordset(v_lines) AS l(ord integer, catalog_item_id uuid, quantity integer, unit_price_cents integer,
      modifiers_cents integer, selected_modifiers jsonb, item_note text, name_snapshot text, kind_snapshot text,
      external_item_id text, external_variation_id text, fulfillment_charge_cents integer)
    JOIN "BusinessCatalogItem" c ON c.id = l.catalog_item_id;

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'order', to_jsonb(o),
    'items', (SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at, i.id), '[]'::jsonb) FROM "BusinessOrderItem" i WHERE i.order_id = o.id));
END $function$;

-- transition_business_order: gives back to that same count. Nothing else in it changes.
CREATE OR REPLACE FUNCTION public.transition_business_order(p_order_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  p jsonb := coalesce(p_patch, '{}'::jsonb);
  o "BusinessOrder"; v_unknown text; v_legal boolean; v_restored jsonb := '[]'::jsonb; v_back jsonb; v_prep integer;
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

  RETURN jsonb_build_object('ok', true, 'changed', true, 'order', to_jsonb(o), 'restored_items', v_restored);
END $function$;

REVOKE ALL ON FUNCTION public.catalog_stock_split(public."BusinessCatalogItem"), public.catalog_stock_cell(jsonb, jsonb, uuid),
  public.catalog_stock_moved(jsonb, jsonb, uuid, uuid, integer), public.catalog_stock_sellable(jsonb, jsonb),
  public.place_business_order(jsonb, jsonb), public.transition_business_order(uuid, text[], text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_stock_split(public."BusinessCatalogItem"), public.catalog_stock_cell(jsonb, jsonb, uuid),
  public.catalog_stock_moved(jsonb, jsonb, uuid, uuid, integer), public.catalog_stock_sellable(jsonb, jsonb),
  public.place_business_order(jsonb, jsonb), public.transition_business_order(uuid, text[], text, jsonb) TO service_role;

COMMIT;
