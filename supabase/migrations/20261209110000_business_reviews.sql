-- Backwards compatible: yes. Columns, indexes and functions are added, and "Review".gig_id may now be null. Every row
-- there is today has one and passes the new check; a deployed backend keeps writing task reviews exactly as before
-- (`source` defaults to 'gig'). It reads the new rows as it reads today's: each list and app in the stores already
-- accepts a review without a task.
--
-- Wave C, reviews of a business (docs/product/business-graph/03-business-file-contract.md section 6, step 6). Until
-- now a review had to belong to a task, so a customer who paid a business by invoice, pay-link or at its counter, or
-- who came to a booking, couldn't review it.
--
--   "Review".source         gig | invoice | booking: what the review is about. Kept when the invoice or booking is
--                           deleted (its id here goes null then), so the check never stops that deletion, or the
--                           deletion of an account or an event type that deletes it.
--   "Review".paid_customer  the reviewer paid the business through Pantopus. Set only by create_business_review, from
--                           the captured payment; no client role can write the table.
--   "BusinessCustomer".review_asked_at  when the customer was last asked "How was your visit?" (once in 30 days).
--   "BusinessCustomer".review_removed_at  when a moderator removed this customer's review of the business. It stays
--                           removed: they can't review that business again.
--   "UserNotificationPreferences".review_reminders_enabled  the person's switch for that question. On by default.
--   "UserReport".review_id  the review a report of its writer is about.
--
--   reviewable_jobs         a person's invoices and bookings with a business, and why each can't be reviewed (or null).
--   create_business_review  the one writer of these reviews: one a job, and one a person and business in 30 days.
--   review_summary          the average, count and stars over all of an account's reviews.
--   review_eligibility      what a person can review at a business now, for its page.
--   remove_review           a moderator's removal, with its mark and its reports closed, all or nothing.
--   claim_review_nudges     the customers to ask today, each claimed once.
--   update_user_rating      (the existing trigger) now locks the reviewed account before counting, so two reviews
--                           saved at once can't leave a rating that is missing one of them.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── Tables ──────────────────────────────────────────────────

ALTER TABLE public."Review" ALTER COLUMN gig_id DROP NOT NULL;

ALTER TABLE public."Review"
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'gig',
  ADD COLUMN IF NOT EXISTS invoice_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS booking_id uuid REFERENCES public."Booking"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS paid_customer boolean NOT NULL DEFAULT false;

ALTER TABLE public."Review" DROP CONSTRAINT IF EXISTS review_source_fields;
ALTER TABLE public."Review" ADD CONSTRAINT review_source_fields CHECK (
  (source = 'gig' AND gig_id IS NOT NULL AND invoice_id IS NULL AND booking_id IS NULL)
  OR (source = 'invoice' AND gig_id IS NULL AND booking_id IS NULL)
  OR (source = 'booking' AND gig_id IS NULL AND invoice_id IS NULL)
) NOT VALID;
ALTER TABLE public."Review" VALIDATE CONSTRAINT review_source_fields;

-- One review a job. The job's id comes first, so these also serve the links above when a job is deleted.
CREATE UNIQUE INDEX IF NOT EXISTS review_invoice_reviewer_uidx
  ON public."Review" (invoice_id, reviewer_id) WHERE invoice_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS review_booking_reviewer_uidx
  ON public."Review" (booking_id, reviewer_id) WHERE booking_id IS NOT NULL;

ALTER TABLE public."BusinessCustomer"
  ADD COLUMN IF NOT EXISTS review_asked_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_removed_at timestamptz;
