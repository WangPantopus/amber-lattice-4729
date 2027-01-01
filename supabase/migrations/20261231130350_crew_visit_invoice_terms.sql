-- Backwards compatible: yes. Existing invoices keep null terms. No backfill.
-- The service stores the accepted price and its revisions, never the private
-- point, street, survey answers, original provider response or payment details.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN IF NOT EXISTS crew_visit_terms jsonb;

CREATE OR REPLACE FUNCTION public.check_crew_visit_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  t jsonb := NEW.crew_visit_terms;
  tax jsonb := t->'tax';
  saved jsonb;
  d public."CrewDay";
  b public."CrewDayBooking";
  rate numeric;
  pct numeric;
  fields constant text[] := ARRAY['version','service','service_date','jurisdiction_code','jurisdiction_name',
    'checked_at','effective_from','effective_through','tax_collected_by','treatment','tax_rate_bp','pretax_cents','tax_cents','total_cents'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The foreign key can still become null when a booking is removed. Never
    -- reattach a receipt to another visit or revise the agreed sale in place.
    IF OLD.crew_visit_terms IS DISTINCT FROM t OR (t IS NOT NULL AND (
      (NEW.crew_day_booking_id IS DISTINCT FROM OLD.crew_day_booking_id AND
        (NEW.crew_day_booking_id IS NOT NULL OR EXISTS (SELECT FROM public."CrewDayBooking" WHERE id = OLD.crew_day_booking_id)))
      OR (NEW.crew_day_booking_id IS NULL AND NEW.paid_at IS NULL AND NEW.status <> 'void')
      OR (NEW.business_user_id, NEW.subtotal_cents, NEW.tax_cents, NEW.total_cents, NEW.currency, NEW.fee_basis,
          NEW.fee_cents, NEW.discount_cents, NEW.tips_on, NEW.tip_cents)
        IS DISTINCT FROM
         (OLD.business_user_id, OLD.subtotal_cents, OLD.tax_cents, OLD.total_cents, OLD.currency, OLD.fee_basis,
          OLD.fee_cents, OLD.discount_cents, OLD.tips_on, OLD.tip_cents))) THEN
      RAISE EXCEPTION 'CREW_VISIT_TERMS_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF t IS NULL THEN RETURN NEW; END IF;

  -- Lock in day then visit order. A stale caller must reload, including after
  -- it wrote the determination to the option or claimed this hold.
  SELECT * INTO d FROM public."CrewDay" WHERE id = (t->>'day_id')::uuid AND business_user_id = NEW.business_user_id FOR SHARE NOWAIT;
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = NEW.crew_day_booking_id AND crew_day_id = d.id FOR SHARE NOWAIT;
  saved := b.line_items #> '{0,tax_basis}';
  IF (d.id IS NOT NULL AND b.id IS NOT NULL AND b.status IN ('booked','on_the_way','done','payment_failed') AND d.kind = 'offer' AND d.service <> 'other'
      AND d.timezone = 'America/Los_Angeles' AND b.consent_at IS NOT NULL AND b.quote_accepted_at IS NOT NULL
      AND b.quote_scope IS NULL AND b.extra IS NULL AND cardinality(b.add_on_ids) = 0
      AND jsonb_array_length(b.line_items) = 1 AND b.line_items#>>'{0,kind}' = 'option'
      AND b.line_items#>>'{0,id}' = b.option_id AND b.line_items#>'{0,price_cents}' = to_jsonb(b.price_cents)
      AND t->>'day_version' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (t->>'day_version')::timestamptz = d.updated_at
      AND t->>'booking_version' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (t->>'booking_version')::timestamptz = b.updated_at
      AND t->>'location_revision' ~ '^[a-f0-9]{64}$'
      AND (t->'package_revision' = 'null'::jsonb OR t->>'package_revision' ~ '^[a-f0-9]{64}$')
      AND saved->'quote_no' = t->'quote_no' AND saved->'package_revision' = t->'package_revision'
      AND saved->>'location_revision' = t->>'location_revision'
      AND saved->'fees' = jsonb_build_object('fee_basis', NEW.fee_basis, 'fee_pct', t->'fee_pct', 'card_fee_by', t->>'card_fee_by')
      AND t = jsonb_build_object('v', 1, 'day_id', d.id, 'day_version', t->>'day_version', 'booking_id', b.id,
        'booking_version', t->>'booking_version', 'option_id', b.option_id, 'quote_no', nullif(b.quote_no, 0),
        'package_revision', t->>'package_revision', 'location_revision', t->>'location_revision',
        'fee_basis', NEW.fee_basis, 'fee_pct', t->'fee_pct', 'card_fee_by', t->>'card_fee_by', 'tax', tax)
      AND jsonb_typeof(t->'fee_pct') = 'number' AND t->>'card_fee_by' IN ('business','pantopus')
      AND NEW.fee_basis IN ('own','pantopus') AND NEW.currency = 'usd' AND NEW.way_in = 'invoice'
      AND NEW.tips_on = false AND NEW.tip_cents = 0 AND NEW.discount_cents = 0
      AND CASE WHEN b.card_customer_id IS NOT NULL OR b.household_user_id IS NULL
        THEN NEW.recipient_user_id IS NULL AND NEW.guest_token_hash IS NOT NULL AND NEW.guest_email = b.contact_email
        ELSE NEW.recipient_user_id = b.household_user_id AND NEW.guest_token_hash IS NULL END
      AND NEW.payment_id IS NULL AND NEW.stripe_payment_intent_id IS NULL AND NEW.status = 'sent'
      AND NEW.crew_day_link_id IS NULL AND NEW.quote_id IS NULL AND NEW.gig_id IS NULL AND NEW.plan_post_id IS NULL
      AND NEW.total_cents = b.price_cents AND NEW.tax_cents = b.tax_cents AND NEW.subtotal_cents + NEW.tax_cents = NEW.total_cents
      AND NEW.subtotal_cents > 0 AND jsonb_typeof(tax) = 'object' AND tax ?& fields AND tax - fields = '{}'::jsonb
      AND tax - 'checked_at' = (saved->'tax') - 'checked_at'
      AND tax->>'service' = d.service AND tax->>'service_date' = b.service_date::text
      AND tax->>'tax_collected_by' IN ('crew','pantopus') AND tax->>'treatment' IN ('taxable','exempt')
      AND tax->'total_cents' = to_jsonb(NEW.total_cents) AND tax->'tax_cents' = to_jsonb(NEW.tax_cents)
      AND tax->'pretax_cents' = to_jsonb(NEW.subtotal_cents) AND jsonb_typeof(tax->'tax_rate_bp') = 'number'
      AND tax->>'checked_at' ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND (tax->>'checked_at')::timestamptz <= clock_timestamp()
      AND b.service_date BETWEEN (tax->>'effective_from')::date AND (tax->>'effective_through')::date
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['version','jurisdiction_code','jurisdiction_name']) k
        WHERE jsonb_typeof(tax->k) <> 'string' OR char_length(btrim(tax->>k)) NOT BETWEEN 1 AND 100)
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'CREW_VISIT_TERMS_CHANGED' USING ERRCODE = '23514';
  END IF;
  rate := (tax->>'tax_rate_bp')::numeric;
  pct := (t->>'fee_pct')::numeric;
  IF (rate BETWEEN 0 AND 10000 AND rate = trunc(rate) AND (rate = 0) = (tax->>'treatment' = 'exempt')
      AND round(NEW.subtotal_cents * rate / 10000) = NEW.tax_cents
      AND pct BETWEEN 0 AND 100 AND pct = round(pct, 2)
      AND floor(NEW.subtotal_cents * pct / 100) = NEW.fee_cents) IS NOT TRUE THEN
    RAISE EXCEPTION 'CREW_VISIT_PRICE_CHANGED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_crew_visit_invoice() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER check_crew_visit_invoice
  BEFORE INSERT OR UPDATE ON public."BusinessInvoice"
  FOR EACH ROW EXECUTE FUNCTION public.check_crew_visit_invoice();

COMMIT;
