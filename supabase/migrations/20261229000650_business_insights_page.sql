-- Backwards compatible: yes. Adds two empty columns to "BusinessOrder" and one to "BusinessProfile", and read-only functions
-- the server calls. No table is made; no existing column, check, policy, function or row changes. A backend from before
-- this never reads or writes any of it.
--
-- Business Insights, the new cards (docs/product/insights-2026-12-25, part 4a): what brings customers, best sellers, sales
-- a business missed, quiet regulars, busy hours and revenue by day; and how often its owner gets the letter about them.
--
-- Every function answers totals. The groups of customers in them carry how many people each is, so the server can
-- withhold one that is small (services/businessInsights/page.js); none of those counts leaves the server by itself.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Why an order was turned down, as a word the server can count ('sold_out', 'too_busy', 'closing_soon', 'other'), and
-- which of its items had run out. decline_reason keeps the words the customer read.
ALTER TABLE public."BusinessOrder"
  ADD COLUMN IF NOT EXISTS decline_code      text,
  ADD COLUMN IF NOT EXISTS sold_out_item_ids uuid[];
ALTER TABLE public."BusinessOrder"
  DROP CONSTRAINT IF EXISTS business_order_decline_code,
  ADD  CONSTRAINT business_order_decline_code CHECK (decline_code IS NULL OR decline_code IN ('sold_out', 'too_busy', 'closing_soon', 'other'));

-- The owner's letter from Pantopus: null is every Monday.
ALTER TABLE public."BusinessProfile" ADD COLUMN IF NOT EXISTS owner_letter text;
ALTER TABLE public."BusinessProfile"
  DROP CONSTRAINT IF EXISTS business_profile_owner_letter,
  ADD  CONSTRAINT business_profile_owner_letter CHECK (owner_letter IS NULL OR owner_letter IN ('weekly', 'monthly', 'off'));

CREATE INDEX IF NOT EXISTS idx_bo_biz_closed ON public."BusinessOrder" (business_user_id, closed_at DESC)
  WHERE status IN ('declined', 'expired', 'cancelled');

-- Which of the permissions asked about this person holds in the business: one question instead of one each.
CREATE OR REPLACE FUNCTION public.business_permissions_held(p_business_user_id uuid, p_user_id uuid, p_permissions text[])
RETURNS text[] LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(array_agg(x.name), '{}') FROM unnest(p_permissions) AS x(name)
   WHERE public.business_has_permission(p_business_user_id, x.name::public.business_permission, p_user_id);
$$;

-- The customers a business may see: not hidden, and no block either way.
CREATE OR REPLACE FUNCTION public.business_visible_customers(p_business_user_id uuid)
RETURNS SETOF public."BusinessCustomer" LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT c.* FROM "BusinessCustomer" c
   WHERE c.business_user_id = p_business_user_id AND c.hidden_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM "UserBlock" b
                      WHERE (b.blocker_user_id = p_business_user_id AND b.blocked_user_id = c.user_id)
                         OR (b.blocker_user_id = c.user_id AND b.blocked_user_id = p_business_user_id));
$$;

