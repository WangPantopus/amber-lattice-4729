-- What was decided about an order's sales tax, kept with the order (P05, M44). Nothing hands it over yet, and nothing here knows a rate,
-- decides who collects, or changes who is paid: that is the shared contract's (orderTaxTerms). An order only keeps the answer.
--
--  * tax_terms has the contract's fields and no others: no address and nothing a person typed. Its three amounts (goods, fee, single things)
--    are whole cents and add up to tax_cents. No tax at all has to be said (zero_tax_confirmed), it is never what is left when nobody asked.
--  * It is written once, with the order. A retry of the same request gets the order as it was placed, with its first terms, also when the
--    decision was renewed meanwhile. With another collector, place or split of the tax it is another order: refused, as with another bag.
--  * One decision (quote_id) serves one order.
--  * A new order that is brought or sent needs it. Pickup is as before: without one, nothing changes.
--
-- Backwards compatible: yes. One column, NULL for every order there is; place_business_order is that of 20261229400960 with it read,
-- checked and stored. A call without it, as the deployed server makes it, does what it did.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS tax_terms jsonb;

-- TRUE when the terms are whole and fit this order: its tax to the cent, no tax on a fee or a charge it doesn't have, and in force on its
-- day. The same rules as the shared contract's orderTaxTerms. Answers FALSE for anything it cannot read; never an error.
CREATE OR REPLACE FUNCTION public.order_tax_terms_fit(p_terms jsonb, p_tax_cents integer, p_fee_cents integer, p_charges_cents integer, p_order_day date)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE k text; v text; v_sum numeric := 0; v_from date; v_through date;
BEGIN
  IF jsonb_typeof(p_terms) IS DISTINCT FROM 'object' OR p_tax_cents IS NULL OR p_fee_cents IS NULL OR p_charges_cents IS NULL OR p_order_day IS NULL THEN
    RETURN false; END IF;
  FOR k IN SELECT jsonb_object_keys(p_terms) LOOP
    IF k NOT IN ('quote_id', 'version', 'jurisdiction_code', 'tax_collected_by', 'checked_at', 'effective_from', 'effective_through',
      'goods_tax_cents', 'fulfillment_fee_tax_cents', 'item_charges_tax_cents', 'zero_tax_confirmed') THEN RETURN false; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['goods_tax_cents', 'fulfillment_fee_tax_cents', 'item_charges_tax_cents'] LOOP
    IF jsonb_typeof(p_terms->k) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    IF (p_terms->>k)::numeric < 0 OR (p_terms->>k)::numeric <> trunc((p_terms->>k)::numeric) THEN RETURN false; END IF;
    v_sum := v_sum + (p_terms->>k)::numeric;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['quote_id', 'version', 'jurisdiction_code', 'tax_collected_by', 'checked_at', 'effective_from', 'effective_through'] LOOP
    IF jsonb_typeof(p_terms->k) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  END LOOP;
  IF jsonb_typeof(p_terms->'zero_tax_confirmed') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  IF p_terms->>'effective_from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_terms->>'effective_through' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR p_terms->>'checked_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]{1,9})?)?(Z|[+-]([01][0-9]|2[0-3]):?[0-5][0-9])$' THEN
    RETURN false; END IF;
  -- make_date refuses a day that doesn't exist.
  BEGIN
    v := p_terms->>'effective_from'; v_from := make_date(substr(v, 1, 4)::integer, substr(v, 6, 2)::integer, substr(v, 9, 2)::integer);
    v := p_terms->>'effective_through'; v_through := make_date(substr(v, 1, 4)::integer, substr(v, 6, 2)::integer, substr(v, 9, 2)::integer);
    v := p_terms->>'checked_at'; PERFORM make_date(substr(v, 1, 4)::integer, substr(v, 6, 2)::integer, substr(v, 9, 2)::integer);
  EXCEPTION WHEN datetime_field_overflow THEN RETURN false;
  END;
  RETURN v_sum = p_tax_cents
    AND (p_fee_cents > 0 OR (p_terms->>'fulfillment_fee_tax_cents')::numeric = 0)
    AND (p_charges_cents > 0 OR (p_terms->>'item_charges_tax_cents')::numeric = 0)
    AND p_order_day BETWEEN v_from AND v_through
    AND (p_terms->>'zero_tax_confirmed')::boolean = (v_sum = 0)
    AND p_terms->>'quote_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND p_terms->>'version' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'
    AND p_terms->>'jurisdiction_code' ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'
    AND p_terms->>'tax_collected_by' IN ('pantopus', 'shop');
END $function$;
REVOKE ALL ON FUNCTION public.order_tax_terms_fit(jsonb, integer, integer, integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_tax_terms_fit(jsonb, integer, integer, integer, date) TO service_role;

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_tax_terms;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_tax_terms CHECK (tax_terms IS NULL OR public.order_tax_terms_fit(tax_terms, tax_cents, fulfillment_fee_cents, item_charges_cents, order_day)) NOT VALID;
ALTER TABLE public."BusinessOrder" VALIDATE CONSTRAINT bo_tax_terms;
CREATE UNIQUE INDEX IF NOT EXISTS business_order_tax_quote ON public."BusinessOrder" ((tax_terms->>'quote_id')) WHERE tax_terms IS NOT NULL;

-- Written with the order and never again: not changed, not taken away, not added later.
CREATE OR REPLACE FUNCTION public.order_tax_terms_fixed()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN RAISE EXCEPTION 'tax_terms are fixed when an order is placed'; END $function$;
REVOKE ALL ON FUNCTION public.order_tax_terms_fixed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS order_tax_terms_fixed ON public."BusinessOrder";
CREATE TRIGGER order_tax_terms_fixed BEFORE UPDATE ON public."BusinessOrder" FOR EACH ROW
  WHEN (OLD.tax_terms IS DISTINCT FROM NEW.tax_terms) EXECUTE FUNCTION public.order_tax_terms_fixed();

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

REVOKE ALL ON FUNCTION public.place_business_order(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_business_order(jsonb, jsonb) TO service_role;

COMMIT;
