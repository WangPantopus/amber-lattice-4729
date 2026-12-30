-- Backwards compatible: yes. A trip that needs a minimum can count cards that hold their total instead of cards that are only
-- saved. Only days that say so (pilot.minimum = 'held') change; every existing day, and every day an older backend makes,
-- keeps today's rule. No table, column, index or row changes. Deploy before the backend that makes such days.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As in 20261229000700, with one more condition where a reservation confirms the day.
CREATE OR REPLACE FUNCTION public.crew_day_booking_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  day public."CrewDay";
  taken integer;
BEGIN
  IF NOT (NEW.status = ANY (committed)) OR (TG_OP = 'UPDATE' AND OLD.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status NOT IN ('open', 'in_progress')
    OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= now()) THEN
    RAISE EXCEPTION 'CREW_DAY_NOT_OPEN' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO taken FROM public."CrewDayBooking"
    WHERE crew_day_id = NEW.crew_day_id AND status = ANY (committed) AND id <> NEW.id;
  IF taken >= day.capacity THEN
    RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
  END IF;
  IF day.commitment = 'conditional' AND day.confirmed_at IS NULL AND taken + 1 >= day.min_homes
    AND day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
  END IF;
  RETURN NEW;
END;
$$;

-- The one decision about such a day, in one step while everything it rests on is locked: enough of its homes have a card that
-- holds exactly their agreed total until `p_review_hours` after their visit ends, and it goes ahead; or they haven't, and it closes.
-- Answers
--   confirmed  this call decided that it goes ahead
--   short      this call closed it (the caller lets go of the holds and tells everyone)
--   waiting    too few hold, but a card that would make it enough is being asked right now: ask again in a moment
--   early      not yet time; also when enough hold already, up to twenty minutes before
--   null       nothing to decide
--
-- Locks, always in this order and by id within each: the day, its homes, their invoices, those invoices' payments. The shared
-- payment functions lock an invoice before its payment and a payment before its refund requests, so neither can wait for the
-- other in a circle. A change to an invoice or a payment that was under way is waited for and counted as it ended.
-- A visit that is being changed right now is not waited for: whoever changes it may need one that is locked here already. Then the
-- whole call ends with 55P03 and nothing of it is written, and the caller asks again later. It never decides on a part of the homes.
CREATE FUNCTION public.crew_day_decide_held(p_day_id uuid, p_review_hours integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  held integer;
  asking integer;
BEGIN
  -- The household's time to look is never shorter than a day.
  IF p_review_hours IS NULL OR p_review_hours < 24 OR p_review_hours > 168 THEN
    RAISE EXCEPTION 'CREW_DAY_REVIEW_HOURS' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.commitment <> 'conditional' OR day.confirmed_at IS NOT NULL
    OR day.decide_by IS NULL OR day.min_homes IS NULL OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    RETURN NULL;
  END IF;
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
  SELECT count(*) INTO held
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
  IF held >= day.min_homes THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
    RETURN 'confirmed';
  END IF;
  IF now() < day.decide_by THEN
    RETURN 'early';
  END IF;
  SELECT count(*) INTO asking FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status = 'booked' AND hold_state IS DISTINCT FROM 'placed' AND hold_claimed_at > now() - interval '15 minutes';
  IF held + asking >= day.min_homes AND now() < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met', cancelled_at = now(), updated_at = now()
    WHERE id = day.id;
  RETURN 'short';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_decide_held(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_decide_held(uuid, integer) TO service_role;

COMMIT;