-- The window's sales (business_sales, before refunds) by day in p_tz, by whether the buyer had bought before it, and by how
-- the buyer first came; the customers met in it by how they came; the button taps by where they were made; and what mail
-- campaigns cost. `way` null: a guest, or a customer the business may not see.
CREATE OR REPLACE FUNCTION public.business_insights_story(p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH known AS MATERIALIZED (
    SELECT user_id, first_way_in, first_met_at, first_visit_at FROM public.business_visible_customers(p_business_user_id)
  ),
  s AS MATERIALIZED (
    SELECT x.*, k.first_way_in AS way, k.user_id IS NOT NULL AS seen,
           COALESCE((SELECT c.first_visit_at FROM "BusinessCustomer" c WHERE c.business_user_id = p_business_user_id AND c.user_id = x.user_id), p_from) AS first_at
      FROM public.business_sales(p_business_user_id, p_from, p_to) x
      LEFT JOIN known k ON k.user_id = x.user_id
  )
  SELECT jsonb_build_object(
    'by_day', COALESCE((SELECT jsonb_object_agg(to_char(d.day, 'YYYY-MM-DD'), d.cents) FROM (
        SELECT (sold_at AT TIME ZONE p_tz)::date AS day, sum(gross_cents) AS cents FROM s GROUP BY 1) d), '{}'::jsonb),
    'fresh', (SELECT jsonb_build_object('people', count(DISTINCT user_id), 'cents', COALESCE(sum(gross_cents), 0))
                FROM s WHERE user_id IS NOT NULL AND first_at >= p_from),
    'known', (SELECT jsonb_build_object('people', count(DISTINCT user_id), 'cents', COALESCE(sum(gross_cents), 0))
                FROM s WHERE user_id IS NOT NULL AND first_at < p_from),
    'guests', (SELECT jsonb_build_object('people', count(*), 'cents', COALESCE(sum(gross_cents), 0)) FROM s WHERE user_id IS NULL),
    'sales_by_way', COALESCE((SELECT jsonb_agg(w) FROM (
        SELECT way, count(DISTINCT user_id) AS people, sum(gross_cents) AS cents FROM s WHERE seen GROUP BY way) w), '[]'::jsonb),
    'buyers', (SELECT count(DISTINCT user_id) FROM s WHERE user_id IS NOT NULL) + (SELECT count(*) FROM s WHERE user_id IS NULL),
    'met_by_way', COALESCE((SELECT jsonb_agg(w) FROM (
        SELECT first_way_in AS way, count(*) AS people FROM known
         WHERE first_met_at >= p_from AND first_met_at < p_to GROUP BY 1) w), '[]'::jsonb),
    'taps_by_source', COALESCE((SELECT jsonb_object_agg(t.source, t.n) FROM (
        SELECT COALESCE(e.properties->>'source', '') AS source, count(*) AS n FROM "AnalyticsEvent" e
         WHERE e.user_id = p_business_user_id AND e.event IN ('business_public_cta_call', 'business_public_cta_directions',
               'business_public_cta_website', 'business_public_cta_message', 'business_public_cta_quote', 'business_public_cta_book')
           AND e.created_at >= p_from AND e.created_at < p_to GROUP BY 1) t), '{}'::jsonb),
    'mail_cents', (SELECT COALESCE(sum(l.amount_cents), 0) FROM "CampaignLedgerEntry" l JOIN "AdCampaign" a ON a.id = l.campaign_id
                    WHERE a.business_user_id = p_business_user_id AND l.entry_type = 'read_settled' AND l.created_at >= p_from AND l.created_at < p_to)
  );
$$;

-- What was sold: storefront items on the window's sales, and services whose booked visit was finished in it; and the item
-- the most regulars (three visits or more) bought.
CREATE OR REPLACE FUNCTION public.business_insights_sellers(p_business_user_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH sold AS MATERIALIZED (
    SELECT DISTINCT s.order_id, s.user_id FROM public.business_sales(p_business_user_id, p_from, p_to) s
     WHERE s.order_id IS NOT NULL AND s.visit IS NOT NULL
  ),
  lines AS MATERIALIZED (
    SELECT COALESCE(i.catalog_item_id::text, lower(i.name_snapshot)) AS key, i.catalog_item_id, i.name_snapshot, i.quantity,
           i.line_total_cents, sold.user_id
      FROM sold JOIN "BusinessOrderItem" i ON i.order_id = sold.order_id
  ),
  visits AS (
    SELECT COALESCE(t.catalog_item_id, b.event_type_id)::text AS key, t.catalog_item_id, COALESCE(c.name, t.name) AS name,
           (SELECT COALESCE(sum(GREATEST(0, p.amount_total - COALESCE(p.refunded_amount, 0))), 0) FROM "Payment" p
             WHERE (p.booking_id = b.id OR p.id = (SELECT v.payment_id FROM "BusinessInvoice" v WHERE v.id = b.balance_invoice_id))
               AND p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')) AS cents
      FROM "Booking" b
      LEFT JOIN "EventType" t ON t.id = b.event_type_id
      LEFT JOIN "BusinessCatalogItem" c ON c.id = t.catalog_item_id
     WHERE b.owner_type = 'business' AND b.owner_id = p_business_user_id AND b.cohost_of_booking_id IS NULL
       AND b.status = 'completed' AND b.start_at >= p_from AND b.start_at < p_to AND b.event_type_id IS NOT NULL
  ),
  regular AS (
    SELECT user_id FROM public.business_visible_customers(p_business_user_id) WHERE visit_count >= 3
  )
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT l.key, (array_agg(l.catalog_item_id))[1] AS item_id,
               COALESCE((SELECT c.name FROM "BusinessCatalogItem" c WHERE c.id = (array_agg(l.catalog_item_id))[1]), max(l.name_snapshot)) AS name,
               sum(l.quantity) AS sold, sum(l.line_total_cents) AS cents, 'item' AS kind
          FROM lines l GROUP BY l.key ORDER BY sum(l.line_total_cents) DESC LIMIT 300) x), '[]'::jsonb),
    'services', COALESCE((SELECT jsonb_agg(x) FROM (
        SELECT v.key, (array_agg(v.catalog_item_id))[1] AS item_id, max(v.name) AS name, count(*) AS sold, sum(v.cents) AS cents, 'service' AS kind
          FROM visits v GROUP BY v.key ORDER BY count(*) DESC LIMIT 100) x), '[]'::jsonb),
    'regulars', (SELECT count(DISTINCT l.user_id) FROM lines l JOIN regular r USING (user_id)),
    'regulars_buy', (SELECT jsonb_build_object('name', max(l.name_snapshot), 'people', count(DISTINCT l.user_id))
                       FROM lines l JOIN regular r USING (user_id) GROUP BY l.key
                      ORDER BY count(DISTINCT l.user_id) DESC, sum(l.quantity) DESC LIMIT 1)
  );
