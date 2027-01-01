-- Backwards compatible: yes. After 130050. Existing service signatures and
-- outcomes stay in place. No data changes on installation.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- An older worker writes the crew's yes directly. Returning no row makes it
-- reread and report a changed day. Keep the scheduled minimum decision intact.
CREATE OR REPLACE FUNCTION public.crew_day_guard_private_confirmation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.kind = 'offer' AND OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL
    AND NEW.confirmed_by = 'crew' AND (OLD.worth <> '{}'::jsonb OR NEW.worth <> '{}'::jsonb) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_guard_private_confirmation() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER crew_day_guard_private_confirmation
  BEFORE UPDATE OF confirmed_at, confirmed_by ON public."CrewDay"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_guard_private_confirmation();

CREATE OR REPLACE FUNCTION public.crew_day_confirm_early(p_day_id uuid, p_homes integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  sure integer;
  refused integer;
BEGIN
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' THEN
    RETURN 'closed';
  END IF;
  IF day.confirmed_at IS NOT NULL THEN
    RETURN 'already';
  END IF;
  -- Match sure.confirm even for an older server that still offers the button.
  IF day.worth <> '{}'::jsonb THEN RETURN 'closed'; END IF;
  -- The day lock may have taken us past the deadline. now() still reports the transaction start.
  IF day.status <> 'open' OR day.decide_by IS NULL OR day.decide_by <= clock_timestamp() THEN
    RETURN 'closed';
  END IF;
  -- NO KEY: a new row that only points at the visit, such as the invoice of a card being asked, is no change of it.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')
    ORDER BY id FOR NO KEY UPDATE NOWAIT;
  -- The same as rules.sure in the backend.
  SELECT count(*) FILTER (WHERE NOT off), count(*) FILTER (WHERE off) INTO sure, refused FROM (
    SELECT status IN ('booked', 'on_the_way') AND hold_state IS NOT DISTINCT FROM 'failed' AS off FROM public."CrewDayBooking"
      WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')) homes;
  IF sure = 0 OR sure < p_homes OR (p_homes IS NULL AND refused > 0) THEN
    RETURN 'fewer';
  END IF;
  -- Check again after locking and counting the homes. Record the same instant we checked.
  WITH decision AS (SELECT clock_timestamp() AS decided_at)
  UPDATE public."CrewDay" SET confirmed_at = decision.decided_at, confirmed_by = 'crew', updated_at = decision.decided_at
    FROM decision WHERE id = day.id AND decide_by > decision.decided_at;
  IF NOT FOUND THEN
    RETURN 'closed';
  END IF;
  RETURN 'confirmed';
END;
$$;

CREATE OR REPLACE FUNCTION public.crew_day_decide_held(p_day_id uuid, p_review_hours integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  held integer;
  earned bigint;
  least_homes integer;
  least_cents bigint;
  asking integer;
  proceeds boolean;
  checked_at timestamptz;
  expires_at timestamptz;
  complete boolean;
BEGIN
  -- The household's time to look is never shorter than a day.
  IF p_review_hours IS NULL OR p_review_hours < 24 OR p_review_hours > 168 THEN
    RAISE EXCEPTION 'CREW_DAY_REVIEW_HOURS' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.commitment <> 'conditional' OR day.confirmed_at IS NOT NULL
    OR day.decide_by IS NULL OR (day.min_homes IS NULL AND NOT day.worth ? 'min_proceeds_cents') OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    RETURN NULL;
  END IF;
  least_homes := coalesce(day.min_homes, 1);
  least_cents := coalesce((day.worth->>'min_proceeds_cents')::bigint, 0);
  proceeds := day.worth ? 'min_proceeds_cents';
  -- Count-only days retain their preparation window and original decision rule.
  IF (CASE WHEN proceeds THEN clock_timestamp() ELSE now() END) < day.decide_by - interval '20 minutes' THEN
    RETURN 'early';
  END IF;
  -- NO KEY: every change and removal still counts as busy, but not a new row that only points at the visit, such as the invoice of a card being asked.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' ORDER BY id FOR NO KEY UPDATE NOWAIT;
  PERFORM 1 FROM public."BusinessInvoice" WHERE id IN (
      SELECT invoice_id FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' AND invoice_id IS NOT NULL)
    ORDER BY id FOR SHARE;
  IF proceeds THEN
    -- Block new refund requests via their payment FK. A request already
    -- changing must finish before a later attempt can decide this day.
    PERFORM 1 FROM public."Payment" WHERE id IN (
      SELECT i.payment_id FROM public."CrewDayBooking" b JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
        WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND i.payment_id IS NOT NULL)
      ORDER BY id FOR UPDATE;
    PERFORM 1 FROM public."PaymentRefundRequest" r WHERE r.payment_id IN (
      SELECT i.payment_id FROM public."CrewDayBooking" b JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
        WHERE b.crew_day_id = p_day_id AND b.status = 'booked')
      ORDER BY r.id FOR SHARE NOWAIT;
    checked_at := clock_timestamp();
    IF checked_at < day.decide_by THEN RETURN 'early'; END IF;
  ELSE
    PERFORM 1 FROM public."Payment" WHERE id IN (
      SELECT i.payment_id FROM public."CrewDayBooking" b JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
        WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND i.payment_id IS NOT NULL)
      ORDER BY id FOR SHARE;
    checked_at := now();
  END IF;
  -- A home counts with its own invoice and its own payment, each pointing at the other two.
  WITH eligible AS (
    SELECT CASE WHEN proceeds THEN btrim(b.address_key, E' \t\r\n') ELSE b.id::text END AS home,
      t->>'location_revision' AS destination, btrim(p.stripe_payment_intent_id) AS authorization_id,
      least(p.authorization_expires_at, b.hold_expires_at) AS expires,
      p.amount_to_payee::bigint - CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus' THEN 0 ELSE b.tax_cents END AS net
    FROM public."CrewDayBooking" b
    JOIN public."BusinessInvoice" i ON i.id = b.invoice_id AND i.crew_day_booking_id = b.id
    JOIN public."Payment" p ON p.id = i.payment_id AND p.stripe_payment_intent_id = i.stripe_payment_intent_id
      AND p.sold_type = 'invoice' AND p.sold_id = i.id
      AND p.metadata->>'type' = 'invoice_payment' AND p.metadata->>'invoice_id' = i.id::text AND p.metadata->>'crew_day_booking_id' = b.id::text
    CROSS JOIN LATERAL (SELECT i.crew_visit_terms AS t, i.crew_visit_terms->'tax' AS tax,
      b.line_items#>'{0,tax_basis}' AS saved) terms
    WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND b.hold_state = 'placed'
      -- to the business of this day
      AND i.business_user_id = day.business_user_id AND p.payee_id = day.business_user_id
      -- from this household: its account, or the guest whose card was saved (also when they made an account since)
      AND CASE WHEN b.household_user_id IS NOT NULL AND b.card_customer_id IS NULL
        THEN p.payer_id = b.household_user_id AND i.recipient_user_id = b.household_user_id
        ELSE p.payer_id IS NULL AND p.is_guest AND i.recipient_user_id IS NULL AND i.guest_token_hash IS NOT NULL
          AND p.metadata->>'guest_ref' = left(i.guest_token_hash, 32) AND lower(i.guest_email) = lower(b.contact_email) END
      -- exactly what was agreed, held and nothing else
      AND b.price_cents > 0 AND i.total_cents = b.price_cents AND p.amount_total = b.price_cents AND lower(p.currency) = 'usd' AND lower(i.currency) = 'usd'
      AND i.status IN ('sent', 'viewed', 'overdue')
      AND p.payment_status = 'authorized' AND p.captured_at IS NULL AND coalesce(p.refunded_amount, 0) = 0
      AND p.dispute_id IS NULL AND p.dispute_status IS NULL
      AND NOT EXISTS (SELECT 1 FROM public."PaymentRefundRequest" r WHERE r.payment_id = p.id AND r.status IN ('pending', 'requires_action'))
      -- through the visit and the time to look, by the payment's own date and by the one the visit carries
      AND p.authorization_expires_at > checked_at AND b.hold_expires_at IS NOT NULL
      AND least(p.authorization_expires_at, b.hold_expires_at) >= ((b.service_date + b.window_end) AT TIME ZONE day.timezone) + make_interval(hours => p_review_hours)
      AND (NOT proceeds OR (
        -- A placed hold changes the booking stamp. Compare the accepted terms
        -- with the work, payer and settlement that still stand on this visit.
        btrim(b.address_key, E' \t\r\n') <> '' AND b.consent_at IS NOT NULL AND b.quote_accepted_at IS NOT NULL
        AND b.hold_failure IS NULL AND b.hold_claimed_at IS NULL AND b.started_at IS NULL
        AND b.hold_expires_at > checked_at AND b.refunded_cents = 0 AND b.proposal->'letting_go' IS NULL
        AND b.extra IS NULL AND b.quote_scope IS NULL AND cardinality(b.add_on_ids) = 0
        AND btrim(b.payment_method_id) <> '' AND p.stripe_payment_method_id = b.payment_method_id
        AND btrim(p.stripe_payment_intent_id) <> '' AND btrim(p.stripe_customer_id) <> ''
        AND CASE WHEN b.card_customer_id IS NULL THEN
          b.household_user_id IS NOT NULL AND NOT p.is_guest AND i.guest_token_hash IS NULL AND p.metadata->>'guest_ref' IS NULL
          ELSE p.is_guest AND p.stripe_customer_id = b.card_customer_id AND btrim(i.guest_token_hash) <> '' END
        AND p.metadata->>'way_in' = 'crew_day' AND p.metadata->>'business_user_id' = day.business_user_id::text
        AND p.gig_id IS NULL AND coalesce(p.tip_cents, 0) = 0 AND p.refunded_amount = 0
        AND p.amount_subtotal = b.price_cents AND i.paid_at IS NULL AND i.way_in = 'invoice'
        AND i.tips_on = false AND i.tip_cents = 0 AND i.discount_cents = 0
        AND t->>'day_version' IS NOT NULL AND t->>'booking_version' IS NOT NULL
        AND saved->>'agreement' ~ '^[a-f0-9]{64}$'
        AND t->'v' = '1'::jsonb AND t->>'booking_id' = b.id::text AND t->>'day_id' = day.id::text
        AND t->>'option_id' = b.option_id AND t->'quote_no' = to_jsonb(b.quote_no) AND b.quote_no > 0
        AND saved->'quote_no' = t->'quote_no' AND saved->'package_revision' = t->'package_revision'
        AND saved->>'location_revision' = t->>'location_revision'
        AND t->>'location_revision' ~ '^[a-f0-9]{64}$'
        AND jsonb_array_length(b.line_items) = 1 AND b.line_items#>>'{0,kind}' = 'option'
        AND b.line_items#>>'{0,id}' = b.option_id AND b.line_items#>'{0,price_cents}' = to_jsonb(b.price_cents)
        AND EXISTS (SELECT FROM jsonb_array_elements(day.price_options) opt WHERE opt->>'id' = b.option_id
          AND opt->'price_cents' = to_jsonb(b.price_cents) AND opt->'needs_look' IS DISTINCT FROM 'true'::jsonb
          AND opt->>'package' IS NOT DISTINCT FROM b.line_items#>>'{0,scope,package}'
          AND opt->>'package' IS NOT DISTINCT FROM saved->>'package'
          AND CASE WHEN opt->>'package' IS NULL THEN t->'package_revision' = 'null'::jsonb
            ELSE t->>'package_revision' ~ '^[a-f0-9]{64}$' END)
        -- 130030 validates the invoice on insert and makes its terms immutable.
        -- Only the check time may differ on the booking's saved tax decision.
        AND CASE WHEN jsonb_typeof(saved->'tax') = 'object' AND jsonb_typeof(tax) = 'object'
          THEN saved#>>'{tax,checked_at}' IS NOT NULL AND tax - 'checked_at' = (saved->'tax') - 'checked_at' ELSE false END
        AND tax->>'service' = day.service AND tax->>'service_date' = b.service_date::text
        AND tax->>'tax_collected_by' IN ('crew','pantopus')
        AND tax->'tax_rate_bp' = to_jsonb(day.tax_rate_bp)
        AND i.tax_cents = b.tax_cents AND i.subtotal_cents::bigint + i.tax_cents = i.total_cents
        AND tax->'pretax_cents' = to_jsonb(i.subtotal_cents) AND tax->'tax_cents' = to_jsonb(i.tax_cents)
        AND tax->'total_cents' = to_jsonb(i.total_cents)
        AND p.metadata->'tax_collected_by' = tax->'tax_collected_by'
        AND p.metadata->'tax_rate_bp' = tax->'tax_rate_bp'
        AND p.metadata->'pretax_cents' = tax->'pretax_cents' AND p.metadata->'tax_cents' = tax->'tax_cents'
        AND saved->'fees' = jsonb_build_object('fee_basis', i.fee_basis, 'fee_pct', t->'fee_pct', 'card_fee_by', t->>'card_fee_by')
        AND t->>'fee_basis' IN ('own','pantopus') AND t->>'fee_basis' = i.fee_basis AND p.fee_basis = i.fee_basis
        AND t->'fee_pct' = to_jsonb(p.fee_pct) AND p.fee_pct BETWEEN 0 AND 100
        AND p.amount_platform_fee = i.fee_cents AND i.fee_cents = floor(i.subtotal_cents::numeric * p.fee_pct / 100)
        AND t->>'card_fee_by' IN ('business','pantopus') AND p.metadata->'card_fee_by' = t->'card_fee_by'
        -- Only marked authorizations attest to this provisional cost. Both
        -- bearers round half up. Only a business-borne fee reduces the payout.
        AND p.metadata->'visit_fee_check' = '1'::jsonb
        AND p.metadata->>'card_fee_source' = 'estimate'
        AND p.metadata->>'card_fee_reported_at' IS NULL
        AND p.amount_processing_fee = (p.amount_total::bigint * 29 + 500) / 1000 + 30
        AND p.metadata->'card_fee_cents' = to_jsonb(p.amount_processing_fee)
        AND p.metadata->'business_card_fee_cents' =
          to_jsonb(CASE WHEN t->>'card_fee_by' = 'business' THEN p.amount_processing_fee ELSE 0 END)
        AND p.amount_to_payee >= 0
        AND p.amount_to_payee = p.amount_total::bigint - p.amount_platform_fee
          - CASE WHEN t->>'card_fee_by' = 'business' THEN p.amount_processing_fee ELSE 0 END
          - CASE WHEN tax->>'tax_collected_by' = 'pantopus' THEN b.tax_cents ELSE 0 END
      ))
  ), homes AS (
    -- A destination contributes once, at the lower net if valid holds differ.
    SELECT home, min(net) AS net, min(expires) AS expires, count(DISTINCT destination) AS destinations
    FROM eligible GROUP BY home
  )
  SELECT count(*), coalesce(sum(net), 0), min(expires),
    NOT proceeds OR (bool_and(destinations = 1)
      AND (SELECT count(DISTINCT authorization_id) FROM eligible) =
        (SELECT count(*) FROM public."CrewDayBooking" WHERE crew_day_id = day.id AND status = 'booked' AND hold_state = 'placed'))
    INTO held, earned, expires_at, complete FROM homes;
  IF complete AND held >= least_homes AND earned >= least_cents THEN
    WITH decision AS (SELECT CASE WHEN proceeds THEN clock_timestamp() ELSE checked_at END AS at)
    UPDATE public."CrewDay" SET confirmed_at = decision.at, confirmed_by = 'minimum', updated_at = decision.at
      FROM decision WHERE id = day.id AND (NOT proceeds OR (decision.at >= day.decide_by AND decision.at < expires_at));
    IF FOUND THEN RETURN 'confirmed'; END IF;
  END IF;
  IF checked_at < day.decide_by THEN
    RETURN 'early';
  END IF;
  SELECT count(*) INTO asking FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status = 'booked' AND hold_state IS DISTINCT FROM 'placed' AND hold_claimed_at > checked_at - interval '15 minutes';
  -- What a card that is being asked would bring isn't known yet: with proceeds to reach, any of them is waited for.
  IF asking > 0 AND held + asking >= least_homes AND checked_at < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met', cancelled_at = checked_at, updated_at = checked_at
    WHERE id = day.id;
  RETURN 'short';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_confirm_early(uuid,integer), public.crew_day_decide_held(uuid,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_confirm_early(uuid,integer), public.crew_day_decide_held(uuid,integer)
  TO service_role;

COMMIT;
