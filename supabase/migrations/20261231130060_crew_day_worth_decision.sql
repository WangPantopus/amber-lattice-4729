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

-- One service attempt only. Take this before reloading the day and checking
-- every placed card. Row identities and versions cover writes that do not
-- maintain updated_at. Include time-dependent validity across a lock wait.
CREATE OR REPLACE FUNCTION public.crew_day_worth_revision(p_day_id uuid)
RETURNS text
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  WITH stamp AS (SELECT clock_timestamp() AS at), visits AS (
    SELECT b.id, b.status, b.xmin::text AS version, b.ctid::text AS row_id, b.hold_expires_at,
      i.id AS invoice, i.xmin::text AS invoice_version, i.ctid::text AS invoice_row,
      p.id AS payment, p.xmin::text AS payment_version, p.ctid::text AS payment_row, p.authorization_expires_at
    FROM public."CrewDayBooking" b
    LEFT JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
    LEFT JOIN public."Payment" p ON p.id = i.payment_id
    WHERE b.crew_day_id = p_day_id AND b.status IN ('question','waitlisted','price_pending','price_offered','booked','new_dates','on_the_way','done','paid','payment_failed')
  )
  SELECT encode(sha256(convert_to(jsonb_build_array(
    d.id, d.xmin::text, d.ctid::text, stamp.at >= d.decide_by + interval '30 minutes',
    (SELECT jsonb_agg(jsonb_build_array(v.id, v.status, v.version, v.row_id, v.hold_expires_at > stamp.at,
        v.invoice, v.invoice_version, v.invoice_row, v.payment, v.payment_version, v.payment_row,
        v.authorization_expires_at > stamp.at) ORDER BY v.id) FROM visits v),
    (SELECT jsonb_agg(jsonb_build_array(r.id, r.xmin::text, r.ctid::text) ORDER BY r.id)
      FROM public."PaymentRefundRequest" r WHERE r.payment_id IN (SELECT payment FROM visits)),
    (SELECT jsonb_agg(jsonb_build_array(r.provider_refund_id, r.xmin::text, r.ctid::text) ORDER BY r.provider_refund_id)
      FROM public."PaymentRefundReceipt" r WHERE r.payment_id IN (SELECT payment FROM visits)),
    (SELECT jsonb_agg(jsonb_build_array(r.id, r.xmin::text, r.ctid::text) ORDER BY r.id)
      FROM public."Refund" r WHERE r.payment_id IN (SELECT payment FROM visits))
  )::text, 'UTF8')), 'hex')
  FROM public."CrewDay" d CROSS JOIN stamp
  WHERE d.id = p_day_id AND d.kind = 'offer' AND d.status = 'open' AND d.commitment = 'conditional'
    AND d.confirmed_at IS NULL AND d.decide_by IS NOT NULL AND d.pilot->>'minimum' = 'held'
    AND d.worth ? 'min_proceeds_cents';
$$;

CREATE OR REPLACE FUNCTION public.crew_day_decide_worth(
  p_day_id uuid, p_review_hours integer, p_revision text, p_verified boolean)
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
  checked_at timestamptz;
  expires_at timestamptz;
  complete boolean;
  invoices uuid[];
  payments uuid[];
