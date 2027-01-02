-- A business's Insights count what it earned. Where Pantopus collects the sales tax of a shop order or a Crew Day visit and sends it in, that tax is no income of the
-- business, so it comes out of `net_cents`, as on its payment page and its statement. Every other payment counts as before: this is the
-- function of 20261214020000 with one more amount, `held`. A part refund that hasn't been priced again yet counts the whole tax for that hour.
-- No table and no row changes.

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
      -- Sales tax that Pantopus collects on a shop order or a Crew Day visit and sends in (businessMoney/shared.taxHeld): not the business's.
      CASE
        WHEN p.payment_status = 'refunded_full' OR p.metadata->>'tax_collected_by' IS DISTINCT FROM 'pantopus'
             OR (p.sold_type IS DISTINCT FROM 'catalog_order' AND p.metadata->>'crew_day_booking_id' IS NULL) THEN 0::bigint
        WHEN p.refunded_amount > 0 AND p.metadata->>'repriced_refunded_amount' = p.refunded_amount::text
             AND (p.metadata->>'repriced_withheld_tax_cents') ~ '^[0-9]{1,9}$'
          THEN (p.metadata->>'repriced_withheld_tax_cents')::bigint
        WHEN (p.metadata->>'tax_cents') ~ '^[0-9]{1,9}$' THEN (p.metadata->>'tax_cents')::bigint
        ELSE 0::bigint
      END AS held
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
