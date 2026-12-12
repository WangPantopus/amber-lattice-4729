-- Backwards compatible: yes. Additive only: four nullable/defaulted columns and two CHECKs on "BusinessCustomer", two
-- triggers that only clear the new columns, new indexes, new read-only functions the server calls, and one flag row.
-- No table is created; no existing column, function, policy or row changes. A backend from before this change never
-- reads the new columns or calls the new functions, and every existing row passes the new CHECKs (tags default '{}',
-- private_note NULL).
--
-- Wave F (business metrics, customer CRM, local verified-home potential; spec section 3, founder decisions F1 and F2):
--
--   1. "BusinessCustomer" gains a business-side CRM: up to 5 short tags and a private note of at most 500 characters,
--      visible only to the business's team. Both are wiped when the person hides themselves from the business
--      (hidden_at set, by any writer) and when a block is made either way between the two accounts (F-INV-1).
--   2. Indexes for the Insights reads. Where the spec's guessed index already exists under another name, or names a
--      predicate no row has, the existing index serves the read and none is added (see the notes on each).
--   3. Read-only aggregate functions, one per Insights section, so each section is one round trip that aggregates in
--      the database. They are SECURITY INVOKER and only the server (service_role) may execute them.
--   4. FeatureFlag business_insights_v2, on for everyone (decision F1): the kill switch for the upgraded Insights
--      payload, the CRM tags and notes, and the customer list's decoupling from business_statement.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. CRM tags and private note ────────────────────────────────────────────

ALTER TABLE public."BusinessCustomer"
  ADD COLUMN IF NOT EXISTS tags            text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS private_note    text,
  ADD COLUMN IF NOT EXISTS note_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS note_updated_by uuid REFERENCES public."User"(id) ON DELETE SET NULL;

ALTER TABLE public."BusinessCustomer"
  DROP CONSTRAINT IF EXISTS business_customer_tags_limit,
  ADD  CONSTRAINT business_customer_tags_limit CHECK (cardinality(tags) <= 5);

ALTER TABLE public."BusinessCustomer"
  DROP CONSTRAINT IF EXISTS business_customer_note_len,
  ADD  CONSTRAINT business_customer_note_len CHECK (private_note IS NULL OR char_length(private_note) <= 500);

-- Hiding wipes what the team wrote about the person, whoever sets hidden_at (customers.hideMe clears it too).
CREATE OR REPLACE FUNCTION public.business_customer_hidden_wipe()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.hidden_at IS NOT NULL AND OLD.hidden_at IS NULL THEN
    NEW.tags := '{}';
    NEW.private_note := NULL;
    NEW.note_updated_at := NULL;
    NEW.note_updated_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.business_customer_hidden_wipe() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_customer_hidden_wipe() TO service_role;

DROP TRIGGER IF EXISTS business_customer_hidden_wipe ON public."BusinessCustomer";
CREATE TRIGGER business_customer_hidden_wipe
  BEFORE UPDATE OF hidden_at ON public."BusinessCustomer"
  FOR EACH ROW EXECUTE FUNCTION public.business_customer_hidden_wipe();

-- A block either way between a business and a person wipes the team's tags and note on that person, whichever surface
-- made the block. SECURITY DEFINER: a block written by any role must be able to clear a row it cannot otherwise touch.
CREATE OR REPLACE FUNCTION public.business_customer_block_wipe()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public."BusinessCustomer"
     SET tags = '{}', private_note = NULL, note_updated_at = NULL, note_updated_by = NULL, updated_at = now()
   WHERE ((business_user_id = NEW.blocker_user_id AND user_id = NEW.blocked_user_id)
       OR (business_user_id = NEW.blocked_user_id AND user_id = NEW.blocker_user_id))
     AND (tags <> '{}' OR private_note IS NOT NULL OR note_updated_at IS NOT NULL);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.business_customer_block_wipe() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_customer_block_wipe() TO service_role;

DROP TRIGGER IF EXISTS business_customer_block_wipe ON public."UserBlock";
CREATE TRIGGER business_customer_block_wipe
  AFTER INSERT ON public."UserBlock"
  FOR EACH ROW EXECUTE FUNCTION public.business_customer_block_wipe();

-- ── 2. Indexes ─────────────────────────────────────────────────────────────

