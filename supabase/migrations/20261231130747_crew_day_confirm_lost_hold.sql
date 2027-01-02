-- Backwards compatible: yes. Two existing functions are replaced, with the same names, arguments, answers, locks and rights: no table, column, index,
-- trigger or row changes, and no money moves. An older backend calls them as before. They can only count fewer homes than they did, and then
-- answer 'fewer', 'waiting' or 'short', which every backend that calls them already understands. It goes in before the backend that counts the same way (rules.holdLost).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A home whose hold is lost isn't one that its crew can count on until its bank has answered: its page already says that it isn't on the route
-- yet, but this count, in the step that confirms a day early, still took it for one. Now both count the same (rules.sure in the backend). Only the
-- count changed: nothing is closed, released, canceled or charged by it, and a day that has too few homes then stays as it is.
-- Body: 20261231130397_crew_day_confirm_counts_held.sql.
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
  -- The day lock may have taken us past the deadline. now() still reports the transaction start.
  IF day.status <> 'open' OR day.decide_by IS NULL OR day.decide_by <= clock_timestamp() THEN
    RETURN 'closed';
  END IF;
  -- NO KEY: a new row that only points at the visit, such as the invoice of a card being asked, is no change of it.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')
    ORDER BY id FOR NO KEY UPDATE NOWAIT;
  -- The same as rules.sure in the backend.
  SELECT count(*) FILTER (WHERE NOT off), count(*) FILTER (WHERE off) INTO sure, refused FROM (
    SELECT status IN ('booked', 'on_the_way') AND (
        -- Its card was refused.
        hold_state IS NOT DISTINCT FROM 'failed'
        -- Another card waits until the bank has let the first hold go.
        OR (hold_state IS NOT DISTINCT FROM 'placed' AND COALESCE(jsonb_typeof(proposal -> 'letting_go'), 'null') <> 'null' AND COALESCE(jsonb_typeof(proposal -> 'new_card'), 'null') <> 'null')
        -- The earlier hold ended for another card, and nobody knows yet whether that one holds.
        OR (hold_state IS NULL AND started_at IS NULL AND hold_fix_by IS NOT NULL AND COALESCE(proposal -> 'swap' ->> to_char(service_date, 'YYYY-MM-DD'), '') <> '')
        -- Its hold is lost, and its bank hasn't said yet whether anything of it stands. Not where that is about an earlier hold beside one of its own that stands.
        OR (started_at IS NULL AND missed_at IS NULL AND COALESCE(proposal -> 'letting_go' ->> 'lost', '') = 'true'
          AND NOT (hold_state IS NOT DISTINCT FROM 'placed' AND invoice_id IS NOT NULL AND proposal -> 'letting_go' ->> 'invoice_id' IS DISTINCT FROM invoice_id::text))
      ) AS off FROM public."CrewDayBooking"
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

REVOKE ALL ON FUNCTION public.crew_day_confirm_early(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_confirm_early(uuid, integer) TO service_role;

-- The decision a day before, by cards that hold: a hold that is lost isn't one, also while our own payment record still says that it is authorized. Two
-- conditions are new: such a home isn't counted, and it is waited for like a card that is being asked, up to 30 minutes. The server waits for it
-- too (days.decide); this also holds for a mark that is written between its look and this one, and for a server from before this file.
-- Body: 20261229400821_crew_day_decision_lock.sql, and its rights stay as they are.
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
    OR day.decide_by IS NULL OR (day.min_homes IS NULL AND NOT day.worth ? 'min_proceeds_cents') OR day.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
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
      AND least(p.authorization_expires_at, b.hold_expires_at) >= ((b.service_date + b.window_end) AT TIME ZONE day.timezone) + make_interval(hours => p_review_hours)
      -- not one whose own hold is lost: its bank hasn't said yet whether anything of it stands. The same as rules.holdLost in the backend, and as in crew_day_confirm_early above
      AND NOT coalesce((b.proposal->'letting_go'->>'lost')::boolean AND b.proposal->'letting_go'->>'invoice_id' = b.invoice_id::text AND b.started_at IS NULL AND b.missed_at IS NULL, false);
  IF held >= least_homes AND earned >= least_cents THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
    RETURN 'confirmed';
  END IF;
  IF now() < day.decide_by THEN
    RETURN 'early';
  END IF;
  SELECT count(*) INTO asking FROM public."CrewDayBooking"
    WHERE crew_day_id = p_day_id AND status = 'booked' AND ((hold_state IS DISTINCT FROM 'placed' AND hold_claimed_at > now() - interval '15 minutes')
      -- or one whose own hold is lost, as in the count above: it is waited for as long, and never longer
      OR coalesce((proposal->'letting_go'->>'lost')::boolean AND proposal->'letting_go'->>'invoice_id' = invoice_id::text AND started_at IS NULL AND missed_at IS NULL, false));
  -- What a card that is being asked would bring isn't known yet: with proceeds to reach, any of them is waited for.
  IF asking > 0 AND held + asking >= least_homes AND now() < day.decide_by + interval '30 minutes' THEN
    RETURN 'waiting';
  END IF;
  UPDATE public."CrewDay" SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'minimum_not_met', cancelled_at = now(), updated_at = now()
    WHERE id = day.id;
  RETURN 'short';
END;
$$;

COMMIT;
