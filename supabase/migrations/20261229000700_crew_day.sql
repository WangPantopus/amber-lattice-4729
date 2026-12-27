-- Backwards compatible: yes. Adds three server-only tables, "CrewDay", "CrewDayBooking" and "CrewDayEvent" (approved by
-- the founder on 2026-11-05), one trigger on the new booking table, and one nullable column on "BusinessInvoice" that is
-- empty on every existing row. No existing row or function changes; deployed backends never read the new tables or the
-- column (RLS on, no policies, no client grants). Deploy before the backend that reads them.
--
-- A CrewDay row is either a crew's street day (kind 'offer') or a household asking for one (kind 'request', of one crew or
-- of any). A CrewDayBooking is one home on that day, from its first question to its receipt; it belongs to an account or to
-- a guest known by an email address they proved. A home takes a spot only once it is committed: its price accepted and its
-- card saved. Each charge is a BusinessInvoice naming its booking (crew_day_booking_id). Events are the append-only
-- timeline, the private messages and every quote as it was sent. docs/product/crew-day/README.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."CrewDay" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('offer', 'request')),
  -- The crew's business account (offers only).
  business_user_id uuid REFERENCES public."User"(id) ON DELETE CASCADE,
  -- The crew member who set it up, or the household that asked. Kept when that
  -- account goes, so a business's day never disappears with a team member.
  created_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  service text NOT NULL CHECK (service IN (
    'gutter_cleaning', 'leaf_cleanup', 'roof_moss', 'holiday_lights', 'window_washing', 'pressure_washing', 'other'
  )),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  street_label text NOT NULL CHECK (char_length(street_label) BETWEEN 1 AND 80),
  city text NOT NULL CHECK (char_length(city) BETWEEN 1 AND 80),
  state text NOT NULL CHECK (char_length(state) BETWEEN 1 AND 40),
  -- The area's center: never shown to households.
  center_latitude double precision NOT NULL CHECK (center_latitude BETWEEN -90 AND 90),
  center_longitude double precision NOT NULL CHECK (center_longitude BETWEEN -180 AND 180),
  radius_m integer CHECK (radius_m IS NULL OR radius_m BETWEEN 100 AND 1600),
  timezone text NOT NULL DEFAULT 'America/Los_Angeles',
  service_date date,
  -- The arrival window, local to timezone.
  window_start time,
  window_end time,
  capacity integer CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 8),
  booking_closes_at timestamptz,
  -- 'guaranteed': the crew comes whoever books. 'conditional': it goes ahead once min_homes homes have committed by
  -- decide_by, or the crew confirms sooner; otherwise the day closes and nobody pays.
  commitment text NOT NULL DEFAULT 'guaranteed' CHECK (commitment IN ('guaranteed', 'conditional')),
  min_homes integer CHECK (min_homes IS NULL OR min_homes BETWEEN 2 AND 8),
  decide_by timestamptz,
  confirmed_at timestamptz,
  confirmed_by text CHECK (confirmed_by IS NULL OR confirmed_by IN ('guaranteed', 'minimum', 'crew')),
  confirm_notified_at timestamptz,
  -- Shown on the shared invitation of a conditional day only when the crew chose to.
  show_count boolean NOT NULL DEFAULT false,
  -- Link only unless the crew chose to be found nearby.
  discoverable boolean NOT NULL DEFAULT false,
  -- How long one home takes, and the crew's other jobs that day ([{ start, end }], local). Never shown to households.
  minutes_per_home integer CHECK (minutes_per_home IS NULL OR minutes_per_home BETWEEN 10 AND 600),
  busy jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(busy) = 'array' AND jsonb_array_length(busy) <= 8),
  -- How long the crew takes to answer a home that needs its own price.
  reply_hours integer NOT NULL DEFAULT 24 CHECK (reply_hours BETWEEN 1 AND 72),
  -- Sales tax inside the listed prices, in hundredths of a percent.
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 1500),
  included text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(included) <= 6),
  excluded text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(excluded) <= 4),
  outside_only boolean NOT NULL DEFAULT true,
  -- The team members who work the route: who may read an address near the visit. Empty: the owners and editors.
  assigned_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[] CHECK (cardinality(assigned_user_ids) <= 12),
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 500),
  -- [{ id, label, price_cents (null when needs_look), needs_look, usual_price_cents?, usual_item_id? }], 1 to 6.
  -- usual_price_cents is the crew's own catalog price for the same work when the day was saved (usual_item_id).
  price_options jsonb CHECK (
    price_options IS NULL
    OR (jsonb_typeof(price_options) = 'array' AND jsonb_array_length(price_options) BETWEEN 1 AND 6)
  ),
  -- [{ id, label, price_cents (null when needs_look), needs_look }], 0 to 4.
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(add_ons) = 'array' AND jsonb_array_length(add_ons) <= 4
  ),
  -- The invitation link's code: 8 characters without look-alikes (no 0, 1, i, l, o).
  share_code text UNIQUE CHECK (share_code IS NULL OR share_code ~ '^[a-hjkmnp-z2-9]{8}$'),
  status text NOT NULL,
  submitted_at timestamptz,
  -- The operator's approval or decline, or the operator's answer to a request.
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  reviewed_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  cancelled_by text CHECK (cancelled_by IS NULL OR cancelled_by IN ('crew', 'operator', 'system')),
  cancelled_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  -- The open rain proposal: { id, dates: [{ date, window_start, window_end }], deadline_at, note, sent_at }.
  proposed_dates jsonb CHECK (proposed_dates IS NULL OR jsonb_typeof(proposed_dates) = 'object'),
  -- Requests: ["2026-12", ...] or ["any"], the household's note and home.
  request_months text[] CHECK (request_months IS NULL OR cardinality(request_months) BETWEEN 1 AND 7),
  request_note text CHECK (request_note IS NULL OR char_length(request_note) <= 500),
  -- No foreign key on purpose (like Plan.place_home_id): Home deletion stays governed
  -- by its explicit policy (home_delete_eligibility), which this table doesn't join.
  request_home_id uuid,
  fulfilled_by uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  repeat_of uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  -- Set up by Pantopus for the crew, which approves it before anyone can open the link.
  prepared_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- What Pantopus notes for the pilot: { travel_minutes_saved, support_minutes, outreach_minutes, note }.
  pilot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(pilot) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  CONSTRAINT crew_day_status_by_kind CHECK (
    (kind = 'offer' AND status IN ('draft', 'awaiting_crew', 'pending_review', 'declined', 'open', 'in_progress', 'done', 'cancelled'))
    OR (kind = 'request' AND status IN ('requested', 'offer_ready', 'no_crew'))
  ),
  CONSTRAINT crew_day_offer_complete CHECK (
    kind <> 'offer' OR (
      business_user_id IS NOT NULL AND radius_m IS NOT NULL AND service_date IS NOT NULL
      AND window_start IS NOT NULL AND window_end IS NOT NULL AND window_end > window_start
      AND capacity IS NOT NULL AND booking_closes_at IS NOT NULL AND price_options IS NOT NULL
      AND share_code IS NOT NULL
    )
  ),
  CONSTRAINT crew_day_request_complete CHECK (
    kind <> 'request' OR request_months IS NOT NULL
  ),
  CONSTRAINT crew_day_conditional_complete CHECK (
    commitment <> 'conditional' OR (min_homes IS NOT NULL AND decide_by IS NOT NULL AND min_homes <= capacity)
  )
);

