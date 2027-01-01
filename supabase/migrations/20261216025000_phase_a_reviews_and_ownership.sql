-- Backwards compatible: yes. Additive only: two nullable columns on "Review" with their indexes, a CHECK that accepts two
-- more sources, new bodies for five service_role-only review functions (same names, arguments and answers) and three new
-- service_role-only functions. No table, policy or client privilege changes; the deployed app writes and reads as before.
--
--   * Someone can review a business for a plan they paid for, once it is over, and for a package they bought. "Paid customer"
--     still comes only from a captured payment of theirs.
--   * reviews_waiting: what someone can review at businesses now, one job a business.
--   * transfer_business_ownership and step_down_business_owner: who owns a business changes in one step, with its team row,
--     its seats and its activity line together, so it is never left without an owner or with a half-made one.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Reviews of a plan and of a package ───────────────────────────────────

ALTER TABLE public."Review"
  ADD COLUMN IF NOT EXISTS plan_request_id uuid REFERENCES public."PlanRequest"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS package_credit_id uuid REFERENCES public."PackageCredit"(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS review_plan_reviewer_uidx
  ON public."Review" (plan_request_id, reviewer_id) WHERE plan_request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS review_package_reviewer_uidx
  ON public."Review" (package_credit_id, reviewer_id) WHERE package_credit_id IS NOT NULL;

-- One source, and only its own id (which goes when what it was for is deleted).
ALTER TABLE public."Review" DROP CONSTRAINT IF EXISTS review_source_fields;
ALTER TABLE public."Review" ADD CONSTRAINT review_source_fields CHECK (
  source IN ('gig', 'invoice', 'booking', 'quote', 'plan', 'package')
  AND (gig_id IS NOT NULL) = (source = 'gig')
  AND (invoice_id IS NULL OR source = 'invoice') AND (booking_id IS NULL OR source = 'booking')
  AND (quote_id IS NULL OR source = 'quote') AND (plan_request_id IS NULL OR source = 'plan')
  AND (package_credit_id IS NULL OR source = 'package'));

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
$function$;

CREATE OR REPLACE FUNCTION public.can_review_job(p_user_id uuid, p_source text, p_source_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id) j
    WHERE j.refusal IS NULL AND public.may_review_business(p_user_id, j.business_user_id)
      AND public.recent_business_review(p_user_id, j.business_user_id) IS NULL
      AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
        AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id)))
$function$;

CREATE OR REPLACE FUNCTION public.review_eligibility(p_user_id uuid, p_business_user_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
             AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id))
         ORDER BY j.happened_at DESC, j.source_id LIMIT 10) x), '[]'::jsonb) END)
$function$;

