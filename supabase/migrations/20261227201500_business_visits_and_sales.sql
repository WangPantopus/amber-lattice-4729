-- Backwards compatible: yes. Adds four columns to "BusinessCustomer", filled here from the sales already recorded, and one
-- read-only function; replaces three functions with the same names, arguments and answers. No table is made and no
-- column, check or policy changes. A backend from before this reads none of the new columns.
--
-- What it puts right: a business's numbers counted a sale only when a card was charged. An order paid at pickup, and
-- one a gift card paid for in full, have no "Payment" row, so a regular who always pays at the counter was nobody who
-- had ever bought anything, and never someone who came back. And one job paid in two parts (a deposit, then the bill)
-- counted as two visits.
--
--   "BusinessCustomer".paid_count, paid_cents, first_paid_at and last_paid_at stay exactly as they are, counted from
--   "Payment" alone. The fee a business pays reads paid_count (businessMoney/shared.js feeBasisFor), so counting a
--   visit there would change a fee. A visit is counted in the new columns, which no price reads.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessCustomer"
  ADD COLUMN IF NOT EXISTS visit_count    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS visit_cents    bigint  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS first_visit_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_visit_at  timestamptz;

COMMENT ON COLUMN public."BusinessCustomer".visit_count IS
  'How many times the person has bought from the business, however they paid. For counting only: no fee may read it.';
COMMENT ON COLUMN public."BusinessCustomer".visit_cents IS
  'What the person has paid the business less refunds, at pickup too. For counting only.';

-- Every sale of a business in [p_from, p_to), one row each, or one person's of any time (p_user_id):
--   payment  a captured "Payment" to the business, or for it to its owner's wallet (the monthly statement's own set);
--   pickup   a storefront order paid at the counter, when it was picked up;
--   covered  a storefront order a gift card or a reward paid for in full, when it was accepted. Its money came in when the
--            gift card was sold, so it adds nothing here (gross 0) and says what the gift card paid in gift_cents.
-- gross_cents is before refunds (what the statement calls paid) and kept_cents after them. `visit` says which sales are one
-- visit: the two payments of a booking or of a quote share one; a tip on its own, and a sale given back in full or
-- disputed, are none (null). Read by the server only.
CREATE OR REPLACE FUNCTION public.business_sales(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_user_id uuid DEFAULT NULL)
RETURNS TABLE (user_id uuid, sold_at timestamptz, kind text, gross_cents bigint, kept_cents bigint, gift_cents bigint,
               visit text, sold_type text, order_id uuid, booking_id uuid)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH paid AS (
    SELECT p.*, COALESCE(p.captured_at, p.payment_succeeded_at, p.created_at) AS at
      FROM "Payment" p
     WHERE (p.payee_id = p_business_user_id
            OR ((p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id))
       AND p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial',
                                'refunded_full', 'refund_pending', 'disputed')
       AND (p_user_id IS NULL OR p.payer_id = p_user_id)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at IS NULL AND p_user_id IS NOT NULL))
  )
  SELECT p.payer_id, p.at, 'payment',
         COALESCE(p.amount_total, 0)::bigint,
         CASE WHEN p.payment_status = 'refunded_full' THEN 0 ELSE GREATEST(0, COALESCE(p.amount_total, 0) - COALESCE(p.refunded_amount, 0)) END::bigint,
         0::bigint,
         CASE
           WHEN p.sold_type IN ('tip', 'plan_tip', 'invoice_tip', 'booking_tip') OR p.payment_type = 'tip' THEN NULL
           WHEN p.payment_status NOT IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
             OR COALESCE(p.amount_total, 0) - COALESCE(p.refunded_amount, 0) <= 0 THEN NULL
           WHEN bill.quote_id IS NOT NULL THEN 'quote:' || bill.quote_id
           WHEN COALESCE(p.booking_id, booked.id) IS NOT NULL THEN 'booking:' || COALESCE(p.booking_id, booked.id)
           ELSE 'payment:' || p.id
         END,
         p.sold_type,
         CASE WHEN p.sold_type = 'catalog_order' THEN p.sold_id END,
         COALESCE(p.booking_id, booked.id)
    FROM paid p
    LEFT JOIN "BusinessInvoice" bill ON p.sold_type IN ('invoice', 'pay_link') AND bill.id = p.sold_id
    LEFT JOIN LATERAL (
      SELECT b.id FROM "Booking" b
       WHERE bill.id IS NOT NULL AND bill.quote_id IS NULL AND b.owner_type = 'business' AND b.owner_id = p_business_user_id
         AND b.balance_invoice_id = bill.id LIMIT 1
    ) booked ON true
  UNION ALL
  SELECT o.customer_user_id, o.completed_at, 'pickup', o.total_cents::bigint, o.total_cents::bigint, 0::bigint,
         'order:' || o.id, 'catalog_order', o.id, NULL::uuid
    FROM "BusinessOrder" o
   WHERE o.business_user_id = p_business_user_id AND o.payment_mode = 'pay_at_pickup' AND o.status = 'completed'
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.completed_at >= p_from AND o.completed_at < p_to
  UNION ALL
  SELECT o.customer_user_id, o.accepted_at, 'covered', 0::bigint, 0::bigint, o.gift_card_applied_cents::bigint,
         'order:' || o.id, 'catalog_order', o.id, NULL::uuid
    FROM "BusinessOrder" o
   WHERE o.business_user_id = p_business_user_id AND o.payment_mode = 'prepaid' AND o.payment_id IS NULL
     AND o.status IN ('accepted', 'preparing', 'ready', 'completed') AND o.gift_card_applied_cents >= o.total_cents
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.accepted_at >= p_from AND o.accepted_at < p_to;
$$;

