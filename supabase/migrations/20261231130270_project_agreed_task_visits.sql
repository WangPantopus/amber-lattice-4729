-- Backwards compatible: yes. No schedule is activated, no Task is created
-- and no payment is requested here. Keep the shared calendar and its grants.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Expand the agreed local dates once. Skipping consumes the number, and
-- creating a Task permanently hands that number to the Task's own calendar.
CREATE FUNCTION public.planned_gig_hours(p_series public."GigSeries")
RETURNS TABLE(visit_number integer, during tstzrange)
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT n, public.gig_series_hours(p_series, d)
  FROM generate_series(1, p_series.max_occurrences) n
  CROSS JOIN LATERAL (SELECT public.gig_series_date(p_series, n) AS d) planned
  WHERE p_series.state = 'active' AND (p_series.end_date IS NULL OR d <= p_series.end_date)
    AND (d = ANY(p_series.skipped_dates)) IS NOT TRUE
    AND NOT EXISTS (
      SELECT FROM public."Gig" g WHERE g.series_id = p_series.id AND g.series_occurrence_index = n
    )
$$;

REVOKE ALL ON FUNCTION public.planned_gig_hours(public."GigSeries") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.planned_gig_hours(public."GigSeries") TO service_role;

-- The existing booking guard and hiring decision already read these ranges.
CREATE OR REPLACE FUNCTION public.helper_work_commitments(p_helper uuid, p_gig_id uuid, p_at timestamptz)
RETURNS TABLE(kind text, id uuid, during tstzrange) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- An unresolved payment counts through cancellation. A missing or mismatched
 -- offer cannot establish availability. Never borrow the one-hour display default.
 WITH work AS (
  SELECT 'task'::text AS kind, x.id, x AS gig, y AS bid
  FROM public."Gig" x LEFT JOIN public."GigBid" y
   ON y.gig_id = x.id AND y.user_id = p_helper AND y.status IN ('accepted', 'assigned')
  WHERE x.accepted_by = p_helper AND x.status IN ('assigned', 'in_progress') AND x.id IS DISTINCT FROM p_gig_id
  UNION ALL
  SELECT 'payment', a.id, x, y FROM public."GigPaymentAcceptance" a
  LEFT JOIN public."Gig" x ON x.id = a.gig_id AND x.status = 'open'
  LEFT JOIN public."GigBid" y ON y.id = a.bid_id AND y.gig_id = a.gig_id AND y.user_id = p_helper AND y.status = 'pending_payment'
  WHERE a.payee_id = p_helper AND a.gig_id IS DISTINCT FROM p_gig_id AND a.state IN ('initializing', 'pending', 'canceling')
 )
 SELECT w.kind, w.id, CASE
  WHEN (w.gig).id IS NULL OR (w.kind = 'payment' AND (w.bid).id IS NULL) THEN NULL
  WHEN (w.bid).starts_at IS NOT NULL OR (w.bid).ends_at IS NOT NULL THEN
   CASE WHEN (w.bid).ends_at > (w.bid).starts_at THEN tstzrange((w.bid).starts_at, (w.bid).ends_at, '[)') END
  WHEN (w.gig).estimated_duration > 0 AND (w.gig).estimated_duration <= 240 AND (w.gig).time_window_end IS NULL
   AND ((w.gig).scheduled_start IS NULL OR (w.gig).time_window_start IS NULL OR (w.gig).scheduled_start = (w.gig).time_window_start)
   THEN public.deal_gig_hours(w.gig, w.bid) END
 FROM work w
 UNION ALL
 SELECT 'slot', c.id, c.during FROM public."DealClaim" c
 WHERE c.claimant_id = p_helper AND c.kind = 'slot' AND c.state <> 'released'
  AND (c.subject_kind <> 'gig' OR c.subject_id IS DISTINCT FROM p_gig_id) AND (c.expires_at IS NULL OR c.expires_at > p_at)
 UNION ALL
 -- Disclose only busy time. A hiring snapshot must never contain a private
 -- agreement id. An older unresolved wall time cannot certify availability.
 SELECT 'planned', NULL::uuid, coalesce(p.during, tstzrange(
   (public.gig_series_date(s, p.visit_number) - 1)::timestamp AT TIME ZONE 'UTC',
   ((public.gig_series_date(s, p.visit_number) + 2)::timestamp AT TIME ZONE 'UTC')
     + make_interval(mins => s.duration_minutes), '[)'))
 FROM public."GigSeries" s CROSS JOIN LATERAL public.planned_gig_hours(s) p
 WHERE s.helper_id = p_helper AND s.state = 'active'