BEGIN
  IF p_verified IS NULL OR p_revision IS NULL OR p_revision !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  -- The household's time to look is never shorter than a day.
  IF p_review_hours IS NULL OR p_review_hours < 24 OR p_review_hours > 168 THEN
    RAISE EXCEPTION 'CREW_DAY_REVIEW_HOURS' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.commitment <> 'conditional' OR day.confirmed_at IS NOT NULL
    OR day.decide_by IS NULL OR NOT day.worth ? 'min_proceeds_cents' OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    RETURN NULL;
  END IF;
  least_homes := coalesce(day.min_homes, 1);
  least_cents := (day.worth->>'min_proceeds_cents')::bigint;
  -- A visit can become a question or return to booked without a new
  -- admission. Lock every current row in order before reading the union.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id ORDER BY id FOR NO KEY UPDATE NOWAIT;
  SELECT array_agg(invoice_id) INTO invoices FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status IN ('question','waitlisted','price_pending','price_offered','booked','new_dates','on_the_way','done','paid','payment_failed')
      AND invoice_id IS NOT NULL;
  PERFORM 1 FROM public."BusinessInvoice" WHERE id = ANY(invoices) ORDER BY id FOR SHARE;
  SELECT array_agg(payment_id) INTO payments FROM public."BusinessInvoice" WHERE id = ANY(invoices);
  -- FOR UPDATE also blocks additions through the refund foreign keys.
  PERFORM 1 FROM public."Payment" WHERE id = ANY(payments) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public."PaymentRefundRequest" WHERE payment_id = ANY(payments) ORDER BY id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."PaymentRefundReceipt" WHERE payment_id = ANY(payments) ORDER BY provider_refund_id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."Refund" WHERE payment_id = ANY(payments) ORDER BY id FOR SHARE NOWAIT;
  IF public.crew_day_worth_revision(p_day_id) IS DISTINCT FROM p_revision THEN RETURN NULL; END IF;
  checked_at := clock_timestamp();
  IF checked_at < day.decide_by THEN RETURN 'early'; END IF;
  -- Closing reaches more visits than qualifying. An unknown release,
  -- including a disputed or already charged authorization, is not a refusal.
  IF EXISTS (
    SELECT FROM public."CrewDayBooking" b
    LEFT JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
    LEFT JOIN public."Payment" p ON p.id = i.payment_id
    WHERE b.crew_day_id = p_day_id AND b.status IN ('question','waitlisted','price_pending','price_offered','booked','new_dates','on_the_way','done','paid','payment_failed')
      AND (
        b.started_at IS NOT NULL OR b.done_at IS NOT NULL OR b.paid_at IS NOT NULL OR b.refunded_cents <> 0
        OR b.hold_claimed_at IS NOT NULL OR b.charge_claimed_at IS NOT NULL
        OR b.extra ? 'claim' OR (b.extra ? 'holds' AND b.extra->'holds' <> '[]'::jsonb)
        OR b.proposal ?| ARRAY['claim','letting_go','late_holds']
        OR (b.status <> 'booked' AND b.hold_state IS NOT NULL)
        OR (b.hold_state IS DISTINCT FROM 'placed' AND (b.invoice_id IS NOT NULL OR b.hold_expires_at IS NOT NULL))
        OR b.status IN ('done','paid','payment_failed')
        OR (b.hold_state = 'placed' AND (
          b.status = 'booked' AND b.price_cents > 0 AND b.hold_expires_at IS NOT NULL
          AND i.id = b.invoice_id AND i.crew_day_booking_id = b.id AND i.business_user_id = day.business_user_id
          AND i.status IN ('sent','viewed','overdue') AND i.paid_at IS NULL AND i.total_cents = b.price_cents
          AND p.id = i.payment_id AND p.payee_id = day.business_user_id AND p.amount_total = b.price_cents
          AND lower(p.currency) = 'usd' AND lower(i.currency) = 'usd'
          AND p.sold_type = 'invoice' AND p.sold_id = i.id AND p.payment_status = 'authorized'
          AND p.metadata->>'type' = 'invoice_payment' AND p.metadata->>'invoice_id' = i.id::text
          AND p.metadata->>'crew_day_booking_id' = b.id::text
          AND btrim(p.stripe_payment_intent_id) <> '' AND p.stripe_payment_intent_id = i.stripe_payment_intent_id
          AND btrim(p.stripe_customer_id) <> '' AND btrim(b.payment_method_id) <> ''
          AND p.stripe_payment_method_id = b.payment_method_id
          AND CASE WHEN b.card_customer_id IS NULL THEN
            NOT p.is_guest AND p.payer_id = b.household_user_id AND i.recipient_user_id = b.household_user_id
              AND i.guest_token_hash IS NULL AND p.metadata->>'guest_ref' IS NULL
            ELSE p.is_guest AND p.stripe_customer_id = b.card_customer_id AND p.payer_id IS NULL
              AND i.recipient_user_id IS NULL AND btrim(i.guest_token_hash) <> ''
              AND p.metadata->>'guest_ref' = left(i.guest_token_hash, 32) AND lower(i.guest_email) = lower(b.contact_email) END
          AND p.captured_at IS NULL AND p.refunded_amount = 0 AND p.dispute_id IS NULL AND p.dispute_status IS NULL
          AND NOT EXISTS (SELECT FROM public."PaymentRefundRequest" r WHERE r.payment_id = p.id AND r.status NOT IN ('failed','canceled'))
          AND NOT EXISTS (SELECT FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status NOT IN ('failed','canceled'))
          AND NOT EXISTS (SELECT FROM public."Refund" r WHERE r.payment_id = p.id AND (r.refund_status IN ('failed','canceled')) IS NOT TRUE)
        ) IS NOT TRUE)
      )
  ) THEN RETURN NULL; END IF;
  -- A failed current check can only close the day, after the recovery window.
  -- Never pass unverified terms into the positive decision.
  IF p_verified THEN
    -- A home counts with its own invoice and its own payment, each pointing at the other two.
    WITH eligible AS (
      SELECT btrim(b.address_key, E' \t\r\n') AS home,
        t->>'location_revision' AS destination, btrim(p.stripe_payment_intent_id) AS authorization_id,
        least(p.authorization_expires_at, b.hold_expires_at) AS expires,
        p.amount_to_payee::bigint - CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus' THEN 0 ELSE b.tax_cents END AS net
      FROM public."CrewDayBooking" b
      JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
      JOIN public."Payment" p ON p.id = i.payment_id
      CROSS JOIN LATERAL (SELECT i.crew_visit_terms AS t, i.crew_visit_terms->'tax' AS tax,
        b.line_items#>'{0,tax_basis}' AS saved) terms
      WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND b.hold_state = 'placed'
        AND p.authorization_expires_at > checked_at AND b.hold_expires_at > checked_at
        AND least(p.authorization_expires_at, b.hold_expires_at) >= ((b.service_date + b.window_end) AT TIME ZONE day.timezone) + make_interval(hours => p_review_hours)
        AND b.service_date = day.service_date
        AND btrim(b.address_key, E' \t\r\n') <> '' AND b.consent_at IS NOT NULL AND b.quote_accepted_at IS NOT NULL
        AND b.hold_failure IS NULL AND b.extra IS NULL AND b.quote_scope IS NULL AND cardinality(b.add_on_ids) = 0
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
    ), homes AS (
      -- A destination contributes once, at the lower net if valid holds differ.
      SELECT home, min(net) AS net, min(expires) AS expires, count(DISTINCT destination) AS destinations
      FROM eligible GROUP BY home
    )
    SELECT count(*), coalesce(sum(net), 0), min(expires),
      (bool_and(destinations = 1) IS NOT FALSE
        AND (SELECT count(DISTINCT authorization_id) FROM eligible) =
          (SELECT count(*) FROM public."CrewDayBooking" WHERE crew_day_id = day.id AND status = 'booked' AND hold_state = 'placed'))
      INTO held, earned, expires_at, complete FROM homes;
    IF complete AND held >= least_homes AND earned >= least_cents THEN
      WITH decision AS (SELECT clock_timestamp() AS at)
      UPDATE public."CrewDay" SET confirmed_at = decision.at, confirmed_by = 'minimum', updated_at = decision.at
        FROM decision WHERE id = day.id AND decision.at >= day.decide_by AND decision.at < expires_at;
      IF FOUND THEN RETURN 'confirmed'; END IF;
      RETURN NULL;
    END IF;
  END IF;
  IF (NOT p_verified OR NOT complete) AND checked_at < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  -- Closing can release every card. Check the same attempt again, even for
  -- an external refusal, and take the time of the actual write.
  IF public.crew_day_worth_revision(p_day_id) IS DISTINCT FROM p_revision THEN RETURN NULL; END IF;
  WITH decision AS (SELECT clock_timestamp() AS at)
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met',
    cancelled_at = decision.at, updated_at = decision.at
    FROM decision WHERE id = day.id AND decision.at >= day.decide_by
      AND ((p_verified AND complete) OR decision.at >= day.decide_by + interval '30 minutes');
  IF FOUND THEN RETURN 'short'; END IF;
  RETURN NULL;
END;
$$;

-- Serialise entries with the decision, including questions and waitlists
-- whose normal admission would not have locked this day. For a system
-- release check the current row again, even for a worker retrying after a crash.
CREATE OR REPLACE FUNCTION public.crew_day_guard_worth_release()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  targets constant text[] := ARRAY['question','waitlisted','price_pending','price_offered','booked','new_dates','on_the_way'];
  day public."CrewDay";
  i public."BusinessInvoice";
  m jsonb;
  next_mark jsonb;
  release_key text;
  bill_id uuid;
  detaching boolean;
  changed_identity boolean;
  clearing boolean;
  iso_stamp constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}Z$';
  p public."Payment";
