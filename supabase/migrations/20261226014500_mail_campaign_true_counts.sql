-- Backwards compatible: yes. Additive only: new columns with defaults (or null) and one new read-only function that only
-- the server (service_role) may execute. No table, row or existing function changes. A backend from before it goes on
-- counting as it did.
--
-- What a mail campaign's numbers got wrong (docs/product/insights-2026-12-25, "Repairs first"):
--   * "Delivered" shrank when a home turned offers off, or stopped the business, after its piece had arrived. A piece is
--     delivered once its morning has come, unless it was taken back before that. Each home's morning is in its own time
--     zone, so this is asked of each row.
--   * A piece taken off the shelf, a business stopped from a piece, a household turning offers off and mail taken back
--     when a campaign ended were added up as one "opt-out".
--   * A booking's coupon counted the whole price as sales when only a deposit had been paid, and a sale refunded in part
--     (or in full after its coupon had ended) still counted whole.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The business was stopped from this very piece ("Stop offers from ..."), not from the household's settings.
ALTER TABLE public."CampaignDelivery"
  ADD COLUMN IF NOT EXISTS stopped_business_at timestamptz;

ALTER TABLE public."AdCampaign"
  ADD COLUMN IF NOT EXISTS dismissed_count      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS missing_amount_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS booked_open_cents    bigint  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_sales_cents bigint  NOT NULL DEFAULT 0;

COMMENT ON COLUMN public."AdCampaign".opt_out_count IS
  'Homes that stopped the business from this campaign''s piece (CampaignDelivery.stopped_business_at).';
COMMENT ON COLUMN public."AdCampaign".dismissed_count IS
  'Pieces taken off the shelf unused, without stopping the business.';
COMMENT ON COLUMN public."AdCampaign".attributed_sales_cents IS
  'What the coupons'' sales brought in so far: after the discount and refunds, without tax or tips.';
COMMENT ON COLUMN public."AdCampaign".missing_amount_count IS
  'Coupons used in store with no amount typed in: their sales are not in attributed_sales_cents.';
COMMENT ON COLUMN public."AdCampaign".booked_open_cents IS
  'What is booked with a coupon and not collected yet (the rest after a deposit), for bookings still on.';
COMMENT ON COLUMN public."AdCampaign".refunded_sales_cents IS
  'What was refunded of the coupons'' sales; already out of attributed_sales_cents.';

/*
 * One campaign, counted: aggregates only, never a home, a person or a time. The server withholds what is too small.
 *   sales_cents     a store sale as typed; an online sale less the share of its payment that was refunded; a booking's
 *                   payments (what it was booked with, then the bill for the rest), without tax and tip, less refunds
 *   booked_open     a booking's price less what its payments charged, while the booking is on
 */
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
      count(*) FILTER (WHERE d.stopped_business_at IS NOT NULL) AS stopped
    FROM public."CampaignDelivery" d
    WHERE d.campaign_id = p_campaign_id
  ),
  used AS (
    SELECT r.id, r.verified_by_user_id IS NOT NULL AS in_store, r.order_total_cents::bigint AS total, r.payment_id,
      b.id AS booking_id, b.status::text AS booking_status, i.payment_id AS rest_payment_id
    FROM public."OfferRedemption" r
    LEFT JOIN public."Booking" b ON b.id = r.booking_id
    LEFT JOIN public."BusinessInvoice" i ON i.id = b.balance_invoice_id
    WHERE r.campaign_id = p_campaign_id AND r.status = 'redeemed'
  ),
  paid AS (
    SELECT u.id, u.booking_id,
      greatest(p.amount_total - coalesce(p.tip_cents, 0)
        - CASE WHEN p.metadata->>'tax_cents' ~ '^[0-9]{1,9}$' THEN (p.metadata->>'tax_cents')::integer ELSE 0 END, 0)::bigint AS net,
      CASE WHEN p.payment_status::text = 'refunded_full' THEN 1
        WHEN p.amount_total > 0 THEN least(coalesce(p.refunded_amount, 0)::numeric / p.amount_total, 1) ELSE 0 END AS back
    FROM used u
    JOIN public."Payment" p ON p.id = u.payment_id OR (u.booking_id IS NOT NULL AND p.id = u.rest_payment_id)
    WHERE p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred',
      'refunded_partial', 'refunded_full', 'refund_pending', 'disputed')
  ),
  sales AS (
    SELECT u.id, u.in_store, u.total,
      CASE WHEN u.booking_id IS NOT NULL THEN coalesce(x.net, 0) ELSE coalesce(u.total, 0) END AS took,
      CASE WHEN u.booking_id IS NOT NULL THEN coalesce(x.net_back, 0) ELSE round(coalesce(u.total, 0) * coalesce(x.back, 0))::bigint END AS gave_back,
      CASE WHEN u.booking_status IN ('pending', 'confirmed', 'completed')
        THEN greatest(coalesce(u.total, 0) - coalesce(x.net, 0), 0) ELSE 0 END AS still_open
    FROM used u
    LEFT JOIN LATERAL (
      SELECT sum(q.net)::bigint AS net, sum(round(q.net * q.back))::bigint AS net_back, max(q.back) AS back
      FROM paid q WHERE q.id = u.id
    ) x ON true
  )
  SELECT jsonb_build_object(
    'delivered', p.delivered, 'opened', p.opened, 'verified_read', p.verified_read, 'clipped', p.clipped,
    'dismissed', p.dismissed, 'stopped', p.stopped,
    'redeemed_online', s.online, 'redeemed_in_store', s.in_store, 'missing_amounts', s.missing,
    'sales_cents', s.took - s.gave_back, 'refunded_cents', s.gave_back, 'booked_open_cents', s.still_open)
  FROM pieces p
  CROSS JOIN (
    SELECT count(*) FILTER (WHERE NOT in_store) AS online, count(*) FILTER (WHERE in_store) AS in_store,
      count(*) FILTER (WHERE in_store AND total IS NULL) AS missing,
      coalesce(sum(took), 0)::bigint AS took, coalesce(sum(gave_back), 0)::bigint AS gave_back,
      coalesce(sum(still_open), 0)::bigint AS still_open
    FROM sales
  ) s;
$$;

REVOKE ALL ON FUNCTION public.mail_campaign_counts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_campaign_counts(uuid) TO service_role;

-- Every campaign is counted again once, the right way, by the server's own job.
UPDATE public."AdCampaign" SET metrics_dirty = true
WHERE metrics_dirty = false AND dispatch_completed_at IS NOT NULL AND (funded_at IS NOT NULL OR audience_mode = 'own_customers');

COMMIT;
