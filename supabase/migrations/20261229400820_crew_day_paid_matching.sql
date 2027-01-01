-- Backwards compatible: yes. The server from before it (with #7781) works as it did: it makes no reservation and no trip by its proceeds, and it leaves the decision
-- by cards that hold to the database. Deploy before the server that uses it; its switches go on after every server is the new one.
-- PROPOSAL, not applied anywhere. V3.3 step 2, the paid part: reserving before the crew's yes (F4), "Let Pantopus match me" (F5),
-- groups that hold (F6), what makes a trip worthwhile (F7), and a visit that moves to another open day (V5).
-- It stands on step 1 and changes nothing of it, and on the decision by cards that hold (#7781), of which it replaces one function. It isn't
-- only additive: one index is rebuilt and two checks are loosened (see there). With no reservation and no trip by its proceeds nothing behaves otherwise.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regprocedure('public.crew_day_decide_held(uuid, integer)') IS NULL OR to_regclass('public."CrewDayAcceptance"') IS NULL THEN
    RAISE EXCEPTION 'Step 1 of V3.3 and the decision by cards that hold come first';
  END IF;
END;
$$;

-- What a home reserved before any day is open: its scope, its card and its consent, once. One for a home and a kind of work.
CREATE TABLE public."CrewDayReservation" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  service text NOT NULL CHECK (char_length(service) BETWEEN 1 AND 40),
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  home_id uuid NOT NULL,
  address_key text NOT NULL CHECK (char_length(address_key) BETWEEN 1 AND 240),
  mode text NOT NULL CHECK (mode IN ('this_crew', 'match_me')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'assigned', 'visit', 'ended')),
  -- Forgotten the moment it ends: a visit that came of it has its own.
  payment_method_id text,
  card_customer_id text,
  card_brand text,
  card_last4 text,
  consent_at timestamptz NOT NULL,
  -- For all of it: that Pantopus may choose one of the alternatives, and no other.
  consent_text text NOT NULL CHECK (char_length(consent_text) BETWEEN 1 AND 4000),
  -- The one trip it counts for now. While that crew checks, it isn't given to another one before `protected_until`.
  assigned_option_id uuid,
  assigned_at timestamptz,
  protected_until timestamptz,
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IS NULL OR char_length(ended_reason) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- A visit stands by itself: it may outlive the offer it came of (see crew_day_reservation_option_gone).
  CONSTRAINT crew_day_reservation_assigned CHECK (CASE status WHEN 'assigned' THEN assigned_option_id IS NOT NULL WHEN 'visit' THEN true ELSE assigned_option_id IS NULL END),
  CONSTRAINT crew_day_reservation_ended CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  CONSTRAINT crew_day_reservation_card CHECK ((status = 'ended') = (payment_method_id IS NULL)
    AND (status <> 'ended' OR (card_customer_id IS NULL AND card_brand IS NULL AND card_last4 IS NULL)))
);
CREATE UNIQUE INDEX crew_day_reservation_one_idx ON public."CrewDayReservation" (address_key, service) WHERE status <> 'ended';
CREATE INDEX crew_day_reservation_user_idx ON public."CrewDayReservation" (user_id);
-- What has ended is deleted thirty days later.
CREATE INDEX crew_day_reservation_ended_idx ON public."CrewDayReservation" (ended_at) WHERE status = 'ended';
CREATE INDEX crew_day_reservation_request_idx ON public."CrewDayReservation" (request_id) WHERE status <> 'ended';

