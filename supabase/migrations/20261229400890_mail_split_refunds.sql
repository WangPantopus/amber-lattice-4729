-- Apply card refunds to goods first on orders, including split tenders.
-- Backwards compatible: yes. Same service-only aggregate and JSON fields.
-- Keep the redeemed count gross. The campaign rollup subtracts whole returns.
-- No stored purchases, campaign snapshots or payments are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.mail_campaign_counts(p_campaign_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH pieces AS (
    SELECT
      count(*) FILTER (WHERE d.deliver_at <= now() AND (d.status <> 'suppressed' OR d.dismissed_at >= d.deliver_at)) AS delivered,
      count(*) FILTER (WHERE d.opened_at IS NOT NULL) AS opened,
      count(*) FILTER (WHERE d.verified_read_at IS NOT NULL) AS verified_read,
      count(*) FILTER (WHERE d.clipped_at IS NOT NULL) AS clipped,
      count(*) FILTER (WHERE d.status = 'dismissed' AND d.stopped_business_at IS NULL) AS dismissed,
      count(*) FILTER (WHERE d.stopped_business_at IS NOT NULL) AS stopped,
      count(*) FILTER (WHERE d.seen_at IS NOT NULL OR d.opened_at IS NOT NULL) AS shown,
      count(*) FILTER (WHERE d.seen_at IS NOT NULL) AS seen_on_shelf,
      count(*) FILTER (WHERE d.opened_at < d.deliver_at + interval '1 day') AS first_day,
      count(*) FILTER (WHERE d.opened_at >= d.deliver_at + interval '1 day' AND d.opened_at < d.deliver_at + interval '3 days') AS days_2_3,
      count(*) FILTER (WHERE d.opened_at >= d.deliver_at + interval '3 days') AS day_4_on,
      count(*) FILTER (WHERE d.tapped_profile_at IS NOT NULL) AS tapped_profile,
      count(*) FILTER (WHERE d.tapped_directions_at IS NOT NULL) AS tapped_directions,
      count(*) FILTER (WHERE d.tapped_website_at IS NOT NULL) AS tapped_website,
      count(*) FILTER (WHERE d.tapped_order_at IS NOT NULL) AS tapped_order,
      count(*) FILTER (WHERE d.tapped_profile_at IS NOT NULL OR d.tapped_directions_at IS NOT NULL) AS either_tap,
      count(*) FILTER (WHERE d.qr_shown_at IS NOT NULL) AS qr_shown,
      count(*) FILTER (WHERE d.checkout_started_at IS NOT NULL) AS checkout_started,
      count(*) FILTER (WHERE d.shared_at IS NOT NULL) AS shared
    FROM public."CampaignDelivery" d
    WHERE d.campaign_id = p_campaign_id
  ),
  reading AS (
    SELECT round(avg(x.ms) / 1000.0)::integer AS seconds FROM (
      SELECT least(max(s.active_time_ms), 600000) AS ms
      FROM public."MailReadSession" s
      JOIN public."CampaignDelivery" d ON d.id = s.campaign_delivery_id
      WHERE d.campaign_id = p_campaign_id AND d.verified_read_at IS NOT NULL
      GROUP BY d.id
    ) x WHERE x.ms > 0
  ),
  used AS (
    SELECT r.id, r.merchant_id, r.verified_by_user_id IS NOT NULL AS in_store, r.order_total_cents::bigint AS total, r.payment_id,
      r.discount_applied_cents::bigint AS discount,
      b.id AS booking_id, b.status::text AS booking_status, i.payment_id AS rest_payment_id
    FROM public."OfferRedemption" r
    LEFT JOIN public."Booking" b ON b.id = r.booking_id
    LEFT JOIN public."BusinessInvoice" i ON i.id = b.balance_invoice_id
    WHERE r.campaign_id = p_campaign_id AND r.status = 'redeemed'
  ),
  paid AS (
    SELECT u.id, u.booking_id,
      CASE WHEN p.payment_status::text = 'refunded_full' THEN p.amount_total
        ELSE greatest(coalesce(p.refunded_amount, 0), 0) END AS returned_cents,
      greatest(p.amount_total - coalesce(p.tip_cents, 0)
        - CASE WHEN p.metadata->>'tax_cents' ~ '^[0-9]{1,9}$' THEN (p.metadata->>'tax_cents')::integer ELSE 0 END, 0)::bigint AS net,
      CASE WHEN p.payment_status::text = 'refunded_full' THEN 1
        WHEN p.amount_total > 0 THEN least(coalesce(p.refunded_amount, 0)::numeric / p.amount_total, 1) ELSE 0 END AS back
    FROM used u
    JOIN public."Payment" p ON p.id = u.payment_id OR (u.booking_id IS NOT NULL AND p.id = u.rest_payment_id)
    WHERE p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
      'refunded_partial', 'refunded_full', 'refund_pending', 'disputed')
  ),
  -- A coupon needs a card charge. Use the order that owns that charge, never a
  -- different attempt with the same coupon. Keep at most one row per redemption.
  matched_orders AS (
    SELECT DISTINCT ON (u.id) u.id, o.id AS order_id, o.gift_card_id,
      least(coalesce(o.gift_card_applied_cents, 0), u.total) AS gift_goods,
      greatest(u.total - coalesce(o.gift_card_applied_cents, 0), 0) AS card_goods
    FROM used u
    JOIN public."BusinessOrder" o ON o.coupon_redemption_id = u.id
      AND o.payment_id = u.payment_id AND o.business_user_id = u.merchant_id
    WHERE NOT u.in_store AND u.booking_id IS NULL AND u.total > 0
      AND o.status IN ('placed', 'accepted', 'preparing', 'ready', 'completed', 'no_show')
    ORDER BY u.id, o.created_at DESC, o.id
  ),
  sales AS (
    SELECT u.id, u.in_store, u.total, u.discount, u.booking_id IS NOT NULL AS booked,
      CASE WHEN u.booking_id IS NOT NULL THEN coalesce(x.net, 0) ELSE coalesce(u.total, 0) END AS took,
      CASE WHEN u.booking_id IS NOT NULL THEN coalesce(x.net_back, 0)
        -- Like orderTender.goodsOf, take a card refund off the goods before
        -- tax and tip. Gift credit reduces only the gift-funded share.
        WHEN o.id IS NOT NULL THEN least(o.card_goods, coalesce(x.returned_cents, 0))
          + CASE WHEN o.gift_goods > 0 THEN least(o.gift_goods, coalesce((
            SELECT sum(g.amount_cents) FROM public."BusinessGiftCardLedger" g
            WHERE g.order_id = o.order_id AND g.gift_card_id = o.gift_card_id
              AND g.entry_kind = 'refund_credit'
          ), 0)) ELSE 0 END
        ELSE round(coalesce(u.total, 0) * coalesce(x.back, 0))::bigint END AS gave_back,
      CASE WHEN u.booking_status IN ('pending', 'confirmed', 'completed')
        THEN greatest(coalesce(u.total, 0) - coalesce(x.net, 0), 0) ELSE 0 END AS still_open,
      CASE WHEN u.booking_status IN ('pending', 'confirmed', 'completed')
        THEN greatest(coalesce(u.total, 0), coalesce(x.net, 0)) ELSE coalesce(CASE WHEN u.booking_id IS NOT NULL THEN x.net END, 0) END AS booked_total
    FROM used u
    LEFT JOIN matched_orders o ON o.id = u.id
    LEFT JOIN LATERAL (
      SELECT sum(q.net)::bigint AS net, sum(round(q.net * q.back))::bigint AS net_back, max(q.back) AS back,
        max(q.returned_cents) AS returned_cents
      FROM paid q WHERE q.id = u.id
    ) x ON true
  )
  SELECT jsonb_build_object(
    'delivered', p.delivered, 'opened', p.opened, 'verified_read', p.verified_read, 'clipped', p.clipped,
    'dismissed', p.dismissed, 'stopped', p.stopped,
    'redeemed_online', s.online, 'redeemed_in_store', s.in_store, 'missing_amounts', s.missing,
    'sales_cents', s.took - s.gave_back, 'refunded_cents', s.gave_back, 'booked_open_cents', s.still_open,
    'shown', p.shown, 'seen_on_shelf', p.seen_on_shelf,
    'first_day', p.first_day, 'days_2_3', p.days_2_3, 'day_4_on', p.day_4_on,
    'tapped_profile', p.tapped_profile, 'tapped_directions', p.tapped_directions, 'tapped_website', p.tapped_website,
    'tapped_order', p.tapped_order, 'either_tap', p.either_tap,
    'qr_shown', p.qr_shown, 'checkout_started', p.checkout_started, 'shared', p.shared,
    'reading_seconds', coalesce(g.seconds, 0),
    'bookings', s.bookings, 'booked_cents', s.booked_total, 'collected_cents', s.took,
    'discount_cents', s.discount, 'discounts_unknown', s.discounts_unknown)
  FROM pieces p
  CROSS JOIN reading g
  CROSS JOIN (
    SELECT count(*) FILTER (WHERE NOT in_store) AS online, count(*) FILTER (WHERE in_store) AS in_store,
      count(*) FILTER (WHERE in_store AND total IS NULL) AS missing,
      count(*) FILTER (WHERE booked) AS bookings,
      count(*) FILTER (WHERE discount IS NULL) AS discounts_unknown,
      coalesce(sum(took), 0)::bigint AS took, coalesce(sum(gave_back), 0)::bigint AS gave_back,
      coalesce(sum(still_open), 0)::bigint AS still_open, coalesce(sum(booked_total), 0)::bigint AS booked_total,
      coalesce(sum(discount), 0)::bigint AS discount
    FROM sales
  ) s;
$$;

REVOKE ALL ON FUNCTION public.mail_campaign_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_campaign_counts(uuid) TO service_role;

COMMIT;
