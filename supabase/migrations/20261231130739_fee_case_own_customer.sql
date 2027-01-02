-- Backwards compatible: yes. Two checks and one unique index of "GigIncident" are widened for one new type, new functions and one new trigger are added, and
-- settle_payment_refund_wallet and link_booking_balance answer as before for every payment without a corrected fee. No rate, switch or stored row changes, and there is no new table.
--
-- "This was already my customer": a business says that a sale was charged as one that Pantopus brought, and a person at Pantopus decides
-- (backend/services/businessMoney/feeCorrection.js).
--   1. The question is a row of "GigIncident" with the type 'fee_case', one for each payment (subject payment:<id>), as the staff's money cases.
--   2. fee_correction_terms works out the difference in whole cents: what the sale costs the business now (fee and card fee together) less what it would
--      have cost as a sale to its own customer, for what is left after refunds. The rate for its own customers comes from the server (stripeService.saleRate).
--   3. fee_case_ask and fee_case_decide write under the payment's row lock. A yes moves money once for ever: a payment that isn't paid out yet gets the
--      terms of an own sale; for one that is, the difference goes to the wallet its share went to, under the key fee-correction:<payment>.
--   4. A refund after that takes back what an own sale would have given back, so that the business never keeps more and never owes more.
--   5. The bill for the rest of a booking or a quote is an own customer's too if it is made after the yes on its deposit. One made before keeps its own basis.
--   6. Several money paths write a payment's whole metadata from what they read before. keep_fee_correction keeps such a write from undoing a correction.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigIncident"
  ADD CONSTRAINT "GigIncident_gig_or_subject_check" CHECK (gig_id IS NOT NULL OR type IN ('money_case', 'fee_case')) NOT VALID,
  ADD CONSTRAINT "GigIncident_subject_types_check" CHECK ((type IN ('money_case', 'fee_case')) = (subject IS NOT NULL)) NOT VALID;
ALTER TABLE public."GigIncident" VALIDATE CONSTRAINT "GigIncident_gig_or_subject_check";
ALTER TABLE public."GigIncident" VALIDATE CONSTRAINT "GigIncident_subject_types_check";
ALTER TABLE public."GigIncident" DROP CONSTRAINT "GigIncident_gig_or_money_check", DROP CONSTRAINT "GigIncident_subject_check";
CREATE UNIQUE INDEX gig_incident_type_subject ON public."GigIncident" (type, subject) WHERE subject IS NOT NULL;
DROP INDEX public.gig_incident_money_subject;
COMMENT ON COLUMN public."GigIncident".subject IS 'What a money_case is about: payment:<id>, withdrawal:<wallet entry>, refund:<request>, event:<webhook row> or intent:<Stripe payment>; a fee_case: payment:<id>. Empty for every other type.';

-- ── The arithmetic ──────────────────────────────────────────

