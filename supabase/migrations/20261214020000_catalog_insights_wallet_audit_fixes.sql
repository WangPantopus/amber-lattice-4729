-- Backwards compatible: yes. Additive and drop-in upgrades only:
--   * Hardens BOTH service-only wallet_debit overloads (10-parameter and 11-parameter): validates positive p_amount
--     and non-negative p_min_remaining_balance, acquires FOR UPDATE on Wallet BEFORE checking idempotency_key, and
--     scopes idempotency lookup by user_id.
--   * Adds a partial expression index on BusinessProfile for (attributes->'catalog_ids'->>'pantopus_id') to remove
--     60-second full table scans in businessMap/exclusions.js and businessClaim/find.js, plus a covering partial index
--     on BusinessProfileView for viewer-first discovery attribution cross-checks.
--   * Adds service_role-only business_insights_payments_summary (O(1) SQL aggregation matching businessStatement.lineOf
--     cent-for-cent without unbounded json_agg), leaving existing business_insights_payments intact for safe
--     migration-first rollouts and rollbacks.
--   * Adds service_role-only business_customer_summary so paginated customer list queries compute filter counts and
--     top-20 tags in SQL instead of streaming all BusinessCustomer rows into Node memory on every page.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Hardened 11-parameter wallet_debit overload ──────────────────────────

