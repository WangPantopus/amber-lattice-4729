-- Return the correct share of the gift card fee even if a partial refund
-- reaches the ledger before the first sweep. Backwards compatible: yes.
-- Same server RPC, payment lock and wallet receipt. No data backfill.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.return_gift_card_fee(p_payment_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p "Payment"; v_free integer; v_before integer; v_given integer; v_due integer; v_rate integer; tx "WalletTransaction";
BEGIN
  SELECT * INTO p FROM "Payment" b WHERE b.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF p.sold_type IS DISTINCT FROM 'gift_card' OR p.metadata->>'type' IS DISTINCT FROM 'gift_card' OR lower(coalesce(p.currency, 'usd')) <> 'usd'
    THEN RETURN jsonb_build_object('error', 'NOT_A_GIFT_CARD'); END IF;
  IF p.fee_pct IS NULL OR p.fee_pct <= 0 THEN RETURN jsonb_build_object('given', 0); END IF;
  -- Both the gift card and refunds on it cover discounted goods first.
  -- The part outside the sale still paid by the gift card is what remains
  -- above BOTH the sale and the amount returned, counted per captured order.
  -- For 2000 applied, 1000 of goods and 500 returned, that is still 1000.
  SELECT coalesce(sum(greatest(0, t.applied - greatest(t.sale, t.returned))), 0)::integer INTO v_free FROM (
    SELECT o.subtotal_cents - coalesce(o.discount_cents, 0) AS sale,
           -coalesce(sum(l.amount_cents) FILTER (WHERE l.entry_kind IN ('hold', 'release')), 0) AS applied,
           coalesce(sum(l.amount_cents) FILTER (WHERE l.entry_kind = 'refund_credit'), 0) AS returned
      FROM "BusinessGiftCardLedger" l JOIN "BusinessOrder" o ON o.id = l.order_id JOIN "BusinessGiftCard" g ON g.id = l.gift_card_id
     WHERE g.purchase_payment_id = p.id
     GROUP BY o.id HAVING bool_or(l.entry_kind = 'capture')) t;
  v_before := coalesce((p.metadata->>'fee_free_cents')::integer, 0);
  v_given := coalesce((p.metadata->>'fee_free_given_cents')::integer, 0);
  v_free := least(v_free, p.amount_total);
  IF v_free <= v_before THEN RETURN jsonb_build_object('given', 0, 'free', v_before); END IF;
  -- In whole numbers, as the sale was priced (stripeService.priceSale).
  v_rate := round(p.fee_pct * 100);
  v_due := (p.amount_total::bigint * v_rate) / 10000 - ((p.amount_total - v_free)::bigint * v_rate) / 10000 - v_given;
  IF v_due > 0 THEN
    tx := public.wallet_credit(p.payee_id, v_due::bigint, 'adjustment', 'Fee returned: tax and tips a gift card paid', p.id, NULL, NULL, NULL,
      ('gift-card-fee:' || p.id || ':' || v_free)::varchar, jsonb_build_object('gift_card_fee_free_cents', v_free));
    IF tx.payment_id IS DISTINCT FROM p.id OR tx.amount IS DISTINCT FROM v_due::bigint OR tx.user_id IS DISTINCT FROM p.payee_id THEN
      RAISE EXCEPTION 'Returned fee receipt does not match' USING ERRCODE = 'PT409'; END IF;
  END IF;
  UPDATE "Payment" b SET metadata = coalesce(b.metadata, '{}'::jsonb) || jsonb_build_object('fee_free_cents', v_free, 'fee_free_given_cents', v_given + greatest(v_due, 0))
    WHERE b.id = p.id;
  RETURN jsonb_build_object('given', greatest(v_due, 0), 'free', v_free);
END $$;

REVOKE ALL ON FUNCTION public.return_gift_card_fee(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.return_gift_card_fee(uuid) TO service_role;

COMMIT;