-- Every alternative it agreed to, each with its crew and date (the offer), its scope and its total. Nothing else may be taken for it.
CREATE TABLE public."CrewDayReservationOption" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL REFERENCES public."CrewDayReservation"(id) ON DELETE CASCADE,
  proposal_id uuid NOT NULL REFERENCES public."CrewDayProposal"(id) ON DELETE CASCADE,
  option_id text NOT NULL CHECK (char_length(option_id) <= 40),
  add_on_ids text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(add_on_ids) <= 4),
  line_items jsonb NOT NULL CHECK (jsonb_typeof(line_items) = 'array'),
  price_cents integer NOT NULL CHECK (price_cents BETWEEN 1 AND 10000000),
  tax_cents integer NOT NULL DEFAULT 0 CHECK (tax_cents BETWEEN 0 AND price_cents),
  -- The words the home agreed to for this very alternative: crew, day, work, total, when the card is held and charged. The visit takes them over as they
  -- are, with their time, and keeps them: this row is gone long before a bank's dispute may come.
  consent_text text NOT NULL CHECK (char_length(consent_text) BETWEEN 1 AND 600),
  consent_at timestamptz NOT NULL,
  first_choice boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_reservation_option_once UNIQUE (reservation_id, proposal_id),
  CONSTRAINT crew_day_reservation_option_of UNIQUE (id, reservation_id)
);
CREATE UNIQUE INDEX crew_day_reservation_option_first_idx ON public."CrewDayReservationOption" (reservation_id) WHERE first_choice;
CREATE INDEX crew_day_reservation_option_proposal_idx ON public."CrewDayReservationOption" (proposal_id);
-- A home is only ever assigned to an alternative of its own.
ALTER TABLE public."CrewDayReservation" ADD CONSTRAINT crew_day_reservation_assigned_fkey
  FOREIGN KEY (assigned_option_id, id) REFERENCES public."CrewDayReservationOption"(id, reservation_id) DEFERRABLE INITIALLY DEFERRED;

-- A street's request may be taken back, and an account deleted, whatever others have reserved there: its offers go, and with them these alternatives.
-- A home that was in such a trip waits again with what is left to it. One that has its visit keeps it.
CREATE FUNCTION public.crew_day_reservation_option_gone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public."CrewDayReservation" SET status = CASE status WHEN 'visit' THEN 'visit' ELSE 'open' END, assigned_option_id = NULL, assigned_at = NULL,
    protected_until = NULL, updated_at = now() WHERE id = OLD.reservation_id AND assigned_option_id = OLD.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER crew_day_reservation_option_gone
  AFTER DELETE ON public."CrewDayReservationOption"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_reservation_option_gone();
REVOKE ALL ON FUNCTION public.crew_day_reservation_option_gone() FROM PUBLIC, anon, authenticated;

ALTER TABLE public."CrewDayReservation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayReservationOption" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayReservation", public."CrewDayReservationOption" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayReservation", public."CrewDayReservationOption" TO service_role;