ALTER TABLE public."UserNotificationPreferences" ADD COLUMN IF NOT EXISTS review_reminders_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public."UserReport" ADD COLUMN IF NOT EXISTS review_id uuid REFERENCES public."Review"(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS user_report_review_idx ON public."UserReport" (review_id) WHERE review_id IS NOT NULL;

-- The hourly look for customers to ask.
CREATE INDEX IF NOT EXISTS business_invoice_paid_idx ON public."BusinessInvoice" (paid_at) WHERE status = 'paid';
CREATE INDEX IF NOT EXISTS booking_completed_end_idx ON public."Booking" (end_at) WHERE status = 'completed';

COMMENT ON COLUMN public."Review".source IS 'Wave C: gig | invoice | booking. Kept when the job''s id goes null.';
COMMENT ON COLUMN public."Review".paid_customer IS 'Wave C: the reviewer paid the business through Pantopus; set only by create_business_review.';
COMMENT ON COLUMN public."Review".invoice_id IS 'Wave C: the paid invoice reviewed. Never sent to anyone but the reviewer.';
COMMENT ON COLUMN public."Review".booking_id IS 'Wave C: the completed booking reviewed. Never sent to anyone but the reviewer.';
COMMENT ON COLUMN public."BusinessCustomer".review_asked_at IS 'Wave C: when this customer was last asked for a review of this business.';
COMMENT ON COLUMN public."BusinessCustomer".review_removed_at IS 'Wave C: when a moderator removed this customer''s review of this business; they can''t review it again. Never shown to the business.';
COMMENT ON COLUMN public."UserNotificationPreferences".review_reminders_enabled IS 'Wave C: "Review reminders" in Settings: the one notice asking for a review of a business. On by default.';
COMMENT ON COLUMN public."UserReport".review_id IS 'Wave C: the review reported; null on every other report, and once the review is removed.';

-- ── The rating ──────────────────────────────────────────────

-- As before, and the account is locked first: in a trigger each statement sees what was committed before it began, so
-- counting after the lock counts every review saved by then. (Without it, two reviews saved at once each counted only
-- themselves.) FOR NO KEY UPDATE, as the UPDATE below takes, so it never waits on a foreign-key check.
CREATE OR REPLACE FUNCTION public.update_user_rating()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, pg_temp AS $$
DECLARE
  v_ids uuid[];
  v_target uuid;
  v_avg numeric(3,2);
  v_count integer;
BEGIN
  IF TG_OP = 'INSERT' THEN v_ids := ARRAY[NEW.reviewee_id];
  ELSIF TG_OP = 'DELETE' THEN v_ids := ARRAY[OLD.reviewee_id];
  ELSE v_ids := ARRAY[OLD.reviewee_id, NEW.reviewee_id]; END IF;
  FOR v_target IN SELECT DISTINCT t.id FROM unnest(v_ids) AS t(id) ORDER BY t.id
  LOOP
    PERFORM 1 FROM "User" WHERE id = v_target FOR NO KEY UPDATE;
    SELECT AVG(rating)::numeric(3,2), COUNT(*) INTO v_avg, v_count FROM "Review" WHERE reviewee_id = v_target;
    UPDATE "User" SET average_rating = v_avg, review_count = v_count, updated_at = now() WHERE id = v_target;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.update_user_rating() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_user_rating() TO service_role;

-- Ratings the old trigger left missing a review.
UPDATE public."User" u SET average_rating = r.average, review_count = r.total
  FROM (SELECT reviewee_id, AVG(rating)::numeric(3,2) AS average, COUNT(*)::integer AS total
          FROM public."Review" GROUP BY reviewee_id) r
 WHERE r.reviewee_id = u.id
   AND (u.average_rating IS DISTINCT FROM r.average OR u.review_count IS DISTINCT FROM r.total);

-- ── Who may review what ─────────────────────────────────────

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
      -- Money the business holds: captured and not given back.
      (j.own_payment IS TRUE AND j.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending',
        'transferred', 'refunded_partial', 'succeeded', 'partially_refunded')) AS captured,
      j.own_payment IS TRUE AND (j.payment_status = 'disputed'
        OR (j.dispute_id IS NOT NULL AND j.dispute_status IS DISTINCT FROM 'won')) AS disputed,
      j.own_payment IS TRUE AND (j.payment_status IN ('refund_pending', 'refunded_full', 'refunded')
        OR (j.amount_total > 0 AND coalesce(j.refunded_amount, 0) >= j.amount_total)) AS refunded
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