CREATE INDEX crew_day_business_status_idx ON public."CrewDay" (business_user_id, status) WHERE kind = 'offer';
CREATE INDEX crew_day_offer_status_date_idx ON public."CrewDay" (status, service_date) WHERE kind = 'offer';
CREATE INDEX crew_day_request_status_idx ON public."CrewDay" (status, created_at) WHERE kind = 'request';
CREATE INDEX crew_day_created_by_idx ON public."CrewDay" (created_by, kind);

ALTER TABLE public."CrewDay" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDay" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDay" TO service_role;

CREATE TABLE public."CrewDayBooking" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_day_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  -- The household's account, or null for a guest (contact_email, proven by a code).
  household_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  contact_name text CHECK (contact_name IS NULL OR char_length(contact_name) BETWEEN 1 AND 80),
  contact_email text CHECK (contact_email IS NULL OR (char_length(contact_email) <= 320 AND contact_email = lower(contact_email))),
  contact_verified_at timestamptz,
  code_hash text,
  code_sent_at timestamptz,
  code_expires_at timestamptz,
  -- Tries in all, and codes sent: neither starts over with a new code.
  code_attempts integer NOT NULL DEFAULT 0 CHECK (code_attempts >= 0),
  code_sends integer NOT NULL DEFAULT 0 CHECK (code_sends >= 0),
  -- The private link is made from the booking and this number: raising it closes every earlier link.
  link_version integer NOT NULL DEFAULT 1 CHECK (link_version >= 1),
  -- No foreign key on purpose (see CrewDay.request_home_id).
  home_id uuid,
  -- The address the crew sees in the job window.
  address_line text CHECK (address_line IS NULL OR char_length(address_line) BETWEEN 1 AND 200),
  -- The address as one key, so a home is on a day once.
  address_key text CHECK (address_key IS NULL OR char_length(address_key) <= 240),
  address_city text CHECK (address_city IS NULL OR char_length(address_city) <= 80),
  address_state text CHECK (address_state IS NULL OR char_length(address_state) <= 40),
  address_zip text CHECK (address_zip IS NULL OR char_length(address_zip) <= 20),
  latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  option_id text CHECK (option_id IS NULL OR char_length(option_id) BETWEEN 1 AND 40),
  add_on_ids text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(add_on_ids) <= 4),
  -- What was booked, as priced when booked: [{ kind: option|add_on, id, label, price_cents }].
  -- Later edits to the day's price list never change it.
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(line_items) = 'array'),
  -- The total, tax included; tax_cents is the part of it that is sales tax.
  price_cents integer CHECK (price_cents IS NULL OR price_cents > 0),
  tax_cents integer NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  request_note text CHECK (request_note IS NULL OR char_length(request_note) <= 500),
  request_photo_paths text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(request_photo_paths) <= 3),
  -- The quote that stands; every quote as it was sent stays in the events ('quote_sent').
  quote_no integer NOT NULL DEFAULT 0 CHECK (quote_no >= 0),
  quote_scope text CHECK (quote_scope IS NULL OR char_length(quote_scope) <= 500),
  quote_expires_at timestamptz,
  quote_accepted_at timestamptz,
  reply_due_at timestamptz,
  reply_late_at timestamptz,
  status text NOT NULL CHECK (status IN (
    'unverified', 'question', 'waitlisted', 'price_pending', 'price_offered', 'booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed',
    'refunded', 'cancelled', 'declined'
  )),
  -- The booking's own day (rain can split a Crew Day across dates).
  service_date date NOT NULL,
  window_start time NOT NULL,
  window_end time NOT NULL CHECK (window_end > window_start),
  eta_start timestamptz,
  eta_end timestamptz,
  eta_updated_at timestamptz,
  route_position integer,
  -- Crew-visible in the job window only; cleared 7 days after the booking ends.
  access_note text CHECK (access_note IS NULL OR char_length(access_note) <= 500),
  gate_ready_at timestamptz,
  cant_get_in_at timestamptz,
  -- The card saved for this booking, with the household's consent. A guest's is kept on a Stripe customer of its own.
  payment_method_id text CHECK (payment_method_id IS NULL OR char_length(payment_method_id) <= 255),
  card_customer_id text CHECK (card_customer_id IS NULL OR char_length(card_customer_id) <= 255),
  card_brand text CHECK (card_brand IS NULL OR char_length(card_brand) <= 40),
  card_last4 text CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),
  consent_at timestamptz,
  consent_text text CHECK (consent_text IS NULL OR char_length(consent_text) <= 600),
  -- The card hold for the total: 'placed', or 'failed' until the card is fixed by hold_fix_by.
  hold_state text CHECK (hold_state IS NULL OR hold_state IN ('placed', 'failed')),
  hold_expires_at timestamptz,
  hold_failure text CHECK (hold_failure IS NULL OR char_length(hold_failure) <= 80),
  hold_fix_by timestamptz,
  hold_attempts integer NOT NULL DEFAULT 0 CHECK (hold_attempts >= 0),
  hold_claimed_at timestamptz,
  -- Extra work the crew proposed: { id, description, amount_cents, total_cents, status, sent_at, answered_at }.
  extra jsonb CHECK (extra IS NULL OR jsonb_typeof(extra) = 'object'),
  -- New dates offered to this home: { id, reason, dates: [{ date, window_start, window_end }], deadline_at, note, sent_at }.
  proposal jsonb CHECK (proposal IS NULL OR jsonb_typeof(proposal) = 'object'),
  missed_at timestamptz,
  -- The crew began the work: from here the household can't cancel free.
  started_at timestamptz,
  last_household_message_at timestamptz,
  last_crew_message_at timestamptz,
  household_read_at timestamptz,
  crew_read_at timestamptz,
  reminder_sent_at timestamptz,
  release_asked_at timestamptz,
  done_at timestamptz,
  done_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  done_note text CHECK (done_note IS NULL OR char_length(done_note) <= 500),
  photo_paths text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(photo_paths) <= 8),
  charge_due_at timestamptz,
  household_confirmed_at timestamptz,
  invoice_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL,
  -- The charge job claims a booking before charging it, so overlapping runs never charge twice.
  charge_claimed_at timestamptz,
  charge_attempts integer NOT NULL DEFAULT 0 CHECK (charge_attempts >= 0),
  charge_failure text CHECK (charge_failure IS NULL OR char_length(charge_failure) <= 80),
  paid_at timestamptz,
  problem_status text CHECK (problem_status IS NULL OR problem_status IN ('open', 'resolved')),
  problem_kind text CHECK (problem_kind IS NULL OR problem_kind IN ('missed', 'damage', 'no_show', 'charge', 'other')),
  problem_note text CHECK (problem_note IS NULL OR char_length(problem_note) <= 1000),
  problem_photo_paths text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(problem_photo_paths) <= 4),
  problem_opened_at timestamptz,
  problem_due_at timestamptz,
  problem_resolved_at timestamptz,
  problem_resolution text CHECK (problem_resolution IS NULL OR problem_resolution IN (
    'released', 'refunded', 'partial_refund', 'resolved'
  )),
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  -- { proposal_id, date or "cancel", answered_at }
  new_date_choice jsonb CHECK (new_date_choice IS NULL OR jsonb_typeof(new_date_choice) = 'object'),
  remind_next_season boolean NOT NULL DEFAULT false,
  cancelled_by text CHECK (cancelled_by IS NULL OR cancelled_by IN ('household', 'crew', 'operator', 'system')),
  cancelled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  -- Idempotent booking: a retry with the same id answers with the same booking.
  client_request_id text CHECK (client_request_id IS NULL OR char_length(client_request_id) BETWEEN 8 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_booking_priced CHECK (
    price_cents IS NOT NULL
    OR status IN ('unverified', 'question', 'waitlisted', 'price_pending', 'declined', 'cancelled')
  ),
  CONSTRAINT crew_day_booking_homed CHECK (
    status IN ('unverified', 'question', 'cancelled', 'declined')
    OR (address_line IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL AND option_id IS NOT NULL)
  )
);

