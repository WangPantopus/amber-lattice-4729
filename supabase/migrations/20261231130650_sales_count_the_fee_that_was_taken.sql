-- Backwards compatible: yes. Two functions replaced, with the same signature, answer, owner and grants; no table or column changes.
--
-- The Insights page disagreed with itself: a $100 task that ended with a $25 late-cancel or no-show fee read "Paid by customers $25"
-- (20261231130580, as the monthly statement does), and $100 in that day's bar and beside "Returning customers". business_sales now counts
-- such a payment by the fee that was taken too (metadata.gig_fee, state 'captured'), and so does recount_business_customer for what a
-- customer paid. Every other payment is counted as before, to the cent, and which ones are visits is unchanged.
--
-- Customers' stored totals are NOT rewritten here: each is right from its next recount on, at that customer's next dealing with the
-- business or refund. Until then one with an older fee still shows the whole hold.
-- Both bodies start from 20261231130370.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
           WHEN bill.quote_id IS NOT NULL THEN 'quote:' || bill.quote_id
           WHEN COALESCE(p.booking_id, booked.id) IS NOT NULL THEN 'booking:' || COALESCE(p.booking_id, booked.id)
           ELSE 'payment:' || p.id
         END,
         p.sold_type,
         CASE WHEN p.sold_type = 'catalog_order' THEN p.sold_id END,
         COALESCE(p.booking_id, booked.id)
    FROM paid p
    LEFT JOIN orders purchase ON p.sold_type = 'catalog_order' AND purchase.id = p.sold_id AND purchase.payment_id = p.id
      AND purchase.customer_user_id IS NOT DISTINCT FROM p.payer_id
    LEFT JOIN "BusinessInvoice" bill ON p.sold_type IN ('invoice', 'pay_link') AND bill.id = p.sold_id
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

-- Only confirmed order visits contribute to the customer's visit total.
-- Leave the separate payment history and non-order activity alone.
CREATE OR REPLACE FUNCTION public.recount_business_customer(p_business_user_id uuid, p_user_id uuid)
RETURNS public."BusinessCustomer" LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r public."BusinessCustomer";
BEGIN
  WITH paid AS (
    SELECT f.took - coalesce(p.refunded_amount, 0) AS cents, coalesce(p.captured_at, p.payment_succeeded_at, p.created_at) AS at
    FROM public."Payment" p
      CROSS JOIN LATERAL (
        SELECT CASE WHEN p.metadata #>> '{gig_fee,state}' = 'captured' AND p.amount_to_payee IS NOT NULL AND p.amount_total > 0
                     AND jsonb_typeof(p.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND p.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (p.metadata #>> '{gig_fee,fee_cents}')::bigint ELSE p.amount_total END AS took
      ) f
    WHERE payer_id = p_user_id
      AND (payee_id = p_business_user_id OR metadata->>'business_user_id' = p_business_user_id::text)
      AND payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
      AND f.took - coalesce(p.refunded_amount, 0) > 0
  ),
  sold AS (
    SELECT s.visit, s.sold_at, s.kept_cents
      FROM public.business_sales(p_business_user_id, '-infinity', 'infinity', p_user_id) s
     WHERE s.sold_type IS DISTINCT FROM 'catalog_order' OR s.visit IS NOT NULL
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

-- Recompute only visit fields for affected customers, including those
-- losing their last visit. Do not replay the payment or contact workflows.
WITH affected AS (
  SELECT DISTINCT o.business_user_id, o.customer_user_id AS user_id
    FROM public."BusinessOrder" o
   WHERE o.fulfillment_mode IN ('pickup', 'curbside') AND o.customer_user_id IS NOT NULL
), corrected AS (
  SELECT c.business_user_id, c.user_id, c.xmin AS version, totals.*
    FROM affected a
    JOIN public."BusinessCustomer" c USING (business_user_id, user_id)
    CROSS JOIN LATERAL (
      SELECT count(DISTINCT s.visit) AS visits, coalesce(sum(s.kept_cents), 0) AS cents,
             min(s.sold_at) FILTER (WHERE s.visit IS NOT NULL) AS first_at,
             max(s.sold_at) FILTER (WHERE s.visit IS NOT NULL) AS last_at
        FROM public.business_sales(c.business_user_id, '-infinity', 'infinity', c.user_id) s
       WHERE s.sold_type IS DISTINCT FROM 'catalog_order' OR s.visit IS NOT NULL
    ) totals
)
UPDATE public."BusinessCustomer" c
   SET visit_count = t.visits, visit_cents = t.cents, first_visit_at = t.first_at, last_visit_at = t.last_at
  FROM corrected t
 WHERE c.business_user_id = t.business_user_id AND c.user_id = t.user_id AND c.xmin = t.version
   AND (c.visit_count, c.visit_cents, c.first_visit_at, c.last_visit_at)
       IS DISTINCT FROM (t.visits, t.cents, t.first_at, t.last_at);

COMMIT;
