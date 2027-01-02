-- What the payee of a payment keeps after a refund, one rule for everything that says it: what the wallet was given less what it takes back
-- (settle_payment_refund_wallet, 20261231130737), to the cent. Earnings took the whole refund off the payee's share, and Insights the whole first fee off
-- a smaller sale: $100.00 with a share of $90.00 and $40.00 refunded after the payout read $50.00 in both, and the wallet had $54.00.
--   1. payment_refunded_at_share and payment_payee_keeps: the rule, as services/walletSettlementService.js keptBy has it. A captured late or no-show fee, a
--      Crew Day visit with its own tax terms and a shop order whose tax Pantopus holds keep their own.
--   2. get_user_earnings (20260923000100) counts that; business_insights_payments_summary (20261231130737, with its step `seen`) takes its fees so that the net is that.
--   3. A share worked out anew for what a bank had taken, and that came back since (a dispute won late), is priced for what has gone back
--      now by share_after_late_win (20261231130737), by which the wallet's debt to the payee is worked out.
-- A share that is worked out anew before its payout is read as before, but for a Crew Day visit with its own tax terms, whose new share is known at once. business_insights_payments, which the server asks only where the summary is missing, stays.
-- Backwards compatible: yes. Two functions replaced with the same signature, answer, owner and grants, three new ones for the server alone; no table, column or row
-- changes, and no money moves.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- business_insights_payments_summary is replaced below by its newest body with this rule added. On an older one that body would be lost.
DO $guard$
BEGIN
  IF position('came_back' IN pg_get_functiondef('public.business_insights_payments_summary(uuid,text[],timestamptz,timestamptz,timestamptz,timestamptz)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'This file comes after 20261231130737 (bank dispute note): business_insights_payments_summary isn''t that one yet';
  END IF;
END $guard$;

-- A share that was worked out again for what a bank had taken, and that came back since (as `seen` in business_insights_payments_summary, and shared.feesNow).
CREATE OR REPLACE FUNCTION public.payment_share_came_back(p_refunded bigint, p_meta jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_meta->>'repriced_refunded_amount' ~ '^[0-9]{1,9}$' AND p_meta->>'original_platform_fee_cents' ~ '^[0-9]{1,9}$'
    THEN coalesce(p_refunded, 0) < (p_meta->>'repriced_refunded_amount')::bigint ELSE false END;
$$;
REVOKE ALL ON FUNCTION public.payment_share_came_back(bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_share_came_back(bigint, jsonb) TO service_role;

-- How much had gone back when the stored share was last worked out: the share leaves that out. Nothing where the first share counts again.
CREATE OR REPLACE FUNCTION public.payment_refunded_at_share(p_refunded bigint, p_meta jsonb)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN public.payment_share_came_back(p_refunded, p_meta) THEN 0
    WHEN jsonb_typeof(p_meta->'repriced_refunded_amount') = 'number' AND p_meta->>'repriced_refunded_amount' ~ '^[0-9]{1,9}$'
    THEN least((p_meta->>'repriced_refunded_amount')::bigint, coalesce(p_refunded, 0)) ELSE 0 END;
$$;
REVOKE ALL ON FUNCTION public.payment_refunded_at_share(bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_refunded_at_share(bigint, jsonb) TO service_role;

-- payment_payee_keeps below asks it with the rights of who asks. It reads no table.
GRANT EXECUTE ON FUNCTION public.share_after_late_win(public."Payment", bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.payment_payee_keeps(
  p_status text, p_sold_type text, p_total bigint, p_share bigint, p_refunded bigint, p_tip bigint, p_fee_pct numeric, p_processing bigint, p_meta jsonb, p_paid_out boolean)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  whole text := '^[0-9]{1,8}$';
  total bigint := coalesce(p_total, 0); share bigint := coalesce(p_share, 0); back bigint := coalesce(p_refunded, 0);
  before bigint := public.payment_refunded_at_share(p_refunded, p_meta);
  rate bigint; balance bigint; sale bigint; fee bigint; card bigint; net bigint;
BEGIN
  IF p_status IN ('refunded_full', 'refunded') THEN RETURN 0; END IF;
  IF public.payment_share_came_back(p_refunded, p_meta) AND p_meta->>'original_to_payee_cents' ~ whole THEN share := (p_meta->>'original_to_payee_cents')::bigint; END IF;
  IF p_meta #>> '{gig_fee,state}' = 'captured' AND jsonb_typeof(p_meta #> '{gig_fee,fee_cents}') = 'number' AND total > 0 THEN
    RETURN greatest(0, floor((p_meta #>> '{gig_fee,fee_cents}')::numeric * share / total) - floor(back::numeric * share / total))::bigint;
  END IF;
  IF back <= before THEN RETURN share; END IF;
  IF back >= total THEN RETURN 0; END IF;

  -- A Marketplace item or a request that isn't paid out yet: what its payout gives (listing_payment_release_after_partial_refund, dispatch/payments.partRefundShare),
  -- to the nearest cent, and all that is left of a deposit.
  IF NOT coalesce(p_paid_out, false) AND p_meta->>'type' IN ('listing_offer_checkout', 'dispatch') THEN
    balance := total - back;
    IF p_meta->>'role' = 'deposit' THEN RETURN balance; END IF;
    RETURN least(balance, round(coalesce(CASE WHEN p_meta->>'original_to_payee_cents' ~ whole THEN (p_meta->>'original_to_payee_cents')::bigint END, share)::numeric * balance / total))::bigint;
  END IF;

  -- A visit with its own tax terms: priced again, in the steps of businessMoney/refunds.visitShare.
  IF p_meta ? 'crew_day_booking_id' AND p_meta ?| ARRAY['pretax_cents', 'tax_rate_bp', 'tax_collected_by'] THEN
    IF (p_sold_type = 'invoice' AND coalesce(p_tip, 0) = 0 AND p_fee_pct BETWEEN 0 AND 100 AND p_meta->>'tax_collected_by' IN ('crew', 'pantopus')
      AND p_meta->>'card_fee_by' IN ('business', 'pantopus') AND p_meta->>'card_fee_source' = 'reported' AND coalesce(p_meta->>'card_fee_reported_at', '') <> ''
      AND p_meta->>'pretax_cents' ~ whole AND p_meta->>'tax_cents' ~ whole AND p_meta->>'card_fee_cents' ~ whole AND p_meta->>'tax_rate_bp' ~ whole) IS TRUE THEN
      rate := (p_meta->>'tax_rate_bp')::bigint;
      IF rate <= 10000 AND (p_meta->>'pretax_cents')::bigint + (p_meta->>'tax_cents')::bigint = total
        AND round(total::numeric * 10000 / (10000 + rate)) = (p_meta->>'pretax_cents')::bigint THEN
        balance := total - back;
        sale := round(balance::numeric * 10000 / (10000 + rate));
        fee := floor(sale::numeric * round(p_fee_pct * 100) / 10000);
        card := CASE WHEN p_meta->>'card_fee_by' = 'business' THEN (p_meta->>'card_fee_cents')::bigint ELSE 0 END;
        IF sale >= fee + card THEN
          RETURN balance - fee - card - CASE WHEN p_meta->>'tax_collected_by' = 'pantopus' THEN balance - sale ELSE 0 END;
        END IF;
      END IF;
    END IF;
  ELSIF p_sold_type = 'catalog_order' AND p_meta->>'tax_collected_by' = 'pantopus' THEN
    net := public.order_share_held_tax(p_total, p_tip, p_refunded, p_fee_pct, p_processing, p_meta);
    IF net IS NOT NULL THEN RETURN net; END IF;
  END IF;
  IF public.payment_share_came_back(p_refunded, p_meta) AND jsonb_typeof(p_meta->'original_to_payee_cents') = 'number' THEN
    RETURN public.share_after_late_win(jsonb_populate_record(NULL::public."Payment", jsonb_build_object('amount_total', p_total, 'amount_to_payee', p_share, 'refunded_amount', p_refunded,
      'tip_cents', p_tip, 'fee_pct', p_fee_pct, 'amount_processing_fee', p_processing, 'sold_type', p_sold_type, 'metadata', p_meta)), (p_meta->>'repriced_refunded_amount')::bigint);
  END IF;
  -- Every other payment, and one of those two whose amounts don't fit together until a person has settled it.
  RETURN share - floor((back - before)::numeric * share / (total - before))::bigint;
END $$;
REVOKE ALL ON FUNCTION public.payment_payee_keeps(text, text, bigint, bigint, bigint, bigint, numeric, bigint, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_payee_keeps(text, text, bigint, bigint, bigint, bigint, numeric, bigint, jsonb, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.get_user_earnings(p_user_id uuid, p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.business_insights_payments_summary(p_business_user_id uuid, p_statuses text[], p_from timestamp with time zone, p_to timestamp with time zone, p_prev_from timestamp with time zone, p_prev_to timestamp with time zone)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH asked AS (
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata, p.gig_id, p.fee_pct, p.transfer_completed_at, p.stripe_transfer_id
      FROM "Payment" p
     WHERE p.payee_id = p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
    UNION ALL
    SELECT p.captured_at, p.amount_total, p.amount_to_payee, p.refunded_amount, p.amount_platform_fee, p.amount_processing_fee, p.tip_cents,
           p.payment_status, p.sold_type, p.fee_basis, p.metadata, p.gig_id, p.fee_pct, p.transfer_completed_at, p.stripe_transfer_id
      FROM "Payment" p
     WHERE (p.metadata->>'business_user_id') = p_business_user_id::text AND p.payee_id <> p_business_user_id
       AND p.payment_status = ANY (p_statuses)
       AND ((p.captured_at >= p_from AND p.captured_at < p_to) OR (p.captured_at >= p_prev_from AND p.captured_at < p_prev_to))
  ),
  -- A share that was worked out again for what a bank had taken, and that came back since: the sale has its first fees again. The row keeps
  -- those of its payout, by which what is owed is worked out (businessMoney/shared.feesNow has the same rule).
  seen AS (
    SELECT a.captured_at, a.amount_total, a.amount_to_payee, a.refunded_amount,
           CASE WHEN b.came_back THEN (a.metadata->>'original_platform_fee_cents')::bigint ELSE a.amount_platform_fee END AS amount_platform_fee,
           a.amount_processing_fee, a.tip_cents, a.payment_status, a.sold_type, a.fee_basis,
           CASE WHEN b.came_back THEN a.metadata - 'business_card_fee_cents' ELSE a.metadata END AS metadata,
           a.gig_id, a.fee_pct, a.transfer_completed_at, a.stripe_transfer_id
      FROM asked a
      CROSS JOIN LATERAL (
        SELECT CASE WHEN a.metadata->>'repriced_refunded_amount' ~ '^[0-9]{1,9}$' AND a.metadata->>'original_platform_fee_cents' ~ '^[0-9]{1,9}$'
                    THEN COALESCE(a.refunded_amount, 0) < (a.metadata->>'repriced_refunded_amount')::bigint ELSE false END AS came_back
      ) b
  ),
  paid AS (
    SELECT h.captured_at, COALESCE(f.taken, h.amount_total) AS amount_total, h.refunded_amount,
           CASE WHEN f.taken IS NULL THEN h.amount_platform_fee
                ELSE (f.taken - COALESCE(h.refunded_amount, 0)) - (div(f.taken::numeric * h.amount_to_payee, h.amount_total)
                  - div(COALESCE(h.refunded_amount, 0)::numeric * h.amount_to_payee, h.amount_total))::bigint
           END AS amount_platform_fee,
           h.amount_processing_fee, h.tip_cents, h.payment_status, h.sold_type, h.fee_basis, h.metadata,
           -- Money went back that the stored share doesn't leave out, and never will (businessStatement.wentBackSince): what the business keeps now.
           CASE WHEN f.taken IS NULL AND h.payment_status <> 'refunded_full' AND h.amount_to_payee IS NOT NULL
                 AND COALESCE(h.refunded_amount, 0) > public.payment_refunded_at_share(h.refunded_amount, h.metadata)
                 AND (h.gig_id IS NOT NULL OR h.transfer_completed_at IS NOT NULL OR h.stripe_transfer_id IS NOT NULL
                      OR h.metadata->>'type' IN ('listing_offer_checkout', 'dispatch')
                      OR (h.metadata ? 'crew_day_booking_id' AND h.metadata ?| ARRAY['pretax_cents', 'tax_rate_bp', 'tax_collected_by']))
                THEN public.payment_payee_keeps(h.payment_status::text, h.sold_type::text, h.amount_total, h.amount_to_payee, h.refunded_amount, h.tip_cents,
                  h.fee_pct, h.amount_processing_fee, h.metadata, h.transfer_completed_at IS NOT NULL) END AS keeps
      FROM seen h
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
      -- Sales tax that Pantopus collects on a shop order or a Crew Day visit and sends in: not the business's.
      CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus'
           THEN (public.payment_held_tax(p.sold_type, p.payment_status, p.amount_total, p.tip_cents, p.refunded_amount, p.metadata)->>'held_cents')::bigint
           ELSE 0::bigint END AS held,
      p.keeps
    FROM paid p
  ),
  counted AS (
    SELECT l.*, CASE WHEN l.keeps IS NULL THEN l.fee + l.card ELSE GREATEST(0, l.amount_total - l.refunded - l.held - l.keeps) END AS fees FROM lined l
  )
  SELECT json_build_object(
    'summary', json_build_object(
      'gross_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'refunded_cents', COALESCE(sum(refunded) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'fees_cents', COALESCE(sum(fees) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'net_cents', COALESCE(sum(CASE WHEN is_full THEN 0 ELSE amount_total - refunded - fees - held END) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'tips_cents', COALESCE(sum(tip) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'paid_transactions', count(*) FILTER (WHERE captured_at >= p_from AND captured_at < p_to),
      'pantopus_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis IS DISTINCT FROM 'own'), 0),
      'own_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis = 'own'), 0)
    ),
    'previous_paid_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_prev_from AND captured_at < p_prev_to), 0)
  ) FROM counted;
$function$;

COMMIT;