-- Funnel beacons and Moment Action Chip taps: AnalyticsEvent rows keyed by the business (user_id = business id).
CREATE INDEX IF NOT EXISTS idx_analytics_event_biz_event_created
  ON public."AnalyticsEvent" (user_id, event, created_at DESC);

-- Page views in a window, by day and source, read from the index alone.
CREATE INDEX IF NOT EXISTS idx_bpv_business_viewed_source
  ON public."BusinessProfileView" (business_user_id, viewed_at) INCLUDE (source);

-- Business Moment Action Chip taps in a window with the Moment each was on, read from the index alone.
CREATE INDEX IF NOT EXISTS idx_analytics_event_moment_tap
  ON public."AnalyticsEvent" (user_id, created_at) INCLUDE (properties)
  WHERE event = 'business_moment_action_tap';

-- The business's Pulse replies in a window.
CREATE INDEX IF NOT EXISTS idx_post_comment_biz_created
  ON public."PostComment" (user_id, created_at DESC)
  WHERE identity_context_type = 'business' AND is_deleted = false;

-- Customers met in a window (and every visible customer of a business).
CREATE INDEX IF NOT EXISTS idx_business_customer_biz_first_met
  ON public."BusinessCustomer" (business_user_id, first_met_at DESC)
  WHERE hidden_at IS NULL;

-- Open Pulse asks matched to a business (the action queue): matched_business_ids @> {business}.
CREATE INDEX IF NOT EXISTS idx_post_matched_business_ids
  ON public."Post" USING gin (matched_business_ids)
  WHERE archived_at IS NULL;

