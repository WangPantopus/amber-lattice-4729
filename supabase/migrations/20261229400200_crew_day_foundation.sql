-- Backwards compatible: yes. Adds three server-only tables approved by the founder on 2026-12-28: "CrewDayProposal" (a
-- crew's offer to a street's request), "CrewDayInterest" (a home that said "Count me in") and "CrewDayTemplate" (what a crew
-- saves to set up its next day). RLS on, no policies, no client grants. Two unique indexes of "CrewDayBooking" are replaced by
-- narrower ones, so one payer can book two homes on a day; a home is still on a day once (crew_day_booking_one_per_home_idx).
-- No row, column or function that exists changes. Deployed backends never read the new tables and keep working with the new
-- indexes: they look for a person's live entry before they add one. Deploy before the backend that reads the tables.
--
-- Interest and an offer book nothing, hold nothing and charge nothing. An offer lasts until expires_at. A home that asked
-- chooses one ('chosen'): the crew then checks its calendar until confirm_by, and only its yes opens a day ('opened'). Offers
-- that weren't chosen run out on their own terms. A crew whose offer ended may send a fresh one: a new row, naming the old.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── A crew's offer to one request ──────────────────────────────
CREATE TABLE public."CrewDayProposal" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- The offer it follows, when an earlier one of the same crew had ended.
  follows_id uuid REFERENCES public."CrewDayProposal"(id) ON DELETE SET NULL,
  service_date date NOT NULL,
  window_start time NOT NULL,
  window_end time NOT NULL CHECK (window_end > window_start),
  -- { date, window_start, window_end }, never held.
  rain_date jsonb CHECK (rain_date IS NULL OR jsonb_typeof(rain_date) = 'object'),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 8),
  radius_m integer NOT NULL CHECK (radius_m BETWEEN 100 AND 1600),
  commitment text NOT NULL CHECK (commitment IN ('guaranteed', 'conditional')),
  min_homes integer CHECK (min_homes IS NULL OR min_homes BETWEEN 2 AND 8),
  minutes_per_home integer CHECK (minutes_per_home IS NULL OR minutes_per_home BETWEEN 10 AND 600),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 1500),
  -- As on "CrewDay": what the day opens with.
  price_options jsonb NOT NULL CHECK (jsonb_typeof(price_options) = 'array' AND jsonb_array_length(price_options) BETWEEN 1 AND 6),
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(add_ons) = 'array' AND jsonb_array_length(add_ons) <= 4),
  included text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(included) <= 6),
  excluded text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(excluded) <= 4),
  outside_only boolean NOT NULL DEFAULT true,
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 500),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  -- pending: can be chosen until expires_at. chosen: the crew is checking its calendar, until confirm_by. opened: it said yes
  -- and crew_day_id is the day. declined: it said no. withdrawn: it took the offer back. expired: a time above passed.
  -- closed: the same crew opened another day over these hours.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'chosen', 'opened', 'declined', 'withdrawn', 'expired', 'closed')),
  expires_at timestamptz NOT NULL,
  reminded_at timestamptz,
  chosen_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  chosen_at timestamptz,
  confirm_by timestamptz,
  ended_at timestamptz,
  crew_day_id uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_proposal_minimum CHECK ((commitment = 'conditional') = (min_homes IS NOT NULL) AND (min_homes IS NULL OR min_homes <= capacity)),
  CONSTRAINT crew_day_proposal_chosen CHECK (status <> 'chosen' OR (chosen_at IS NOT NULL AND confirm_by IS NOT NULL))
);

-- One live offer of a crew to a request, and one crew at a time checking its calendar for it. Ended offers stay as history.
CREATE UNIQUE INDEX crew_day_proposal_one_live_idx ON public."CrewDayProposal" (request_id, business_user_id) WHERE status IN ('pending', 'chosen');
CREATE UNIQUE INDEX crew_day_proposal_one_chosen_idx ON public."CrewDayProposal" (request_id) WHERE status = 'chosen';
CREATE INDEX crew_day_proposal_request_idx ON public."CrewDayProposal" (request_id, created_at);
CREATE INDEX crew_day_proposal_business_idx ON public."CrewDayProposal" (business_user_id, status);
CREATE INDEX crew_day_proposal_live_idx ON public."CrewDayProposal" (expires_at) WHERE status IN ('pending', 'chosen');

ALTER TABLE public."CrewDayProposal" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayProposal" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayProposal" TO service_role;