-- What a sale leaves the business at these terms once `p_back` was refunded, in the same steps as businessMoney/refunds.repricedShare:
-- { fee, card, tip_card, net }. Null where the stored amounts don't settle it.
CREATE FUNCTION public.fee_correction_share(p public."Payment", p_fee_pct numeric, p_card_by text, p_tip_by text, p_card bigint, p_back bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  m jsonb := coalesce(p.metadata, '{}'); whole text := '^[0-9]{1,8}$';
  total bigint := p.amount_total; paid_end bigint := p.amount_total - p_back; rate bigint;
  tip bigint; tax bigint; held bigint := 0; sent bigint; sale bigint; fee bigint; card bigint := 0;
BEGIN
  IF total IS NULL OR total <= 0 OR p_back IS NULL OR paid_end NOT BETWEEN 0 AND total OR p_fee_pct IS NULL OR p_fee_pct NOT BETWEEN 0 AND 100
    OR p_card IS NULL OR p_card < 0 OR NOT coalesce(m->>'tax_cents', '0') ~ whole OR NOT coalesce(m->>'fulfillment_cents', '0') ~ whole THEN RETURN NULL; END IF;
  -- A Crew Day visit with its own tax terms (refunds.visitShare): what is left is split into work and tax, and the whole card fee stays.
  IF coalesce(m->>'crew_day_booking_id', '') <> '' AND m ?| ARRAY['tax_collected_by', 'tax_rate_bp', 'pretax_cents'] THEN
    IF NOT coalesce(m->>'tax_rate_bp' ~ whole, false) OR m->>'card_fee_source' IS DISTINCT FROM 'reported' OR coalesce(p.tip_cents, 0) <> 0 THEN RETURN NULL; END IF;
    rate := (m->>'tax_rate_bp')::bigint;
    sale := round(paid_end::numeric * 10000 / (10000 + rate));
    fee := floor(sale::numeric * round(p_fee_pct * 100) / 10000);
    card := CASE WHEN p_card_by = 'business' AND paid_end > 0 THEN p_card ELSE 0 END;
    IF sale < fee + card THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('fee', fee, 'card', card, 'tip_card', 0,
      'net', paid_end - fee - card - CASE WHEN m->>'tax_collected_by' = 'pantopus' THEN paid_end - sale ELSE 0 END);
  END IF;
  tip := least(coalesce(p.tip_cents, 0), paid_end);
  IF p.sold_type = 'catalog_order' AND m ? 'tax_collected_by' THEN
    -- Sales tax that Pantopus sends in itself is no income of the shop.
    held := (public.payment_held_tax('catalog_order', 'captured_hold', total, p.tip_cents, p_back, m)->>'held_cents')::bigint;
    IF held IS NULL THEN RETURN NULL; END IF;
    tax := held;
  ELSE
    tax := least(coalesce(m->>'tax_cents', '0')::bigint, paid_end - tip);
  END IF;
  sent := CASE WHEN p.sold_type = 'catalog_order' THEN least(coalesce(m->>'fulfillment_cents', '0')::bigint, paid_end - tip - tax) ELSE 0 END;
  sale := paid_end - tip - tax - sent;
  IF sale < 0 OR sent < 0 THEN RETURN NULL; END IF;
  fee := floor(sale::numeric * round(p_fee_pct * 100) / 10000);
  IF p_card_by = 'business' THEN card := round(p_card::numeric * paid_end / total);
  ELSIF p_tip_by = 'business' AND tip > 0 THEN card := round(p_card::numeric * tip / total); END IF;
  IF held > 0 THEN card := least(card, paid_end - fee - held); END IF;
  IF card < 0 OR paid_end - fee - card - held < 0 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('fee', fee, 'card', card, 'net', paid_end - fee - card - held,
    'tip_card', CASE WHEN coalesce(p.tip_cents, 0) > 0 THEN round(p_card::numeric * p.tip_cents / total) ELSE 0 END);
END $$;

-- What a business would have left of a sale that was paid out at an own sale's terms, now that `p_back` is refunded in all. `c`: fee_correction.
-- The same rule as settle_payment_refund_wallet: a visit, and an order whose tax Pantopus sends in, are worked out again; of every other
-- sale a refund after the payout takes back its part of the share.
CREATE FUNCTION public.fee_correction_kept(p public."Payment", c jsonb, p_back bigint)
RETURNS bigint LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  m jsonb := coalesce(p.metadata, '{}'); share bigint := (c->>'own_share_cents')::bigint; left_out bigint := (c->>'left_out_cents')::bigint;
BEGIN
  IF p_back >= p.amount_total THEN RETURN 0; END IF;
  IF (coalesce(m->>'crew_day_booking_id', '') <> '' AND m ?| ARRAY['tax_collected_by', 'tax_rate_bp', 'pretax_cents'])
    OR (p.sold_type = 'catalog_order' AND m->>'tax_collected_by' = 'pantopus') THEN
    RETURN coalesce((public.fee_correction_share(p, (c->'to'->>'fee_pct')::numeric, 'business', NULL, (c->>'card_fee_cents')::bigint, p_back)->>'net')::bigint, 0);
  END IF;
  -- Less has gone back than at the payout, as a bank's take came back (share_after_late_win): priced again for what really went back.
  IF p_back < left_out THEN
    RETURN coalesce((public.fee_correction_share(p, (c->'to'->>'fee_pct')::numeric, 'business', NULL, (c->>'card_fee_cents')::bigint, p_back)->>'net')::bigint, share);
  END IF;
  RETURN share - floor((p_back - left_out)::numeric * share / (p.amount_total - left_out));
END $$;

-- The whole correction of one payment as it is now, or { error }. Writes nothing.
--   p_own_pct: what the business paid on its own customers when it was paid. p_card_fee_cents: what the card company charged; the payment's own figure counts first.
CREATE FUNCTION public.fee_correction_terms(p public."Payment", p_own_pct numeric, p_card_fee_cents integer, p_card_fee_source text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  m jsonb := coalesce(p.metadata, '{}'); back bigint := coalesce(p.refunded_amount, 0); card bigint; source text; reported boolean;
  credits integer; credit public."WalletTransaction"; recovered bigint; left_out bigint := 0; paid_out boolean; was jsonb; own jsonb; cents bigint; c jsonb;
BEGIN
  IF m ? 'fee_correction' THEN RETURN jsonb_build_object('error', 'CORRECTED'); END IF;
  IF p.gig_id IS NOT NULL OR p.captured_at IS NULL OR p.sold_type IS NULL
    OR p.sold_type NOT IN ('invoice', 'booking', 'package', 'plan_spot', 'catalog_order', 'gift_card')
    OR lower(coalesce(p.currency, 'usd')) <> 'usd' THEN RETURN jsonb_build_object('error', 'NOT_A_SALE'); END IF;
  IF p.fee_basis IS DISTINCT FROM 'pantopus' THEN RETURN jsonb_build_object('error', 'OWN_ALREADY'); END IF;
  IF p.payment_status = 'refunded_full' OR back >= p.amount_total THEN RETURN jsonb_build_object('error', 'REFUNDED'); END IF;
  IF p.payment_status = 'disputed' OR (p.dispute_id IS NOT NULL AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost')) THEN
    RETURN jsonb_build_object('error', 'DISPUTED'); END IF;
  IF p.payment_status NOT IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial') THEN
    RETURN jsonb_build_object('error', 'NOT_A_SALE'); END IF;
  -- An agreed rate is never raised.
  IF p_own_pct IS NULL OR p.fee_pct IS NULL OR p_own_pct < 0 OR p_own_pct > p.fee_pct THEN RETURN jsonb_build_object('error', 'NOT_LOWER'); END IF;

  reported := coalesce(btrim(m->>'card_fee_reported_at'), '') <> '' AND coalesce(m->>'card_fee_cents' ~ '^[0-9]{1,8}$', false);
  card := CASE WHEN reported THEN (m->>'card_fee_cents')::bigint ELSE p_card_fee_cents END;
  source := CASE WHEN reported THEN coalesce(m->>'card_fee_source', 'reported') ELSE p_card_fee_source END;
  IF card IS NULL OR card < 0 THEN RETURN jsonb_build_object('error', 'CARD_FEE_NOT_KNOWN'); END IF;

  SELECT count(*) INTO credits FROM public."WalletTransaction" WHERE payment_id = p.id AND type IN ('gig_income', 'tip_income') AND direction = 'credit';
  paid_out := credits > 0;
  IF credits > 1 OR (NOT paid_out AND (p.transfer_completed_at IS NOT NULL OR p.stripe_transfer_id IS NOT NULL OR p.payment_status = 'transferred')) THEN
    RETURN jsonb_build_object('error', 'NOT_CLEAR'); END IF;
  IF paid_out THEN
    SELECT * INTO credit FROM public."WalletTransaction" WHERE payment_id = p.id AND type IN ('gig_income', 'tip_income') AND direction = 'credit';
    IF credit.user_id IS DISTINCT FROM p.payee_id OR credit.amount IS DISTINCT FROM p.amount_to_payee::bigint THEN RETURN jsonb_build_object('error', 'NOT_CLEAR'); END IF;
    IF jsonb_typeof(credit.metadata->'refunded_cents') = 'number' THEN left_out := (credit.metadata->>'refunded_cents')::bigint; END IF;
    -- What is to come back of this share now. What an admin gave back after a dispute, and what is still owed, is the business's. (target_amount doesn't say it:
    -- writing down what was given back changes the note alone, until something settles again.)
    SELECT recovered_amount + debt_amount - coalesce((p.dispute->>'owed_cents')::bigint, 0)
        - (SELECT coalesce(sum((g->>'cents')::bigint), 0) FROM jsonb_array_elements(coalesce(p.dispute->'paid_back', '[]')) g)
      INTO recovered FROM public."PaymentRefundRecovery" WHERE payment_id = p.id;
    -- A refund after the payout that isn't taken back from the wallet yet.
    IF back > left_out AND recovered IS NULL THEN RETURN jsonb_build_object('error', 'BUSY'); END IF;
  ELSE
    IF back > 0 AND (m->>'repriced_refunded_amount') IS DISTINCT FROM back::text THEN RETURN jsonb_build_object('error', 'BUSY'); END IF;
    left_out := back;
  END IF;
  IF left_out > back THEN RETURN jsonb_build_object('error', 'NOT_CLEAR'); END IF;

  -- The stored amounts have to follow from the terms they were priced at; where they don't, nobody can say what the other terms would give.
  was := public.fee_correction_share(p, p.fee_pct, m->>'card_fee_by', m->>'tip_card_fee_by', card, left_out);
  own := public.fee_correction_share(p, p_own_pct, 'business', NULL, card, left_out);
  IF was IS NULL OR own IS NULL OR (was->>'fee')::bigint IS DISTINCT FROM p.amount_platform_fee::bigint OR (was->>'net')::bigint IS DISTINCT FROM p.amount_to_payee::bigint THEN
    RETURN jsonb_build_object('error', 'NOT_CLEAR'); END IF;

  c := jsonb_build_object(
    'from', jsonb_build_object('fee_basis', 'pantopus', 'fee_pct', p.fee_pct, 'card_fee_by', m->>'card_fee_by', 'tip_card_fee_by', m->>'tip_card_fee_by',
      'fee_cents', was->'fee', 'card_fee_cents', was->'card', 'to_payee_cents', was->'net'),
    'to', jsonb_build_object('fee_basis', 'own', 'fee_pct', p_own_pct, 'card_fee_by', 'business', 'fee_cents', own->'fee', 'card_fee_cents', own->'card', 'to_payee_cents', own->'net'),
    'paid', CASE WHEN paid_out THEN 'wallet' ELSE 'payment' END, 'left_out_cents', left_out, 'own_share_cents', own->'net', 'card_fee_cents', card, 'card_fee_source', source);
  cents := CASE WHEN paid_out THEN public.fee_correction_kept(p, c, back) - (p.amount_to_payee - coalesce(recovered, 0)) ELSE (own->>'net')::bigint - (was->>'net')::bigint END;
  -- Fee and card fee together, never the percent alone.
  IF cents <= 0 THEN RETURN jsonb_build_object('error', 'NOT_LOWER'); END IF;
  RETURN c || jsonb_build_object('cents', cents, 'tip_card_fee_cents', own->'tip_card');
END $$;

-- ── The question and the decision ───────────────────────────

-- The terms and the question as they are now, for a page. Writes nothing.
CREATE FUNCTION public.fee_case_look(p_payment_id uuid, p_own_pct numeric, p_card_fee_cents integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('terms', public.fee_correction_terms(p, p_own_pct, p_card_fee_cents, 'estimate'),
    'in_time', p.captured_at > now() - interval '90 days',
    'case', (SELECT to_jsonb(i) FROM public."GigIncident" i WHERE i.type = 'fee_case' AND i.subject = 'payment:' || p.id))
  FROM public."Payment" p WHERE p.id = p_payment_id
$$;

-- One question for each payment: a second press reads the first. After a no it may be asked once more, in new words; after a yes never again.
CREATE FUNCTION public.fee_case_ask(p_payment_id uuid, p_business_user_id uuid, p_user_id uuid, p_reason text, p_way text, p_due_at timestamptz,
  p_own_pct numeric, p_card_fee_cents integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p public."Payment"; i public."GigIncident"; said text := btrim(coalesce(p_reason, '')); terms jsonb; d jsonb; r jsonb; words text;
BEGIN
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR p.gig_id IS NOT NULL OR coalesce(p.metadata->>'business_user_id', p.payee_id::text) IS DISTINCT FROM p_business_user_id::text THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF char_length(said) NOT BETWEEN 5 AND 500 OR p_way IS NULL OR p_way NOT IN ('bought_before', 'customer_list', 'own_link', 'other') OR p_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'WORDS'); END IF;
  SELECT * INTO i FROM public."GigIncident" WHERE type = 'fee_case' AND subject = 'payment:' || p.id FOR UPDATE;
  IF i.id IS NOT NULL AND i.status = 'open' THEN RETURN jsonb_build_object('case', to_jsonb(i), 'first', false); END IF;
  IF p.metadata ? 'fee_correction' THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'ANSWERED'); END IF;
  IF p.captured_at IS NULL OR p.captured_at <= now() - interval '90 days' THEN RETURN jsonb_build_object('error', 'TOO_LATE'); END IF;
  terms := public.fee_correction_terms(p, p_own_pct, p_card_fee_cents, 'estimate');
  -- (A refund or payout that runs right now only makes the answer wait.)
  IF terms ? 'error' AND terms->>'error' <> 'BUSY' THEN RETURN terms; END IF;
  d := jsonb_build_object('business_user_id', p_business_user_id, 'way', p_way, 'reason', said, 'asked_by', p_user_id, 'asked_at', now(), 'round', 1);
  IF i.id IS NOT NULL THEN
    r := i.description::jsonb;
    words := lower(regexp_replace(r->>'reason', '\W+', '', 'g'));
    IF (r->>'round')::integer >= 2 THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'ASKED_TWICE'); END IF;
    IF words = lower(regexp_replace(said, '\W+', '', 'g')) THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'SAME_WORDS'); END IF;
    d := d || jsonb_build_object('round', 2, 'before', (r - 'business_user_id') || jsonb_build_object('answer', i.resolution::jsonb->'answer'));
    UPDATE public."GigIncident" SET status = 'open', description = d::text, reported_by = p_user_id, due_at = p_due_at, owner_user_id = NULL, resolved_at = NULL, resolved_by = NULL,
      resolution = (i.resolution::jsonb - 'answer')::text WHERE id = i.id RETURNING * INTO i;
  ELSE
    INSERT INTO public."GigIncident" (type, subject, status, reported_by, description, due_at)
      VALUES ('fee_case', 'payment:' || p.id, 'open', p_user_id, d::text, p_due_at) RETURNING * INTO i;
  END IF;
  RETURN jsonb_build_object('case', to_jsonb(i), 'first', true);
