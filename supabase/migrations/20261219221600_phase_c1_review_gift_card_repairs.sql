-- Backwards compatible: yes. A new body for one existing service_role-only function, public.reviewable_jobs, with the
-- same name, arguments, columns and privileges. No table, column, index, policy or other function changes. Its answer
-- changes only for a storefront order a gift card paid some or all of; for every other job the new terms are false or
-- null and it answers exactly as before. A backend from before this change reads the same columns.
--
-- Repairs to 20261219094324_phase_c1_review_gift_card_orders.sql found in review (that file is applied and is not
-- edited):
--
--   1. An order a gift card paid still earned a paid-customer review after the gift card's own purchase went back to
--      its buyer (a refund in full or a lost dispute voids the gift card, with a ledger row that names no order, so
--      the order's own rows still read as held), or while that purchase was disputed. Such an order is now REFUNDED,
--      or DISPUTED, as a card order and a package booking already are.
--   2. An order paid partly by gift card and partly by card was judged by the card alone: the amount shown left the
--      gift card's part out ($20.00 of a $50.00 order), and a refund of only the card's part made it REFUNDED while
--      the business still held the gift card's. It now counts both parts: the amount is their sum, and it is
--      REFUNDED only when neither part is still held.
--
-- can_review_job, review_eligibility, create_business_review and reviews_waiting read this function and need no change.
-- The body is 20261219094324's, with its "gift" part and the three lines that read it changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
    -- (the payment the order names, captured, the reviewer's own, and what a gift card paid of it: see gift below);
    -- one paid at pickup has no payment here, so it can be reviewed but never earns the paid-customer mark.
    SELECT 'order', s.id, s.business_user_id, s.completed_at, s.completed_at, ARRAY[s.payment_id], NULL, s.payment_mode = 'prepaid',
           CASE WHEN s.status <> 'completed' OR s.completed_at IS NULL THEN 'NOT_COMPLETED' END
      FROM "BusinessOrder" s
     WHERE s.customer_user_id = p_user_id
       AND (p_source IS NULL OR p_source = 'order')
       AND (p_source_id IS NULL OR s.id = p_source_id)
       AND (p_business_user_id IS NULL OR s.business_user_id = p_business_user_id)
  )
  SELECT j.source, j.source_id, j.business_user_id, j.happened_at, j.opens_at + interval '60 days',
    CASE WHEN gift.held THEN coalesce(m.amount_cents, 0) + gift.paid_cents ELSE m.amount_cents END,
    m.held OR gift.held OR EXISTS (SELECT 1 FROM "Payment" pk WHERE pk.id = j.package_payment_id
      AND pk.payer_id = p_user_id AND pk.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
        'transferred', 'refunded_partial', 'succeeded', 'partially_refunded')),
    CASE
      -- First, since a full refund also voids the invoice.
      WHEN m.disputed OR gift.disputed THEN 'DISPUTED'
      -- Refunded only when nothing of it is still held: an order paid partly by card and partly by gift card stays a
      -- paid one while the business holds either part.
      WHEN (m.given_back OR gift.given_back) AND NOT m.held AND NOT gift.held THEN 'REFUNDED'
      WHEN j.not_yet IS NOT NULL THEN j.not_yet
      WHEN j.paid_only AND NOT m.held AND NOT gift.held THEN 'NOT_PAID'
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
  -- What a gift card paid of an order (held, then captured when the business accepted), less what went back onto the
  -- gift card, beside whatever the buyer's own card paid. Nothing for any other job, nor for an order a reward made
  -- free. The business holds a gift card's money only while it holds what the gift card was bought with: a gift card
  -- that was voided, or whose own purchase went back to its buyer in full, paid nothing that is still held (undone),
  -- and one whose purchase is disputed is a disputed payment, as a card's is. The gift card's buyer need not be the
  -- reviewer: a gift is spent by the person it was given to.
  CROSS JOIN LATERAL (
    SELECT t.captured AND NOT t.undone AND t.paid > t.back AS held,
           t.captured AND t.paid > 0 AND (t.undone OR t.back >= t.paid) AS given_back,
           t.captured AND t.paid > 0 AND t.disputed AS disputed, t.paid AS paid_cents
      FROM (SELECT coalesce(bool_or(l.entry_kind = 'capture'), false) AS captured,
          coalesce(-sum(l.amount_cents) FILTER (WHERE l.entry_kind IN ('hold', 'release')), 0)::integer AS paid,
          coalesce(sum(l.amount_cents) FILTER (WHERE l.entry_kind = 'refund_credit'), 0)::integer AS back,
          coalesce(bool_or(g.status = 'voided' OR gp.payment_status IN ('refunded_full', 'refunded')
            OR (gp.amount_total > 0 AND coalesce(gp.refunded_amount, 0) >= gp.amount_total)), false) AS undone,
          coalesce(bool_or(gp.payment_status = 'disputed'
            OR (gp.dispute_id IS NOT NULL AND gp.dispute_status IS DISTINCT FROM 'won')), false) AS disputed
        FROM "BusinessOrder" o JOIN "BusinessGiftCardLedger" l ON l.order_id = o.id
        JOIN "BusinessGiftCard" g ON g.id = l.gift_card_id
        LEFT JOIN "Payment" gp ON gp.id = g.purchase_payment_id
       WHERE j.source = 'order' AND o.id = j.source_id AND o.payment_mode = 'prepaid') t
  ) gift
$function$;

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid) TO service_role;

COMMIT;