-- As before for what was paid by card; then the visits, however they were paid for.
CREATE OR REPLACE FUNCTION public.recount_business_customer(p_business_user_id uuid, p_user_id uuid)
RETURNS public."BusinessCustomer" LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r public."BusinessCustomer";
BEGIN
  WITH paid AS (
    SELECT amount_total - coalesce(refunded_amount, 0) AS cents, coalesce(captured_at, payment_succeeded_at, created_at) AS at
    FROM public."Payment"
    WHERE payer_id = p_user_id
      AND (payee_id = p_business_user_id OR metadata->>'business_user_id' = p_business_user_id::text)
      AND payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
      AND amount_total - coalesce(refunded_amount, 0) > 0
  ),
  sold AS (
    SELECT s.visit, s.sold_at, s.kept_cents FROM public.business_sales(p_business_user_id, '-infinity', 'infinity', p_user_id) s
  )
  UPDATE public."BusinessCustomer" c SET
    paid_count = (SELECT count(*) FROM paid),
    paid_cents = (SELECT coalesce(sum(cents), 0) FROM paid),
    first_paid_at = (SELECT min(at) FROM paid),
    last_paid_at = (SELECT max(at) FROM paid),
    visit_count = (SELECT count(DISTINCT visit) FROM sold),
    visit_cents = (SELECT coalesce(sum(kept_cents), 0) FROM sold),
    first_visit_at = (SELECT min(sold_at) FROM sold WHERE visit IS NOT NULL),
    last_visit_at = (SELECT max(sold_at) FROM sold WHERE visit IS NOT NULL),
    updated_at = now()
  WHERE c.business_user_id = p_business_user_id AND c.user_id = p_user_id
  RETURNING * INTO r;
  RETURN r;
END $$;

