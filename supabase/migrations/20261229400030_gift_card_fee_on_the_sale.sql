-- Pantopus takes nothing of the tax and the tip that a gift card pays, as it takes nothing of those a bank card pays. A gift card's
-- purchase carries the fee on its whole amount, because nobody knows yet what it will pay for; once an order it pays is accepted,
-- the fee on that order's tax and tip goes back to the business's wallet.
-- Backwards compatible: yes. One new function for the server alone. No table, column or existing function changes; two notes
-- on the purchase's own metadata (fee_free_cents, fee_free_given_cents).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Counted over every order the card pays, so it can be asked any number of times and by two orders at once: the gift card pays the
-- goods first, then the tax, then the tip (orderTender.cardShare), and what went back on the card doesn't count. What was given once
-- is never taken back and never given twice: money that came back on the card and is spent again counts only beyond that.
CREATE OR REPLACE FUNCTION public.return_gift_card_fee(p_payment_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p "Payment"; v_free integer; v_before integer; v_given integer; v_due integer; v_rate integer; tx "WalletTransaction";
BEGIN
  SELECT * INTO p FROM "Payment" b WHERE b.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF p.sold_type IS DISTINCT FROM 'gift_card' OR p.metadata->>'type' IS DISTINCT FROM 'gift_card' OR lower(coalesce(p.currency, 'usd')) <> 'usd'
    THEN RETURN jsonb_build_object('error', 'NOT_A_GIFT_CARD'); END IF;
  IF p.fee_pct IS NULL OR p.fee_pct <= 0 THEN RETURN jsonb_build_object('given', 0); END IF;
  SELECT coalesce(sum(greatest(0, t.kept - t.sale)), 0)::integer INTO v_free FROM (
    SELECT o.subtotal_cents - coalesce(o.discount_cents, 0) AS sale,
           -sum(l.amount_cents) FILTER (WHERE l.entry_kind IN ('hold', 'release', 'refund_credit')) AS kept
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
