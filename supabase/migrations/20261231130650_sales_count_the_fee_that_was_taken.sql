-- Backwards compatible: yes. Two functions replaced, with the same signature, answer, owner and grants, and the stored totals of the
-- customers who paid such a fee counted again; no table or column changes.
--
-- The Insights page disagreed with itself: a $100 task that ended with a $25 late-cancel or no-show fee read "Paid by customers $25"
-- (20261231130580, as the monthly statement does), and $100 in that day's bar and beside "Returning customers". business_sales now counts
-- such a payment by the fee that was taken too (metadata.gig_fee, state 'captured'), and so does recount_business_customer for what a
-- customer paid. Every other payment is counted as before, to the cent, and which ones are visits is unchanged.
--
-- A payment with a refund on its way counts in what its customer paid (paid_count, paid_cents), of every kind of sale, less what had gone back
-- before. It counted for nothing until the refund was done, so a customer of one sale read as never having paid in the meantime, and a bill made
-- then got the rate of a customer Pantopus brought. Once the refund is done or has failed, the customer is counted again, as before.
--
-- Customers' stored totals: only the records of customers with a captured fee are counted again, at the end of this file. Every other
-- record stays as it is, also one of a customer with pickup orders, which 20261231130370 has counted.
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
      -- With a refund on its way it is still paid, less what went back before: refunded_amount holds finished refunds only. A hold that is being
      -- let go has the same status and was never charged.
      AND (payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
        OR (payment_status = 'refund_pending' AND p.captured_at IS NOT NULL))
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

-- One kind of row changes: the record of a customer with a payment of which a fee was taken. The function above counts it again, all of its
-- totals together, as the customer's next dealing would have done. Run again, nothing changes: a record that was right keeps its updated_at.
DO $$
DECLARE was public."BusinessCustomer"; counted public."BusinessCustomer";
BEGIN
  FOR was IN
    SELECT c.* FROM public."BusinessCustomer" c
     WHERE (c.business_user_id, c.user_id) IN (
       SELECT b.id, p.payer_id FROM public."Payment" p
         CROSS JOIN LATERAL (VALUES (p.payee_id::text), (p.metadata->>'business_user_id')) AS v(id_text)
         JOIN public."User" b ON b.id::text = v.id_text
        WHERE p.metadata #>> '{gig_fee,state}' = 'captured' AND p.payer_id IS NOT NULL)
     ORDER BY c.business_user_id, c.user_id FOR UPDATE OF c
  LOOP
    counted := public.recount_business_customer(was.business_user_id, was.user_id);
    IF to_jsonb(counted) - 'updated_at' = to_jsonb(was) - 'updated_at' THEN
      UPDATE public."BusinessCustomer" SET updated_at = was.updated_at WHERE business_user_id = was.business_user_id AND user_id = was.user_id;
    END IF;
  END LOOP;
END $$;

COMMIT;
