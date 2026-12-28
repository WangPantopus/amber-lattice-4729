-- Backwards compatible: yes. Adds additive nullable/defaulted columns on "CrewDay" and "CrewDayBooking", relaxes
-- per-account booking uniqueness so one household/landlord can book multiple addresses on one Crew Day (each physical
-- address remains unique via crew_day_booking_one_per_home_idx), and adds three server-only tables approved by the
-- founder on 2026-12-28: "CrewDayInterest" (privacy-safe street interest pool), "CrewDayProposal" (up to 3 quick
-- crew proposals per open request), and "CrewDayTemplate" (saved per-service pricing/scope defaults).
-- All new tables have RLS enabled with no anon/authenticated grants (service_role only).
-- Deploy before the backend that reads or writes the new columns and tables.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── CrewDay additive columns & defaults ────────────────────────
ALTER TABLE public."CrewDay"
  ALTER COLUMN discoverable SET DEFAULT true;

ALTER TABLE public."CrewDay"
  ADD COLUMN IF NOT EXISTS origin_kind text NOT NULL DEFAULT 'crew'
    CHECK (origin_kind IN ('crew', 'request', 'operator')),
  ADD COLUMN IF NOT EXISTS active_from date;

COMMENT ON COLUMN public."CrewDay".origin_kind IS 'Who originated this street day: crew (crew-initiated), request (answered a Pantopus street request), or operator (prepared by Pantopus). Governs default attribution.';
COMMENT ON COLUMN public."CrewDay".active_from IS 'For advance-interest requests beyond the 30-day crew publish horizon: the date when the request enters active crew matching.';

-- ── CrewDayBooking additive columns & multi-home support ───────
ALTER TABLE public."CrewDayBooking"
  ADD COLUMN IF NOT EXISTS booking_source text
    CHECK (booking_source IS NULL OR booking_source IN ('direct_link', 'pantopus_nearby', 'pantopus_request', 'walk_up', 'repeat')),
  ADD COLUMN IF NOT EXISTS fee_basis text
    CHECK (fee_basis IS NULL OR fee_basis IN ('pantopus', 'own')),
  ADD COLUMN IF NOT EXISTS share_address_for_quote boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS contact_phone text
    CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 32),
  ADD COLUMN IF NOT EXISTS cancelled_within_24h boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completion_notice_failed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS urgent_incident boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tip_cents integer NOT NULL DEFAULT 0 CHECK (tip_cents >= 0),
  ADD COLUMN IF NOT EXISTS tip_payment_id uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS home_log_id uuid,
  ADD COLUMN IF NOT EXISTS remind_next_season_sent_at timestamptz;

COMMENT ON COLUMN public."CrewDayBooking".booking_source IS 'First-touch acquisition channel recorded when the home starts on this day.';
COMMENT ON COLUMN public."CrewDayBooking".fee_basis IS 'Frozen fee basis (pantopus or own) locked at first qualifying interaction / reservation.';
COMMENT ON COLUMN public."CrewDayBooking".share_address_for_quote IS 'Whether the household explicitly opted in to let a quoting crew view its exact house number before booking.';
COMMENT ON COLUMN public."CrewDayBooking".cancelled_within_24h IS 'Pilot metric: true when a committed home cancelled within 24 hours of arrival (cancellation remains free during pilot).';
COMMENT ON COLUMN public."CrewDayBooking".completion_notice_failed IS 'True when completion email/notice delivery failed; holds automatic 24h capture for operator review.';
COMMENT ON COLUMN public."CrewDayBooking".urgent_incident IS 'True when a damage, safety, or wrong-address urgent incident is open on this visit.';
COMMENT ON COLUMN public."CrewDayBooking".home_log_id IS 'HomeMaintenanceLog row written when this visit completed (no FK, matching home_id).';

-- Allow one account or guest email to book multiple distinct addresses on the same Crew Day
-- (e.g., a parent''s house or rental property). Each physical home remains unique via crew_day_booking_one_per_home_idx.
DROP INDEX IF EXISTS public.crew_day_booking_one_per_account_idx;
DROP INDEX IF EXISTS public.crew_day_booking_one_per_email_idx;

-- Widen problem_kind for urgent incidents (unsafe, wrong_address) and off-platform solicitation reports.
ALTER TABLE public."CrewDayBooking"
  DROP CONSTRAINT IF EXISTS "CrewDayBooking_problem_kind_check";
ALTER TABLE public."CrewDayBooking"
  ADD CONSTRAINT "CrewDayBooking_problem_kind_check"
    CHECK (problem_kind IS NULL OR problem_kind IN ('missed', 'damage', 'no_show', 'charge', 'unsafe', 'wrong_address', 'off_platform', 'other'));

CREATE INDEX IF NOT EXISTS crew_day_booking_remind_next_season_idx
  ON public."CrewDayBooking" (service_date)
  WHERE status = 'paid' AND remind_next_season = true AND remind_next_season_sent_at IS NULL;

CREATE INDEX IF NOT EXISTS crew_day_booking_urgent_incident_idx
  ON public."CrewDayBooking" (problem_opened_at)
  WHERE urgent_incident = true AND problem_status = 'open';

-- ── CrewDayInterest: privacy-safe Street Interest Pool ─────────
CREATE TABLE IF NOT EXISTS public."CrewDayInterest" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- No foreign key on purpose (matches CrewDay.request_home_id).
  home_id uuid,
  street_label text NOT NULL CHECK (char_length(street_label) BETWEEN 1 AND 80),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  months text[] NOT NULL DEFAULT ARRAY['any']::text[] CHECK (cardinality(months) BETWEEN 1 AND 7),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_interest_one_per_user UNIQUE (request_id, user_id)
);

