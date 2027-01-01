-- Backwards compatible: yes. Replaces the body of one server-only function (same signature, owner and grants). No table,
-- column, index or data changes. The backend calls it as before and gets the same columns.
--
-- 20261209130000 re-creates reviewable_jobs for quotes and bookings' bills, from the function as it was before
-- 20261209121000 gave it two rules, and it sorts after that migration, so it undoes them:
--
--   A task's bill. An invoice sent for a task (BusinessInvoice.gig_id) is not a job of its own to review: the task's
--   review is the review. Without the rule one job could get two reviews from one customer.
--
--   A refund still going through. A payment is 'refund_pending' while any refund of it is in flight, a partial one too.
--   It reads as given back only when what was already refunded and what the refund in flight asks for
--   (PaymentRefundRequest) come to the whole payment; otherwise the business still holds it. Without the rule a
--   customer was told "This was refunded, so it can't be reviewed" until a partial refund settled.
--
-- This is 20261209130000's function, unchanged but for those two rules.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reviewable_jobs(
  p_user_id uuid, p_business_user_id uuid DEFAULT NULL, p_source text DEFAULT NULL, p_source_id uuid DEFAULT NULL)
RETURNS TABLE(source text, source_id uuid, business_user_id uuid, happened_at timestamptz, closes_at timestamptz,
  amount_cents integer, paid_customer boolean, refusal text)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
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
$$;

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) TO service_role;

COMMIT;