END $$;

-- The answer of one person at Pantopus. A yes is the whole correction in one transaction; everybody who comes later reads the answer that stands.
CREATE FUNCTION public.fee_case_decide(p_payment_id uuid, p_admin_id uuid, p_round integer, p_yes boolean, p_note text, p_own_pct numeric,
  p_card_fee_cents integer, p_card_fee_source text, p_terms_version text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE p public."Payment"; i public."GigIncident"; tx public."WalletTransaction"; d jsonb; c jsonb; m jsonb; whole jsonb; note text := btrim(coalesce(p_note, ''));
  business uuid; payer uuid; stamp text := to_char(clock_timestamp() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF p_admin_id IS NULL OR p_yes IS NULL OR char_length(note) NOT BETWEEN 5 AND 500 THEN RETURN jsonb_build_object('error', 'WORDS'); END IF;
  -- The customer's record before the payment, as reserve_business_introduction locks them.
  SELECT payer_id, coalesce(metadata->>'business_user_id', payee_id::text)::uuid INTO payer, business FROM public."Payment" WHERE id = p_payment_id;
  IF p_yes AND payer IS NOT NULL THEN PERFORM 1 FROM public."BusinessCustomer" WHERE business_user_id = business AND user_id = payer FOR UPDATE; END IF;
  IF p_yes THEN PERFORM 1 FROM public."BusinessQuote" q WHERE q.deposit_invoice_id = (SELECT sold_id FROM public."Payment" WHERE id = p_payment_id AND sold_type = 'invoice') FOR UPDATE; END IF;
  SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
  SELECT * INTO i FROM public."GigIncident" WHERE type = 'fee_case' AND subject = 'payment:' || p_payment_id FOR UPDATE;
  IF p.id IS NULL OR i.id IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  IF i.status <> 'open' THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'ANSWERED'); END IF;
  d := i.description::jsonb;
  IF (d->>'round')::integer IS DISTINCT FROM p_round THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'CHANGED'); END IF;
  IF i.owner_user_id IS NOT NULL AND i.owner_user_id <> p_admin_id THEN RETURN jsonb_build_object('case', to_jsonb(i), 'error', 'TAKEN'); END IF;

  IF p_yes THEN
    -- Anything that moves this money right now goes first.
    IF p.payment_status IN ('transfer_scheduled', 'transfer_pending', 'refund_pending')
      OR EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = p.id AND status IN ('pending', 'requires_action'))
      OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
      RETURN jsonb_build_object('error', 'BUSY'); END IF;
    c := public.fee_correction_terms(p, p_own_pct, p_card_fee_cents, p_card_fee_source);
    IF c ? 'error' THEN RETURN c; END IF;
    c := c || jsonb_build_object('reason', note, 'terms_version', p_terms_version, 'case', i.id, 'by', p_admin_id, 'at', stamp);
    m := coalesce(p.metadata, '{}') || jsonb_build_object('fee_correction', c - 'tip_card_fee_cents');
    IF c->>'paid' = 'wallet' THEN
      tx := public.wallet_credit(p.payee_id, (c->>'cents')::bigint, 'adjustment', 'Fee corrected', p.id, NULL, NULL, NULL, ('fee-correction:' || p.id)::varchar,
        jsonb_build_object('fee_correction', true, 'sold_type', p.sold_type));
      IF tx.payment_id IS DISTINCT FROM p.id OR tx.user_id IS DISTINCT FROM p.payee_id OR tx.amount IS DISTINCT FROM (c->>'cents')::bigint OR tx.direction <> 'credit' THEN
        RAISE EXCEPTION 'The fee correction does not match its wallet entry' USING ERRCODE = 'PT409'; END IF;
      UPDATE public."Payment" SET metadata = m, updated_at = clock_timestamp() WHERE id = p.id;
    ELSE
      -- As if it had been priced for the business's own customer (stripeService.priceSale and settleCardFeeShare).
      m := (m - 'tip_card_fee_by') || jsonb_build_object('card_fee_by', 'business', 'card_fee_cents', c->'card_fee_cents', 'business_card_fee_cents', c->'to'->'card_fee_cents',
        'tip_card_fee_cents', c->'tip_card_fee_cents', 'card_fee_source', c->'card_fee_source', 'card_fee_reported_at', coalesce(nullif(btrim(m->>'card_fee_reported_at'), ''), stamp));
      IF m ? 'original_to_payee_cents' THEN
        whole := public.fee_correction_share(p, p_own_pct, 'business', NULL, (c->>'card_fee_cents')::bigint, 0);
        m := m || jsonb_build_object('original_platform_fee_cents', whole->'fee', 'original_to_payee_cents', whole->'net');
      END IF;
      UPDATE public."Payment" SET fee_basis = 'own', fee_pct = p_own_pct, amount_platform_fee = (c->'to'->>'fee_cents')::integer, amount_to_payee = (c->'to'->>'to_payee_cents')::integer,
        amount_processing_fee = (c->>'card_fee_cents')::integer, metadata = m, updated_at = clock_timestamp() WHERE id = p.id;
    END IF;
    -- Later sales to this customer follow. Those already agreed keep their fee.
    IF payer IS NOT NULL THEN UPDATE public."BusinessCustomer" SET first_basis = 'own', updated_at = now() WHERE business_user_id = business AND user_id = payer; END IF;
    -- So does the final bill of a quote whose deposit this is, if it is made from now on. One that was sent keeps the basis it has (invoicePayments.startPayment).
    IF p.sold_type = 'invoice' THEN UPDATE public."BusinessQuote" SET fee_basis = 'own', updated_at = now() WHERE deposit_invoice_id = p.sold_id AND fee_basis = 'pantopus'; END IF;
  END IF;

  UPDATE public."GigIncident" SET status = 'resolved', resolved_at = clock_timestamp(), resolved_by = p_admin_id, owner_user_id = coalesce(owner_user_id, p_admin_id),
    resolution = (coalesce(nullif(resolution, ''), '{}')::jsonb || jsonb_build_object('answer', jsonb_build_object('yes', p_yes, 'note', note, 'by', p_admin_id, 'at', stamp,
      'cents', CASE WHEN p_yes THEN c->'cents' END)))::text WHERE id = i.id RETURNING * INTO i;
  RETURN jsonb_build_object('case', to_jsonb(i), 'correction', c, 'payee_id', p.payee_id);