-- Whether this person may review this business at all: not its team, hasn't blocked it, and no moderator removed their
-- review of it. A business that blocks a customer doesn't stop their review: it can't block its way out of a bad one.
CREATE OR REPLACE FUNCTION public.may_review_business(p_user_id uuid, p_business_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT NOT public.business_insider(p_business_user_id, p_user_id)
    AND NOT EXISTS (SELECT 1 FROM "UserBlock" WHERE blocker_user_id = p_user_id AND blocked_user_id = p_business_user_id)
    AND NOT EXISTS (SELECT 1 FROM "BusinessCustomer"
      WHERE business_user_id = p_business_user_id AND user_id = p_user_id AND review_removed_at IS NOT NULL)
$$;

-- This person's latest review of the business from the last 30 days (a task's aside: each task is its own). Paying a
-- dollar at a counter ten times makes one review, not ten.
CREATE OR REPLACE FUNCTION public.recent_business_review(p_user_id uuid, p_business_user_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT id FROM "Review" WHERE reviewer_id = p_user_id AND reviewee_id = p_business_user_id AND source <> 'gig'
     AND created_at > now() - interval '30 days' ORDER BY created_at DESC LIMIT 1
$$;

-- A review as its readers see it: never the invoice or booking behind it.
CREATE OR REPLACE FUNCTION public.review_public_json(p_review_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(x) FROM (SELECT id, source, gig_id, reviewer_id, reviewee_id, rating, comment, media_urls,
    owner_response, owner_responded_at, paid_customer, created_at, updated_at FROM "Review" WHERE id = p_review_id) x
$$;

CREATE OR REPLACE FUNCTION public.create_business_review(
  p_user_id uuid, p_source text, p_source_id uuid, p_rating integer, p_comment text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE job record; earlier "Review"; new_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_source_id IS NULL OR p_source NOT IN ('invoice', 'booking') THEN
    RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;
  -- One of a person's reviews at a time: two taps, two devices or a retry are answered in turn.
  PERFORM pg_advisory_xact_lock(hashtextextended('review:' || p_user_id::text, 0));

  SELECT * INTO job FROM public.reviewable_jobs(p_user_id, NULL, p_source, p_source_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'REVIEW_NOT_FOUND'); END IF;

  SELECT * INTO earlier FROM "Review" r WHERE r.reviewer_id = p_user_id
     AND ((p_source = 'invoice' AND r.invoice_id = p_source_id) OR (p_source = 'booking' AND r.booking_id = p_source_id));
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

  INSERT INTO "Review" (source, invoice_id, booking_id, reviewer_id, reviewee_id, rating, comment, paid_customer)
  VALUES (p_source, CASE WHEN p_source = 'invoice' THEN p_source_id END, CASE WHEN p_source = 'booking' THEN p_source_id END,
    p_user_id, job.business_user_id, p_rating, p_comment, job.paid_customer)
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('review', public.review_public_json(new_id), 'created', true,
    'business', public.review_business_json(job.business_user_id));
END $$;

-- The business's rating after the review, as every page shows it.
CREATE OR REPLACE FUNCTION public.review_business_json(p_business_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('id', id, 'name', coalesce(name, username), 'average_rating', average_rating, 'review_count', review_count)
    FROM "User" WHERE id = p_business_user_id
$$;

-- The numbers over a list of reviews, counted over all of them (the Data API reads at most 1,000 rows at a time).
CREATE OR REPLACE FUNCTION public.review_summary(p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('average_rating', AVG(rating)::numeric(3,2), 'review_count', COUNT(*),
    'paid_customer_count', COUNT(*) FILTER (WHERE paid_customer),
    'distribution', jsonb_build_object('1', COUNT(*) FILTER (WHERE rating = 1), '2', COUNT(*) FILTER (WHERE rating = 2),
      '3', COUNT(*) FILTER (WHERE rating = 3), '4', COUNT(*) FILTER (WHERE rating = 4), '5', COUNT(*) FILTER (WHERE rating = 5)))
    FROM "Review" WHERE reviewee_id = p_user_id
$$;

-- What this person can review at this business now (newest first, at most 10), and their newest review of it.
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
        SELECT j.source, j.source_id, j.happened_at, j.closes_at, j.amount_cents, j.paid_customer
          FROM public.reviewable_jobs(p_user_id, p_business_user_id) j
         WHERE j.refusal IS NULL
           AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
             AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id))
         ORDER BY j.happened_at DESC, j.source_id LIMIT 10) x), '[]'::jsonb) END)
$$;

