-- Backwards compatible: yes. One nullable column on "Review" with its index, one index on "BusinessQuote", a check that
-- also allows the new source, one new function, and five functions replaced with the same arguments and answers. The
-- backend deployed before this keeps working: it never asks for a quote's review.
--
-- Wave C, reviews of a quote (after 20261209125000 quotes and 20261209110000 reviews). A quote's deposit and final bill
-- are ordinary paid invoices, so paying a deposit let the customer review a job that hadn't happened. Now a quote's
-- invoices are never reviewed, or asked about, by themselves: the customer reviews the quote, once it is done. Or, so
-- that a business can't keep a deposit, never turn up and never be reviewed: an accepted quote whose deposit it still
-- holds, three days after the time it names, or two weeks after the deposit when it names none. Then only from the
-- business's page: nobody is reminded, and the quote's card doesn't ask. Its visit's time counts, when that was moved.
--
-- The same for a booking's bill ("Booking".balance_invoice_id, 20261209120000), an invoice or a payment link: the visit
-- is reviewed, once it is over, never the bill. A link's guest has no account, so whoever paid it reviews the visit.
-- And a quote's own visit (a booking whose policy_snapshot has the quote_id) isn't reviewed by itself: the quote is.
--
--   "Review".source         also 'quote'; "Review".quote_id is the quote (null once the quote is gone)
--   reviewable_jobs         a quote's invoices are left out; a quote is a job. Its payments are its invoices':
--                           "Paid customer" while the business holds any of them, refunded when all were given back,
--                           disputed when one is. A booking's bill and a quote's visit are left out too; the bill
--                           counts as its booking's payment
--   can_review_job          whether a person can review this job right now, for a button on it
--   create_business_review, review_eligibility   the same, for quotes too
--   claim_review_nudges     the same, for done quotes too; about the visit after its bill is paid; and never about a job
--                           already reviewed
--   business_quote_cards    (20261209125000) the same, and `can_review`: the card's "How was it?"
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Review" ADD COLUMN IF NOT EXISTS quote_id uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL;

ALTER TABLE public."Review" DROP CONSTRAINT IF EXISTS review_source_fields;
ALTER TABLE public."Review" ADD CONSTRAINT review_source_fields CHECK (
  (source = 'gig' AND gig_id IS NOT NULL AND invoice_id IS NULL AND booking_id IS NULL AND quote_id IS NULL)
  OR (source = 'invoice' AND gig_id IS NULL AND booking_id IS NULL AND quote_id IS NULL)
  OR (source = 'booking' AND gig_id IS NULL AND invoice_id IS NULL AND quote_id IS NULL)
  OR (source = 'quote' AND gig_id IS NULL AND invoice_id IS NULL AND booking_id IS NULL)
) NOT VALID;
ALTER TABLE public."Review" VALIDATE CONSTRAINT review_source_fields;

CREATE UNIQUE INDEX IF NOT EXISTS review_quote_reviewer_uidx
  ON public."Review" (quote_id, reviewer_id) WHERE quote_id IS NOT NULL;
-- The hourly look for customers to ask.
CREATE INDEX IF NOT EXISTS business_quote_done_idx ON public."BusinessQuote" (closed_at) WHERE status = 'done';

COMMENT ON COLUMN public."Review".source IS 'Wave C: gig | invoice | booking | quote. Kept when the job''s id goes null.';
COMMENT ON COLUMN public."Review".quote_id IS 'Wave C: the finished quote reviewed. Never sent to anyone but the reviewer.';

-- Every invoice, booking and quote of this person's with a business (one business's, or one job, when asked), and why
-- it can't be reviewed; `refusal` null means it can. An invoice counts when it is a business's own (sent, paid by link
-- or at the counter), never money between people, a check at a plan, a part of a quote or a booking's bill; a booking when
-- the business holds it and this is the guest's own row, or this person paid its bill, never a quote's visit; a quote once
-- it is done or, its deposit still held, long overdue (see the top).
-- A team member, a block and an earlier review are the caller's to check.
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
          p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial',
            'succeeded', 'partially_refunded') AS captured,
          p.payment_status IN ('refund_pending', 'refunded_full', 'refunded')
            OR (p.amount_total > 0 AND coalesce(p.refunded_amount, 0) >= p.amount_total) AS given_back,
          p.payment_status = 'disputed' OR (p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM 'won') AS disputed
        FROM "Payment" p WHERE p.id = ANY (j.payment_ids) AND p.payer_id = p_user_id) s
  ) m
$$;