$$;

-- Sales that didn't happen: storefront orders started (the order page opened with something in the bag) beside those sent, from
-- the first start that was counted, so an older order is never taken for one that was finished; and orders turned down
-- because something had run out, with the items.
CREATE OR REPLACE FUNCTION public.business_insights_missed(p_business_user_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH started AS MATERIALIZED (
    SELECT e.created_at, CASE WHEN (e.properties->>'subtotal_cents') ~ '^[0-9]{1,9}$' THEN (e.properties->>'subtotal_cents')::bigint END AS cents
      FROM "AnalyticsEvent" e
     WHERE e.user_id = p_business_user_id AND e.event = 'business_checkout_started' AND e.properties->>'via' = 'order'
       AND e.created_at >= p_from AND e.created_at < p_to
  ),
  sent AS (
    SELECT o.subtotal_cents FROM "BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id AND o.placed_at IS NOT NULL AND o.placed_at < p_to
       AND o.placed_at >= (SELECT min(created_at) FROM started)
  ),
  gone AS MATERIALIZED (
    SELECT o.id, o.sold_out_item_ids FROM "BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id AND o.status IN ('declined', 'cancelled')
       AND (o.decline_code = 'sold_out' OR (o.decline_code IS NULL AND o.decline_reason = 'Sold out'))
       AND o.closed_at >= p_from AND o.closed_at < p_to
  ),
  what AS (
    SELECT DISTINCT g.id, i.catalog_item_id, i.name_snapshot
      FROM gone g JOIN "BusinessOrderItem" i ON i.order_id = g.id
     WHERE i.catalog_item_id = ANY (g.sold_out_item_ids)
        -- Nobody said which, and the order was for one thing.
        OR (COALESCE(cardinality(g.sold_out_item_ids), 0) = 0
            AND (SELECT count(DISTINCT j.catalog_item_id) FROM "BusinessOrderItem" j WHERE j.order_id = g.id) = 1)
  )
  SELECT jsonb_build_object(
    'started', (SELECT count(*) FROM started),
    'started_cents', (SELECT COALESCE(sum(cents), 0) FROM started),
    'sent', (SELECT count(*) FROM sent),
    'sent_cents', (SELECT COALESCE(sum(subtotal_cents), 0) FROM sent),
    'sold_out', (SELECT count(*) FROM gone),
    'top', (SELECT jsonb_build_object('item_id', w.catalog_item_id, 'name', COALESCE(max(c.name), max(w.name_snapshot)), 'orders', count(DISTINCT w.id),
                                      'on_sale', bool_or(c.id IS NOT NULL AND c.status = 'active'))
              FROM what w LEFT JOIN "BusinessCatalogItem" c ON c.id = w.catalog_item_id
             GROUP BY w.catalog_item_id ORDER BY count(DISTINCT w.id) DESC, max(w.name_snapshot) LIMIT 1)
  );
$$;

-- When people come, by weekday (0 is Sunday) and hour where the business is: orders at the time they were for, booked
-- visits, and counter payments; the orders turned away; and the opening hours of its places.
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
     WHERE s.kind = 'payment' AND s.visit IS NOT NULL AND s.sold_type = 'pay_link' AND s.booking_id IS NULL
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

-- Regulars (three visits or more, the last within a year) and those of them who haven't been back in 45 days; and, of the
-- people whose first visit was in the last 90 days and is 30 days old or more, those who came back within 30 days of it.
CREATE OR REPLACE FUNCTION public.business_insights_loyal(p_business_user_id uuid, p_now timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH known AS MATERIALIZED (SELECT * FROM public.business_visible_customers(p_business_user_id)),
  cohort AS (
    SELECT user_id, first_visit_at FROM known
     WHERE first_visit_at >= p_now - interval '90 days' AND first_visit_at < p_now - interval '30 days'
  ),
  back AS (
    SELECT DISTINCT c.user_id FROM cohort c JOIN public.business_sales(p_business_user_id, p_now - interval '90 days', p_now) s
        ON s.user_id = c.user_id AND s.visit IS NOT NULL AND s.sold_at > c.first_visit_at AND s.sold_at <= c.first_visit_at + interval '30 days'
  )
  SELECT jsonb_build_object(
    'regulars', (SELECT count(*) FROM known WHERE visit_count >= 3 AND last_visit_at >= p_now - interval '1 year'),
    'quiet', (SELECT count(*) FROM known WHERE visit_count >= 3 AND last_visit_at >= p_now - interval '1 year' AND last_visit_at < p_now - interval '45 days'),
    'cohort', (SELECT count(*) FROM cohort),
    'back', (SELECT count(*) FROM back)
  );
$$;

-- The businesses whose owner may have a letter coming: published, with an owner, not turned off, and with something in it since
-- p_since (a sale, a new customer, or ten page views).
CREATE OR REPLACE FUNCTION public.business_owner_letters_due(p_since timestamptz)
RETURNS TABLE (business_user_id uuid, owner_letter text) LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p.business_user_id, COALESCE(p.owner_letter, 'weekly')
    FROM "BusinessProfile" p
   WHERE p.is_published = true AND COALESCE(p.owner_letter, 'weekly') <> 'off'
     AND EXISTS (SELECT 1 FROM "BusinessTeam" t WHERE t.business_user_id = p.business_user_id AND t.role_base = 'owner' AND t.is_active = true)
     AND (EXISTS (SELECT 1 FROM "BusinessOrder" o WHERE o.business_user_id = p.business_user_id AND o.placed_at >= p_since)
       OR EXISTS (SELECT 1 FROM "Payment" x WHERE x.payee_id = p.business_user_id AND x.captured_at >= p_since)
       OR EXISTS (SELECT 1 FROM "BusinessCustomer" c WHERE c.business_user_id = p.business_user_id AND c.hidden_at IS NULL AND c.first_met_at >= p_since)
       OR (SELECT count(*) FROM (SELECT 1 FROM "BusinessProfileView" v WHERE v.business_user_id = p.business_user_id AND v.viewed_at >= p_since LIMIT 10) ten) >= 10);
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['business_permissions_held(uuid, uuid, text[])', 'business_visible_customers(uuid)',
    'business_insights_story(uuid, timestamptz, timestamptz, text)', 'business_insights_sellers(uuid, timestamptz, timestamptz)',
    'business_insights_missed(uuid, timestamptz, timestamptz)', 'business_insights_busy(uuid, timestamptz, timestamptz, text)',
    'business_insights_loyal(uuid, timestamptz)', 'business_owner_letters_due(timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

COMMIT;
