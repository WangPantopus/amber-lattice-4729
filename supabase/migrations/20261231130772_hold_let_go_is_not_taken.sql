-- Backwards compatible: yes. Six functions of the server alone, each with one more condition; same arguments, answers, settings and grants. A server
-- from before this asks them in the same way, and no table, column or row changes.
--
-- A card hold that is being let go reads "refund pending" until Stripe says that it is gone, and it has no charge date. It was never charged, so nobody
-- paid, earned or sold anything with it. The server says so since isHoldGoingBack (stripe/paymentStateMachine.js); these functions still counted it as
-- money that was taken. A refund of a real charge has its charge date and counts as before.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What the payer spent: the Payments screen asks this first, and the assistant counts for itself.
CREATE OR REPLACE FUNCTION public.get_user_spending(p_user_id uuid, p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  WITH scoped AS (
    SELECT
      CASE WHEN metadata->'gig_fee'->>'state'='captured' AND jsonb_typeof(metadata->'gig_fee'->'fee_cents')='number'
        THEN (metadata->'gig_fee'->>'fee_cents')::bigint ELSE amount_total END AS amount_total,
      refunded_amount,
      payment_status
    FROM "Payment"
    WHERE payer_id = p_user_id
      AND (p_start_date IS NULL OR created_at >= p_start_date)
      AND (p_end_date IS NULL OR created_at <= p_end_date)
      AND payment_status IN (
        'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
        'refund_pending', 'refunded_partial', 'refunded_full', 'disputed',
        'succeeded', 'processing'
      )
      AND NOT (payment_status = 'refund_pending' AND captured_at IS NULL)
  ),
  spending AS (
    SELECT
      COUNT(*) AS total_payments,
      COALESCE(SUM(amount_total), 0) AS total_spent,
      COALESCE(SUM(GREATEST(0, amount_total - COALESCE(refunded_amount, 0))), 0) AS total_paid,
      COALESCE(SUM(COALESCE(refunded_amount, 0)), 0) AS total_refunded
    FROM scoped
  )
  SELECT jsonb_build_object(
    'totalPayments', total_payments,
    'totalSpent', total_spent,
    'totalPaid', total_paid,
    'totalRefunded', total_refunded,
    'currency', 'USD'
  ) INTO v_result
  FROM spending;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_user_spending(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_spending(uuid, timestamptz, timestamptz) TO service_role;

-- What the payee earned, the same way.
CREATE OR REPLACE FUNCTION public.get_user_earnings(p_user_id uuid, p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  WITH scoped AS (
    SELECT
      payment_status,
      GREATEST(0, public.payment_payee_keeps(payment_status::text, sold_type::text, amount_total, amount_to_payee, refunded_amount, tip_cents, fee_pct,
        amount_processing_fee, metadata, transfer_completed_at IS NOT NULL)) AS net_amount,
      COALESCE(is_escrowed, FALSE) AS is_escrowed,
      escrow_released_at
    FROM "Payment"
    WHERE payee_id = p_user_id
      AND (p_start_date IS NULL OR created_at >= p_start_date)
      AND (p_end_date IS NULL OR created_at <= p_end_date)
      AND payment_status IN (
        'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
        'refund_pending', 'refunded_partial', 'refunded_full', 'disputed',
        'succeeded', 'processing'
      )
      AND NOT (payment_status = 'refund_pending' AND captured_at IS NULL)
  ),
  earnings AS (
    SELECT
      COUNT(*) AS total_payments,
      COALESCE(SUM(net_amount), 0) AS total_earned,
      COALESCE(SUM(CASE WHEN payment_status IN ('transferred', 'succeeded') THEN net_amount ELSE 0 END), 0) AS total_paid,
      COALESCE(SUM(CASE WHEN is_escrowed = TRUE AND escrow_released_at IS NULL THEN net_amount ELSE 0 END), 0) AS total_escrowed,
      COALESCE(SUM(CASE WHEN ((is_escrowed = FALSE) OR escrow_released_at IS NOT NULL OR payment_status IN ('transferred', 'succeeded')) THEN net_amount ELSE 0 END), 0) AS total_available
    FROM scoped
  )
  SELECT jsonb_build_object(
    'totalPayments', total_payments,
    'totalEarned', total_earned,
    'totalPaid', total_paid,
    'totalEscrowed', total_escrowed,
    'totalAvailable', total_available,
    'currency', 'USD'
  ) INTO v_result
  FROM earnings;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_user_earnings(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_earnings(uuid, timestamptz, timestamptz) TO service_role;

-- An item whose hold is being let go: its card stands for nothing any more, as when the hold is gone. It read "taken".
CREATE OR REPLACE FUNCTION public.item_offer_money(o "ListingOffer")
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT coalesce((SELECT jsonb_build_object('state', s.state, 'held_at', s.held_at, 'ends_at', s.authorization_expires_at) FROM (
  SELECT CASE WHEN p.payment_status::text IN ('canceled', 'failed') OR (p.payment_status::text = 'refund_pending' AND p.captured_at IS NULL) THEN NULL
    WHEN p.payment_status::text = 'capture_pending' THEN 'taking'
    WHEN p.payment_status::text = 'authorized' THEN 'held'
    WHEN p.payment_status::text IN ('setup_pending', 'ready_to_authorize', 'authorize_pending', 'authorization_failed') THEN 'open'
    ELSE 'taken' END AS state, coalesce(p.held_at, CASE WHEN p.payment_status::text = 'authorized' THEN p.created_at END) AS held_at, p.authorization_expires_at
   FROM public."Payment" p WHERE p.payment_type = 'gig_payment' AND p.gig_id IS NULL AND p.payer_id = o.buyer_id
    AND p.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)) s
  WHERE s.state IS NOT NULL ORDER BY array_position(ARRAY['taken', 'taking', 'held', 'open'], s.state) LIMIT 1), '{"state": "none"}'::jsonb)
$function$;
REVOKE ALL ON FUNCTION public.item_offer_money(public."ListingOffer") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_offer_money(public."ListingOffer") TO service_role;

-- What one customer left at a business, which also counts payments without a charge date: recount_business_customer adds it up as visit_cents.
CREATE OR REPLACE FUNCTION public.business_sales(p_business_user_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(user_id uuid, sold_at timestamp with time zone, kind text, gross_cents bigint, kept_cents bigint, gift_cents bigint, visit text, sold_type text, order_id uuid, booking_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- The mail aggregate has the same pickup rule. Its helper is private to
  -- its owner, so keep this invoker's grants and apply the rule here once.
  -- A null proof on a completed order predates handover recording. A code
  -- or a staff handover still counts after the normal deadline. Allow the
  -- same minute of clock skew as orderViews.unconfirmed.
  WITH orders AS NOT MATERIALIZED (
    SELECT o.*,
           o.fulfillment_mode NOT IN ('pickup', 'curbside') OR (
             o.status = 'completed' AND (
               o.pickup_proof IS NULL OR o.pickup_proof = 'code'
               OR (o.pickup_proof = 'none' AND (
                 o.handed_over_by_user_id IS NOT NULL OR o.completed_at IS NULL
                 OR coalesce(o.completed_at < greatest(o.accepted_at, o.pickup_window_end_at) + interval '1439 minutes', false)
               ))
             )
           ) AS counts_as_visit
      FROM public."BusinessOrder" o
     WHERE o.business_user_id = p_business_user_id
  ), paid AS (
    -- What was taken: of a task that ended with a late-cancel or no-show fee, the fee and not the whole hold.
    SELECT p.*, f.took, COALESCE(p.captured_at, p.payment_succeeded_at, p.created_at) AS at
      FROM "Payment" p
      CROSS JOIN LATERAL (
        SELECT CASE WHEN p.metadata #>> '{gig_fee,state}' = 'captured' AND p.amount_to_payee IS NOT NULL AND p.amount_total > 0
                     AND jsonb_typeof(p.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND p.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (p.metadata #>> '{gig_fee,fee_cents}')::bigint ELSE p.amount_total END AS took
      ) f
     WHERE (p.payee_id = p_business_user_id
            OR ((p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id))
       AND p.payment_status IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial',
                                'refunded_full', 'refund_pending', 'disputed')
       AND NOT (p.payment_status = 'refund_pending' AND p.captured_at IS NULL)
       AND (p_user_id IS NULL OR p.payer_id = p_user_id)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at IS NULL AND p_user_id IS NOT NULL))
  )
  SELECT p.payer_id, p.at, 'payment',
         COALESCE(p.took, 0)::bigint,
         CASE WHEN p.payment_status = 'refunded_full' THEN 0 ELSE GREATEST(0, COALESCE(p.took, 0) - COALESCE(p.refunded_amount, 0)) END::bigint,
         0::bigint,
         CASE
           WHEN p.sold_type IN ('tip', 'plan_tip', 'invoice_tip', 'booking_tip') OR p.payment_type = 'tip' THEN NULL
           WHEN p.payment_status NOT IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial')
             OR COALESCE(p.took, 0) - COALESCE(p.refunded_amount, 0) <= 0 THEN NULL
           -- A card capture is still a receipt. Only the matching order
           -- can establish a visit, even for a repeated payment attempt.
           WHEN p.sold_type = 'catalog_order' AND purchase.counts_as_visit IS NOT TRUE THEN NULL
           -- Paid at the counter or by a link that was opened from an order: that order is the visit, once it was picked up.
           WHEN bill.business_order_id IS NOT NULL THEN CASE WHEN collected.counts_as_visit AND collected.status = 'completed' THEN 'order:' || collected.id END
           WHEN bill.quote_id IS NOT NULL THEN 'quote:' || bill.quote_id
           WHEN COALESCE(p.booking_id, booked.id) IS NOT NULL THEN 'booking:' || COALESCE(p.booking_id, booked.id)
           ELSE 'payment:' || p.id
         END,
         p.sold_type,
         CASE WHEN p.sold_type = 'catalog_order' THEN p.sold_id ELSE bill.business_order_id END,
         COALESCE(p.booking_id, booked.id)
    FROM paid p
    LEFT JOIN orders purchase ON p.sold_type = 'catalog_order' AND purchase.id = p.sold_id AND purchase.payment_id = p.id
      AND purchase.customer_user_id IS NOT DISTINCT FROM p.payer_id
    LEFT JOIN "BusinessInvoice" bill ON p.sold_type IN ('invoice', 'pay_link') AND bill.id = p.sold_id
    LEFT JOIN orders collected ON collected.id = bill.business_order_id
    LEFT JOIN LATERAL (
      SELECT b.id FROM "Booking" b
       WHERE bill.id IS NOT NULL AND bill.quote_id IS NULL AND b.owner_type = 'business' AND b.owner_id = p_business_user_id
         AND b.balance_invoice_id = bill.id LIMIT 1
    ) booked ON true
  UNION ALL
  SELECT o.customer_user_id, o.completed_at, 'pickup', o.total_cents::bigint, o.total_cents::bigint, 0::bigint,
         'order:' || o.id, 'catalog_order', o.id, NULL::uuid
    FROM orders o
   WHERE o.counts_as_visit AND o.payment_mode = 'pay_at_pickup' AND o.status = 'completed'
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.completed_at >= p_from AND o.completed_at < p_to
     -- Not one that was paid in the app: its payment is above. Given back in full, only money the shop took after that counts here.
     AND NOT EXISTS (SELECT 1 FROM public.order_app_payments(ARRAY[o.id]) a WHERE a.state = 'paid' OR (a.state = 'going_back' AND a.paid_at IS NOT NULL) OR (a.state = 'back' AND a.back_at >= coalesce(o.counter_paid_at, o.completed_at)))
  UNION ALL
  -- Preserve the gift redemption at acceptance, independently of pickup.
  SELECT o.customer_user_id, o.accepted_at, 'covered', 0::bigint, 0::bigint, o.gift_card_applied_cents::bigint,
         CASE WHEN o.counts_as_visit THEN 'order:' || o.id END, 'catalog_order', o.id, NULL::uuid
    FROM orders o
   WHERE o.payment_mode = 'prepaid' AND o.payment_id IS NULL
     AND o.status IN ('accepted', 'preparing', 'ready', 'completed') AND o.gift_card_applied_cents >= o.total_cents
     AND (p_user_id IS NULL OR o.customer_user_id = p_user_id)
     AND o.accepted_at >= p_from AND o.accepted_at < p_to;
$function$;
REVOKE ALL ON FUNCTION public.business_sales(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_sales(uuid, timestamptz, timestamptz, uuid) TO service_role;

-- What a coupon of a mailing brought in. A coupon is used up only by a charge, but the final bill of the booking it was used for can be a hold.
CREATE OR REPLACE FUNCTION public.mail_campaign_counts(p_campaign_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
      AND NOT (p.payment_status = 'refund_pending' AND p.captured_at IS NULL)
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
$function$;
REVOKE ALL ON FUNCTION public.mail_campaign_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_campaign_counts(uuid) TO service_role;

-- Receipts: a booking or a package whose hold is being let go has none.
CREATE OR REPLACE FUNCTION public.customer_transactions_page(p_user_id uuid, p_email text DEFAULT NULL::text, p_filter text DEFAULT 'all'::text, p_kinds text[] DEFAULT NULL::text[], p_after_key timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_kind text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
        CASE WHEN b.payment_status IN (SELECT s FROM captured) AND NOT (b.payment_status = 'refund_pending' AND b.paid_at IS NULL) THEN coalesce(b.paid_at, b.created_at) END, b.created_at, NULL, NULL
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
        CASE WHEN p.payment_status IN (SELECT s FROM captured) AND NOT (p.payment_status = 'refund_pending' AND p.captured_at IS NULL) THEN coalesce(p.captured_at, c.purchased_at) END, c.purchased_at, NULL, NULL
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
$function$;
REVOKE ALL ON FUNCTION public.customer_transactions_page(uuid, text, text, text[], timestamptz, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.customer_transactions_page(uuid, text, text, text[], timestamptz, text, uuid, integer) TO service_role;

COMMIT;