-- The visit a reservation became. One at a time, whatever crews and days there are: so one place, one count and one hold.
ALTER TABLE public."CrewDayBooking" ADD COLUMN reservation_id uuid REFERENCES public."CrewDayReservation"(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX crew_day_booking_one_per_reservation_idx ON public."CrewDayBooking" (reservation_id)
  WHERE reservation_id IS NOT NULL AND status NOT IN ('cancelled', 'declined', 'refunded');

-- Places of a day that wait for homes of its group which aren't on it yet. Nobody else gets them in between.
CREATE FUNCTION public.crew_day_places_kept(p_day uuid)
RETURNS bigint
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT count(*) FROM public."CrewDayProposal" p JOIN public."CrewDayReservationOption" o ON o.proposal_id = p.id
    JOIN public."CrewDayReservation" r ON r.assigned_option_id = o.id AND r.status = 'assigned' WHERE p.crew_day_id = p_day;
$$;

-- Before a day is open an offer has no more homes with its crew than it has places, and a home is in one trip at a time. As with the
-- last place on a day, whoever comes second waits and is refused. The server answers these with its own codes.
CREATE FUNCTION public.crew_day_reservation_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  offer public."CrewDayProposal";
  day public."CrewDay";
  taken integer;
BEGIN
  -- The rest of what stands: still the same trip.
  IF TG_OP = 'UPDATE' AND OLD.status IN ('assigned', 'visit') AND NEW.status IN ('assigned', 'visit') THEN
    IF (NEW.assigned_option_id = OLD.assigned_option_id OR (NEW.status = 'visit' AND NEW.assigned_option_id IS NULL)) AND NOT (OLD.status = 'visit' AND NEW.status = 'assigned') THEN RETURN NEW; END IF;
    -- Never straight from one trip into another.
    RAISE EXCEPTION 'CREW_DAY_ALREADY_ASSIGNED' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status NOT IN ('assigned', 'visit') THEN RETURN NEW; END IF;
  -- A visit only ever comes of an assignment.
  IF NEW.status = 'visit' THEN RAISE EXCEPTION 'CREW_DAY_NOT_ASSIGNED' USING ERRCODE = 'P0001'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crew_day_home:' || NEW.service || ':' || NEW.address_key, 0));
  IF EXISTS (SELECT 1 FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id
      WHERE b.address_key = NEW.address_key AND d.service = NEW.service AND b.status IN ('booked', 'new_dates', 'on_the_way', 'done', 'payment_failed')) THEN
    RAISE EXCEPTION 'CREW_DAY_HOME_COUNTED' USING ERRCODE = 'P0001';
  END IF;
  SELECT p.* INTO offer FROM public."CrewDayReservationOption" o JOIN public."CrewDayProposal" p ON p.id = o.proposal_id
    WHERE o.id = NEW.assigned_option_id AND o.reservation_id = NEW.id FOR UPDATE OF p;
  IF NOT FOUND OR NOT (offer.status = 'opened' OR (offer.status = 'pending' AND offer.expires_at > now()) OR (offer.status = 'chosen' AND offer.confirm_by > now())) THEN
    RAISE EXCEPTION 'CREW_DAY_OFFER_OVER' USING ERRCODE = 'P0001';
  END IF;
  -- Those that are to come, and on a day that is open those that are on it.
  SELECT count(*) INTO taken FROM public."CrewDayReservation" r JOIN public."CrewDayReservationOption" o ON o.id = r.assigned_option_id
    WHERE o.proposal_id = offer.id AND r.status = 'assigned' AND r.id <> NEW.id;
  IF offer.status = 'opened' THEN
    -- Only a day that still takes homes. One that was called off for want of somebody on duty stays open for those it has, and its booking is closed.
    SELECT * INTO day FROM public."CrewDay" WHERE id = offer.crew_day_id FOR UPDATE;
    IF NOT FOUND OR day.kind <> 'offer' OR day.status <> 'open' OR day.booking_closes_at <= now()
      OR (day.confirmed_at IS NULL AND day.decide_by IS NOT NULL AND day.decide_by <= now()) THEN
      RAISE EXCEPTION 'CREW_DAY_OFFER_OVER' USING ERRCODE = 'P0001';
    END IF;
    taken := taken + (SELECT count(*) FROM public."CrewDayBooking" WHERE crew_day_id = offer.crew_day_id
      AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'));
  END IF;
  IF taken >= offer.capacity THEN RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER crew_day_reservation_admit
  BEFORE INSERT OR UPDATE OF status, assigned_option_id ON public."CrewDayReservation"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_reservation_admit();

-- The other side of it: a home that is in a trip gets no second visit for that work, and a visit from a reservation is exactly the
-- crew, day, work and total the home agreed to, with its very words. A home without a reservation passes as before. It runs before crew_day_booking_admit (by name),
-- so that both sides wait for the home first and for the day second, and never for one another.
CREATE FUNCTION public.crew_day_booking_accept()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  work text;
  places integer;
BEGIN
  IF NOT (NEW.status = ANY (committed)) OR (TG_OP = 'UPDATE' AND OLD.status = ANY (committed)) THEN
    RETURN NEW;
  END IF;
  -- Which home it is can only be compared by its address. The places below are checked for every visit.
  IF NEW.address_key IS NOT NULL THEN
    SELECT service INTO work FROM public."CrewDay" WHERE id = NEW.crew_day_id;
    PERFORM pg_advisory_xact_lock(hashtextextended('crew_day_home:' || work || ':' || NEW.address_key, 0));
    IF EXISTS (SELECT 1 FROM public."CrewDayReservation" r WHERE r.address_key = NEW.address_key AND r.service = work
        AND r.status IN ('assigned', 'visit') AND r.id IS DISTINCT FROM NEW.reservation_id) THEN
      RAISE EXCEPTION 'CREW_DAY_HOME_COUNTED' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.reservation_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public."CrewDayReservation" r JOIN public."CrewDayReservationOption" o ON o.id = r.assigned_option_id
        JOIN public."CrewDayProposal" p ON p.id = o.proposal_id
        WHERE r.id = NEW.reservation_id AND r.status IN ('assigned', 'visit') AND r.address_key = NEW.address_key AND p.crew_day_id = NEW.crew_day_id
          AND o.option_id = NEW.option_id AND o.add_on_ids = NEW.add_on_ids AND o.price_cents = NEW.price_cents
          AND o.consent_text = NEW.consent_text AND o.consent_at = NEW.consent_at) THEN
    RAISE EXCEPTION 'CREW_DAY_NOT_AGREED' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.reservation_id IS NULL THEN
    SELECT capacity INTO places FROM public."CrewDay" WHERE id = NEW.crew_day_id FOR UPDATE;
    IF public.crew_day_places_kept(NEW.crew_day_id) + (SELECT count(*) FROM public."CrewDayBooking" WHERE crew_day_id = NEW.crew_day_id AND status = ANY (committed) AND id <> NEW.id) >= places THEN
      RAISE EXCEPTION 'CREW_DAY_FULL' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER crew_day_booking_accept
  BEFORE INSERT OR UPDATE OF status ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_booking_accept();
REVOKE ALL ON FUNCTION public.crew_day_reservation_admit(), public.crew_day_booking_accept(), public.crew_day_places_kept(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_places_kept(uuid) TO service_role;

-- An offer of the full product: several of a street may be with their crews at once. Every other keeps the rule of one.
ALTER TABLE public."CrewDayProposal" ADD COLUMN pooled boolean NOT NULL DEFAULT false;
DROP INDEX public.crew_day_proposal_one_chosen_idx;
CREATE UNIQUE INDEX crew_day_proposal_one_chosen_idx ON public."CrewDayProposal" (request_id) WHERE status = 'chosen' AND NOT pooled;

-- What makes a trip worthwhile: { min_proceeds_cents, max_stops, minutes, travel_minutes, stories, packages, accepts_itself }.
ALTER TABLE public."CrewDayProposal" ADD COLUMN worth jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(worth) = 'object'
  AND (NOT worth ? 'min_proceeds_cents' OR coalesce(worth->>'min_proceeds_cents' ~ '^[1-9][0-9]{0,7}$', false)));
ALTER TABLE public."CrewDay" ADD COLUMN worth jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(worth) = 'object'
  AND (NOT worth ? 'min_proceeds_cents' OR coalesce(worth->>'min_proceeds_cents' ~ '^[1-9][0-9]{0,7}$', false)));
