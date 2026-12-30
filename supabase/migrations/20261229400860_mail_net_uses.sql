-- An ended coupon can stay redeemed after its entire sale went back.
-- Count the outcome of the sale without making that coupon usable again.
-- Backwards compatible: yes. Same cohort signature and JSON keys, a new
-- aggregate for letters and no changes to stored payments or redemptions.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Match orderViews.unconfirmed and the campaign results page. Null proof
-- predates pickup recording. Preserve those completed purchases. A code or
-- a recorded handover counts even when the buyer came a day late.
CREATE FUNCTION public.business_mail_picked_up(o public."BusinessOrder")
RETURNS boolean
LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT o.status = 'completed' AND (
    o.pickup_proof IS NULL OR o.pickup_proof = 'code'
    OR (o.pickup_proof = 'none' AND (
      o.handed_over_by_user_id IS NOT NULL OR o.completed_at IS NULL
      OR coalesce(o.completed_at < greatest(o.accepted_at, o.pickup_window_end_at) + interval '1439 minutes', false)
    ))
  );
$$;

REVOKE ALL ON FUNCTION public.business_mail_picked_up(public."BusinessOrder")
  FROM PUBLIC, anon, authenticated, service_role;

-- Shared by the two aggregates below. The owner letter selects redemption
-- dates, while the customer cohorts select campaigns by their start date.
-- Nobody calling the API gets the underlying set of redemptions.
CREATE FUNCTION public.business_mail_kept_uses(
  p_business_user_id uuid, p_campaign_since timestamptz, p_from timestamptz, p_to timestamptz
)
RETURNS TABLE(redemption_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT r.id
  FROM public."OfferRedemption" r
  JOIN public."AdCampaign" c ON c.id = r.campaign_id AND c.business_user_id = p_business_user_id
  WHERE r.merchant_id = p_business_user_id AND r.status = 'redeemed' AND r.redeemed_at IS NOT NULL
    AND (p_campaign_since IS NULL OR c.starts_at >= p_campaign_since)
    AND (p_from IS NULL OR r.redeemed_at >= p_from)
    AND (p_to IS NULL OR r.redeemed_at < p_to)
    -- Acceptance burns a coupon. Only pickup establishes the purchase.
    -- Other attempts with the same coupon do not decide this sale.
    AND NOT EXISTS (
      SELECT 1 FROM public."BusinessOrder" o
      WHERE r.verified_by_user_id IS NULL AND r.booking_id IS NULL
        AND o.business_user_id = r.merchant_id AND o.payment_id = r.payment_id
        AND NOT public.business_mail_picked_up(o)
    )
    AND NOT EXISTS (
      -- Match campaignMoney's salesBack. Counter scans and disputes still
      -- count as uses. A returned deposit alone is not the entire booking.
      SELECT 1 FROM public."Payment" p
      WHERE p.id = r.payment_id AND r.verified_by_user_id IS NULL
        AND p.payment_status = 'refunded_full' AND p.dispute_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public."Booking" b
          WHERE b.id = r.booking_id AND b.status IN ('pending', 'confirmed', 'completed')
            AND coalesce(b.policy_snapshot->>'total_cents', b.policy_snapshot->>'price_cents', '0')::numeric > p.amount_total
        )
        -- Returning the card charge can leave a gift-card share with the shop.
        AND NOT EXISTS (
          SELECT 1 FROM public."BusinessOrder" o
          WHERE o.coupon_redemption_id = r.id AND o.payment_id = r.payment_id
            AND o.business_user_id = r.merchant_id AND public.business_mail_picked_up(o)
            AND o.gift_card_applied_cents > 0
            AND o.gift_card_applied_cents > coalesce((
              SELECT sum(g.amount_cents) FROM public."BusinessGiftCardLedger" g
              WHERE g.order_id = o.id AND g.gift_card_id = o.gift_card_id AND g.entry_kind = 'refund_credit'
            ), 0)
        )
    );
$$;

REVOKE ALL ON FUNCTION public.business_mail_kept_uses(uuid, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.business_mail_coupon_count(p_business_user_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS bigint
LANGUAGE sql STABLE STRICT SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT count(*) FROM public.business_mail_kept_uses(p_business_user_id, NULL, p_from, p_to);
$$;

REVOKE ALL ON FUNCTION public.business_mail_coupon_count(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_mail_coupon_count(uuid, timestamptz, timestamptz) TO service_role;

-- Keep the existing cohort sizes, attribution, maturation and return windows.
-- Filter before choosing a first use, so an earlier refund cannot anchor a cohort.
CREATE OR REPLACE FUNCTION public.business_mail_people(p_business_user_id uuid, p_since timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH orders AS (
    SELECT DISTINCT ON (coupon_redemption_id, payment_id) coupon_redemption_id, payment_id, id, customer_user_id
    FROM public."BusinessOrder" WHERE business_user_id = p_business_user_id AND coupon_redemption_id IS NOT NULL
    ORDER BY coupon_redemption_id, payment_id, created_at DESC, id
  ),
  uses AS (
    SELECT r.id, coalesce(p.payer_id, o.customer_user_id, r.user_id) AS user_id, r.redeemed_at AS at, r.payment_id, r.booking_id, o.id AS order_id,
      r.verified_by_user_id IS NOT NULL AS in_store
    FROM public.business_mail_kept_uses(p_business_user_id, p_since, NULL, NULL) kept
    JOIN public."OfferRedemption" r ON r.id = kept.redemption_id
    LEFT JOIN public."Payment" p ON p.id = r.payment_id
    LEFT JOIN orders o ON o.coupon_redemption_id = r.id AND o.payment_id IS NOT DISTINCT FROM r.payment_id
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
      -- The same pickup rule applies to purchases before and after first use.
      AND NOT EXISTS (
        SELECT 1 FROM public."BusinessOrder" o
        WHERE o.payment_id = p.id AND o.business_user_id = p_business_user_id
          AND NOT public.business_mail_picked_up(o)
      )
    UNION ALL
    SELECT o.customer_user_id, coalesce(o.completed_at, o.closed_at, o.created_at), o.total_cents::bigint,
      o.discount_cents > 0 OR coalesce(o.loyalty_reward_applied, false), NULL, o.id, NULL
    FROM public."BusinessOrder" o JOIN people q ON q.user_id = o.customer_user_id
    WHERE o.business_user_id = p_business_user_id AND o.payment_id IS NULL AND public.business_mail_picked_up(o)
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