BEGIN
  IF NEW.status = ANY(targets) AND (TG_OP = 'INSERT' OR OLD.crew_day_id <> NEW.crew_day_id
      OR NOT OLD.status = ANY(targets)) THEN
    SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id AND worth ? 'min_proceeds_cents' FOR KEY SHARE;
    IF FOUND AND day.status = 'cancelled' AND day.cancelled_by = 'system' AND day.cancel_reason = 'minimum_not_met' THEN
      RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  -- Only a locked detach can originate an instruction. A later proposal
  -- write may record one notice, or remove the exact closed instruction.
  next_mark := NEW.proposal->'letting_go';
  IF TG_OP = 'INSERT' THEN
    IF next_mark ? 'release_key' OR (next_mark IS NOT NULL AND NEW.status = 'cancelled'
        AND NEW.cancelled_by = 'system' AND NEW.cancel_reason = 'minimum_not_met'
        AND EXISTS (SELECT FROM public."CrewDay" WHERE id = NEW.crew_day_id AND worth ? 'min_proceeds_cents'))
    THEN RETURN NULL; END IF;
    RETURN NEW;
  END IF;
  m := OLD.proposal->'letting_go';
  detaching := OLD.status = ANY(targets) AND NEW.status = 'cancelled'
    AND NEW.cancelled_by IS NOT DISTINCT FROM 'system' AND NEW.cancel_reason IS NOT DISTINCT FROM 'minimum_not_met';
  changed_identity := (NEW.id, NEW.crew_day_id, NEW.price_cents, NEW.payment_method_id,
      NEW.household_user_id, NEW.card_customer_id, NEW.contact_email)
    IS DISTINCT FROM (OLD.id, OLD.crew_day_id, OLD.price_cents, OLD.payment_method_id,
      OLD.household_user_id, OLD.card_customer_id, OLD.contact_email);
  -- Once the day falls short, the booked hold cannot be reassigned first
  -- and detached in a separate write with a different identity.
  IF NOT detaching AND OLD.status = 'booked' AND OLD.hold_state = 'placed'
    AND (changed_identity OR (NEW.invoice_id, NEW.hold_state, NEW.hold_expires_at)
      IS DISTINCT FROM (OLD.invoice_id, OLD.hold_state, OLD.hold_expires_at))
    AND EXISTS (SELECT FROM public."CrewDay" WHERE id = OLD.crew_day_id AND worth ? 'min_proceeds_cents'
      AND status = 'cancelled' AND cancelled_by = 'system' AND cancel_reason = 'minimum_not_met')
  THEN RETURN NULL; END IF;
  IF NOT detaching AND NOT (
      (m ? 'release_key') IS TRUE OR (next_mark ? 'release_key') IS TRUE
      OR ((m IS NOT NULL OR next_mark IS NOT NULL) AND (
        (OLD.status = 'cancelled' AND OLD.cancelled_by IS NOT DISTINCT FROM 'system' AND OLD.cancel_reason IS NOT DISTINCT FROM 'minimum_not_met')
        OR (NEW.status = 'cancelled' AND NEW.cancelled_by IS NOT DISTINCT FROM 'system' AND NEW.cancel_reason IS NOT DISTINCT FROM 'minimum_not_met')))
    ) THEN RETURN NEW; END IF;

  SELECT * INTO day FROM public."CrewDay" WHERE id = OLD.crew_day_id AND worth ? 'min_proceeds_cents' FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    IF m ? 'release_key' OR next_mark ? 'release_key' THEN RETURN NULL; END IF;
    RETURN NEW;
  END IF;
  IF day.kind <> 'offer' OR day.status <> 'cancelled' OR day.cancelled_by IS DISTINCT FROM 'system'
    OR day.cancel_reason IS DISTINCT FROM 'minimum_not_met' OR day.confirmed_at IS NOT NULL
    OR changed_identity OR NEW.status <> 'cancelled'
    OR NEW.cancelled_by IS DISTINCT FROM 'system' OR NEW.cancel_reason IS DISTINCT FROM 'minimum_not_met'
    OR NEW.started_at IS NOT NULL OR NEW.done_at IS NOT NULL OR NEW.paid_at IS NOT NULL OR NEW.refunded_cents <> 0
    OR NEW.hold_claimed_at IS NOT NULL OR NEW.charge_claimed_at IS NOT NULL
    OR NEW.extra IS DISTINCT FROM OLD.extra OR NEW.proposal ?| ARRAY['claim','late_holds']
    OR OLD.started_at IS NOT NULL OR OLD.done_at IS NOT NULL OR OLD.paid_at IS NOT NULL OR OLD.refunded_cents <> 0
    OR OLD.hold_claimed_at IS NOT NULL OR OLD.charge_claimed_at IS NOT NULL
    OR OLD.extra ? 'claim' OR (OLD.extra ? 'holds' AND OLD.extra->'holds' <> '[]'::jsonb)
    OR OLD.proposal ?| ARRAY['claim','late_holds']
    OR (OLD.status <> 'booked' AND OLD.hold_state IS NOT NULL)
    OR (OLD.hold_state IS DISTINCT FROM 'placed' AND (OLD.invoice_id IS NOT NULL OR OLD.hold_expires_at IS NOT NULL))
  THEN RETURN NULL; END IF;

  clearing := next_mark IS NULL;
  IF detaching THEN
    IF m IS NOT NULL THEN RETURN NULL; END IF;
    IF OLD.hold_state IS DISTINCT FROM 'placed' THEN
      IF NEW.invoice_id IS NOT NULL OR NEW.hold_state IS DISTINCT FROM OLD.hold_state OR NEW.hold_expires_at IS NOT NULL
        OR NOT clearing THEN RETURN NULL; END IF;
      RETURN NEW;
    END IF;
    bill_id := OLD.invoice_id;
    m := next_mark;
    IF OLD.hold_expires_at IS NULL OR m IS DISTINCT FROM
        jsonb_build_object('invoice_id', bill_id, 'since', m->>'since', 'lost', true)
    THEN RETURN NULL; END IF;
  ELSE
    -- Never reconstruct a legacy or missing binding from today's payment.
    IF OLD.status <> 'cancelled' OR OLD.cancelled_by IS DISTINCT FROM 'system'
      OR OLD.cancel_reason IS DISTINCT FROM 'minimum_not_met'
      OR jsonb_typeof(m) IS DISTINCT FROM 'object'
      OR pg_input_is_valid(m->>'invoice_id', 'uuid') IS NOT TRUE
      OR (m->>'release_key' ~ '^[0-9a-f]{64}$') IS NOT TRUE
    THEN RETURN NULL; END IF;
    bill_id := (m->>'invoice_id')::uuid;
    IF (m - 'told_at') IS DISTINCT FROM jsonb_build_object('invoice_id', bill_id,
        'since', m->>'since', 'lost', true, 'release_key', m->>'release_key')
      OR (NOT clearing AND (jsonb_typeof(next_mark) IS DISTINCT FROM 'object'
        OR (next_mark - 'told_at') IS DISTINCT FROM (m - 'told_at')
        OR (m ? 'told_at' AND next_mark IS DISTINCT FROM m)))
    THEN RETURN NULL; END IF;
  END IF;
  IF NEW.invoice_id IS NOT NULL OR NEW.hold_state IS NOT NULL OR NEW.hold_expires_at IS NOT NULL
    OR (m->>'since' ~ iso_stamp) IS NOT TRUE OR NOT pg_input_is_valid(m->>'since', 'timestamptz')
  THEN RETURN NULL; END IF;
  IF NOT clearing THEN m := next_mark; END IF;
  IF m ? 'told_at' THEN
    IF jsonb_typeof(m->'told_at') IS DISTINCT FROM 'string' OR m->>'told_at' !~ iso_stamp
      OR NOT pg_input_is_valid(m->>'told_at', 'timestamptz') THEN RETURN NULL; END IF;
    IF (m->>'told_at')::timestamptz < (m->>'since')::timestamptz + interval '30 minutes'
      OR (m->>'told_at')::timestamptz > clock_timestamp() THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO i FROM public."BusinessInvoice" WHERE id = bill_id FOR SHARE NOWAIT;
  SELECT * INTO p FROM public."Payment" WHERE id = i.payment_id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public."PaymentRefundRequest" WHERE payment_id = p.id ORDER BY id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."PaymentRefundReceipt" WHERE payment_id = p.id ORDER BY provider_refund_id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."Refund" WHERE payment_id = p.id ORDER BY id FOR SHARE NOWAIT;
  IF (
    OLD.price_cents > 0 AND i.id = bill_id AND i.crew_day_booking_id = OLD.id AND i.business_user_id = day.business_user_id
    AND CASE WHEN clearing THEN p.payment_status = 'canceled' AND i.status = 'void'
      WHEN detaching THEN p.payment_status = 'authorized' AND i.status IN ('sent','viewed','overdue')
      ELSE (p.payment_status = 'authorized' AND i.status IN ('sent','viewed','overdue'))
        OR (p.payment_status = 'canceled' AND i.status IN ('sent','viewed','overdue','void')) END
    AND i.paid_at IS NULL AND i.total_cents = OLD.price_cents
    AND p.id = i.payment_id AND p.payee_id = day.business_user_id AND p.amount_total = OLD.price_cents
    AND lower(p.currency) = 'usd' AND lower(i.currency) = 'usd'
    AND p.sold_type = 'invoice' AND p.sold_id = i.id AND p.payment_type = 'gig_payment' AND p.gig_id IS NULL AND p.booking_id IS NULL
    AND p.metadata->>'type' = 'invoice_payment' AND p.metadata->>'invoice_id' = i.id::text
    AND p.metadata->>'crew_day_booking_id' = OLD.id::text
    AND btrim(p.stripe_payment_intent_id) <> '' AND p.stripe_payment_intent_id = i.stripe_payment_intent_id
    AND btrim(p.stripe_customer_id) <> '' AND btrim(OLD.payment_method_id) <> ''
    AND p.stripe_payment_method_id = OLD.payment_method_id
    AND CASE WHEN OLD.card_customer_id IS NULL THEN
      NOT p.is_guest AND p.payer_id = OLD.household_user_id AND i.recipient_user_id = OLD.household_user_id
        AND i.guest_token_hash IS NULL AND p.metadata->>'guest_ref' IS NULL
      ELSE p.is_guest AND p.stripe_customer_id = OLD.card_customer_id AND p.payer_id IS NULL
        AND i.recipient_user_id IS NULL AND btrim(i.guest_token_hash) <> ''
        AND p.metadata->>'guest_ref' = left(i.guest_token_hash, 32) AND lower(i.guest_email) = lower(OLD.contact_email) END
    AND p.captured_at IS NULL AND p.refunded_amount = 0 AND p.dispute_id IS NULL AND p.dispute_status IS NULL
    AND NOT EXISTS (SELECT FROM public."PaymentRefundRequest" r WHERE r.payment_id = p.id AND (r.status IN ('failed','canceled')) IS NOT TRUE)
    AND NOT EXISTS (SELECT FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND (r.status IN ('failed','canceled')) IS NOT TRUE)
    AND NOT EXISTS (SELECT FROM public."Refund" r WHERE r.payment_id = p.id AND (r.refund_status IN ('failed','canceled')) IS NOT TRUE)
  ) IS NOT TRUE THEN RETURN NULL; END IF;
  -- Store only the digest, never the raw payment or provider references.
  release_key := encode(sha256(convert_to(jsonb_build_array(OLD.id, i.id, p.id, p.stripe_payment_intent_id,
    p.amount_total, p.payee_id, p.payer_id, p.stripe_customer_id, p.stripe_payment_method_id,
    p.metadata->>'guest_ref', m->>'since')::text, 'UTF8')), 'hex');
  IF detaching THEN
    NEW.proposal := jsonb_set(NEW.proposal, '{letting_go,release_key}', to_jsonb(release_key));
  ELSIF m->>'release_key' IS DISTINCT FROM release_key THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_guard_worth_release() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER crew_day_guard_worth_release
  BEFORE INSERT OR UPDATE OF status, crew_day_id, cancelled_by, cancel_reason, proposal, id, price_cents,
    payment_method_id, household_user_id, card_customer_id, contact_email, invoice_id, hold_state, hold_expires_at
  ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_guard_worth_release();

