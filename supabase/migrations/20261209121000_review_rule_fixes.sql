-- Backwards compatible: yes. Replaces the body of one server-only function (same signature, owner and grants). No table,
-- column, index or data changes. The deployed backend calls it as before and gets the same columns.
--
-- Reviews of a business (20261209110000), two rules in reviewable_jobs, which says what a person may review:
--
--   A task's bill. An invoice sent for a task (BusinessInvoice.gig_id) was reviewable beside the task itself, so one job
--   could get two reviews from one customer, both counted in the business's rating. Such an invoice is no longer a job
--   of its own: the task's review is the review.
--
--   A refund still going through. A payment is 'refund_pending' while any refund of it is in flight, a partial one too,
--   and that read as refunded in full: until it settled the customer was told "This was refunded, so it can't be
--   reviewed". It now reads as refunded only when what was already refunded and what the refund in flight asks for
--   (PaymentRefundRequest) come to the whole payment; otherwise the payment is still captured, as it will be after.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Every invoice and booking of this person's with a business (one business's, or one job, when asked), and why it
-- can't be reviewed; `refusal` null means it can. An invoice counts when it is a business's own (sent, paid by link or
-- at the counter), never money between people or a check at a plan; a booking when the business holds it and this is
-- the guest's own row. A team member, a block and an earlier review are the caller's to check.
CREATE OR REPLACE FUNCTION public.reviewable_jobs(
  p_user_id uuid, p_business_user_id uuid DEFAULT NULL, p_source text DEFAULT NULL, p_source_id uuid DEFAULT NULL)
RETURNS TABLE(source text, source_id uuid, business_user_id uuid, happened_at timestamptz, closes_at timestamptz,
  amount_cents integer, paid_customer boolean, refusal text)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH jobs AS (
    SELECT 'invoice'::text AS source, i.id AS source_id, i.business_user_id, i.paid_at AS happened_at,
           p.id AS payment_id, p.amount_total, p.refunded_amount, p.payment_status, p.dispute_id, p.dispute_status,
           (p.payer_id = p_user_id) AS own_payment, NULL::uuid AS package_payment_id,
           CASE WHEN i.status <> 'paid' OR i.paid_at IS NULL OR p.id IS NULL OR p.payer_id <> p_user_id THEN 'NOT_PAID' END AS not_yet
      FROM "BusinessInvoice" i LEFT JOIN "Payment" p ON p.id = i.payment_id
     WHERE i.recipient_user_id = p_user_id
       AND (p_source IS NULL OR p_source = 'invoice')
       AND (p_source_id IS NULL OR i.id = p_source_id)
       AND (p_business_user_id IS NULL OR i.business_user_id = p_business_user_id)
       AND i.plan_post_id IS NULL AND (i.way_in IS NULL OR i.way_in IN ('invoice', 'pay_link', 'counter_qr'))
       -- A task's bill is the task's review (POST /api/reviews with gig_id): one job, one review.
       AND i.gig_id IS NULL
    UNION ALL
    SELECT 'booking', k.id, k.owner_user_id, k.end_at,
           p.id, p.amount_total, p.refunded_amount, p.payment_status, p.dispute_id, p.dispute_status,
           (p.payer_id = p_user_id), c.payment_id,
           CASE WHEN k.status <> 'completed' THEN 'NOT_COMPLETED' END
      FROM "Booking" k LEFT JOIN "Payment" p ON p.id = k.payment_id
      LEFT JOIN "PackageCredit" c ON c.id = k.package_credit_id AND c.buyer_user_id = p_user_id
     WHERE k.invitee_user_id = p_user_id AND k.owner_type = 'business' AND k.cohost_of_booking_id IS NULL
       AND (p_source IS NULL OR p_source = 'booking')
       AND (p_source_id IS NULL OR k.id = p_source_id)
       AND (p_business_user_id IS NULL OR k.owner_user_id = p_business_user_id)
  ), judged AS (
    SELECT j.*,
      -- Money the business holds: captured and not given back. A refund still going through leaves it captured unless
      -- it gives everything back (`refunded`, below, which is read first).
      (j.own_payment IS TRUE AND j.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
        'transferred', 'refunded_partial', 'refund_pending', 'succeeded', 'partially_refunded')) AS captured,
      j.own_payment IS TRUE AND (j.payment_status = 'disputed'
        OR (j.dispute_id IS NOT NULL AND j.dispute_status IS DISTINCT FROM 'won')) AS disputed,
      -- Given back in full: what was refunded, and while a refund is going through what it asks for, comes to all of it.
      j.own_payment IS TRUE AND (j.payment_status IN ('refunded_full', 'refunded')
        OR (j.amount_total > 0 AND coalesce(j.refunded_amount, 0) + CASE WHEN j.payment_status = 'refund_pending' THEN
            (SELECT coalesce(sum(q.amount_cents), 0) FROM "PaymentRefundRequest" q
              WHERE q.payment_id = j.payment_id AND q.status IN ('pending', 'requires_action'))
          ELSE 0 END >= j.amount_total)) AS refunded
      FROM jobs j JOIN "User" b ON b.id = j.business_user_id AND b.account_type = 'business'
  )
  SELECT j.source, j.source_id, j.business_user_id, j.happened_at, j.happened_at + interval '60 days',
    CASE WHEN j.captured THEN j.amount_total END,
    coalesce(j.captured, false) OR EXISTS (SELECT 1 FROM "Payment" pk WHERE pk.id = j.package_payment_id
      AND pk.payer_id = p_user_id AND pk.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
        'transferred', 'refunded_partial', 'succeeded', 'partially_refunded')),
    CASE
      -- First, since a full refund also voids the invoice.
      WHEN j.disputed THEN 'DISPUTED'
      WHEN j.refunded THEN 'REFUNDED'
      WHEN j.not_yet IS NOT NULL THEN j.not_yet
      WHEN j.source = 'invoice' AND j.captured IS NOT TRUE THEN 'NOT_PAID'
      WHEN j.happened_at <= now() - interval '60 days' THEN 'REVIEW_CLOSED'
    END
  FROM judged j
$$;

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) TO service_role;

COMMIT;