CREATE OR REPLACE FUNCTION public.wallet_debit(
  p_user_id uuid,
  p_amount bigint,
  p_type character varying,
  p_description text,
  p_payment_id uuid,
  p_gig_id uuid,
  p_counterparty_id uuid,
  p_stripe_transfer character varying,
  p_idempotency_key character varying,
  p_metadata jsonb,
  p_min_remaining_balance bigint
) RETURNS public."WalletTransaction"
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_wallet "public"."Wallet";
  v_tx     "public"."WalletTransaction";
  v_balance_before bigint;
  v_balance_after  bigint;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Debit amount must be positive';
  END IF;
  IF COALESCE(p_min_remaining_balance, 0) < 0 THEN
    RAISE EXCEPTION 'Minimum remaining balance cannot be negative';
  END IF;

  -- Ensure wallet exists and acquire the row lock BEFORE checking idempotency so concurrent retries serialize.
  SELECT * INTO v_wallet FROM get_or_create_wallet(p_user_id);

  SELECT * INTO v_wallet FROM "Wallet"
  WHERE id = v_wallet.id
  FOR UPDATE;

  -- Scoped idempotency check under the wallet row lock.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx FROM "WalletTransaction"
    WHERE idempotency_key = p_idempotency_key
      AND user_id = p_user_id;
    IF FOUND THEN
      RETURN v_tx;
    END IF;
  END IF;

  IF v_wallet.frozen THEN
    RAISE EXCEPTION 'Wallet is frozen';
  END IF;

  v_balance_before := v_wallet.balance;
  v_balance_after  := v_wallet.balance - p_amount;

  IF COALESCE(p_min_remaining_balance, 0) > 0 AND v_balance_after < p_min_remaining_balance THEN
    RAISE EXCEPTION 'Funds on hold. Available: %, Required: %',
      GREATEST(v_wallet.balance - p_min_remaining_balance, 0), p_amount;
  END IF;

  IF v_balance_after < 0 THEN
    RAISE EXCEPTION 'Insufficient wallet balance. Available: %, Required: %',
      v_wallet.balance, p_amount;
  END IF;

  UPDATE "Wallet"
  SET balance = v_balance_after,
      lifetime_spent = CASE
        WHEN p_type IN ('gig_payment', 'tip_sent') THEN lifetime_spent + p_amount
        ELSE lifetime_spent
      END,
      lifetime_withdrawals = CASE
        WHEN p_type = 'withdrawal' THEN lifetime_withdrawals + p_amount
        ELSE lifetime_withdrawals
      END,
      updated_at = now()
  WHERE id = v_wallet.id;

  INSERT INTO "WalletTransaction" (
    wallet_id, user_id, type, amount, direction,
    balance_before, balance_after, description,
    payment_id, gig_id, counterparty_id,
    stripe_transfer_id, idempotency_key, metadata
  ) VALUES (
    v_wallet.id, p_user_id, p_type, p_amount, 'debit',
    v_balance_before, v_balance_after, p_description,
    p_payment_id, p_gig_id, p_counterparty_id,
    p_stripe_transfer, p_idempotency_key, p_metadata
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$$;

-- Hardened 10-parameter wallet_debit overload (delegates to the hardened 11-parameter overload with 0 hold).
CREATE OR REPLACE FUNCTION public.wallet_debit(
  p_user_id uuid,
  p_amount bigint,
  p_type character varying,
  p_description text DEFAULT NULL::text,
  p_payment_id uuid DEFAULT NULL::uuid,
  p_gig_id uuid DEFAULT NULL::uuid,
  p_counterparty_id uuid DEFAULT NULL::uuid,
  p_stripe_transfer character varying DEFAULT NULL::character varying,
  p_idempotency_key character varying DEFAULT NULL::character varying,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS public."WalletTransaction"
LANGUAGE sql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.wallet_debit(
    p_user_id, p_amount, p_type, p_description, p_payment_id, p_gig_id,
    p_counterparty_id, p_stripe_transfer, p_idempotency_key, p_metadata, 0::bigint
  );
$$;

-- ── 2. BusinessProfile catalog pantopus_id expression index & viewer-first attribution index ──

CREATE INDEX IF NOT EXISTS idx_business_profile_catalog_pantopus_id
  ON public."BusinessProfile" (((attributes->'catalog_ids'->>'pantopus_id')))
  WHERE (attributes->'catalog_ids'->>'pantopus_id') IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bpv_business_viewer_viewed
  ON public."BusinessProfileView" (business_user_id, viewer_user_id, viewed_at) INCLUDE (source)
  WHERE viewer_user_id IS NOT NULL;

-- ── 3. Additive SQL-aggregated business_insights_payments_summary ───────────
-- Leaves existing business_insights_payments intact so migration-first rollouts and backend rollbacks never see a
-- missing "rows" key.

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
      END AS tip
    FROM paid p
  )
  SELECT json_build_object(
    'summary', json_build_object(
      'gross_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'refunded_cents', COALESCE(sum(refunded) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'fees_cents', COALESCE(sum(fee + card) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'net_cents', COALESCE(sum(CASE WHEN is_full THEN 0 ELSE amount_total - refunded - fee - card END) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'tips_cents', COALESCE(sum(tip) FILTER (WHERE captured_at >= p_from AND captured_at < p_to), 0),
      'paid_transactions', count(*) FILTER (WHERE captured_at >= p_from AND captured_at < p_to),
      'pantopus_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis IS DISTINCT FROM 'own'), 0),
      'own_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_from AND captured_at < p_to AND fee_basis = 'own'), 0)
    ),
    'previous_paid_cents', COALESCE(sum(amount_total) FILTER (WHERE captured_at >= p_prev_from AND captured_at < p_prev_to), 0)
  ) FROM lined;
$$;

-- ── 4. SQL-aggregated business_customer_summary (no full-table Node scan) ───

CREATE OR REPLACE FUNCTION public.business_customer_summary(p_business_user_id uuid, p_since timestamptz)
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
  WITH visible AS (
    SELECT bc.first_basis, bc.paid_count, bc.first_met_at, bc.tags
    FROM public."BusinessCustomer" bc
    WHERE bc.business_user_id = p_business_user_id
      AND bc.hidden_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public."UserBlock" ub
        WHERE (ub.blocker_user_id = p_business_user_id AND ub.blocked_user_id = bc.user_id)
           OR (ub.blocker_user_id = bc.user_id AND ub.blocked_user_id = p_business_user_id)
      )
  ),
  tag_counts AS (
    SELECT min(t) AS tag, count(*) AS n
    FROM visible v, LATERAL unnest(COALESCE(v.tags, '{}'::text[])) AS t
    WHERE btrim(t) <> ''
    GROUP BY lower(t)
    ORDER BY count(*) DESC, min(t) ASC
    LIMIT 20
  )
  SELECT json_build_object(
    'counts', (
      SELECT json_build_object(
        'all', count(*),
        'new', count(*) FILTER (WHERE first_met_at >= p_since),
        'pantopus', count(*) FILTER (WHERE first_basis = 'pantopus'),
        'own', count(*) FILTER (WHERE first_basis = 'own'),
        'repeat', count(*) FILTER (WHERE COALESCE(paid_count, 0) >= 2)
      )
      FROM visible
    ),
    'tags_used', COALESCE((SELECT json_agg(tag ORDER BY n DESC, tag ASC) FROM tag_counts), '[]'::json)
  );
$$;

-- ── Privileges: service_role only ───────────────────────────────────────────

REVOKE ALL ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb)
  TO service_role;

REVOKE ALL ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb, bigint)
  TO service_role;

REVOKE ALL ON FUNCTION public.business_insights_payments_summary(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_insights_payments_summary(uuid, text[], timestamptz, timestamptz, timestamptz, timestamptz)
  TO service_role;

REVOKE ALL ON FUNCTION public.business_customer_summary(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_customer_summary(uuid, timestamptz)
  TO service_role;

COMMIT;