-- One live entry on a day for an account, for a proven email address and for a home.
CREATE UNIQUE INDEX crew_day_booking_one_per_account_idx ON public."CrewDayBooking" (crew_day_id, household_user_id)
  WHERE household_user_id IS NOT NULL AND status NOT IN ('unverified', 'cancelled', 'declined', 'refunded');
CREATE UNIQUE INDEX crew_day_booking_one_per_email_idx ON public."CrewDayBooking" (crew_day_id, contact_email)
  WHERE contact_email IS NOT NULL AND household_user_id IS NULL
    AND status NOT IN ('unverified', 'cancelled', 'declined', 'refunded');
CREATE UNIQUE INDEX crew_day_booking_one_per_home_idx ON public."CrewDayBooking" (crew_day_id, address_key)
  WHERE address_key IS NOT NULL AND status NOT IN ('unverified', 'question', 'cancelled', 'declined', 'refunded');
CREATE UNIQUE INDEX crew_day_booking_client_request_idx ON public."CrewDayBooking" (crew_day_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
CREATE INDEX crew_day_booking_day_status_idx ON public."CrewDayBooking" (crew_day_id, status);
CREATE INDEX crew_day_booking_household_idx ON public."CrewDayBooking" (household_user_id, status);
CREATE INDEX crew_day_booking_charge_due_idx ON public."CrewDayBooking" (charge_due_at) WHERE status = 'done';
CREATE INDEX crew_day_booking_invoice_idx ON public."CrewDayBooking" (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX crew_day_booking_email_idx ON public."CrewDayBooking" (contact_email) WHERE contact_email IS NOT NULL;
CREATE INDEX crew_day_booking_visit_idx ON public."CrewDayBooking" (service_date, status);
CREATE INDEX crew_day_booking_problem_idx ON public."CrewDayBooking" (problem_due_at) WHERE problem_status = 'open';

ALTER TABLE public."CrewDayBooking" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayBooking" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayBooking" TO service_role;

CREATE TABLE public."CrewDayEvent" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_day_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public."CrewDayBooking"(id) ON DELETE CASCADE,
  -- Null for the system.
  actor_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('household', 'crew', 'operator', 'system')),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  visible_to text NOT NULL CHECK (visible_to IN ('household', 'crew', 'both', 'operator')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX crew_day_event_day_idx ON public."CrewDayEvent" (crew_day_id, created_at);
CREATE INDEX crew_day_event_booking_idx ON public."CrewDayEvent" (booking_id, created_at) WHERE booking_id IS NOT NULL;
CREATE INDEX crew_day_event_actor_kind_idx ON public."CrewDayEvent" (actor_user_id, kind);

ALTER TABLE public."CrewDayEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayEvent" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayEvent" TO service_role;

-- A street day never takes more homes than its capacity, and a conditional day goes ahead exactly once: when a home
-- commits, the day's row is locked while the committed homes are counted, so two households taking the last spot, or a
-- household committing as the deadline passes, wait for each other. The server answers these with its own codes
-- (DAY_FULL, DAY_NOT_OPEN).
CREATE FUNCTION public.crew_day_booking_admit()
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
  IF day.commitment = 'conditional' AND day.confirmed_at IS NULL AND taken + 1 >= day.min_homes THEN
    UPDATE public."CrewDay" SET confirmed_at = now(), confirmed_by = 'minimum', updated_at = now() WHERE id = day.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_booking_admit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER crew_day_booking_admit
  BEFORE INSERT OR UPDATE OF status ON public."CrewDayBooking"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_booking_admit();

-- The home on a street day an invoice is for: its card hold and its charge (backend/services/crewDay/money.js).
ALTER TABLE public."BusinessInvoice"
  ADD COLUMN IF NOT EXISTS crew_day_booking_id uuid REFERENCES public."CrewDayBooking"(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS business_invoice_crew_day_booking_idx
  ON public."BusinessInvoice" (crew_day_booking_id) WHERE crew_day_booking_id IS NOT NULL;
COMMENT ON COLUMN public."BusinessInvoice".crew_day_booking_id IS 'The home on a Crew Day this invoice holds and charges for. Null on any other row.';

COMMIT;