END $$;

-- ── Afterwards ──────────────────────────────────────────────

-- A refund after a correction that went to the wallet. These lines go into settle_payment_refund_wallet right before it compares with what it took back already;
-- the rest of it, in whichever newest form this database has, stays as it is. Two forms are known: with a bank's disputes (20261231130737) and without.
-- Anything else stops this file, and nothing of it is applied.
DO $do$
DECLARE
  definition text := pg_get_functiondef('public.settle_payment_refund_wallet(uuid)'::regprocedure);
  compares text := 'IF target<paid THEN RAISE EXCEPTION ''Refund recovery amount cannot regress''';
  place text := CASE WHEN position(' ELS' || compares IN definition) > 0 THEN ' IF p.dispute IS NOT NULL THEN' || chr(10) ELSE ' ' || compares END;
  more text := ' -- A fee that was corrected after the payout (20261231130739): of both credits together only what an own sale would have left stays.' || chr(10)
    || ' IF credit.id IS NOT NULL AND p.metadata->''fee_correction''->>''paid''=''wallet'' THEN' || chr(10)
    || '  target:=greatest(CASE WHEN to_jsonb(p)->>''dispute'' IS NULL THEN paid END,credit.amount+(p.metadata->''fee_correction''->>''cents'')::bigint' || chr(10)
    || '   -public.fee_correction_kept(p,p.metadata->''fee_correction'',coalesce(p.refunded_amount,0)));' || chr(10)
    || ' END IF;' || chr(10);