-- Keep 400821's count-only behavior, including the early window. Older
-- workers have no verified revision and cannot decide a proceeds day.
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
BEGIN
  -- The household's time to look is never shorter than a day.
  IF p_review_hours IS NULL OR p_review_hours < 24 OR p_review_hours > 168 THEN
    RAISE EXCEPTION 'CREW_DAY_REVIEW_HOURS' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.commitment <> 'conditional' OR day.confirmed_at IS NOT NULL
    OR day.decide_by IS NULL OR day.min_homes IS NULL OR day.worth ? 'min_proceeds_cents' OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    RETURN NULL;
  END IF;
  least_homes := coalesce(day.min_homes, 1);
  least_cents := coalesce((day.worth->>'min_proceeds_cents')::bigint, 0);
  IF now() < day.decide_by - interval '20 minutes' THEN
    RETURN 'early';
  END IF;
  -- NO KEY: every change and removal still counts as busy, but not a new row that only points at the visit, such as the invoice of a card being asked.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' ORDER BY id FOR NO KEY UPDATE NOWAIT;
  PERFORM 1 FROM public."BusinessInvoice" WHERE id IN (
      SELECT invoice_id FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' AND invoice_id IS NOT NULL)
    ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."Payment" WHERE id IN (
      SELECT i.payment_id FROM public."CrewDayBooking" b JOIN public."BusinessInvoice" i ON i.id = b.invoice_id
        WHERE b.crew_day_id = p_day_id AND b.status = 'booked' AND i.payment_id IS NOT NULL)
    ORDER BY id FOR SHARE;
  -- A home counts with its own invoice and its own payment, each pointing at the other two.
  SELECT count(*), coalesce(sum(p.amount_to_payee - CASE WHEN p.metadata->>'tax_collected_by' = 'pantopus' THEN 0 ELSE b.tax_cents END), 0) INTO held, earned
    FROM public."CrewDayBooking" b
    JOIN public."BusinessInvoice" i ON i.id = b.invoice_id AND i.crew_day_booking_id = b.id
    JOIN public."Payment" p ON p.id = i.payment_id AND p.stripe_payment_intent_id = i.stripe_payment_intent_id
      AND p.sold_type = 'invoice' AND p.sold_id = i.id
      AND p.metadata->>'type' = 'invoice_payment' AND p.metadata->>'invoice_id' = i.id::text AND p.metadata->>'crew_day_booking_id' = b.id::text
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
      AND p.authorization_expires_at > now() AND b.hold_expires_at IS NOT NULL
      AND least(p.authorization_expires_at, b.hold_expires_at) >= ((b.service_date + b.window_end) AT TIME ZONE day.timezone) + make_interval(hours => p_review_hours);
  IF held >= least_homes AND earned >= least_cents THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
    RETURN 'confirmed';
  END IF;
  IF now() < day.decide_by THEN
    RETURN 'early';
  END IF;
  SELECT count(*) INTO asking FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status = 'booked' AND hold_state IS DISTINCT FROM 'placed' AND hold_claimed_at > now() - interval '15 minutes';
  -- What a card that is being asked would bring isn't known yet: with proceeds to reach, any of them is waited for.
  IF asking > 0 AND held + asking >= least_homes AND now() < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met', cancelled_at = now(), updated_at = now()
    WHERE id = day.id;
  RETURN 'short';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_confirm_early(uuid,integer), public.crew_day_decide_held(uuid,integer),
  public.crew_day_worth_revision(uuid), public.crew_day_decide_worth(uuid,integer,text,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_confirm_early(uuid,integer), public.crew_day_decide_held(uuid,integer),
  public.crew_day_worth_revision(uuid), public.crew_day_decide_worth(uuid,integer,text,boolean)
  TO service_role;

COMMIT;