CREATE INDEX IF NOT EXISTS crew_day_interest_request_idx ON public."CrewDayInterest" (request_id, created_at);
CREATE INDEX IF NOT EXISTS crew_day_interest_user_idx ON public."CrewDayInterest" (user_id, created_at);
-- Two co-residents at the same home count as one service stop in a Street Interest Pool.
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_interest_one_per_home_idx
  ON public."CrewDayInterest" (request_id, home_id) WHERE home_id IS NOT NULL;

ALTER TABLE public."CrewDayInterest" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayInterest" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayInterest" TO service_role;

-- ── CrewDayProposal: up to 3 quick crew offers per open request ─
CREATE TABLE IF NOT EXISTS public."CrewDayProposal" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public."CrewDay"(id) ON DELETE CASCADE,
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  service_date date NOT NULL,
  window_start time NOT NULL,
  window_end time NOT NULL CHECK (window_end > window_start),
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 8),
  radius_m integer NOT NULL DEFAULT 400 CHECK (radius_m BETWEEN 100 AND 1600),
  commitment text NOT NULL DEFAULT 'conditional' CHECK (commitment IN ('guaranteed', 'conditional')),
  min_homes integer CHECK (min_homes IS NULL OR min_homes BETWEEN 2 AND 8),
  minutes_per_home integer CHECK (minutes_per_home IS NULL OR minutes_per_home BETWEEN 10 AND 600),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 1500),
  price_options jsonb NOT NULL CHECK (jsonb_typeof(price_options) = 'array' AND jsonb_array_length(price_options) BETWEEN 1 AND 6),
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(add_ons) = 'array' AND jsonb_array_length(add_ons) <= 4),
  included text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(included) <= 6),
  excluded text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(excluded) <= 4),
  outside_only boolean NOT NULL DEFAULT true,
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 500),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'chosen', 'withdrawn', 'declined', 'expired')),
  chosen_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  crew_day_id uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  reminded_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_proposal_conditional_min CHECK (
    commitment <> 'conditional' OR (min_homes IS NOT NULL AND min_homes <= capacity)
  ),
  CONSTRAINT crew_day_proposal_one_per_business UNIQUE (request_id, business_user_id)
);

CREATE INDEX IF NOT EXISTS crew_day_proposal_pending_idx
  ON public."CrewDayProposal" (request_id, created_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS crew_day_proposal_business_idx
  ON public."CrewDayProposal" (business_user_id, status);
CREATE INDEX IF NOT EXISTS crew_day_proposal_expires_idx
  ON public."CrewDayProposal" (expires_at) WHERE status = 'pending';

ALTER TABLE public."CrewDayProposal" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayProposal" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayProposal" TO service_role;

-- Enforce at most 3 pending proposals per open request under concurrent submissions.
CREATE OR REPLACE FUNCTION public.crew_day_proposal_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  req public."CrewDay";
  pending_count integer;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO req FROM public."CrewDay" WHERE id = NEW.request_id FOR UPDATE;
  IF NOT FOUND OR req.kind <> 'request' OR req.status <> 'requested' THEN
    RAISE EXCEPTION 'CREW_DAY_REQUEST_CLOSED' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO pending_count FROM public."CrewDayProposal"
    WHERE request_id = NEW.request_id AND status = 'pending' AND id <> NEW.id;
  IF pending_count >= 3 THEN
    RAISE EXCEPTION 'CREW_DAY_PROPOSALS_FULL' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_proposal_cap() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crew_day_proposal_cap ON public."CrewDayProposal";
CREATE TRIGGER crew_day_proposal_cap
  BEFORE INSERT OR UPDATE OF status ON public."CrewDayProposal"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_proposal_cap();

-- ── CrewDayTemplate: saved per-service crew defaults ───────────
CREATE TABLE IF NOT EXISTS public."CrewDayTemplate" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  service text NOT NULL CHECK (service IN (
    'gutter_cleaning', 'leaf_cleanup', 'roof_moss', 'holiday_lights', 'window_washing', 'pressure_washing', 'other'
  )),
  price_options jsonb NOT NULL CHECK (jsonb_typeof(price_options) = 'array' AND jsonb_array_length(price_options) BETWEEN 1 AND 6),
  add_ons jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(add_ons) = 'array' AND jsonb_array_length(add_ons) <= 4),
  included text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(included) <= 6),
  excluded text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(excluded) <= 4),
  outside_only boolean NOT NULL DEFAULT true,
  prep_note text CHECK (prep_note IS NULL OR char_length(prep_note) <= 500),
  tax_rate_bp integer NOT NULL DEFAULT 0 CHECK (tax_rate_bp BETWEEN 0 AND 1500),
  default_capacity integer CHECK (default_capacity IS NULL OR default_capacity BETWEEN 1 AND 8),
  default_radius_m integer CHECK (default_radius_m IS NULL OR default_radius_m BETWEEN 100 AND 1600),
  minutes_per_home integer CHECK (minutes_per_home IS NULL OR minutes_per_home BETWEEN 10 AND 600),
  updated_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_template_one_per_service UNIQUE (business_user_id, service)
);

CREATE INDEX IF NOT EXISTS crew_day_template_business_idx ON public."CrewDayTemplate" (business_user_id);

ALTER TABLE public."CrewDayTemplate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayTemplate" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayTemplate" TO service_role;

COMMIT;