-- "Paid" and "came back" are visits now: someone who pays at pickup every week is a customer who came back.
CREATE OR REPLACE FUNCTION public.business_insights_customers(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH blocked AS (
    SELECT b.blocked_user_id AS user_id FROM "UserBlock" b WHERE b.blocker_user_id = p_business_user_id
    UNION
    SELECT b.blocker_user_id FROM "UserBlock" b WHERE b.blocked_user_id = p_business_user_id
  ),
  everyone AS (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE bc.visit_count >= 1) AS paid,
           count(*) FILTER (WHERE bc.visit_count >= 2) AS repeat,
           count(*) FILTER (WHERE bc.first_basis = 'pantopus') AS pantopus,
           count(*) FILTER (WHERE bc.first_basis = 'own') AS own
      FROM "BusinessCustomer" bc
     WHERE bc.business_user_id = p_business_user_id AND bc.hidden_at IS NULL
       AND bc.user_id NOT IN (SELECT user_id FROM blocked)
  )
  SELECT jsonb_build_object(
    'total', e.total,
    'new_in_period', (SELECT count(*) FROM "BusinessCustomer" bc
                       WHERE bc.business_user_id = p_business_user_id AND bc.hidden_at IS NULL
                         AND bc.first_met_at >= p_from AND bc.first_met_at < p_to
                         AND bc.user_id NOT IN (SELECT user_id FROM blocked)),
    'new_previous', (SELECT count(*) FROM "BusinessCustomer" bc
                      WHERE bc.business_user_id = p_business_user_id AND bc.hidden_at IS NULL
                        AND bc.first_met_at >= p_prev_from AND bc.first_met_at < p_prev_to
                        AND bc.user_id NOT IN (SELECT user_id FROM blocked)),
    'paid_customers', e.paid,
    'repeat_customers', e.repeat,
    'pantopus', e.pantopus,
    'own', e.own
  ) FROM everyone e;
$$;

CREATE OR REPLACE FUNCTION public.business_customer_summary(p_business_user_id uuid, p_since timestamptz)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
  WITH visible AS (
    SELECT bc.first_basis, bc.visit_count, bc.first_met_at, bc.tags
    FROM public."BusinessCustomer" bc
    WHERE bc.business_user_id = p_business_user_id
      AND bc.hidden_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public."UserBlock" ub
        WHERE (ub.blocker_user_id = p_business_user_id AND ub.blocked_user_id = bc.user_id)
           OR (ub.blocker_user_id = bc.user_id AND ub.blocked_user_id = p_business_user_id)
      )
  ),
  tag_counts AS (
    SELECT min(t) AS tag, count(*) AS n
    FROM visible v, LATERAL unnest(COALESCE(v.tags, '{}'::text[])) AS t
    WHERE btrim(t) <> ''
    GROUP BY lower(t)
    ORDER BY count(*) DESC, min(t) ASC
    LIMIT 20
  )
  SELECT json_build_object(
    'counts', (
      SELECT json_build_object(
        'all', count(*),
        'new', count(*) FILTER (WHERE first_met_at >= p_since),
        'pantopus', count(*) FILTER (WHERE first_basis = 'pantopus'),
        'own', count(*) FILTER (WHERE first_basis = 'own'),
        'repeat', count(*) FILTER (WHERE visit_count >= 2)
      )
      FROM visible
    ),
    'tags_used', COALESCE((SELECT json_agg(tag ORDER BY n DESC, tag ASC) FROM tag_counts), '[]'::json)
  );
$$;

-- What a window's sales were beside the statement's card payments: the money taken at pickup, and the orders a gift card or
-- a reward paid for, now and in the window before. Never part of any payout figure.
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
                                 AND o.status = 'completed' AND o.completed_at >= p_prev_from AND o.completed_at < p_prev_to)
  ) FROM public.business_sales(p_business_user_id, p_from, p_to) s;
$$;

REVOKE ALL ON FUNCTION public.business_sales(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_other_sales(uuid, timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_customer_summary(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_customer_summary(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_sales(uuid, timestamptz, timestamptz, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_other_sales(uuid, timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;

-- What each customer already on record has bought, so nobody starts from nothing.
WITH sold AS (
  SELECT c.business_user_id, c.user_id, count(DISTINCT s.visit) AS visits, COALESCE(sum(s.kept_cents), 0) AS cents,
         min(s.sold_at) FILTER (WHERE s.visit IS NOT NULL) AS first_at, max(s.sold_at) FILTER (WHERE s.visit IS NOT NULL) AS last_at
    FROM public."BusinessCustomer" c
    CROSS JOIN LATERAL public.business_sales(c.business_user_id, '-infinity', 'infinity', c.user_id) s
   GROUP BY c.business_user_id, c.user_id
)
UPDATE public."BusinessCustomer" c
   SET visit_count = sold.visits, visit_cents = sold.cents, first_visit_at = sold.first_at, last_visit_at = sold.last_at
  FROM sold
 WHERE c.business_user_id = sold.business_user_id AND c.user_id = sold.user_id;

COMMIT;