ALTER TABLE public."CrewDayTemplate" ADD COLUMN worth jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(worth) = 'object'
  AND (NOT worth ? 'min_proceeds_cents' OR coalesce(worth->>'min_proceeds_cents' ~ '^[1-9][0-9]{0,7}$', false)));
-- A trip may depend on its proceeds instead of a number of homes.
ALTER TABLE public."CrewDayProposal" DROP CONSTRAINT crew_day_proposal_minimum;
ALTER TABLE public."CrewDayProposal" ADD CONSTRAINT crew_day_proposal_minimum CHECK (
  (commitment = 'conditional') = (min_homes IS NOT NULL OR worth ? 'min_proceeds_cents') AND (min_homes IS NULL OR min_homes <= capacity));
ALTER TABLE public."CrewDay" DROP CONSTRAINT crew_day_conditional_complete;
ALTER TABLE public."CrewDay" ADD CONSTRAINT crew_day_conditional_complete CHECK (commitment <> 'conditional' OR (
  decide_by IS NOT NULL AND (min_homes IS NOT NULL OR worth ? 'min_proceeds_cents') AND (min_homes IS NULL OR min_homes <= capacity)));
-- Whether the proceeds are reached is known only from cards that hold. So the trigger that confirms a day by its number of homes never sees such a day.
ALTER TABLE public."CrewDay" ADD CONSTRAINT crew_day_proceeds_held CHECK (
  commitment <> 'conditional' OR NOT worth ? 'min_proceeds_cents' OR coalesce(pilot->>'minimum', '') = 'held');

