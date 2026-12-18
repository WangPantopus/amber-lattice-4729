-- Backwards compatible: yes. Adds one service-only overload of public.wallet_debit that takes an eleventh parameter,
-- p_min_remaining_balance; no table, column, policy, trigger or existing function changes. The ten-parameter
-- wallet_debit (20261001132000) stays exactly as it is, so a backend from before this change and every SQL caller
-- (refund recovery, debt collection, transfers) keep calling it. The overload has no parameter defaults, so a call
-- with the ten parameters (named or positional) still resolves to the old function, never ambiguously.
--
-- A withdrawal leaves the money held for an open payment dispute in the wallet. The backend checks that before it
-- debits, but two withdrawals at once could both pass that check against the same balance. The overload decides it
-- under the wallet's row lock, where debits are taken one after another: a debit that would leave less than
-- p_min_remaining_balance is refused with 'Funds on hold. Available: <cents>, Required: <cents>'. Otherwise its body
-- is the ten-parameter function's, unchanged (same replay, frozen and balance checks, ledger row and return value).
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.wallet_debit(p_user_id uuid, p_amount bigint, p_type character varying, p_description text, p_payment_id uuid, p_gig_id uuid, p_counterparty_id uuid, p_stripe_transfer character varying, p_idempotency_key character varying, p_metadata jsonb, p_min_remaining_balance bigint) RETURNS public."WalletTransaction"
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_wallet "public"."Wallet";
  v_tx     "public"."WalletTransaction";
  v_balance_before bigint;
  v_balance_after  bigint;
BEGIN
  -- Ensure wallet exists
  SELECT * INTO v_wallet FROM get_or_create_wallet(p_user_id);

  -- Check idempotency
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx FROM "WalletTransaction"
    WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_tx;  -- Already processed
    END IF;
  END IF;

  -- Lock the wallet row for update
  SELECT * INTO v_wallet FROM "Wallet"
  WHERE id = v_wallet.id
  FOR UPDATE;

  IF v_wallet.frozen THEN
    RAISE EXCEPTION 'Wallet is frozen';
  END IF;

  v_balance_before := v_wallet.balance;
  v_balance_after  := v_wallet.balance - p_amount;

  -- Money that must stay in the wallet (held for an open payment dispute), decided under the lock above
  IF COALESCE(p_min_remaining_balance, 0) > 0 AND v_balance_after < p_min_remaining_balance THEN
    RAISE EXCEPTION 'Funds on hold. Available: %, Required: %',
      GREATEST(v_wallet.balance - p_min_remaining_balance, 0), p_amount;
  END IF;

  -- Check sufficient balance
  IF v_balance_after < 0 THEN
    RAISE EXCEPTION 'Insufficient wallet balance. Available: %, Required: %',
      v_wallet.balance, p_amount;
  END IF;

  -- Update balance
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

  -- Insert ledger entry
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

-- Service-only, like the ten-parameter function (20260922020300 made the wallet functions service-only).
REVOKE ALL ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_debit(uuid, bigint, character varying, text, uuid, uuid, uuid, character varying, character varying, jsonb, bigint)
  TO service_role;