BEGIN
  IF (length(definition) - length(replace(definition, compares, ''))) / length(compares) <> 1 OR (length(definition) - length(replace(definition, place, ''))) / length(place) <> 1
    OR position(place IN definition) > position(compares IN definition) OR position('fee_correction' IN definition) > 0 THEN
    RAISE EXCEPTION 'settle_payment_refund_wallet is not the one this migration knows'; END IF;
  EXECUTE replace(definition, place, more || place);
END $do$;

-- The bill for the rest of a booking has its deposit's basis. After a correction a new bill is an own customer's, and one that was made before keeps its own:
-- link_booking_balance still asks that the bill and the caller say the same. One line of it changes; anything but the body this file knows stops it.
DO $do$
DECLARE
  definition text := pg_get_functiondef('public.link_booking_balance(uuid, uuid, uuid, timestamptz, uuid, uuid, uuid, integer, text)'::regprocedure);
  place text := 'OR p.fee_basis IS DISTINCT FROM p_basis';
BEGIN
  IF (length(definition) - length(replace(definition, place, ''))) / length(place) <> 1 OR position('fee_correction' IN definition) > 0 THEN
    RAISE EXCEPTION 'link_booking_balance is not the one this migration knows'; END IF;
  EXECUTE replace(definition, place, 'OR (p.fee_basis IS DISTINCT FROM p_basis AND NOT coalesce(p.metadata ? ''fee_correction'', false))');
