-- Backwards compatible: yes. Additive only: new empty columns, one index and two read-only functions for the server. No table is
-- added and no row is rewritten. A backend from before it goes on as it did.
--
-- Mail intelligence and the resident's side (docs/product/insights-2026-12-25, part 2): what a business keeps of a sale,
-- what a home says about a piece, and who came back after a mail coupon. Totals only: the server withholds the small ones.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessProfile"
  ADD COLUMN IF NOT EXISTS default_margin_pct smallint;
ALTER TABLE public."BusinessProfile" DROP CONSTRAINT IF EXISTS "BusinessProfile_default_margin_pct_check";
ALTER TABLE public."BusinessProfile"
  ADD CONSTRAINT "BusinessProfile_default_margin_pct_check" CHECK (default_margin_pct BETWEEN 1 AND 100) NOT VALID;
COMMENT ON COLUMN public."BusinessProfile".default_margin_pct IS
  'What the business keeps of a $100 full-price sale before advertising, in dollars. Asked once, changeable; null until answered.';

ALTER TABLE public."CampaignDelivery"
  ADD COLUMN IF NOT EXISTS feedback    text,
  ADD COLUMN IF NOT EXISTS feedback_at timestamptz;
ALTER TABLE public."CampaignDelivery" DROP CONSTRAINT IF EXISTS "CampaignDelivery_feedback_check";
ALTER TABLE public."CampaignDelivery"
  ADD CONSTRAINT "CampaignDelivery_feedback_check"
  CHECK (feedback IN ('useful', 'not_for_me', 'already_customer', 'fewer')) NOT VALID;
COMMENT ON COLUMN public."CampaignDelivery".feedback IS
  'What the home said about the piece ("Is this useful?"). For choosing its later offers; never shown to the business.';

-- The order a coupon was used on.
CREATE INDEX IF NOT EXISTS idx_bo_coupon_redemption ON public."BusinessOrder" (coupon_redemption_id) WHERE coupon_redemption_id IS NOT NULL;

