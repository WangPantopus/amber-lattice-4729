-- Backwards compatible: yes. Existing tasks stay unlinked. No job, charge,
-- public read or automatic enrollment is enabled by this migration.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A private agreement between two people. The ordinary Gig remains the
-- source of truth for work, payment and dispute state on each actual visit.
CREATE TABLE public."GigSeries" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Deleting either account ends the agreement with it. Visits already made stay ordinary tasks.
  poster_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  helper_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  source_gig_id uuid REFERENCES public."Gig"(id) ON DELETE SET NULL,
  service_title varchar(255) NOT NULL CHECK (btrim(service_title) <> ''),
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope) = 'object'),
  timezone text NOT NULL CHECK (btrim(timezone) <> ''),
  cadence text NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly')),
  first_date date NOT NULL CHECK (isfinite(first_date)),
  local_start time NOT NULL CHECK (local_start < time '24:00' AND local_start = local_start::time(0)),
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 14400),
  day_of_week smallint CHECK (day_of_week BETWEEN 0 AND 6),
  day_of_month smallint CHECK (day_of_month BETWEEN 1 AND 28),
  max_occurrences smallint NOT NULL DEFAULT 12 CHECK (max_occurrences BETWEEN 2 AND 26),
  end_date date,
  next_occurrence_date date,
  -- Skips consume a numbered date. They never extend the agreed term.
  next_occurrence_index smallint,
  skipped_dates date[] NOT NULL DEFAULT '{}',
  price numeric(10,2) NOT NULL CHECK (price >= 0 AND price <> 'NaN'::numeric),
  hold_payment_method_id uuid REFERENCES public."PaymentMethod"(id) ON DELETE SET NULL,
  terms_version integer NOT NULL DEFAULT 1 CHECK (terms_version > 0),
  poster_approved_at timestamptz,
  helper_approved_at timestamptz,
  pending_change jsonb CHECK (jsonb_typeof(pending_change) = 'object'),
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed', 'active', 'paused', 'ended')),
  paused_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  pause_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (poster_id <> helper_id),
  CHECK (CASE WHEN cadence = 'monthly'
    THEN day_of_week IS NULL AND day_of_month IS NOT NULL AND day_of_month = extract(day FROM first_date)
    ELSE day_of_month IS NULL AND day_of_week IS NOT NULL AND day_of_week = extract(dow FROM first_date)
  END),
  CHECK (end_date IS NULL OR (end_date > first_date AND end_date <= first_date + interval '6 months')),
  CHECK ((next_occurrence_date IS NULL) = (next_occurrence_index IS NULL)),
  CHECK (next_occurrence_index BETWEEN 1 AND max_occurrences),
  CHECK (next_occurrence_date >= first_date AND (end_date IS NULL OR next_occurrence_date <= end_date)),
  CHECK (next_occurrence_date = CASE cadence
    WHEN 'weekly' THEN first_date + 7 * (next_occurrence_index - 1)
    WHEN 'biweekly' THEN first_date + 14 * (next_occurrence_index - 1)
    ELSE (first_date + make_interval(months => next_occurrence_index - 1))::date
  END),
  CHECK (cardinality(skipped_dates) <= max_occurrences),
  CHECK (state NOT IN ('active', 'paused') OR (poster_approved_at IS NOT NULL AND helper_approved_at IS NOT NULL)),
  CHECK (paused_by IS NULL OR paused_by IN (poster_id, helper_id)),
  CHECK (state <> 'paused' OR (pause_reason IS NOT NULL AND btrim(pause_reason) <> ''))
);

ALTER TABLE public."GigSeries" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."GigSeries" FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."GigSeries" TO service_role;

CREATE INDEX gig_series_poster_state ON public."GigSeries" (poster_id, state);
CREATE INDEX gig_series_helper_state ON public."GigSeries" (helper_id, state);
CREATE INDEX gig_series_due ON public."GigSeries" (state, next_occurrence_date) WHERE state = 'active';
CREATE INDEX gig_series_source ON public."GigSeries" (source_gig_id) WHERE source_gig_id IS NOT NULL;
CREATE INDEX gig_series_method ON public."GigSeries" (hold_payment_method_id) WHERE hold_payment_method_id IS NOT NULL;

ALTER TABLE public."Gig"
  ADD COLUMN direct_invite_status text CHECK (direct_invite_status IN ('pending', 'countered', 'declined', 'expired', 'accepted')),
  ADD COLUMN direct_invite_expires_at timestamptz,
  ADD COLUMN direct_invite_counter jsonb CHECK (jsonb_typeof(direct_invite_counter) = 'object'),
  ADD COLUMN series_id uuid REFERENCES public."GigSeries"(id) ON DELETE SET NULL,
  ADD COLUMN series_occurrence_index smallint CHECK (series_occurrence_index BETWEEN 1 AND 26),
  ADD COLUMN wants_recurring jsonb CHECK (jsonb_typeof(wants_recurring) = 'object'),
  ADD CONSTRAINT gig_series_visit_number CHECK (series_id IS NULL OR series_occurrence_index IS NOT NULL);

-- One materialized task even when two generation attempts race.
CREATE UNIQUE INDEX gig_series_visit_once ON public."Gig" (series_id, series_occurrence_index)
  WHERE series_id IS NOT NULL;

COMMIT;