END $do$;

-- A correction stands for ever. Whoever writes the whole metadata as it was read before the correction keeps everything else they wrote.
CREATE FUNCTION public.keep_fee_correction() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE kept text[] := ARRAY['fee_correction', 'card_fee_by', 'tip_card_fee_by', 'card_fee_cents', 'business_card_fee_cents', 'tip_card_fee_cents', 'card_fee_source', 'card_fee_reported_at',
  'repriced_refunded_amount', 'repriced_tax_cents', 'repriced_withheld_tax_cents', 'original_platform_fee_cents', 'original_to_payee_cents'];
BEGIN
  NEW.metadata := (coalesce(NEW.metadata, '{}') - kept) || (SELECT jsonb_object_agg(key, value) FROM jsonb_each(OLD.metadata) WHERE key = ANY (kept));
  NEW.fee_basis := OLD.fee_basis; NEW.fee_pct := OLD.fee_pct; NEW.amount_platform_fee := OLD.amount_platform_fee; NEW.amount_to_payee := OLD.amount_to_payee;
  NEW.amount_processing_fee := OLD.amount_processing_fee;
  RETURN NEW;
END $$;
-- (First of the triggers by its name, so that the others see the payment as it will be.)
CREATE TRIGGER a_keep_fee_correction BEFORE UPDATE ON public."Payment" FOR EACH ROW
  WHEN (OLD.metadata ? 'fee_correction' AND NEW.metadata->'fee_correction' IS DISTINCT FROM OLD.metadata->'fee_correction') EXECUTE FUNCTION public.keep_fee_correction();

REVOKE ALL ON FUNCTION public.fee_correction_share(public."Payment", numeric, text, text, bigint, bigint), public.fee_correction_kept(public."Payment", jsonb, bigint),
  public.fee_correction_terms(public."Payment", numeric, integer, text), public.fee_case_look(uuid, numeric, integer),
  public.fee_case_ask(uuid, uuid, uuid, text, text, timestamptz, numeric, integer), public.fee_case_decide(uuid, uuid, integer, boolean, text, numeric, integer, text, text),
  public.keep_fee_correction() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fee_case_look(uuid, numeric, integer), public.fee_case_ask(uuid, uuid, uuid, text, text, timestamptz, numeric, integer),
  public.fee_case_decide(uuid, uuid, integer, boolean, text, numeric, integer, text, text) TO service_role;
COMMIT;
