-- Where Pantopus collects the sales tax of a shop order or a Crew Day visit and sends it in, that tax is no income of the business.
--   1. payment_held_tax: the tax held of one payment now, and what went back of an order's goods. The same steps as
--      businessMoney/shared.taxHeld and heldOrderTax, from the amounts stored on the payment: right after any refund, also one after the payout.
--   2. business_insights_payments_summary (20261214020000) takes that tax out of `net_cents`, as the payment page and the statement do.
--   3. mail_campaign_counts (20261229400890) takes only the goods' part of such a refund off a coupon's sales, as orderTender.goodsOf does.
--   4. business_payment_close_without_share: an order whose card paid only tax leaves the shop nothing. It is closed, and no wallet is credited.
-- Every other payment counts as before. No table and no row changes.
-- Backwards compatible: yes. The two existing functions keep their arguments and every key of their answer, and the server that runs now calls neither new one.

CREATE OR REPLACE FUNCTION public.payment_held_tax(
  p_sold_type text, p_status text, p_total bigint, p_tip bigint, p_refunded bigint, p_meta jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  refunded bigint := greatest(coalesce(p_refunded, 0), 0);
  whole text := '^[0-9]{1,9}$';
  tax bigint; rate bigint; remaining bigint;
  tip bigint := coalesce(p_tip, 0);
  goods bigint; goods_tax bigint; brought bigint; brought_tax bigint; sent bigint; sale bigint;
  left_cents bigint; tax_left bigint; most bigint; back bigint; part bigint; goods_back bigint; of_sale bigint;
BEGIN
  IF p_meta->>'tax_collected_by' IS DISTINCT FROM 'pantopus' THEN RETURN jsonb_build_object('held_cents', 0, 'goods_back_cents', NULL); END IF;
  IF p_status = 'refunded_full' THEN RETURN jsonb_build_object('held_cents', 0, 'goods_back_cents', NULL); END IF;
  tax := CASE WHEN p_meta->>'tax_cents' ~ whole THEN (p_meta->>'tax_cents')::bigint ELSE 0 END;
  remaining := greatest(coalesce(p_total, 0) - refunded, 0);

  IF p_sold_type = 'catalog_order' THEN
    IF p_meta->>'taxed_goods_cents' ~ whole AND p_meta->>'goods_tax_cents' ~ whole AND p_meta->>'taxed_fulfillment_cents' ~ whole
      AND p_meta->>'fulfillment_tax_cents' ~ whole AND p_meta->>'tax_cents' ~ whole AND coalesce(p_meta->>'fulfillment_cents', '0') ~ whole THEN
      goods := (p_meta->>'taxed_goods_cents')::bigint;
      goods_tax := (p_meta->>'goods_tax_cents')::bigint;
      brought := (p_meta->>'taxed_fulfillment_cents')::bigint;
      brought_tax := (p_meta->>'fulfillment_tax_cents')::bigint;
      sent := coalesce(p_meta->>'fulfillment_cents', '0')::bigint;
      sale := p_total - tip - tax - sent;
    END IF;
    -- Amounts that don't fit together: all of the tax counts as held, never as the business's.
    IF goods IS NULL OR sale IS NULL OR tip < 0 OR sale < 0 OR sale > goods OR sent > brought OR tax > goods_tax + brought_tax OR refunded > p_total THEN
      RETURN jsonb_build_object('held_cents', least(tax, remaining), 'goods_back_cents', NULL);
    END IF;
    left_cents := refunded;
    tax_left := tax;
    -- The goods the card paid for, each cent with its part of the goods' tax.
    of_sale := CASE WHEN goods > 0 THEN round((sale * goods_tax)::numeric / goods)::bigint ELSE 0 END;
    most := sale + least(tax_left, of_sale);
    back := least(left_cents, most);
    part := CASE WHEN back = most THEN sale ELSE least(sale, round((back * goods)::numeric / (goods + goods_tax))::bigint) END;
    left_cents := left_cents - back;
    tax_left := tax_left - (back - part);
    goods_back := part;
    -- The tax of goods a gift card paid for.
    part := least(left_cents, tax_left, greatest(goods_tax - of_sale, 0));
    left_cents := left_cents - part;
    tax_left := tax_left - part;
    -- What bringing or sending cost, with its own tax.
    most := sent + least(tax_left, CASE WHEN brought > 0 THEN round((sent * brought_tax)::numeric / brought)::bigint ELSE 0 END);
    back := least(left_cents, most);
    part := CASE WHEN back = most THEN sent ELSE least(sent, round((back * brought)::numeric / (brought + brought_tax))::bigint) END;
    left_cents := left_cents - back;
    tax_left := tax_left - (back - part);
    RETURN jsonb_build_object('held_cents', tax_left - least(left_cents, tax_left), 'goods_back_cents', goods_back);
  END IF;

  IF p_meta->>'crew_day_booking_id' IS NULL THEN RETURN jsonb_build_object('held_cents', 0, 'goods_back_cents', NULL); END IF;
  IF refunded = 0 OR NOT coalesce(p_meta->>'tax_rate_bp' ~ whole, false) THEN
    RETURN jsonb_build_object('held_cents', least(tax, remaining), 'goods_back_cents', NULL);
  END IF;
  rate := (p_meta->>'tax_rate_bp')::bigint;
  RETURN jsonb_build_object('held_cents', remaining - round((remaining * 10000)::numeric / (10000 + rate))::bigint, 'goods_back_cents', NULL);
END $$;

REVOKE ALL ON FUNCTION public.payment_held_tax(text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_held_tax(text, text, bigint, bigint, bigint, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.business_insights_payments_summary(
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
  ),
  lined AS (
    SELECT
      p.captured_at,
      COALESCE(p.amount_total, 0)::bigint AS amount_total,
      COALESCE(p.refunded_amount, 0)::bigint AS refunded,
      (p.payment_status = 'refunded_full') AS is_full,
      p.fee_basis,
      CASE WHEN p.payment_status = 'refunded_full' THEN 0::bigint
           ELSE COALESCE(p.amount_platform_fee, 0)::bigint END AS fee,
      CASE
        WHEN p.payment_status = 'refunded_full' THEN 0::bigint
        WHEN p.metadata ? 'business_card_fee_cents'
             AND NULLIF(p.metadata->>'business_card_fee_cents', '') IS NOT NULL
             AND (p.metadata->>'business_card_fee_cents') ~ '^-?[0-9]+$'
          THEN (p.metadata->>'business_card_fee_cents')::bigint
        WHEN p.metadata->>'card_fee_by' = 'business'
          THEN COALESCE(
            CASE WHEN NULLIF(p.metadata->>'card_fee_cents', '') IS NOT NULL AND (p.metadata->>'card_fee_cents') ~ '^-?[0-9]+$'
                 THEN (p.metadata->>'card_fee_cents')::bigint END,
            p.amount_processing_fee, 0)::bigint
        WHEN p.metadata->>'tip_card_fee_by' = 'business'
             AND COALESCE(p.tip_cents, 0) > 0 AND COALESCE(p.amount_total, 0) > 0
          THEN round((COALESCE(
            CASE WHEN NULLIF(p.metadata->>'card_fee_cents', '') IS NOT NULL AND (p.metadata->>'card_fee_cents') ~ '^-?[0-9]+$'
                 THEN (p.metadata->>'card_fee_cents')::bigint END,
            p.amount_processing_fee, 0)::numeric * p.tip_cents) / p.amount_total)::bigint
        ELSE 0::bigint
      END AS card,
      CASE
        WHEN p.payment_status = 'refunded_full' THEN 0::bigint
        WHEN p.sold_type IN ('plan_tip', 'invoice_tip', 'booking_tip') THEN COALESCE(p.amount_total, 0)::bigint
        ELSE COALESCE(p.tip_cents, 0)::bigint
      END AS tip,
      -- Sales tax that Pantopus collects on a shop order or a Crew Day visit and sends in: not the business's.
      CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus'
           THEN (public.payment_held_tax(p.sold_type, p.payment_status, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'held_cents')::bigint
           ELSE 0::bigint END AS held
    FROM paid p
  )
  SELECT json_build_object(
    'summary', json_build_object(
      'gross_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'refunded_cents', COALESCE(sum(refunded) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'fees_cents', COALESCE(sum(fee + card) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'net_cents', COALESCE(sum(CASE WHEN is_full THEN 0 ELSE amount_total - refunded - fee - card - held END) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'tips_cents', COALESCE(sum(tip) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'paid_transactions', count(*) FILTER (WHERE captured_at >= p_from AND captured_at < p_to),
      'pantopus_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis IS DISTINCT FROM 'own'), 0),
      'own_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis = 'own'), 0)
    ),
    'previous_paid_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_prev_from AND captured_at < p_prev_to), 0)
  ) FROM lined;
$$;

REVOKE ALL ON FUNCTION public.business_insights_payments_summary(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_insights_payments_summary(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz)
  TO service_role;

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
        -- Where Pantopus holds the tax, a part that went back took its own tax along: only the rest comes off the goods.
        WHEN p.metadata->>'tax_collected_by' = 'pantopus' AND p.sold_type = 'catalog_order' THEN coalesce(
          (public.payment_held_tax(p.sold_type, p.payment_status::text, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'goods_back_cents')::bigint,
          greatest(coalesce(p.refunded_amount, 0), 0))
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

-- A card order that leaves the shop nothing, because all that is left of its card payment is tax that Pantopus sends in. The same conditions as any
-- payout (business_payment_release_after_partial_refund); it ends as paid out, with no wallet line. Asked again it answers the same.
CREATE OR REPLACE FUNCTION public.business_payment_close_without_share(p_payment_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p public."Payment";
BEGIN
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF p.gig_id IS NOT NULL OR p.sold_type IS DISTINCT FROM 'catalog_order' OR p.metadata->>'type' IS DISTINCT FROM 'catalog_order' THEN
    RETURN jsonb_build_object('error', 'NOT_A_SHOP_ORDER'); END IF;
  IF p.payment_status = 'transferred' AND p.transfer_completed_at IS NOT NULL AND p.amount_to_payee = 0 THEN
    RETURN jsonb_build_object('payment', to_jsonb(p), 'changed', false); END IF;
  IF p.payment_status NOT IN ('captured_hold', 'refunded_partial') THEN RETURN jsonb_build_object('error', 'NOT_WAITING'); END IF;
  IF p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL THEN RETURN jsonb_build_object('error', 'ALREADY_TRANSFERRED'); END IF;
  IF p.dispute_id IS NOT NULL AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost') THEN RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
  IF EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = p.id AND status IN ('pending', 'requires_action'))
    OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
    RETURN jsonb_build_object('error', 'REFUND_IN_PROGRESS'); END IF;
  IF p.cooling_off_ends_at IS NULL OR p.cooling_off_ends_at > clock_timestamp()
    OR (p.payout_after IS NOT NULL AND p.payout_after > clock_timestamp()) THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
  IF coalesce(p.refunded_amount, 0) > 0 AND (p.metadata->>'repriced_refunded_amount') IS DISTINCT FROM p.refunded_amount::text THEN
    RETURN jsonb_build_object('error', 'NOT_REPRICED'); END IF;
  IF p.amount_to_payee IS DISTINCT FROM 0
    OR (public.payment_held_tax(p.sold_type, p.payment_status::text, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'held_cents')::bigint <= 0 THEN
    RETURN jsonb_build_object('error', 'HAS_A_SHARE'); END IF;
  UPDATE public."Payment" SET payment_status = 'transferred', transfer_status = NULL,
    transfer_completed_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE id = p.id RETURNING * INTO p;
  RETURN jsonb_build_object('payment', to_jsonb(p), 'changed', true);
END $$;

REVOKE ALL ON FUNCTION public.business_payment_close_without_share(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_payment_close_without_share(uuid) TO service_role;
