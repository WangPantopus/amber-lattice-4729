-- Backwards compatible: yes. Two functions replaced, with the same signature, answer, owner and grants; no table or column changes.
--
-- Insights revenue (services/businessInsights/revenue.js) counted the whole hold of a task that ended with a late-cancel or no-show
-- fee, and the monthly statement only the fee that was taken. Both functions now read such a payment as the statement does
-- (services/businessStatement.js asCaptured): metadata.gig_fee, state 'captured', is what the customer paid; the business's share of
-- it is rounded down as its wallet is paid (stripe/gigPaymentProof.js feeWorkerShare), less the same part of a refund; Pantopus's
-- fee is what is left. Every other payment is read as before, to the cent.
-- The summary starts from 20261231130567, which keeps the sales tax Pantopus collects out of net_cents: that part is unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_insights_payments_summary(p_business_user_id uuid, p_statuses text[], p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone, p_prev_to timestamp with time zone)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH asked AS (
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE p.payee_id = p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
    UNION ALL
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE (p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
  ),
  paid AS (
    SELECT h.captured_at, COALESCE(f.taken, h.amount_total) AS amount_total, h.refunded_amount,
           CASE WHEN f.taken IS NULL THEN h.amount_platform_fee
                ELSE (f.taken - COALESCE(h.refunded_amount, 0)) - (div(f.taken::numeric * h.amount_to_payee, h.amount_total)
                  - div(COALESCE(h.refunded_amount, 0)::numeric * h.amount_to_payee, h.amount_total))::bigint
           END AS amount_platform_fee,
           h.amount_processing_fee, h.tip_cents, h.payment_status, h.sold_type, h.fee_basis, h.metadata
      FROM asked h
      CROSS JOIN LATERAL (
        SELECT CASE WHEN h.metadata #>> '{gig_fee,state}' = 'captured' AND h.amount_to_payee IS NOT NULL AND h.amount_total > 0
                     AND jsonb_typeof(h.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND h.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (h.metadata #>> '{gig_fee,fee_cents}')::bigint END AS taken
      ) f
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
$function$;

CREATE OR REPLACE FUNCTION public.business_insights_payments(p_business_user_id uuid, p_statuses text[], p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone, p_prev_to timestamp with time zone)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH held AS (
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE p.payee_id = p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
    UNION ALL
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata
      FROM "Payment" p
     WHERE (p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
  ),
  paid AS (
    SELECT h.captured_at, COALESCE(f.taken, h.amount_total) AS amount_total, h.refunded_amount,
           CASE WHEN f.taken IS NULL THEN h.amount_platform_fee
                ELSE (f.taken - COALESCE(h.refunded_amount, 0)) - (div(f.taken::numeric * h.amount_to_payee, h.amount_total)
                  - div(COALESCE(h.refunded_amount, 0)::numeric * h.amount_to_payee, h.amount_total))::bigint
           END AS amount_platform_fee,
           h.amount_processing_fee, h.tip_cents, h.payment_status, h.sold_type, h.fee_basis, h.metadata
      FROM held h
      CROSS JOIN LATERAL (
        SELECT CASE WHEN h.metadata #>> '{gig_fee,state}' = 'captured' AND h.amount_to_payee IS NOT NULL AND h.amount_total > 0
                     AND jsonb_typeof(h.metadata #> '{gig_fee,fee_cents}') = 'number'
                     AND h.metadata #>> '{gig_fee,fee_cents}' ~ '^[1-9][0-9]{0,14}$'
                    THEN (h.metadata #>> '{gig_fee,fee_cents}')::bigint END AS taken
      ) f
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
$function$;

COMMIT;