-- Whether this person can review this job now: everything create_business_review checks, before they write anything.
CREATE OR REPLACE FUNCTION public.can_review_job(p_user_id uuid, p_source text, p_source_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id) j
    WHERE j.refusal IS NULL AND public.may_review_business(p_user_id, j.business_user_id)
      AND public.recent_business_review(p_user_id, j.business_user_id) IS NULL
      AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
        AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id)))
$$;

CREATE OR REPLACE FUNCTION public.create_business_review(
  p_user_id uuid, p_source text, p_source_id uuid, p_rating integer, p_comment text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE job record; earlier "Review"; new_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_source_id IS NULL OR p_source NOT IN ('invoice', 'booking', 'quote') THEN
    RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;
  -- One of a person's reviews at a time: two taps, two devices or a retry are answered in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('review:' || p_user_id::text, 0));

  SELECT * INTO job FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;

  SELECT * INTO earlier FROM "Review" r WHERE r.reviewer_id = p_user_id
     AND ((p_source = 'invoice' AND r.invoice_id = p_source_id) OR (p_source = 'booking' AND r.booking_id = p_source_id)
       OR (p_source = 'quote' AND r.quote_id = p_source_id));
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

  INSERT INTO "Review" (source, invoice_id, booking_id, quote_id, reviewer_id, reviewee_id, rating, comment, paid_customer)
  VALUES (p_source, CASE WHEN p_source = 'invoice' THEN p_source_id END, CASE WHEN p_source = 'booking' THEN p_source_id END,
    CASE WHEN p_source = 'quote' THEN p_source_id END, p_user_id, job.business_user_id, p_rating, p_comment, job.paid_customer)
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('review', public.review_public_json(new_id), 'created', true,
    'business', public.review_business_json(job.business_user_id));
END $$;

CREATE OR REPLACE FUNCTION public.review_eligibility(p_user_id uuid, p_business_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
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
             AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id))
         ORDER BY j.happened_at DESC, j.source_id LIMIT 10) x), '[]'::jsonb) END)
$$;

-- A day after a quote is done, too; never for a quote's own invoices, or a job already reviewed (a quote can be reviewed
-- long before it is done). A booking's bill, paid, asks about the visit, once both are a day ago.
CREATE OR REPLACE FUNCTION public.claim_review_nudges(p_limit integer DEFAULT 100)
RETURNS TABLE(user_id uuid, business_user_id uuid, source text, source_id uuid, business_name text, business_username text)
LANGUAGE sql SET search_path = public, pg_temp AS $$
  WITH done AS (
    SELECT i.recipient_user_id AS user_id, i.business_user_id, CASE WHEN k.id IS NULL THEN 'invoice' ELSE 'booking' END AS source,
           coalesce(k.id, i.id) AS source_id, i.paid_at AS at
      FROM "BusinessInvoice" i LEFT JOIN "Booking" k ON k.balance_invoice_id = i.id
     WHERE i.status = 'paid' AND i.paid_at > now() - interval '4 days' AND i.paid_at <= now() - interval '24 hours'
       AND i.recipient_user_id IS NOT NULL AND i.quote_part IS NULL
       AND (k.id IS NULL OR k.end_at <= now() - interval '24 hours')
    UNION ALL
    SELECT coalesce(k.invitee_user_id, i.recipient_user_id), k.owner_user_id, 'booking', k.id, k.end_at
      FROM "Booking" k LEFT JOIN "BusinessInvoice" i ON i.id = k.balance_invoice_id
     WHERE k.status = 'completed' AND k.end_at > now() - interval '4 days' AND k.end_at <= now() - interval '24 hours'
       AND k.owner_type = 'business' AND (k.invitee_user_id IS NOT NULL OR i.paid_at <= now() - interval '24 hours')
    UNION ALL
    SELECT w.customer_user_id, w.business_user_id, 'quote', w.id, w.closed_at
      FROM "BusinessQuote" w
     WHERE w.status = 'done' AND w.closed_at > now() - interval '4 days' AND w.closed_at <= now() - interval '24 hours'
  ), due AS (
    SELECT DISTINCT ON (d.user_id, d.business_user_id) d.user_id, d.business_user_id, d.source, d.source_id
      FROM done d
      JOIN "BusinessCustomer" c ON c.business_user_id = d.business_user_id AND c.user_id = d.user_id
        AND c.hidden_at IS NULL AND (c.review_asked_at IS NULL OR c.review_asked_at <= now() - interval '30 days')
     WHERE public.can_review_job(d.user_id, d.source, d.source_id)
       AND NOT EXISTS (SELECT 1 FROM "UserBlock" x WHERE x.blocker_user_id = d.business_user_id AND x.blocked_user_id = d.user_id)
       AND NOT EXISTS (SELECT 1 FROM "UserNotificationPreferences" n WHERE n.user_id = d.user_id AND n.review_reminders_enabled = false)
     ORDER BY d.user_id, d.business_user_id, d.at DESC
     LIMIT greatest(1, least(p_limit, 500))
  ), claimed AS (
    UPDATE "BusinessCustomer" c SET review_asked_at = now()
      FROM due WHERE c.business_user_id = due.business_user_id AND c.user_id = due.user_id
       AND (c.review_asked_at IS NULL OR c.review_asked_at <= now() - interval '30 days')
    RETURNING due.user_id, due.business_user_id, due.source, due.source_id
  )
  SELECT k.user_id, k.business_user_id, k.source, k.source_id, coalesce(b.name, b.username)::text, b.username::text
    FROM claimed k JOIN "User" b ON b.id = k.business_user_id
