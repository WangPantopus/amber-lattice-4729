-- Orders, bookings & rewards and Pay & Wallet: a home on a Crew Day has an invoice from the moment its card is held, a day or
-- two before the work. Until it is charged that is a hold shown on its visit, never a bill with a Pay button. The function is
-- the one of 20261216034000 with that one condition added; its owner, grants and answer stay as they are.
--
-- Backwards compatible: yes. The deployed app calls it with the same arguments and reads the same answer; no visit
-- exists before this release.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.customer_transactions_page(
  p_user_id uuid, p_email text DEFAULT NULL, p_filter text DEFAULT 'all', p_kinds text[] DEFAULT NULL,
  p_after_key timestamptz DEFAULT NULL, p_after_kind text DEFAULT NULL, p_after_id uuid DEFAULT NULL, p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH captured(s) AS (VALUES ('captured_hold'), ('transfer_scheduled'), ('transfer_pending'), ('transferred'), ('refund_pending'),
    ('refunded_partial'), ('refunded_full'), ('disputed')),
  blocked AS (
    SELECT CASE WHEN k.blocker_user_id = p_user_id THEN k.blocked_user_id ELSE k.blocker_user_id END AS id
      FROM "UserBlock" k WHERE k.blocker_user_id = p_user_id OR k.blocked_user_id = p_user_id),
  my_quotes AS (
    SELECT q.*, v.id AS visit_id, v.start_at AS visit_start, v.end_at AS visit_end,
        CASE WHEN q.status <> 'sent' THEN q.status
             WHEN EXISTS (SELECT 1 FROM "BusinessInvoice" d WHERE d.quote_id = q.id AND d.quote_part = 'deposit' AND d.status = 'paid') THEN 'accepted'
             WHEN q.expires_at > now() THEN 'open' ELSE 'expired' END AS state
      FROM "BusinessQuote" q
      LEFT JOIN "Booking" v ON v.id = q.booking_id AND v.status IN ('pending', 'confirmed')
     WHERE q.customer_user_id = p_user_id AND q.status <> 'replaced'),
  my_bookings AS (
    SELECT b.*, p.payment_status, p.captured_at AS paid_at FROM "Booking" b LEFT JOIN "Payment" p ON p.id = b.payment_id
     WHERE b.cohost_of_booking_id IS NULL
       AND b.id IN (SELECT id FROM "Booking" WHERE invitee_user_id = p_user_id
                    UNION SELECT id FROM "Booking" WHERE p_email IS NOT NULL AND invitee_user_id IS NULL AND invitee_email = p_email)
       AND NOT EXISTS (SELECT 1 FROM my_quotes q WHERE q.id::text = b.policy_snapshot->>'quote_id')
       -- A checkout nobody finished holds its time for half an hour; after that it is nothing.
       AND NOT (b.status = 'pending' AND coalesce(p.payment_status, '') IN ('authorize_pending', 'authorization_failed')
         AND now() >= least(b.created_at + interval '30 minutes', b.start_at))),
  rows AS MATERIALIZED (
    SELECT 'invoice'::text AS kind, i.id,
        CASE WHEN i.paid_at IS NULL THEN CASE WHEN i.status = 'overdue' THEN 'overdue' ELSE 'to_pay' END
             WHEN i.status = 'void' OR i.refunded_cents >= i.total_cents THEN 'refunded'
             WHEN i.refunded_cents > 0 THEN 'partly_refunded' ELSE 'paid' END AS status,
        CASE WHEN i.paid_at IS NULL THEN 'open' ELSE 'past' END AS bucket,
        CASE WHEN i.paid_at IS NULL THEN 'pay' END AS action, CASE WHEN i.paid_at IS NULL THEN i.due_date END AS action_by,
        coalesce(i.paid_at, i.created_at) AS listed_at, NULL::timestamptz AS starts_at, i.paid_at AS ended_at,
        CASE WHEN i.way_in IS DISTINCT FROM 'person_request' THEN i.paid_at END AS receipt_at, i.created_at,
        CASE WHEN i.quote_id IS NOT NULL THEN 'quote' WHEN b.id IS NOT NULL THEN 'booking' END AS parent_kind, coalesce(q.id, b.id) AS parent_id
      FROM "BusinessInvoice" i
      LEFT JOIN my_quotes q ON q.id = i.quote_id
      LEFT JOIN my_bookings b ON b.balance_invoice_id = i.id
     WHERE i.recipient_user_id = p_user_id AND (i.status IN ('sent', 'viewed', 'overdue') OR (i.status IN ('paid', 'void') AND i.paid_at IS NOT NULL))
       -- A home on a street day (services/crewDay) is no bill until it is charged: its card hold is shown on the visit.
       AND (i.paid_at IS NOT NULL OR i.crew_day_booking_id IS NULL)
       AND (i.paid_at IS NOT NULL OR (i.plan_post_id IS NULL AND i.quote_part IS DISTINCT FROM 'deposit' AND i.way_in IS DISTINCT FROM 'counter_qr'))
       AND i.way_in IS DISTINCT FROM 'person_pay'
    UNION ALL
    SELECT 'booking', b.id,
        CASE WHEN b.status IN ('pending', 'confirmed') AND b.proposed_start_at IS NOT NULL AND b.proposed_by IS DISTINCT FROM p_user_id AND b.start_at > now() THEN 'new_time'
             WHEN b.status = 'pending' AND b.payment_status IN ('authorize_pending', 'authorization_failed') THEN 'to_pay'
             WHEN b.status = 'pending' THEN 'requested' ELSE b.status::text END,
        CASE WHEN b.status IN ('pending', 'confirmed') AND b.end_at > now() THEN 'upcoming' ELSE 'past' END,
        CASE WHEN b.owner_id IN (SELECT id FROM blocked) OR b.start_at <= now() OR b.status NOT IN ('pending', 'confirmed') THEN NULL
             WHEN b.proposed_start_at IS NOT NULL AND b.proposed_by IS DISTINCT FROM p_user_id THEN 'answer_new_time'
             WHEN b.status = 'pending' AND b.invitee_user_id = p_user_id AND b.owner_type = 'business'
               AND b.payment_status IN ('authorize_pending', 'authorization_failed') THEN 'pay_booking' END,
        CASE WHEN b.status = 'pending' AND b.payment_status IN ('authorize_pending', 'authorization_failed')
             THEN least(b.created_at + interval '30 minutes', b.start_at) ELSE b.start_at END,
        b.created_at, b.start_at, CASE WHEN b.status IN ('cancelled', 'declined') THEN least(b.end_at, b.updated_at) ELSE b.end_at END,
        CASE WHEN b.payment_status IN (SELECT s FROM captured) THEN coalesce(b.paid_at, b.created_at) END, b.created_at, NULL, NULL
      FROM my_bookings b
    UNION ALL
    SELECT 'quote', q.id, q.state,
        CASE WHEN q.state = 'open' THEN 'open' WHEN q.state = 'accepted' OR (q.state = 'done' AND q.visit_end > now()) THEN 'upcoming' ELSE 'past' END,
        CASE WHEN q.state = 'open' AND q.business_user_id NOT IN (SELECT id FROM blocked) THEN 'answer_quote' END, q.expires_at,
        q.created_at, coalesce(q.visit_start, CASE WHEN q.start_at > now() THEN q.start_at END),
        coalesce(CASE WHEN q.state = 'expired' THEN q.expires_at END, q.closed_at, q.declined_at, q.updated_at), NULL, q.created_at, NULL, NULL
      FROM my_quotes q
    UNION ALL
    SELECT 'package', c.id,
        CASE WHEN p.payment_status = 'refunded_full' THEN 'refunded' WHEN c.remaining = 0 THEN 'used_up'
             WHEN c.expires_at <= now() THEN 'expired' ELSE 'active' END,
        CASE WHEN p.payment_status IS DISTINCT FROM 'refunded_full' AND c.remaining > 0 AND (c.expires_at IS NULL OR c.expires_at > now()) THEN 'upcoming' ELSE 'past' END,
        NULL, NULL, c.purchased_at, NULL, CASE WHEN c.remaining > 0 AND c.expires_at <= now() THEN c.expires_at ELSE c.purchased_at END,
        CASE WHEN p.payment_status IN (SELECT s FROM captured) THEN coalesce(p.captured_at, c.purchased_at) END, c.purchased_at, NULL, NULL
      FROM "PackageCredit" c LEFT JOIN "Payment" p ON p.id = c.payment_id
     WHERE c.buyer_user_id = p_user_id
       AND (c.payment_id IS NULL OR p.payment_status IN (SELECT s FROM captured) OR p.payment_status IN ('authorized', 'capture_pending'))
    UNION ALL
    SELECT 'plan', r.id,
        CASE WHEN l.status = 'cancelled' THEN 'cancelled' WHEN r.status <> 'accepted' THEN 'left'
             WHEN coalesce(o.event_end_date, o.event_date) > now() THEN 'going' ELSE 'ended' END,
        CASE WHEN l.status <> 'cancelled' AND r.status = 'accepted' AND coalesce(o.event_end_date, o.event_date) > now() THEN 'upcoming' ELSE 'past' END,
        NULL, NULL, coalesce(p.captured_at, r.created_at), o.event_date, coalesce(CASE WHEN r.status <> 'accepted' THEN r.updated_at END, l.cancelled_at, o.event_end_date, o.event_date),
        coalesce(p.captured_at, r.created_at), r.created_at, NULL, NULL
      FROM "PlanRequest" r JOIN "Plan" l ON l.post_id = r.post_id JOIN "Post" o ON o.id = r.post_id LEFT JOIN "Payment" p ON p.id = r.payment_id
     WHERE r.user_id = p_user_id AND r.payment_id IS NOT NULL AND r.paid_cents > 0
  ),
  sorted AS (
    -- Without a date of its own a row goes after the dated ones, oldest first: its time is moved two centuries on.
    SELECT r.*, coalesce(CASE p_filter WHEN 'receipts' THEN r.receipt_at WHEN 'past' THEN coalesce(r.ended_at, r.listed_at) WHEN 'all' THEN r.listed_at
        WHEN 'upcoming' THEN r.starts_at WHEN 'action_needed' THEN r.action_by END, r.created_at + interval '200 years') AS sort_key
      FROM rows r
     WHERE (p_kinds IS NULL OR r.kind = ANY (p_kinds))
       AND CASE p_filter
         WHEN 'receipts' THEN r.receipt_at IS NOT NULL
         WHEN 'action_needed' THEN r.action IS NOT NULL
         WHEN 'upcoming' THEN r.bucket = 'upcoming'
         WHEN 'past' THEN r.bucket = 'past' AND r.parent_id IS NULL
         ELSE r.parent_id IS NULL OR r.action IS NOT NULL END),
  page AS (
    SELECT s.* FROM sorted s
     WHERE p_after_key IS NULL
        OR CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN (s.sort_key, s.kind, s.id) > (p_after_key, p_after_kind, p_after_id)
                ELSE (s.sort_key, s.kind, s.id) < (p_after_key, p_after_kind, p_after_id) END
     ORDER BY CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.sort_key END ASC NULLS LAST,
              CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.kind END ASC, CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.id END ASC,
              s.sort_key DESC, s.kind DESC, s.id DESC
     LIMIT least(greatest(coalesce(p_limit, 20), 1), 50) + 1),
  -- What can_review_job answers, for all of the person's jobs at once instead of one at a time. Read only when a row of
  -- the page could be reviewed.
  jobs AS MATERIALIZED (SELECT j.source, j.source_id, j.business_user_id FROM public.reviewable_jobs(p_user_id) j WHERE j.refusal IS NULL),
  reviewable AS MATERIALIZED (
    SELECT j.source, j.source_id FROM jobs j
      JOIN (SELECT DISTINCT business_user_id AS id FROM jobs) b ON b.id = j.business_user_id
     WHERE public.may_review_business(p_user_id, b.id) AND public.recent_business_review(p_user_id, b.id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
         AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
           OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id)))
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', g.kind, 'id', g.id, 'status', g.status, 'action', g.action,
        'action_by', CASE WHEN g.action IS NOT NULL THEN g.action_by END, 'listed_at', g.listed_at, 'sort_key', g.sort_key,
        'parent_kind', CASE WHEN g.parent_id IS NOT NULL THEN g.parent_kind END, 'parent_id', g.parent_id,
        'can_review', g.parent_id IS NULL AND (g.bucket = 'past' OR g.status IN ('accepted', 'done', 'active')) 
          AND (g.kind, g.id) IN (SELECT w.source, w.source_id FROM reviewable w))
      ORDER BY CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.sort_key END ASC NULLS LAST,
              CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.kind END ASC, CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.id END ASC,
              g.sort_key DESC, g.kind DESC, g.id DESC) FROM page g), '[]'::jsonb),
    'action_needed_count', CASE WHEN p_after_key IS NULL THEN (SELECT count(*) FROM rows r WHERE r.action IS NOT NULL
      AND (p_kinds IS NULL OR r.kind = ANY (p_kinds))) END)
$$;