-- The decision by cards that hold (#7781), word for word, but that a trip may also need its proceeds: what is left for the crew of the
-- charges that hold, after Pantopus's and the card's fee and without the sales tax. With a number of homes as well, both have to be reached.
-- A day without `min_proceeds_cents` is decided exactly as before.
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
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status = 'booked' ORDER BY id FOR UPDATE;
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

-- V5: one visit moves to another open day of the same crew, in one step. It takes its new place before it gives up the old one, and
-- it is the same visit all the time: same claim, same count, never two holds. 'moved', 'changed', 'closed' or 'full'.
-- The price stays: the server calls it only for this very total, or one the home has just said yes to. Area, hours, duty, the crew's
-- calendar and room for money are checked by the server before. `p_proposal` is the visit's whole new value, without its old offer of dates.
CREATE FUNCTION public.crew_day_booking_move(p_booking uuid, p_updated_at timestamptz, p_to uuid, p_proposal jsonb)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  committed constant text[] := ARRAY['booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed'];
  b public."CrewDayBooking";
  there public."CrewDay";
  here public."CrewDay";
  taken integer;
BEGIN
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking;
  IF NOT FOUND THEN RETURN 'changed'; END IF;
  -- Both days in the order of their ids, so that two moves across each other never wait for one another.
  PERFORM 1 FROM public."CrewDay" WHERE id IN (b.crew_day_id, p_to) ORDER BY id FOR UPDATE;
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking FOR UPDATE;
  IF b.updated_at <> p_updated_at OR b.status NOT IN ('booked', 'new_dates') OR b.started_at IS NOT NULL THEN RETURN 'changed'; END IF;
  SELECT * INTO here FROM public."CrewDay" WHERE id = b.crew_day_id;
  SELECT * INTO there FROM public."CrewDay" WHERE id = p_to;
  IF there.id IS NULL OR there.id = here.id OR there.kind <> 'offer' OR there.status <> 'open' OR there.business_user_id <> here.business_user_id
    OR there.service <> here.service OR there.booking_closes_at <= now()
    OR (there.confirmed_at IS NULL AND there.decide_by IS NOT NULL AND there.decide_by <= now()) THEN RETURN 'closed'; END IF;
  SELECT count(*) INTO taken FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND status = ANY (committed);
  IF taken + public.crew_day_places_kept(p_to) >= there.capacity
    OR EXISTS (SELECT 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_to AND address_key = b.address_key
      AND status NOT IN ('unverified', 'question', 'cancelled', 'declined', 'refunded')) THEN RETURN 'full'; END IF;
  UPDATE public."CrewDayBooking" SET crew_day_id = p_to, status = 'booked', service_date = there.service_date, window_start = there.window_start,
    window_end = there.window_end, eta_start = NULL, eta_end = NULL, eta_updated_at = NULL, route_position = NULL, reminder_sent_at = NULL,
    missed_at = NULL, cant_get_in_at = NULL, gate_ready_at = NULL, new_date_choice = NULL, proposal = p_proposal, updated_at = clock_timestamp() WHERE id = p_booking;
  -- As a new home would: the one that makes it enough confirms the day. One that is decided by cards that hold waits for them.
  IF there.commitment = 'conditional' AND there.confirmed_at IS NULL AND taken + 1 >= there.min_homes AND there.pilot->>'minimum' IS DISTINCT FROM 'held' THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = there.id;
  END IF;
  RETURN 'moved';
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_booking_move(uuid, timestamptz, uuid, jsonb) TO service_role;

COMMIT;
