-- Backwards compatible: yes. New service-only RPC, no existing caller or
-- row changes on install. Enable only after the private decision and worker
-- changes. Keep the release marker until the caller sees a confirmed result.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A provider lookup can outlive the payment it read. Return an opaque revision
-- before that lookup. Recheck the revision before cancellation and again when
-- closing both records. No transaction stays open during a provider request.
CREATE FUNCTION public.crew_day_release_authorization(
  p_payment_id uuid, p_invoice_id uuid, p_booking_id uuid, p_business_id uuid,
  p_intent_id text, p_amount_cents integer, p_since text, p_card jsonb,
  p_revision text, p_confirmed boolean
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = public, pg_temp SET lock_timeout = '2s' AS $$
DECLARE
  day public."CrewDay";
  visit public."CrewDayBooking";
  bill public."BusinessInvoice";
  pay public."Payment";
  revision text;
  marker jsonb;
  iso_stamp constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}Z$';
BEGIN
  IF p_confirmed IS NULL OR (p_confirmed AND p_revision IS NULL)
     OR coalesce(btrim(p_since), '') = '' OR coalesce(btrim(p_intent_id), '') = ''
     OR p_amount_cents IS NULL OR p_amount_cents <= 0 THEN RETURN NULL; END IF;

  -- Same lock order as the day decision. A move between the first two
  -- reads must still belong to this day when the visit lock is acquired.
  SELECT d.* INTO day FROM public."CrewDay" d
    JOIN public."CrewDayBooking" b ON b.crew_day_id = d.id
    WHERE b.id = p_booking_id AND d.business_user_id = p_business_id
      AND d.kind = 'offer' AND d.status = 'cancelled' AND d.confirmed_at IS NULL
      AND d.cancelled_by = 'system' AND d.cancel_reason = 'minimum_not_met'
      AND (to_jsonb(d)->'worth') ? 'min_proceeds_cents'
    FOR SHARE OF d NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO visit FROM public."CrewDayBooking" WHERE id = p_booking_id AND crew_day_id = day.id
    AND status = 'cancelled' AND cancelled_by = 'system' AND cancel_reason = 'minimum_not_met'
    AND invoice_id IS NULL AND hold_state IS NULL AND hold_expires_at IS NULL
    AND hold_claimed_at IS NULL AND charge_claimed_at IS NULL AND refunded_cents = 0
    AND started_at IS NULL AND done_at IS NULL AND paid_at IS NULL AND price_cents = p_amount_cents
    AND NOT (proposal ?| ARRAY['claim','late_holds'])
    AND (extra ? 'claim') IS NOT TRUE AND coalesce(extra->'holds','[]'::jsonb) = '[]'::jsonb
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- An alert sent after thirty minutes of silence records only told_at.
  -- Never discard evidence of money taken, another hold or another claim.
  -- The visit revision below includes this word even if updated_at did not move.
  marker := visit.proposal->'letting_go';
  IF jsonb_typeof(marker) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF jsonb_typeof(marker->'release_key') IS DISTINCT FROM 'string'
    OR (marker - 'told_at' - 'release_key') IS DISTINCT FROM jsonb_build_object('invoice_id', p_invoice_id, 'since', p_since, 'lost', true)
    OR p_since !~ iso_stamp OR NOT pg_input_is_valid(p_since, 'timestamptz')
  THEN RETURN NULL; END IF;
  IF marker ? 'told_at' THEN
    IF jsonb_typeof(marker->'told_at') IS DISTINCT FROM 'string'
      OR marker->>'told_at' !~ iso_stamp OR NOT pg_input_is_valid(marker->>'told_at', 'timestamptz')
    THEN RETURN NULL; END IF;
    IF (marker->>'told_at')::timestamptz < p_since::timestamptz + interval '30 minutes'
       OR (marker->>'told_at')::timestamptz > clock_timestamp() THEN RETURN NULL; END IF;
  END IF;

  SELECT * INTO bill FROM public."BusinessInvoice"
    WHERE id = p_invoice_id AND payment_id = p_payment_id AND crew_day_booking_id = p_booking_id
      AND business_user_id = p_business_id AND stripe_payment_intent_id = p_intent_id
      AND total_cents = p_amount_cents AND lower(currency) = 'usd' AND paid_at IS NULL
      AND status IN ('sent','viewed','overdue','void')
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO pay FROM public."Payment"
    WHERE id = p_payment_id AND payee_id = p_business_id AND gig_id IS NULL AND booking_id IS NULL
      AND sold_type = 'invoice' AND sold_id = p_invoice_id AND payment_type = 'gig_payment'
      AND metadata->>'type' = 'invoice_payment' AND metadata->>'invoice_id' = p_invoice_id::text
      AND metadata->>'crew_day_booking_id' = p_booking_id::text
      AND stripe_payment_intent_id = p_intent_id AND stripe_payment_method_id = visit.payment_method_id
      AND btrim(stripe_customer_id) <> '' AND btrim(stripe_payment_method_id) <> ''
      AND amount_total = p_amount_cents AND lower(currency) = 'usd'
      AND captured_at IS NULL AND refunded_amount = 0 AND dispute_id IS NULL AND dispute_status IS NULL
      AND (payment_status = 'canceled' OR (payment_status = 'authorized' AND bill.status <> 'void'))
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF (p_card = jsonb_build_object('customer', pay.stripe_customer_id, 'method', pay.stripe_payment_method_id,
        'payer', pay.payer_id, 'guest', pay.metadata->>'guest_ref')
      AND CASE WHEN visit.card_customer_id IS NULL THEN
        NOT pay.is_guest AND pay.payer_id = visit.household_user_id AND bill.recipient_user_id = pay.payer_id
          AND bill.guest_token_hash IS NULL AND pay.metadata->>'guest_ref' IS NULL
      ELSE pay.is_guest AND pay.payer_id IS NULL AND bill.recipient_user_id IS NULL
        AND pay.stripe_customer_id = visit.card_customer_id AND btrim(bill.guest_token_hash) <> ''
        AND pay.metadata->>'guest_ref' = left(bill.guest_token_hash,32)
        AND lower(bill.guest_email) = lower(visit.contact_email) END
  ) IS NOT TRUE THEN RETURN NULL; END IF;

  -- Compare to the identity frozen by the worth decision at detach, not
  -- just the rows read by this worker. A retry can start after *both* rows
  -- were linked to another intent. Never reconstruct a missing instruction.
  IF marker->>'release_key' IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_array(
    visit.id, bill.id, pay.id, pay.stripe_payment_intent_id, pay.amount_total, pay.payee_id,
    pay.payer_id, pay.stripe_customer_id, pay.stripe_payment_method_id,
    pay.metadata->>'guest_ref', p_since
  )::text, 'UTF8')), 'hex') THEN RETURN NULL; END IF;

  -- The payment lock fences new refund references. Lock existing records
  -- before evaluating them so a pending claim cannot be overwritten.
  PERFORM 1 FROM public."PaymentRefundRequest" WHERE payment_id = pay.id ORDER BY id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."PaymentRefundReceipt" WHERE payment_id = pay.id ORDER BY provider_refund_id FOR SHARE NOWAIT;
  PERFORM 1 FROM public."Refund" WHERE payment_id = pay.id ORDER BY id FOR SHARE NOWAIT;
  IF EXISTS (SELECT FROM public."PaymentRefundRequest" WHERE payment_id = pay.id AND (status IN ('failed','canceled')) IS NOT TRUE)
    OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = pay.id AND (status IN ('failed','canceled')) IS NOT TRUE)
    OR EXISTS (SELECT FROM public."Refund" WHERE payment_id = pay.id AND (refund_status IN ('failed','canceled')) IS NOT TRUE)
  THEN RETURN NULL; END IF;

  SELECT concat_ws('/', d.xmin,d.ctid,b.xmin,b.ctid,i.xmin,i.ctid,p.xmin,p.ctid) INTO revision
    FROM public."CrewDay" d, public."CrewDayBooking" b, public."BusinessInvoice" i, public."Payment" p
    WHERE d.id = day.id AND b.id = visit.id AND i.id = bill.id AND p.id = pay.id;
  IF revision IS NULL OR (p_revision IS NOT NULL AND p_revision <> revision) THEN RETURN NULL; END IF;
  IF NOT p_confirmed THEN RETURN revision; END IF;

  IF pay.payment_status = 'authorized' THEN
    UPDATE public."Payment" SET payment_status = 'canceled', updated_at = now()
      WHERE id = pay.id AND payment_status = 'authorized' AND stripe_payment_intent_id = p_intent_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Crew payment changed' USING ERRCODE = '40001'; END IF;
  END IF;
  IF bill.status <> 'void' THEN
    UPDATE public."BusinessInvoice" SET status = 'void'
      WHERE id = bill.id AND payment_id = pay.id AND stripe_payment_intent_id = p_intent_id AND paid_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Crew invoice changed' USING ERRCODE = '40001'; END IF;
  END IF;
  RETURN 'closed';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_release_authorization(uuid,uuid,uuid,uuid,text,integer,text,jsonb,text,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_release_authorization(uuid,uuid,uuid,uuid,text,integer,text,jsonb,text,boolean)
  TO service_role;

COMMIT;
