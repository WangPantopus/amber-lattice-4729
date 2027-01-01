-- Backwards compatible: yes. Private server functions only. No schedule,
-- caller, notification, new payment, fee or activation is installed here.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Calendar months here always start on a day in 1..28 (GigSeries constraint).
-- Every date is relative to the original anchor, including after a skip.
CREATE FUNCTION public.gig_series_date(s public."GigSeries", n integer)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN n BETWEEN 1 AND s.max_occurrences THEN CASE s.cadence
    WHEN 'weekly' THEN s.first_date + 7 * (n - 1)
    WHEN 'biweekly' THEN s.first_date + 14 * (n - 1)
    WHEN 'monthly' THEN (s.first_date + make_interval(months => n - 1))::date
  END END
$$;

-- A clock change can leave zero or two instants for an agreed wall time.
-- Try the offsets on either side, including fractional-hour changes. A gap
-- or fold requires a new choice, never PostgreSQL's implicit preference.
CREATE FUNCTION public.gig_series_hours(s public."GigSeries", d date)
RETURNS tstzrange LANGUAGE sql STABLE STRICT
SET search_path = public, pg_temp SET timezone = 'UTC' AS $$
  WITH local_time AS (SELECT d + s.local_start AS wall),
  samples AS (
    SELECT wall, (wall AT TIME ZONE s.timezone) + delta AS probe
    FROM local_time CROSS JOIN unnest(ARRAY[interval '-24 hours', interval '0', interval '24 hours']) delta
  ), candidates AS (
    SELECT DISTINCT wall, probe + (wall - (probe AT TIME ZONE s.timezone)) AS instant FROM samples
  )
  SELECT CASE WHEN count(*) = 1
    THEN tstzrange(min(instant), min(instant) + make_interval(mins => s.duration_minutes), '[)') END
  FROM candidates WHERE instant AT TIME ZONE s.timezone = wall
$$;

-- One attempt names one numbered visit, even on retry after a lost reply.
-- A worker must re-read the approved scope and check trade requirements
-- before submitting its snapshot. Never copy the old Task's entry details.
CREATE FUNCTION public.generate_gig_series_visit(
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
    ELSIF public.helper_is_free(s.helper_id, NULL, hours) IS NOT TRUE OR EXISTS (
      -- Check future agreed dates too. Materialized ones already use the
      -- actual Task interval, or ceased to block when cancelled.
      SELECT FROM public."GigSeries" other
      CROSS JOIN LATERAL generate_series(1, other.max_occurrences) AS slot(n)
      CROSS JOIN LATERAL (SELECT public.gig_series_date(other, slot.n) AS day) AS planned
      WHERE other.helper_id = s.helper_id AND other.state = 'active'
        AND (other.id, slot.n) <> (s.id, p_occurrence_index)
        AND (other.end_date IS NULL OR planned.day <= other.end_date)
        AND planned.day BETWEEN lower(hours)::date - 11 AND upper(hours)::date + 1
        AND (planned.day = ANY(other.skipped_dates)) IS NOT TRUE
        AND NOT EXISTS (SELECT FROM public."Gig" g
          WHERE g.series_id = other.id AND g.series_occurrence_index = slot.n)
        AND (public.gig_series_hours(other, planned.day) && hours) IS NOT FALSE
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

REVOKE ALL ON FUNCTION public.gig_series_date(public."GigSeries", integer),
  public.gig_series_hours(public."GigSeries", date),
  public.generate_gig_series_visit(uuid,integer,integer,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_series_date(public."GigSeries", integer),
  public.gig_series_hours(public."GigSeries", date),
  public.generate_gig_series_visit(uuid,integer,integer,timestamptz,timestamptz) TO service_role;
COMMIT;