-- Local asks near a point (local potential's category demand): only posts that ask for a kind of service.
CREATE INDEX IF NOT EXISTS idx_post_ask_location
  ON public."Post" USING gist (location)
  WHERE archived_at IS NULL AND service_category IS NOT NULL;

-- A business's captured sales in a window (Insights revenue reads them as the monthly statement does).
CREATE INDEX IF NOT EXISTS idx_payment_payee_captured
  ON public."Payment" (payee_id, captured_at)
  WHERE captured_at IS NOT NULL;

-- Not added, because an existing index already serves the read:
--   BusinessQuote (business_user_id, created_at DESC)  → business_quote_business_idx (business_user_id, created_at DESC, id DESC)
--   Booking (owner_id, created_at DESC) WHERE owner_type = 'business'
--                                                      → Booking_owner_start_idx (owner_type, owner_id, start_at DESC);
--                                                        bookings are counted by their visit time (start_at)
--   Post (user_id, created_at DESC) WHERE is_story AND post_type = 'moment'
--                                                      → idx_post_business_moment_cap (business_author_id, created_at DESC)
--                                                        WHERE is_story AND post_as = 'business'; a Business Moment's
--                                                        post_type is 'general', so the spec's predicate matches no row

-- ── 3. Aggregates (one per Insights section; server only) ───────────────────

-- Page views: the window's total and the previous window's, per calendar day in p_tz (days without views are absent;
-- the server zero-fills), and per stored source.
CREATE OR REPLACE FUNCTION public.business_insights_views(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz, p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH cur AS (
    SELECT (v.viewed_at AT TIME ZONE p_tz)::date AS day, v.source
      FROM "BusinessProfileView" v
     WHERE v.business_user_id = p_business_user_id AND v.viewed_at >= p_from AND v.viewed_at < p_to
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM cur),
    'previous_total', (SELECT count(*) FROM "BusinessProfileView" v
                        WHERE v.business_user_id = p_business_user_id AND v.viewed_at >= p_prev_from AND v.viewed_at < p_prev_to),
    'by_day', COALESCE((SELECT jsonb_object_agg(to_char(d.day, 'YYYY-MM-DD'), d.n)
                          FROM (SELECT day, count(*) AS n FROM cur GROUP BY day) d), '{}'::jsonb),
    'by_source', COALESCE((SELECT jsonb_object_agg(s.source, s.n)
                             FROM (SELECT COALESCE(source, '') AS source, count(*) AS n FROM cur GROUP BY 1) s), '{}'::jsonb)
  );
$$;

-- AnalyticsEvent counts keyed by the business, per event name, in the window and in the previous window. One count
-- per event so each is a range of idx_analytics_event_biz_event_created (index only).
CREATE OR REPLACE FUNCTION public.business_insights_events(
  p_business_user_id uuid, p_events text[], p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'current', COALESCE(jsonb_object_agg(x.ev, x.cur) FILTER (WHERE x.cur > 0), '{}'::jsonb),
    'previous', COALESCE(jsonb_object_agg(x.ev, x.prev) FILTER (WHERE x.prev > 0), '{}'::jsonb)
  )
  FROM (
    SELECT ev,
           (SELECT count(*) FROM "AnalyticsEvent" e
             WHERE e.user_id = p_business_user_id AND e.event = ev AND e.created_at >= p_from AND e.created_at < p_to) AS cur,
           (SELECT count(*) FROM "AnalyticsEvent" e
             WHERE e.user_id = p_business_user_id AND e.event = ev AND e.created_at >= p_prev_from AND e.created_at < p_prev_to) AS prev
      FROM unnest(p_events) AS ev
  ) x;
$$;

-- Business Moments live right now (counted as the viewer's lists show them: live, shared, not ended, not held), a
-- video's parts as one.
CREATE OR REPLACE FUNCTION public.business_live_moment_count(p_business_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(DISTINCT COALESCE(p.post_metadata->'moment'->'series'->>'id', p.id::text))::integer
    FROM "Post" p
   WHERE p.business_author_id = p_business_user_id AND p.is_story = true AND p.post_as = 'business'
     AND p.archived_at IS NULL AND p.moderation_state = 'live' AND p.story_expires_at > now()
     AND p.created_at > now() - interval '61 days'
     AND COALESCE(p.post_metadata->'moment'->>'state', 'live') = 'live'
     AND (p.post_metadata->'moment'->>'share_at' IS NULL OR (p.post_metadata->'moment'->>'share_at')::timestamptz <= now());
$$;

-- Open Place asks matched to the business in the last 14 days (the window it may still reply in) that it hasn't
-- answered, where neither has blocked the other.
CREATE OR REPLACE FUNCTION public.business_open_matched_ask_count(p_business_user_id uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT count(*)::integer
    FROM "Post" p
   WHERE p.matched_business_ids @> ARRAY[p_business_user_id] AND p.archived_at IS NULL
     AND p.distribution_targets @> ARRAY['place'] AND COALESCE(p.state, 'open') = 'open'
     AND p.created_at >= now() - interval '14 days'
     AND NOT EXISTS (SELECT 1 FROM "PostComment" c
                      WHERE c.post_id = p.id AND c.user_id = p_business_user_id AND c.identity_context_type = 'business'
                        AND c.is_deleted = false AND c.parent_comment_id IS NULL)
     AND NOT EXISTS (SELECT 1 FROM "UserBlock" b
                      WHERE (b.blocker_user_id = p_business_user_id AND b.blocked_user_id = p.user_id)
                         OR (b.blocker_user_id = p.user_id AND b.blocked_user_id = p_business_user_id));
$$;

-- Business Moments posted in the window (a video's parts as one; not ones its team deleted), their unique viewers
-- outside the business's own team and seat holders, Action Chip taps in the window, the top Moment, and the business's Pulse replies.
CREATE OR REPLACE FUNCTION public.business_insights_presence(p_business_user_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH m AS (
    SELECT p.id, p.content, p.created_at, p.story_expires_at, p.post_metadata,
           COALESCE(p.post_metadata->'moment'->'series'->>'id', p.id::text) AS unit
      FROM "Post" p
     WHERE p.business_author_id = p_business_user_id AND p.is_story = true AND p.post_as = 'business'
       AND p.created_at >= p_from AND p.created_at < p_to
       AND (p.archive_reason IS NULL OR p.archive_reason <> 'manual')
  ),
  team AS (
    -- Whoever public.business_insider counts as the business's own: its active team and its seat holders.
    SELECT t.user_id FROM "BusinessTeam" t WHERE t.business_user_id = p_business_user_id AND t.is_active = true
    UNION
    SELECT sb.user_id FROM "BusinessSeat" s JOIN "SeatBinding" sb ON sb.seat_id = s.id
     WHERE s.business_user_id = p_business_user_id AND s.is_active = true AND sb.user_id IS NOT NULL
  ),
  views AS (
    SELECT pv.post_id, count(*) AS n
      FROM "PostView" pv JOIN m ON m.id = pv.post_id
     WHERE pv.user_id <> p_business_user_id AND pv.user_id NOT IN (SELECT user_id FROM team)
     GROUP BY pv.post_id
  ),
  taps AS (
    SELECT e.properties->>'moment_id' AS moment_id, count(*) AS n
      FROM "AnalyticsEvent" e
     WHERE e.user_id = p_business_user_id AND e.event = 'business_moment_action_tap'
       AND e.created_at >= p_from AND e.created_at < p_to
     GROUP BY 1
  ),
  replies AS (
    SELECT c.helpful_at
      FROM "PostComment" c
     WHERE c.user_id = p_business_user_id AND c.identity_context_type = 'business' AND c.is_deleted = false
       AND c.created_at >= p_from AND c.created_at < p_to
  )
  SELECT jsonb_build_object(
    'posted_count', (SELECT count(DISTINCT unit) FROM m),
    'live_now_count', public.business_live_moment_count(p_business_user_id),
    'total_views', COALESCE((SELECT sum(n) FROM views), 0),
    'action_taps', COALESCE((SELECT sum(n) FROM taps), 0),
    'top_moment', (
      SELECT jsonb_build_object('id', m.id, 'caption', m.content, 'views', COALESCE(v.n, 0), 'action_taps', COALESCE(t.n, 0),
                                'action', m.post_metadata->'moment'->'business'->'action', 'expires_at', m.story_expires_at)
        FROM m LEFT JOIN views v ON v.post_id = m.id LEFT JOIN taps t ON t.moment_id = m.id::text
       WHERE COALESCE(v.n, 0) + COALESCE(t.n, 0) > 0
       ORDER BY COALESCE(t.n, 0) DESC, COALESCE(v.n, 0) DESC, m.created_at DESC
       LIMIT 1),
    'replies_sent', (SELECT count(*) FROM replies),
    'helpful_count', (SELECT count(*) FROM replies WHERE helpful_at IS NOT NULL),
    'matched_asks_open', public.business_open_matched_ask_count(p_business_user_id)
  );
$$;

-- Quote requests, quotes, response time and bookings in the window.
--   requests: one-tap service requests (audit 'catalog_booking_request') and "Ask for a quote" opens ('quote.asked'),
--             each customer, service and calendar day (p_tz) once;
--   quotes:   quotes first sent in the window (a revision is the same quote), accepted when any version of it was;
--   response: per request, minutes until the business's first quote to that customer (within 7 days), the median;
--   bookings: business bookings whose visit is in the window, by outcome (a co-host's copy not counted twice).
CREATE OR REPLACE FUNCTION public.business_insights_services(p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_tz text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH RECURSIVE req AS (
    SELECT DISTINCT ON (a.actor_user_id, COALESCE(a.metadata->>'item_id', ''), (a.created_at AT TIME ZONE p_tz)::date)
           a.actor_user_id, a.created_at
      FROM "BusinessAuditLog" a
     WHERE a.business_user_id = p_business_user_id AND a.action IN ('catalog_booking_request', 'quote.asked')
       AND a.created_at >= p_from AND a.created_at < p_to AND a.actor_user_id IS NOT NULL
     ORDER BY a.actor_user_id, COALESCE(a.metadata->>'item_id', ''), (a.created_at AT TIME ZONE p_tz)::date, a.created_at
  ),
  answered AS (
    SELECT EXTRACT(EPOCH FROM (
             (SELECT min(q.created_at) FROM "BusinessQuote" q
               WHERE q.customer_user_id = r.actor_user_id AND q.business_user_id = p_business_user_id
                 AND q.created_at >= r.created_at AND q.created_at < r.created_at + interval '7 days')
             - r.created_at)) / 60.0 AS minutes
      FROM req r
  ),
  roots AS (
    SELECT q.id, q.status, q.replaced_by_quote_id
      FROM "BusinessQuote" q
     WHERE q.business_user_id = p_business_user_id AND q.replaces_quote_id IS NULL
       AND q.created_at >= p_from AND q.created_at < p_to
  ),
  chain AS (
    SELECT r.id AS root_id, r.status, r.replaced_by_quote_id, 1 AS depth FROM roots r
    UNION ALL
    SELECT c.root_id, q.status, q.replaced_by_quote_id, c.depth + 1
      FROM chain c JOIN "BusinessQuote" q ON q.id = c.replaced_by_quote_id
     WHERE c.depth < 50
  ),
  visits AS (
    SELECT b.status FROM "Booking" b
     WHERE b.owner_type = 'business' AND b.owner_id = p_business_user_id
       AND b.start_at >= p_from AND b.start_at < p_to AND b.cohost_of_booking_id IS NULL
  )
  SELECT jsonb_build_object(
    'quote_requests', (SELECT count(*) FROM req),
    'quotes_sent', (SELECT count(*) FROM roots),
    'quotes_accepted', (SELECT count(DISTINCT root_id) FROM chain WHERE status IN ('accepted', 'done')),
    'median_response_minutes', (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes))::integer
                                  FROM answered WHERE minutes IS NOT NULL),
    'answered_requests', (SELECT count(*) FROM answered WHERE minutes IS NOT NULL),
    'bookings_completed', (SELECT count(*) FROM visits WHERE status = 'completed'),
    'bookings_cancelled', (SELECT count(*) FROM visits WHERE status = 'cancelled')
  );
$$;

-- The customer list's numbers: visible customers only (not hidden, no block either way). total, paid and repeat are
-- all-time; new is the window's and the previous window's (ranges of idx_business_customer_biz_first_met).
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
           count(*) FILTER (WHERE bc.paid_count >= 1) AS paid,
           count(*) FILTER (WHERE bc.paid_count >= 2) AS repeat,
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

-- What waits on the business now.
CREATE OR REPLACE FUNCTION public.business_insights_action_queue(p_business_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'unread_messages', (SELECT COALESCE(sum(cp.unread_count), 0) FROM "ChatParticipant" cp
                         WHERE cp.user_id = p_business_user_id AND cp.is_active = true),
    'pending_quotes', (SELECT count(*) FROM "BusinessQuote" q
                        WHERE q.business_user_id = p_business_user_id AND q.status = 'sent' AND q.expires_at > now()),
    'matched_pulse_asks', public.business_open_matched_ask_count(p_business_user_id),
    'unreplied_reviews', (SELECT count(*) FROM "Review" r WHERE r.reviewee_id = p_business_user_id AND r.owner_response IS NULL),
    'live_moments', public.business_live_moment_count(p_business_user_id)
  );
$$;

-- Followers and reviews (the payload's original blocks): new followers and reviews in the window and the previous one,
-- the window's average rating, every review and every review without the business's reply, and the account's own
-- rating (User.average_rating, the one its public page shows).
CREATE OR REPLACE FUNCTION public.business_insights_audience(
  p_business_user_id uuid, p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'followers_total', (SELECT count(*) FROM "BusinessFollow" f WHERE f.business_user_id = p_business_user_id),
    'followers_new', (SELECT count(*) FROM "BusinessFollow" f
                       WHERE f.business_user_id = p_business_user_id AND f.created_at >= p_from AND f.created_at < p_to),
    'followers_previous', (SELECT count(*) FROM "BusinessFollow" f
                            WHERE f.business_user_id = p_business_user_id AND f.created_at >= p_prev_from AND f.created_at < p_prev_to),
    'reviews', (SELECT jsonb_build_object(
                  'count', count(*) FILTER (WHERE r.created_at >= p_from AND r.created_at < p_to),
                  'previous', count(*) FILTER (WHERE r.created_at >= p_prev_from AND r.created_at < p_prev_to),
                  'average_rating', round(avg(r.rating) FILTER (WHERE r.created_at >= p_from AND r.created_at < p_to), 2),
                  'total_count', count(*),
                  'unreplied_count', count(*) FILTER (WHERE r.owner_response IS NULL))
                  FROM "Review" r WHERE r.reviewee_id = p_business_user_id),
    'account', (SELECT jsonb_build_object('average_rating', u.average_rating, 'review_count', u.review_count)
                  FROM "User" u WHERE u.id = p_business_user_id)
  );
$$;

-- Insights revenue's payments: exactly the monthly statement's set (services/businessStatement.js monthPayments: a
-- status in p_statuses, which the server passes as the statement's CAPTURED list; paid to the business, or for it to
-- someone else). For the window [p_from, p_to) its rows, with only the fields the statement's lineOf reads, as compact
-- arrays (services/businessStatement.js linePayments names them): [amount_total, refunded_amount, amount_platform_fee,
-- amount_processing_fee, tip_cents, payment_status, sold_type, fee_basis, and metadata's business_card_fee_cents,
-- card_fee_cents, card_fee_by, tip_card_fee_by, tip_card_fee_cents, tax_cents]. For [p_prev_from, p_prev_to) only
-- what the trend compares, the sum of amount_total (the statement's paid_cents, a plain sum). One read; the sums of
-- the window's rows are lineOf's, in the server.
CREATE OR REPLACE FUNCTION public.business_insights_payments(
  p_business_user_id uuid, p_statuses text[], p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_prev_to timestamptz)
RETURNS json LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH paid AS (
    SELECT p.captured_at, p.amount_total, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE p.payee_id = p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
    UNION ALL
    SELECT p.captured_at, p.amount_total, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE (p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
  )
  SELECT json_build_object(
    'rows', COALESCE(json_agg(json_build_array(
              p.amount_total, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
              p.payment_status, p.sold_type, p.fee_basis,
              p.metadata->'business_card_fee_cents', p.metadata->'card_fee_cents', p.metadata->>'card_fee_by',
              p.metadata->>'tip_card_fee_by', p.metadata->'tip_card_fee_cents', p.metadata->'tax_cents'))
              FILTER (WHERE p.captured_at >= p_from AND p.captured_at < p_to), '[]'::json),
    'previous_paid_cents', COALESCE(sum(p.amount_total) FILTER (WHERE p.captured_at >= p_prev_from AND p.captured_at < p_prev_to), 0)
  ) FROM paid p;
$$;

-- Verified-home counts of the given geohash-6 cells, for services/place/densityReader.js only (it bands them; a raw
-- count never leaves the server).
CREATE OR REPLACE FUNCTION public.neighborhood_preview_cell_counts(p_cells text[])
RETURNS TABLE (geohash text, verified_users_count integer) LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT n.geohash, n.verified_users_count FROM "NeighborhoodPreview" n WHERE n.geohash = ANY (p_cells);
$$;

-- Pulse asks in the business's categories posted within p_radius_m of a point since p_since, answered or not (local
-- demand; services/place/densityReader.js bands the count).
CREATE OR REPLACE FUNCTION public.local_ask_demand_count(
  p_latitude double precision, p_longitude double precision, p_radius_m double precision, p_categories text[], p_since timestamptz)
RETURNS integer LANGUAGE sql STABLE SET search_path = public, extensions, pg_temp AS $$
  WITH wanted AS (
    SELECT array_agg(DISTINCT public.business_category_key(c)) AS keys FROM unnest(p_categories) AS c
  )
  SELECT count(*)::integer
    FROM "Post" p, wanted w
   WHERE public.business_category_key(p.service_category) = ANY (w.keys)
     AND p.archived_at IS NULL AND p.service_category IS NOT NULL
     AND p.created_at >= p_since
     AND (p.post_type = 'ask_local' OR p.purpose = 'ask')
     AND p.location IS NOT NULL
     AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography, p_radius_m);
$$;

REVOKE ALL ON FUNCTION public.business_insights_views(uuid, timestamptz, timestamptz, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_events(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_live_moment_count(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_open_matched_ask_count(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_presence(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_services(uuid, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_customers(uuid, timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_action_queue(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_audience(uuid, timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.neighborhood_preview_cell_counts(text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_insights_payments(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.local_ask_demand_count(double precision, double precision, double precision, text[], timestamptz) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.business_insights_views(uuid, timestamptz, timestamptz, timestamptz, timestamptz, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_events(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_live_moment_count(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_open_matched_ask_count(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_presence(uuid, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_services(uuid, timestamptz, timestamptz, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_customers(uuid, timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_action_queue(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_audience(uuid, timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.neighborhood_preview_cell_counts(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.business_insights_payments(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.local_ask_demand_count(double precision, double precision, double precision, text[], timestamptz) TO service_role;

-- ── 4. The switch (decision F1: on for everyone; the row is the kill switch) ──

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_insights_v2', true, false, ARRAY[]::uuid[],
   'Wave F: the upgraded business Insights payload (funnel, Moments and Pulse, quotes and bookings, customers, revenue for finance, local verified-home potential, action queue), customer tags and private notes, and the customer list without business_statement. Off, GET /insights answers its earlier payload and the new routes answer 404.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