$$;

-- As in 20261209125000, and `can_review`.
CREATE OR REPLACE FUNCTION public.business_quote_cards(p_quote_ids uuid[], p_actor_id uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
-- The customer's own finished quotes here that they can review now, as can_review_job says. Looked up together: asking
-- it about each card plans the whole look again, about 1 ms a card.
WITH reviewable AS MATERIALIZED (
  SELECT m.id FROM public."BusinessQuote" m CROSS JOIN LATERAL public.reviewable_jobs(p_actor_id, m.business_user_id, 'quote', m.id) j
   WHERE m.id = ANY (p_quote_ids) AND m.customer_user_id = p_actor_id AND m.status = 'done'
     AND public.may_review_business(p_actor_id, m.business_user_id) AND public.recent_business_review(p_actor_id, m.business_user_id) IS NULL
     AND j.refusal IS NULL AND NOT EXISTS (SELECT 1 FROM public."Review" r WHERE r.reviewer_id = p_actor_id AND r.quote_id = m.id))
SELECT jsonb_build_object(
  'quote', to_jsonb(q) - 'created_by_user_id' - 'client_request_id',
  'previous_total_cents', (SELECT p.total_cents FROM public."BusinessQuote" p WHERE p.id = q.replaces_quote_id),
  -- The standing invoice of each part; for the deposit also one refunded in full (void, with when it was paid).
  'deposit', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents)
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'deposit' AND (i.status <> 'void' OR i.paid_at IS NOT NULL)
     ORDER BY (i.status <> 'void') DESC, i.created_at DESC LIMIT 1),
  'balance', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents)
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'balance' AND i.status <> 'void' LIMIT 1),
  'users', (SELECT jsonb_agg(jsonb_build_object('id', u.id, 'username', u.username, 'name', u.name, 'first_name', u.first_name,
       'middle_name', u.middle_name, 'last_name', u.last_name, 'profile_picture_url', u.profile_picture_url, 'account_type', u.account_type))
     FROM public."User" u WHERE u.id IN (q.business_user_id, q.customer_user_id)),
  'profiles', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', l.user_id, 'handle', l.handle, 'display_name', l.display_name, 'avatar_url', l.avatar_url)), '[]'::jsonb)
     FROM public."LocalProfile" l WHERE l.user_id = q.customer_user_id),
  'time_zone', (SELECT b.timezone FROM public."BusinessLocation" b WHERE b.business_user_id = q.business_user_id AND b.is_active
     ORDER BY b.is_primary DESC NULLS LAST LIMIT 1),
  'blocked', EXISTS (SELECT 1 FROM public."UserBlock" k
     WHERE (k.blocker_user_id = q.business_user_id AND k.blocked_user_id = q.customer_user_id)
        OR (k.blocker_user_id = q.customer_user_id AND k.blocked_user_id = q.business_user_id)),
  'can_quote', public.business_has_permission(q.business_user_id, 'quotes.manage'::public.business_permission, p_actor_id),
  'can_bill', public.business_has_permission(q.business_user_id, 'finance.manage'::public.business_permission, p_actor_id),
  -- (An overdue quote is reviewed from the business's page.)
  'can_review', q.id IN (SELECT id FROM reviewable))
FROM public."BusinessQuote" q WHERE q.id = ANY (p_quote_ids);
$$;

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.can_review_job(uuid, text, uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.review_eligibility(uuid, uuid),
  public.claim_review_nudges(integer), public.business_quote_cards(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.can_review_job(uuid, text, uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.review_eligibility(uuid, uuid),
  public.claim_review_nudges(integer), public.business_quote_cards(uuid[], uuid) TO service_role;

COMMIT;