/* Paid reads of several campaigns at once: reserved, less the ones credited back. The bill itself, so always exact. */
CREATE OR REPLACE FUNCTION public.mail_campaign_billed_reads(p_campaign_ids uuid[])
RETURNS TABLE (campaign_id uuid, billed_reads bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.campaign_id,
    count(*) FILTER (WHERE l.entry_type = 'read_reserved') - count(*) FILTER (WHERE l.entry_type = 'read_released_fraud')
  FROM public."CampaignLedgerEntry" l
  WHERE l.campaign_id = ANY(p_campaign_ids) AND l.entry_type IN ('read_reserved', 'read_released_fraud')
  GROUP BY l.campaign_id;
$$;
REVOKE ALL ON FUNCTION public.mail_campaign_billed_reads(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_campaign_billed_reads(uuid[]) TO service_role;

/*
 * The people behind a business's mail coupons that arrived since a day (null: ever), added up: never who.
 *   online / in_store   uses by an account that ordered, booked or paid on Pantopus; uses scanned at the counter. A scan
 *                       names the account that clipped the coupon, not who came in, so those people are counted no further.
 *                       Online it is who paid or ordered: anyone at home may use a coupon somebody else there clipped
 *   new_people          people whose first use online was their first purchase from this business; known_people are the rest
 *   d30 / d60 / d90     people, in whole tens from the earliest, so one more never shows by itself, whose 30, 60 or 90 days since their first use here have all passed, and how many of them
 *                       came back in that time: a payment, a finished order or booking, or a punch-card stamp, never the
 *                       purchase the coupon was used on. d30_plain came back at least once without another discount
 *   d30_spent_cents     what they paid coming back within 30 days, less refunds
 */
CREATE OR REPLACE FUNCTION public.business_mail_people(p_business_user_id uuid, p_since timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH orders AS (
    SELECT DISTINCT ON (coupon_redemption_id) coupon_redemption_id, id, customer_user_id
    FROM public."BusinessOrder" WHERE business_user_id = p_business_user_id AND coupon_redemption_id IS NOT NULL
    ORDER BY coupon_redemption_id, created_at DESC
  ),
  uses AS (
    SELECT r.id, coalesce(p.payer_id, o.customer_user_id, r.user_id) AS user_id, r.redeemed_at AS at, r.payment_id, r.booking_id, o.id AS order_id,
      r.verified_by_user_id IS NOT NULL AS in_store
    FROM public."OfferRedemption" r
    JOIN public."AdCampaign" c ON c.id = r.campaign_id AND c.business_user_id = p_business_user_id
    LEFT JOIN public."Payment" p ON p.id = r.payment_id
    LEFT JOIN orders o ON o.coupon_redemption_id = r.id
    WHERE r.merchant_id = p_business_user_id AND r.status = 'redeemed' AND r.redeemed_at IS NOT NULL
      AND (p_since IS NULL OR c.starts_at >= p_since)
  ),
  online AS (SELECT * FROM uses WHERE NOT in_store AND user_id IS NOT NULL),
  people AS (SELECT DISTINCT user_id FROM online),
  -- Everything those people did with this business, whenever: once each, with the coupon use it belongs to.
  buys AS (
    SELECT p.payer_id AS user_id, coalesce(p.captured_at, p.payment_succeeded_at, p.created_at) AS at,
      (p.amount_total - coalesce(p.refunded_amount, 0))::bigint AS cents,
      EXISTS (SELECT 1 FROM public."OfferRedemption" x WHERE x.payment_id = p.id AND x.status = 'redeemed')
        OR EXISTS (SELECT 1 FROM public."BusinessOrder" o WHERE o.payment_id = p.id AND (o.discount_cents > 0 OR o.loyalty_reward_applied)) AS discounted,
      p.id AS payment_id, NULL::uuid AS order_id, NULL::uuid AS booking_id
    FROM public."Payment" p JOIN people q ON q.user_id = p.payer_id
    WHERE (p.payee_id = p_business_user_id OR p.metadata->>'business_user_id' = p_business_user_id::text)
      AND p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
      AND p.amount_total - coalesce(p.refunded_amount, 0) > 0
    UNION ALL
    SELECT o.customer_user_id, coalesce(o.completed_at, o.closed_at, o.created_at), o.total_cents::bigint,
      o.discount_cents > 0 OR coalesce(o.loyalty_reward_applied, false), NULL, o.id, NULL
    FROM public."BusinessOrder" o JOIN people q ON q.user_id = o.customer_user_id
    WHERE o.business_user_id = p_business_user_id AND o.status = 'completed' AND o.payment_id IS NULL
    UNION ALL
    SELECT b.invitee_user_id, b.end_at, 0::bigint, false, NULL, NULL, b.id
    FROM public."Booking" b JOIN people q ON q.user_id = b.invitee_user_id
    WHERE b.owner_id = p_business_user_id AND b.status::text = 'completed' AND b.payment_id IS NULL
    UNION ALL
    -- A stamp given for an order or a payment is that order or payment, already counted above.
    SELECT c.user_id, (t.e->>'at')::timestamptz, 0::bigint, false, NULL, NULL, NULL
    FROM public."CustomerLoyaltyCard" c JOIN people q ON q.user_id = c.user_id
    CROSS JOIN LATERAL jsonb_array_elements(c.recent_events) AS t(e)
    WHERE c.business_user_id = p_business_user_id AND t.e->>'kind' = 'credit' AND NOT t.e ? 'reversed_at' AND t.e->>'at' IS NOT NULL
      AND coalesce(t.e->>'ref', '') !~ '^(order|payment):'
  ),
  -- The order and the later bill of a coupon's own purchase are that purchase, not a visit after it.
  own AS (
    SELECT u.id, u.user_id, u.at, u.payment_id, u.booking_id, u.order_id,
      (SELECT i.payment_id FROM public."Booking" b JOIN public."BusinessInvoice" i ON i.id = b.balance_invoice_id WHERE b.id = u.booking_id) AS rest_payment_id
    FROM online u
  ),
  marked AS (
    SELECT w.id, w.user_id, w.at,
      EXISTS (SELECT 1 FROM buys b WHERE b.user_id = w.user_id AND b.at < w.at
        AND b.payment_id IS DISTINCT FROM coalesce(w.payment_id, '00000000-0000-0000-0000-000000000000'::uuid)
        AND (b.order_id IS NULL OR b.order_id IS DISTINCT FROM w.order_id)
        AND (b.booking_id IS NULL OR b.booking_id IS DISTINCT FROM w.booking_id)) AS known,
      row_number() OVER (PARTITION BY w.user_id ORDER BY w.at, w.id) AS nth,
      w.payment_id, w.rest_payment_id, w.order_id, w.booking_id
    FROM own w
  ),
  back AS (
    SELECT f.user_id, f.at, f.id, f.known,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '30 days') AS in30,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '30 days' AND NOT b.discounted) AS in30_plain,
      coalesce(sum(b.cents) FILTER (WHERE b.at <= f.at + interval '30 days'), 0)::bigint AS cents30,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '60 days') AS in60,
      count(b.at) FILTER (WHERE b.at <= f.at + interval '90 days') AS in90
    FROM marked f
    LEFT JOIN buys b ON b.user_id = f.user_id AND b.at > f.at
      AND (b.payment_id IS NULL OR (b.payment_id IS DISTINCT FROM f.payment_id AND b.payment_id IS DISTINCT FROM f.rest_payment_id))
      AND (b.order_id IS NULL OR b.order_id IS DISTINCT FROM f.order_id)
      AND (b.booking_id IS NULL OR b.booking_id IS DISTINCT FROM f.booking_id)
    WHERE f.nth = 1
    GROUP BY f.user_id, f.at, f.id, f.known
  ),
  whole AS (
    SELECT (count(*) FILTER (WHERE at <= now() - interval '30 days')) / 10 * 10 AS n30, (count(*) FILTER (WHERE at <= now() - interval '60 days')) / 10 * 10 AS n60,
      (count(*) FILTER (WHERE at <= now() - interval '90 days')) / 10 * 10 AS n90
    FROM back
  ),
  ranked AS (SELECT b.*, row_number() OVER (ORDER BY b.at, b.id) AS place FROM back b)
  SELECT jsonb_build_object(
    'online', (SELECT count(*) FROM online), 'in_store', (SELECT count(*) FROM uses) - (SELECT count(*) FROM online),
    'new_people', count(*) FILTER (WHERE NOT known), 'known_people', count(*) FILTER (WHERE known),
    'd30_people', count(*) FILTER (WHERE place <= n30),
    'd30_back', count(*) FILTER (WHERE place <= n30 AND in30 > 0),
    'd30_plain', count(*) FILTER (WHERE place <= n30 AND in30_plain > 0),
    'd30_spent_cents', coalesce(sum(cents30) FILTER (WHERE place <= n30), 0)::bigint,
    'd60_people', count(*) FILTER (WHERE place <= n60),
    'd60_back', count(*) FILTER (WHERE place <= n60 AND in60 > 0),
    'd90_people', count(*) FILTER (WHERE place <= n90),
    'd90_back', count(*) FILTER (WHERE place <= n90 AND in90 > 0))
  FROM ranked CROSS JOIN whole;
$$;
REVOKE ALL ON FUNCTION public.business_mail_people(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_mail_people(uuid, timestamptz) TO service_role;

COMMIT;
