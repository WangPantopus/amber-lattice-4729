-- Backwards compatible: yes. This service-only claim is separate from the
-- existing Anyone claim. A notice neither reserves the time nor takes payment.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The caller resolves the public choice, checks the current customer terms
-- and computes the calendar again for that person. Compare the exact service
-- row as well: older editors do not all advance updated_at.
CREATE FUNCTION public.claim_provider_waitlist_opening(
  p_entry_id uuid, p_business_id uuid, p_event_type_id uuid,
  p_customer uuid, p_actor uuid, p_provider uuid, p_public_host uuid,
  p_terms_revision text, p_service jsonb, p_page_slug text, p_timezone text,
  p_start_at timestamptz, p_end_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  svc public."EventType"%ROWTYPE;
  requested integer;
  members uuid[];
  instant timestamptz;
BEGIN
  IF p_actor IS NULL OR p_provider IS NULL OR p_customer IS NULL
     OR p_start_at IS NULL OR p_end_at IS NULL OR NOT isfinite(p_start_at)
     OR NOT isfinite(p_end_at) OR p_end_at <= p_start_at THEN RETURN false; END IF;

  -- Match booking_waitlist_guard, including the UTC instant across timezones.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'waitlist:' || p_business_id::text || ':' || p_event_type_id::text || ':' ||
    p_customer::text || ':' || extract(epoch FROM p_start_at)::text, 0));

  SELECT w.requested_duration_min INTO requested
    FROM public."SchedulingWaitlist" w
    WHERE w.id = p_entry_id AND w.owner_type = 'business' AND w.owner_id = p_business_id
      AND w.event_type_id = p_event_type_id AND w.invitee_user_id = p_customer
      AND w.requested_public_host_id = p_public_host AND w.reviewed_terms_revision = p_terms_revision
      AND w.desired_from <= p_start_at AND w.desired_to >= p_end_at
      AND p_end_at = p_start_at + make_interval(mins => w.requested_duration_min)
      AND w.status = 'waiting' AND w.notified_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT e.* INTO svc FROM public."EventType" e
    WHERE e.id = p_event_type_id AND e.owner_type = 'business' AND e.owner_id = p_business_id
      AND e.is_active AND e.visibility = 'public' AND e.assignment_mode = 'round_robin'
      AND requested = ANY(coalesce(e.durations, ARRAY[e.default_duration]))
      AND to_jsonb(e) = p_service
    FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM public."BookingPage" p
    JOIN public."BusinessProfile" bp ON bp.business_user_id = p.owner_id AND bp.is_published
    JOIN public."User" u ON u.id = p.owner_id AND u.account_type = 'business'
    WHERE p.id = svc.page_id AND p.owner_type = 'business' AND p.owner_id = p_business_id
      AND p.is_live AND NOT p.is_paused AND p.slug = p_page_slug AND p.timezone = p_timezone
    FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Same eligibility as readBusinessHosts: a business assignee refers to its
  -- first active owner. A missing worker never falls back to another worker.
  WITH team AS MATERIALIZED (
    SELECT t.user_id, t.role_base, t.created_at FROM public."BusinessTeam" t
      WHERE t.business_user_id = p_business_id AND t.is_active
      ORDER BY t.user_id FOR SHARE
  ), assigned AS (
    SELECT CASE WHEN a.subject_id = p_business_id THEN
        (SELECT user_id FROM team WHERE role_base = 'owner' ORDER BY created_at LIMIT 1)
      ELSE a.subject_id END AS user_id
    FROM public."EventTypeAssignee" a
    WHERE a.event_type_id = svc.id AND a.is_active ORDER BY a.subject_id FOR SHARE
  )
  SELECT array_agg(DISTINCT t.user_id) INTO members
    FROM team t JOIN assigned a USING (user_id) WHERE t.role_base <> 'viewer';
  IF coalesce(cardinality(members), 0) < 2 OR NOT p_provider = ANY(members) THEN RETURN false; END IF;

  IF p_actor <> p_business_id AND
     public.business_has_permission(p_business_id, 'bookings.manage', p_actor) IS NOT TRUE THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT FROM public."UserBlock" b
      WHERE (b.blocker_user_id = p_customer AND b.blocked_user_id IN (p_actor, p_provider, p_business_id))
         OR (b.blocked_user_id = p_customer AND b.blocker_user_id IN (p_actor, p_provider, p_business_id))
  ) THEN RETURN false; END IF;

  IF EXISTS (
    SELECT FROM public."Booking" b WHERE b.status IN ('pending', 'confirmed')
      AND ((b.event_type_id = svc.id AND b.invitee_user_id = p_customer AND b.start_at = p_start_at)
        OR (b.host_user_id = p_provider
          AND b.guard_start < p_end_at + make_interval(mins => coalesce(svc.buffer_after_min, 0))
          AND b.guard_end > p_start_at - make_interval(mins => coalesce(svc.buffer_before_min, 0))))
  ) OR EXISTS (
    SELECT FROM public."SchedulingWaitlist" w
      WHERE w.event_type_id = svc.id AND w.invitee_user_id = p_customer
        AND w.status = 'promoted' AND w.offered_start_at = p_start_at
  ) THEN RETURN false; END IF;

  IF svc.per_booker_cap > 0 AND svc.per_booker_cap <= (
    SELECT count(*) FROM public."Booking" b WHERE b.event_type_id = svc.id
      AND b.invitee_user_id = p_customer AND b.cohost_of_booking_id IS NULL
      AND b.status IN ('pending', 'confirmed')
  ) THEN RETURN false; END IF;

  IF svc.daily_cap > 0 AND svc.daily_cap <= (
    SELECT count(*) FROM public."Booking" b WHERE b.event_type_id = svc.id
      AND b.cohost_of_booking_id IS NULL AND b.status IN ('pending', 'confirmed')
      AND b.start_at >= date_trunc('day', p_start_at, 'UTC')
      AND b.start_at < date_trunc('day', p_start_at, 'UTC') + interval '24 hours'
  ) THEN RETURN false; END IF;

  instant := clock_timestamp();
  IF p_start_at <= instant OR p_start_at < instant + make_interval(mins => coalesce(svc.min_notice_min, 0))
    OR p_end_at > instant + make_interval(days => coalesce(nullif(svc.max_horizon_days, 0), 60))
  THEN RETURN false; END IF;

  -- Never reopen on a missing receipt. An uncertain delivery can still arrive.
  UPDATE public."SchedulingWaitlist" SET status = 'promoted', offered_start_at = p_start_at
    WHERE id = p_entry_id AND status = 'waiting' AND notified_at IS NULL;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_provider_waitlist_opening(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb, text, text, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_provider_waitlist_opening(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb, text, text, timestamptz, timestamptz
) TO service_role;
COMMIT;