$$;
REVOKE ALL ON FUNCTION public.helper_work_commitments(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.helper_work_commitments(uuid, uuid, timestamptz) TO service_role;

-- A plan and a booking serialize on the same person. The calendar is read
-- in a new statement after the lock. Reject the entire change on conflict.
CREATE FUNCTION public.guard_planned_gig_hours() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.state <> 'active' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.state = 'active'
     AND (OLD.id, OLD.helper_id, OLD.timezone, OLD.first_date, OLD.local_start, OLD.duration_minutes,
          OLD.cadence, OLD.max_occurrences, OLD.end_date)
         IS NOT DISTINCT FROM
         (NEW.id, NEW.helper_id, NEW.timezone, NEW.first_date, NEW.local_start, NEW.duration_minutes,
          NEW.cadence, NEW.max_occurrences, NEW.end_date)
     AND NEW.skipped_dates @> OLD.skipped_dates THEN
    -- Keeping or releasing time cannot consume a new interval.
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.timezone)
     OR array_position(NEW.skipped_dates, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Review the dates for this schedule' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-host:' || NEW.helper_id::text, 0));

  IF EXISTS (
    WITH proposed AS MATERIALIZED (
      SELECT * FROM public.planned_gig_hours(NEW)
    ), busy AS (
      SELECT c.during FROM public.helper_commitments(NEW.helper_id, NULL, clock_timestamp()) c
        WHERE c.kind <> 'planned'
      UNION ALL
      SELECT p.during FROM public."GigSeries" s
        CROSS JOIN LATERAL public.planned_gig_hours(s) p
        WHERE s.helper_id = NEW.helper_id AND s.state = 'active' AND s.id <> NEW.id
    )
    SELECT FROM proposed p
      WHERE p.during IS NULL OR EXISTS (
        SELECT FROM proposed q WHERE q.visit_number < p.visit_number AND q.during && p.during
      ) OR EXISTS (
        SELECT FROM busy b WHERE (b.during && p.during) IS NOT FALSE
      )
  ) THEN
    RAISE EXCEPTION 'A scheduled visit is unavailable' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_planned_gig_hours() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_planned_gig_hours BEFORE INSERT OR UPDATE OF
  state, id, helper_id, timezone, first_date, local_start, duration_minutes,
  cadence, max_occurrences, end_date, skipped_dates
  ON public."GigSeries" FOR EACH ROW EXECUTE FUNCTION public.guard_planned_gig_hours();