-- At most three live offers for a request that is still open: its row is locked while they are counted, so two crews sending
-- the third at once wait for each other. The server answers these with its own codes (OFFERS_FULL, REQUEST_CLOSED).
CREATE FUNCTION public.crew_day_proposal_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  live constant text[] := ARRAY['pending', 'chosen'];
  request public."CrewDay";
BEGIN
  IF NOT (NEW.status = ANY (live)) OR (TG_OP = 'UPDATE' AND OLD.status = ANY (live)) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO request FROM public."CrewDay" WHERE id = NEW.request_id FOR UPDATE;
  IF NOT FOUND OR request.kind <> 'request' OR request.status <> 'requested' THEN
    RAISE EXCEPTION 'CREW_DAY_REQUEST_CLOSED' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public."CrewDayProposal" WHERE request_id = NEW.request_id AND id <> NEW.id
    AND (status = 'chosen' OR (status = 'pending' AND expires_at > now()))) >= 3 THEN
    RAISE EXCEPTION 'CREW_DAY_OFFERS_FULL' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_proposal_admit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER crew_day_proposal_admit
  BEFORE INSERT OR UPDATE OF status ON public."CrewDayProposal"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_proposal_admit();

-- ── A home that wants the same work ────────────────────────────
CREATE TABLE public."CrewDayInterest" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- No foreign key on purpose (as "CrewDay".request_home_id).
  home_id uuid NOT NULL,
  -- The address as one key ("CrewDayBooking".address_key). Homes are counted by it: two residents of one home are one home,
  -- and neither learns that the other joined. Someone with two homes can count both in.
  address_key text NOT NULL CHECK (char_length(address_key) BETWEEN 1 AND 240),
  -- Where the home is, to tell which offers reach it. Never shown.
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  months text[] NOT NULL CHECK (cardinality(months) BETWEEN 1 AND 7),
  -- What helps a crew tell which visits go together: { stories, guards, days }.
  fit jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(fit) = 'object'),
  -- The offer this home recommends. It chooses nothing and spends nobody's money.
  recommends_id uuid REFERENCES public."CrewDayProposal"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_interest_once UNIQUE (request_id, user_id, address_key)
);

CREATE INDEX crew_day_interest_user_idx ON public."CrewDayInterest" (user_id);
CREATE INDEX crew_day_interest_recommends_idx ON public."CrewDayInterest" (recommends_id) WHERE recommends_id IS NOT NULL;

ALTER TABLE public."CrewDayInterest" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayInterest" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayInterest" TO service_role;

-- ── What a crew saves for its next day ─────────────────────────
CREATE TABLE public."CrewDayTemplate" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- As "CrewDay".service; checked by the server.
  service text NOT NULL CHECK (char_length(service) BETWEEN 1 AND 40),
  price_options jsonb NOT NULL CHECK (jsonb_typeof(price_options) = 'array' AND jsonb_array_length(price_options) BETWEEN 1 AND 6),
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(add_ons) = 'array' AND jsonb_array_length(add_ons) <= 4),
  included text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(included) <= 6),
  excluded text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(excluded) <= 4),
  outside_only boolean NOT NULL DEFAULT true,
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 500),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 1500),
  capacity integer CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 8),
  radius_m integer CHECK (radius_m IS NULL OR radius_m BETWEEN 100 AND 1600),
  minutes_per_home integer CHECK (minutes_per_home IS NULL OR minutes_per_home BETWEEN 10 AND 600),
  updated_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_template_one_per_service UNIQUE (business_user_id, service)
);

ALTER TABLE public."CrewDayTemplate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayTemplate" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayTemplate" TO service_role;

-- ── One payer, two homes ───────────────────────────────────────
-- An account or a proven email address had one live entry on a day, whatever it was for. Now it has one for each home, which
-- crew_day_booking_one_per_home_idx keeps, and one that names no home yet (a question).
CREATE UNIQUE INDEX crew_day_booking_one_question_per_account_idx ON public."CrewDayBooking" (crew_day_id, household_user_id)
  WHERE household_user_id IS NOT NULL AND address_key IS NULL AND status NOT IN ('unverified', 'cancelled', 'declined', 'refunded');
CREATE UNIQUE INDEX crew_day_booking_one_question_per_email_idx ON public."CrewDayBooking" (crew_day_id, contact_email)
  WHERE contact_email IS NOT NULL AND household_user_id IS NULL AND address_key IS NULL
    AND status NOT IN ('unverified', 'cancelled', 'declined', 'refunded');
DROP INDEX public.crew_day_booking_one_per_account_idx;
DROP INDEX public.crew_day_booking_one_per_email_idx;

COMMIT;