-- A moderator takes a review down: the review goes (the rating follows), the customer is marked so it stays down, and
-- every open report on it is closed, all or nothing. Waits for a review the writer is saving right now, so the mark is
-- there for whatever they send next. A task's review has no customer record to mark: it can be written again.
CREATE OR REPLACE FUNCTION public.remove_review(p_review_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r "Review"; closed integer;
BEGIN
  SELECT * INTO r FROM "Review" WHERE id = p_review_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('removed', false); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('review:' || r.reviewer_id::text, 0));
  UPDATE "UserReport" SET status = 'resolved', resolved_at = now()
   WHERE review_id = p_review_id AND status IN ('pending', 'reviewed');
  GET DIAGNOSTICS closed = ROW_COUNT;
  DELETE FROM "Review" WHERE id = p_review_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('removed', false); END IF;
  IF r.source <> 'gig' THEN
    INSERT INTO "BusinessCustomer" (business_user_id, user_id, first_met_at, first_feature, first_basis,
      last_activity_at, last_feature, review_removed_at)
    VALUES (r.reviewee_id, r.reviewer_id, r.created_at, r.source, 'own', r.created_at, r.source, now())
    ON CONFLICT (business_user_id, user_id) DO UPDATE SET review_removed_at = now();
  END IF;
  RETURN jsonb_build_object('removed', true, 'reviewer_id', r.reviewer_id, 'reports_closed', closed);
END $$;

-- Customers to ask "How was your visit?": a day after they paid or came (and not once three more have passed), once a
-- business in 30 days. Never one who can't review it, whom it blocked, who reviewed it lately, hid from it, or
-- turned review reminders off. The stamp is the claim, so two runs at once never ask someone twice, and asking again never depends on
-- the notice still being there.
CREATE OR REPLACE FUNCTION public.claim_review_nudges(p_limit integer DEFAULT 100)
RETURNS TABLE(user_id uuid, business_user_id uuid, source text, source_id uuid, business_name text, business_username text)
LANGUAGE sql SET search_path = public, pg_temp AS $$
  WITH done AS (
    SELECT i.recipient_user_id AS user_id, i.business_user_id, 'invoice'::text AS source, i.id AS source_id, i.paid_at AS at
      FROM "BusinessInvoice" i
     WHERE i.status = 'paid' AND i.paid_at > now() - interval '4 days' AND i.paid_at <= now() - interval '24 hours'
       AND i.recipient_user_id IS NOT NULL
    UNION ALL
    SELECT k.invitee_user_id, k.owner_user_id, 'booking', k.id, k.end_at
      FROM "Booking" k
     WHERE k.status = 'completed' AND k.end_at > now() - interval '4 days' AND k.end_at <= now() - interval '24 hours'
       AND k.owner_type = 'business' AND k.invitee_user_id IS NOT NULL
  ), due AS (
    SELECT DISTINCT ON (d.user_id, d.business_user_id) d.user_id, d.business_user_id, d.source, d.source_id
      FROM done d
      JOIN "BusinessCustomer" c ON c.business_user_id = d.business_user_id AND c.user_id = d.user_id
        AND c.hidden_at IS NULL AND (c.review_asked_at IS NULL OR c.review_asked_at <= now() - interval '30 days')
      JOIN LATERAL public.reviewable_jobs(d.user_id, d.business_user_id, d.source, d.source_id) j ON j.refusal IS NULL
     WHERE public.may_review_business(d.user_id, d.business_user_id)
       AND NOT EXISTS (SELECT 1 FROM "UserBlock" x WHERE x.blocker_user_id = d.business_user_id AND x.blocked_user_id = d.user_id)
       AND public.recent_business_review(d.user_id, d.business_user_id) IS NULL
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

REVOKE ALL ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.may_review_business(uuid, uuid),
  public.recent_business_review(uuid, uuid), public.review_public_json(uuid), public.review_business_json(uuid), public.review_summary(uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.review_eligibility(uuid, uuid),
  public.remove_review(uuid), public.claim_review_nudges(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reviewable_jobs(uuid, uuid, text, uuid), public.may_review_business(uuid, uuid),
  public.recent_business_review(uuid, uuid), public.review_public_json(uuid), public.review_business_json(uuid), public.review_summary(uuid),
  public.create_business_review(uuid, text, uuid, integer, text), public.review_eligibility(uuid, uuid),
  public.remove_review(uuid), public.claim_review_nudges(integer) TO service_role;

COMMIT;