-- Preserve the eligibility, payment and retry policy for numbered visits.
CREATE OR REPLACE FUNCTION public.generate_gig_series_visit(
  p_series_id uuid, p_occurrence_index integer, p_terms_version integer,
  p_updated_at timestamptz, p_expected_start timestamptz
) RETURNS TABLE(outcome text, visit_id uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
SET timezone = 'UTC' SET lock_timeout = '5s' AS $$
DECLARE
  s public."GigSeries"%ROWTYPE;
  source public."Gig"%ROWTYPE;
  hours tstzrange;
  next_date date;
  skip boolean;
  reason text;
  at_time timestamptz;
BEGIN
  SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id FOR UPDATE;
  IF NOT FOUND OR p_occurrence_index IS NULL OR p_occurrence_index NOT BETWEEN 1 AND s.max_occurrences
     OR s.terms_version IS DISTINCT FROM p_terms_version THEN
    RETURN QUERY SELECT 'stale', NULL::uuid;
    RETURN;
  END IF;
  SELECT g.id INTO visit_id FROM public."Gig" g
    WHERE g.series_id = s.id AND g.series_occurrence_index = p_occurrence_index
      AND g.user_id = s.poster_id AND g.accepted_by = s.helper_id;
  IF FOUND THEN
    outcome := 'existing';
    RETURN NEXT;
    RETURN;
  END IF;
  IF s.state <> 'active' OR s.pending_change IS NOT NULL
     OR s.updated_at IS DISTINCT FROM p_updated_at
     OR s.next_occurrence_index IS DISTINCT FROM p_occurrence_index
     OR s.poster_approved_at IS NULL OR s.helper_approved_at IS NULL
     OR greatest(s.helper_approved_at, s.poster_approved_at) > clock_timestamp()
     OR array_position(s.skipped_dates, NULL) IS NOT NULL THEN
    RETURN QUERY SELECT 'stale', NULL::uuid;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = s.timezone) THEN
    RETURN QUERY SELECT 'review_time', NULL::uuid;
    RETURN;
  END IF;
  IF s.next_occurrence_date > (clock_timestamp() AT TIME ZONE s.timezone)::date + 5 THEN
    RETURN QUERY SELECT 'not_due', NULL::uuid;
    RETURN;
  END IF;
  skip := s.next_occurrence_date = ANY(s.skipped_dates);
  IF skip THEN
    outcome := 'skipped';
  ELSE
    hours := public.gig_series_hours(s, s.next_occurrence_date);
    IF hours IS NULL OR lower(hours) IS DISTINCT FROM p_expected_start THEN
      RETURN QUERY SELECT 'review_time', NULL::uuid;
      RETURN;
    END IF;

    -- Follow the same writer order as assignment and Booking. After waiting,
    -- re-read conflicts and eligibility in new statements, under the lock.
    PERFORM public.lock_hiring_people(s.poster_id, s.helper_id);
    PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(s.poster_id, s.helper_id));
    SELECT * INTO source FROM public."Gig" WHERE id = s.source_gig_id
      AND user_id = s.poster_id AND accepted_by = s.helper_id FOR SHARE;
    PERFORM 1 FROM public."Payment" WHERE id = source.payment_id FOR SHARE;
    PERFORM 1 FROM public."StripeAccount" WHERE user_id = s.helper_id FOR SHARE;
    at_time := clock_timestamp();
    IF source.id IS NULL OR public.is_paid_task_completion(source.id, s.poster_id, s.helper_id) IS NOT TRUE
       OR public.pulse_users_blocked(s.poster_id, s.helper_id) IS NOT FALSE
       OR public.helper_cannot_be_paid(s.helper_id) IS NOT FALSE
       OR EXISTS (
         SELECT FROM unnest(ARRAY[s.poster_id, s.helper_id]) AS person(id)
         WHERE ('adult' = ANY(public.hiring_lacks(person.id, '{"enforce": false, "days": 0}'::jsonb))) IS NOT FALSE
       ) THEN
      reason := 'eligibility_changed';
    ELSIF lower(hours) <= at_time THEN
      reason := 'visit_time_passed';
    ELSIF source.requires_license OR source.requires_insurance OR source.license_type IS NOT NULL
       OR source.category IS NULL OR source.category IS DISTINCT FROM s.scope->>'category'
       OR nullif(btrim(s.scope->>'description'), '') IS NULL
       OR jsonb_typeof(s.scope->'description') IS DISTINCT FROM 'string'
       OR s.scope - 'category' - 'description' <> '{}'::jsonb THEN
      -- Never silently drop a license, insurance, special access or other
      -- requirement. More complex scopes need their own checked writer.
      RETURN QUERY SELECT 'review_scope', NULL::uuid;
      RETURN;
    ELSIF s.price > 0 OR s.hold_payment_method_id IS NOT NULL THEN
      -- An approved series and a saved method do not fund a visit.
      RETURN QUERY SELECT 'payment_required', NULL::uuid;
      RETURN;
    ELSIF EXISTS (
      SELECT FROM public."Gig" g WHERE g.series_id = s.id
        AND g.status IN ('assigned', 'in_progress') AND g.scheduled_start >= at_time
    ) THEN
      RETURN QUERY SELECT 'upcoming', NULL::uuid;
      RETURN;
    ELSIF EXISTS (
      -- Keep the shared calendar's conservative checks for work, payments,
      -- appointments and blocks. Match the redacted plans separately below.
      SELECT FROM public.helper_commitments(s.helper_id, NULL, at_time) c
      WHERE c.kind <> 'planned' AND (isfinite(lower(c.during)) AND isfinite(upper(c.during))
        AND lower(c.during) < upper(c.during) AND NOT (c.during && hours)) IS NOT TRUE
    ) OR EXISTS (
      -- Only this numbered visit is changing from a plan to a real Task.
      SELECT FROM public."GigSeries" other
      CROSS JOIN LATERAL public.planned_gig_hours(other) p
      WHERE other.helper_id = s.helper_id AND other.state = 'active'
        AND (other.id, p.visit_number) <> (s.id, p_occurrence_index)
        AND (p.during && hours) IS NOT FALSE
    ) THEN
      RETURN QUERY SELECT 'conflict', NULL::uuid;
      RETURN;
    END IF;

    IF reason IS NOT NULL THEN
      UPDATE public."GigSeries" SET state = 'paused', pause_reason = reason, paused_by = NULL,
        updated_at = clock_timestamp() WHERE id = s.id;
      RETURN QUERY SELECT reason, NULL::uuid;
      RETURN;
    END IF;

    INSERT INTO public."Gig" (
      user_id, accepted_by, accepted_at, status, title, description, category, price,
      schedule_type, scheduled_start, estimated_duration, starts_asap, is_urgent,
      allow_external_share, direct_invite_status, series_id, series_occurrence_index
    ) VALUES (
      s.poster_id, s.helper_id, at_time, 'assigned', s.service_title, s.scope->>'description',
      source.category, s.price, 'scheduled', lower(hours), s.duration_minutes / 60.0, false, false,
      false, 'accepted', s.id, p_occurrence_index
    ) RETURNING id INTO visit_id;
    outcome := 'created';
  END IF;

  next_date := public.gig_series_date(s, p_occurrence_index + 1);
  IF next_date > s.end_date THEN next_date := NULL; END IF;
  -- The last generated task may still need a change or cancellation.
  -- No next date means exhausted, never a silent renewal.
  UPDATE public."GigSeries" SET next_occurrence_date = next_date,
    next_occurrence_index = CASE WHEN next_date IS NOT NULL THEN p_occurrence_index + 1 END,
    updated_at = clock_timestamp() WHERE id = s.id;
  RETURN NEXT;
END;
$$;

COMMIT;