CREATE OR REPLACE FUNCTION public.create_business_review(p_user_id uuid, p_source text, p_source_id uuid, p_rating integer, p_comment text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE job record; earlier "Review"; new_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_source_id IS NULL OR p_source NOT IN ('invoice', 'booking', 'quote', 'plan', 'package') THEN
    RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;
  -- One of a person's reviews at a time: two taps, two devices or a retry are answered in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('review:' || p_user_id::text, 0));

  SELECT * INTO job FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;

  SELECT * INTO earlier FROM "Review" r WHERE r.reviewer_id = p_user_id
     AND ((p_source = 'invoice' AND r.invoice_id = p_source_id) OR (p_source = 'booking' AND r.booking_id = p_source_id)
       OR (p_source = 'quote' AND r.quote_id = p_source_id) OR (p_source = 'plan' AND r.plan_request_id = p_source_id)
       OR (p_source = 'package' AND r.package_credit_id = p_source_id));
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

  INSERT INTO "Review" (source, invoice_id, booking_id, quote_id, plan_request_id, package_credit_id, reviewer_id, reviewee_id, rating, comment, paid_customer)
  VALUES (p_source, CASE WHEN p_source = 'invoice' THEN p_source_id END, CASE WHEN p_source = 'booking' THEN p_source_id END,
    CASE WHEN p_source = 'quote' THEN p_source_id END, CASE WHEN p_source = 'plan' THEN p_source_id END,
    CASE WHEN p_source = 'package' THEN p_source_id END, p_user_id, job.business_user_id, p_rating, p_comment, job.paid_customer)
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('review', public.review_public_json(new_id), 'created', true,
    'business', public.review_business_json(job.business_user_id));
END $function$;

CREATE OR REPLACE FUNCTION public.claim_review_nudges(p_limit integer DEFAULT 100)
 RETURNS TABLE(user_id uuid, business_user_id uuid, source text, source_id uuid, business_name text, business_username text)
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    UNION ALL
    SELECT r.user_id, l.business_user_id, 'plan', r.id, coalesce(p.event_end_date, p.event_date)
      FROM "Post" p JOIN "Plan" l ON l.post_id = p.id AND l.business_user_id IS NOT NULL JOIN "PlanRequest" r ON r.post_id = p.id
     WHERE coalesce(p.event_end_date, p.event_date) > now() - interval '4 days'
       AND coalesce(p.event_end_date, p.event_date) <= now() - interval '24 hours'
       AND r.status = 'accepted' AND r.user_id IS NOT NULL AND r.payment_id IS NOT NULL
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
$function$;

/* What someone can review at businesses now: the newest job at each, newest first. */
CREATE OR REPLACE FUNCTION public.reviews_waiting(p_user_id uuid, p_limit integer DEFAULT 20)
 RETURNS TABLE(source text, source_id uuid, business_user_id uuid, happened_at timestamptz, closes_at timestamptz, amount_cents integer,
   paid_customer boolean, quote_done boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT x.* FROM (
    SELECT DISTINCT ON (j.business_user_id) j.source, j.source_id, j.business_user_id, j.happened_at, j.closes_at, j.amount_cents, j.paid_customer,
      j.source = 'quote' AND EXISTS (SELECT 1 FROM "BusinessQuote" w WHERE w.id = j.source_id AND w.status = 'done')
      FROM public.reviewable_jobs(p_user_id) j
     WHERE j.refusal IS NULL AND public.may_review_business(p_user_id, j.business_user_id)
       AND public.recent_business_review(p_user_id, j.business_user_id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
         AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
          OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id))
     ORDER BY j.business_user_id, j.happened_at DESC, j.source_id) x
  ORDER BY x.happened_at DESC, x.source_id
  LIMIT greatest(1, least(p_limit, 50))
$function$;

-- ── 2. Who owns a business ──────────────────────────────────────────────────

/* A person's highest role at a business now, over their team row and the seats they hold; null when they are not on it. */
CREATE OR REPLACE FUNCTION public.business_role_of(p_business_user_id uuid, p_user_id uuid)
 RETURNS public.business_role_base
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- The type lists the highest role first.
  SELECT min(role_base) FROM (
    SELECT t.role_base FROM "BusinessTeam" t WHERE t.business_user_id = p_business_user_id AND t.user_id = p_user_id AND t.is_active
    UNION ALL
    SELECT s.role_base FROM "BusinessSeat" s JOIN "SeatBinding" b ON b.seat_id = s.id
     WHERE s.business_user_id = p_business_user_id AND b.user_id = p_user_id AND s.is_active) roles
$function$;

/* Gives a person a role on their team row (made if they only hold a seat) and on every seat they hold here. */
CREATE OR REPLACE FUNCTION public.set_business_role(p_business_user_id uuid, p_user_id uuid, p_role public.business_role_base)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO "BusinessTeam" (business_user_id, user_id, role_base, is_active, joined_at)
  VALUES (p_business_user_id, p_user_id, p_role, true, now())
  ON CONFLICT (business_user_id, user_id) DO UPDATE SET role_base = p_role, is_active = true, left_at = NULL, updated_at = now();
  UPDATE "BusinessSeat" s SET role_base = p_role, updated_at = now() FROM "SeatBinding" b
   WHERE b.seat_id = s.id AND b.user_id = p_user_id AND s.business_user_id = p_business_user_id AND s.is_active;
END $function$;

/* An owner hands the business to someone on its team and becomes an admin. Answers { ok, seat_id, display_name } or { error }. */
CREATE OR REPLACE FUNCTION public.transfer_business_ownership(p_business_user_id uuid, p_from_user_id uuid, p_to_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE target record; target_role public.business_role_base;
BEGIN
  IF p_business_user_id IS NULL OR p_from_user_id IS NULL OR p_to_user_id IS NULL THEN RETURN jsonb_build_object('error', 'NOT_ON_TEAM'); END IF;
  -- One change of owner at a time for a business.
  PERFORM 1 FROM "BusinessProfile" WHERE business_user_id = p_business_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  PERFORM 1 FROM "BusinessTeam" WHERE business_user_id = p_business_user_id ORDER BY id FOR UPDATE;
  IF public.business_role_of(p_business_user_id, p_from_user_id) IS DISTINCT FROM 'owner' THEN RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  IF p_from_user_id = p_to_user_id THEN RETURN jsonb_build_object('error', 'SELF'); END IF;
  target_role := public.business_role_of(p_business_user_id, p_to_user_id);
  IF target_role IS NULL THEN RETURN jsonb_build_object('error', 'NOT_ON_TEAM'); END IF;
  IF target_role = 'owner' THEN RETURN jsonb_build_object('error', 'ALREADY_OWNER'); END IF;

  PERFORM public.set_business_role(p_business_user_id, p_to_user_id, 'owner');
  PERFORM public.set_business_role(p_business_user_id, p_from_user_id, 'admin');
  -- An owner holds every permission; what was switched off for them as staff doesn't follow them.
  DELETE FROM "BusinessPermissionOverride" WHERE business_user_id = p_business_user_id AND user_id = p_to_user_id;
  -- A sole proprietor's business is tied to the person who owns it.
  UPDATE "BusinessProfile" SET personal_user_id = p_to_user_id, updated_at = now()
   WHERE business_user_id = p_business_user_id AND personal_user_id = p_from_user_id;

  SELECT s.id, s.display_name INTO target FROM "BusinessSeat" s JOIN "SeatBinding" b ON b.seat_id = s.id
   WHERE s.business_user_id = p_business_user_id AND b.user_id = p_to_user_id AND s.is_active ORDER BY s.created_at LIMIT 1;
  INSERT INTO "BusinessAuditLog" (business_user_id, actor_user_id, action, target_type, target_id, metadata)
  -- Names the seat, not who is behind it: the activity list shows this line as it is.
  VALUES (p_business_user_id, p_from_user_id, 'transfer_ownership', 'BusinessSeat', target.id, jsonb_build_object('previous_role', target_role, 'display_name', target.display_name));
  RETURN jsonb_build_object('ok', true, 'seat_id', target.id, 'display_name', target.display_name);
END $function$;

/* An owner takes a lower role while someone else still owns the business. Answers { ok } or { error }. */
CREATE OR REPLACE FUNCTION public.step_down_business_owner(p_business_user_id uuid, p_user_id uuid, p_role public.business_role_base)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
BEGIN
  PERFORM 1 FROM "BusinessProfile" WHERE business_user_id = p_business_user_id FOR UPDATE;
  PERFORM 1 FROM "BusinessTeam" WHERE business_user_id = p_business_user_id ORDER BY id FOR UPDATE;
  IF p_role IS NULL OR p_role = 'owner' OR public.business_role_of(p_business_user_id, p_user_id) IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  IF NOT EXISTS (SELECT 1 FROM "BusinessTeam" WHERE business_user_id = p_business_user_id AND role_base = 'owner' AND is_active
    AND user_id <> p_user_id) THEN RETURN jsonb_build_object('error', 'LAST_OWNER'); END IF;
  PERFORM public.set_business_role(p_business_user_id, p_user_id, p_role);
  RETURN jsonb_build_object('ok', true);
END $function$;

-- ── 3. Only the server calls these ──────────────────────────────────────────

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.can_review_job(uuid, text, uuid),
  public.review_eligibility(uuid, uuid), public.create_business_review(uuid, text, uuid, integer, text), public.claim_review_nudges(integer),
  public.reviews_waiting(uuid, integer), public.business_role_of(uuid, uuid),
  public.set_business_role(uuid, uuid, public.business_role_base), public.transfer_business_ownership(uuid, uuid, uuid),
  public.step_down_business_owner(uuid, uuid, public.business_role_base) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.can_review_job(uuid, text, uuid),
  public.review_eligibility(uuid, uuid), public.create_business_review(uuid, text, uuid, integer, text), public.claim_review_nudges(integer),
  public.reviews_waiting(uuid, integer), public.business_role_of(uuid, uuid),
  public.set_business_role(uuid, uuid, public.business_role_base), public.transfer_business_ownership(uuid, uuid, uuid),
  public.step_down_business_owner(uuid, uuid, public.business_role_base) TO service_role;

COMMIT;
