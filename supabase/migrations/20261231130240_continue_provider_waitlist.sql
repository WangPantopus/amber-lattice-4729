-- Backwards compatible: yes. Only a customer's explicit response to a
-- delivered named offer creates a continuation. The promoted row remains
-- the receipt and the existing claim still excludes every offered instant.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public."SchedulingWaitlist"
  ADD COLUMN continued_from_id uuid REFERENCES public."SchedulingWaitlist"(id);

-- Each offer can extend its request once, including after a withdrawal.
CREATE UNIQUE INDEX "SchedulingWaitlist_continued_once"
  ON public."SchedulingWaitlist"(continued_from_id) WHERE continued_from_id IS NOT NULL;

CREATE FUNCTION public.guard_waitlist_continuation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.continued_from_id IS DISTINCT FROM OLD.continued_from_id THEN
      RAISE EXCEPTION 'The original offer cannot change' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.continued_from_id IS NOT NULL THEN
    PERFORM FROM public."SchedulingWaitlist" w
      WHERE w.id = NEW.continued_from_id AND w.status = 'promoted'
        AND w.notified_at IS NOT NULL AND w.offered_start_at IS NOT NULL
        AND w.invitee_user_id = NEW.invitee_user_id
        AND w.event_type_id = NEW.event_type_id AND w.owner_id = NEW.owner_id
        AND w.owner_type = NEW.owner_type AND w.requested_public_host_id = NEW.requested_public_host_id
        AND w.requested_duration_min = NEW.requested_duration_min
        AND w.reviewed_terms_revision = NEW.reviewed_terms_revision
        AND w.desired_from = NEW.desired_from AND w.desired_to = NEW.desired_to
        AND w.desired_to >= clock_timestamp() + make_interval(mins => w.requested_duration_min)
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose a current waitlist offer' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_waitlist_continuation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_waitlist_continuation BEFORE INSERT OR UPDATE OF continued_from_id
  ON public."SchedulingWaitlist" FOR EACH ROW EXECUTE FUNCTION public.guard_waitlist_continuation();

-- Resolve the public host on the server and recheck the current service first.
-- Never copy contact details, a notification stamp or a former offer's start.
CREATE FUNCTION public.continue_provider_waitlist(
  p_entry_id uuid, p_customer uuid, p_public_host uuid, p_provider uuid,
  p_start_at timestamptz, p_terms_revision text, p_service jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  offer public."SchedulingWaitlist"%ROWTYPE;
  svc public."EventType"%ROWTYPE;
  next_id uuid;
  members uuid[];
BEGIN
  SELECT w.* INTO offer FROM public."SchedulingWaitlist" w
    WHERE w.id = p_entry_id AND w.invitee_user_id = p_customer
      AND w.status = 'promoted' AND w.notified_at IS NOT NULL
      AND w.offered_start_at = p_start_at AND w.requested_public_host_id = p_public_host
      AND w.reviewed_terms_revision = p_terms_revision
    FOR UPDATE;
  IF NOT FOUND OR p_provider IS NULL THEN RETURN NULL; END IF;

  -- Share the booking writer's lock on the original account and instant.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'waitlist:' || offer.owner_id::text || ':' || offer.event_type_id::text || ':' ||
    p_customer::text || ':' || extract(epoch FROM p_start_at)::text, 0));
  IF EXISTS (
    SELECT FROM public."Booking" b WHERE b.event_type_id = offer.event_type_id
      AND b.invitee_user_id = p_customer AND b.start_at = p_start_at
      AND b.status IN ('pending', 'confirmed') AND b.cohost_of_booking_id IS NULL
  ) THEN RETURN NULL; END IF;

  SELECT e.* INTO svc FROM public."EventType" e
    JOIN public."BookingPage" p ON p.id = e.page_id AND p.owner_id = e.owner_id
    JOIN public."BusinessProfile" bp ON bp.business_user_id = e.owner_id AND bp.is_published
    WHERE e.id = offer.event_type_id AND e.owner_id = offer.owner_id AND e.owner_type = 'business'
      AND e.is_active AND e.visibility = 'public' AND e.assignment_mode = 'round_robin'
      AND p.owner_type = 'business' AND p.is_live AND NOT p.is_paused
      AND offer.requested_duration_min = ANY(coalesce(e.durations, ARRAY[e.default_duration]))
      AND to_jsonb(e) = p_service
    FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Same eligibility as readBusinessHosts: a business assignee refers to its
  -- first active owner. A missing worker never falls back to another worker.
  WITH team AS MATERIALIZED (
    SELECT t.user_id, t.role_base, t.created_at FROM public."BusinessTeam" t
      WHERE t.business_user_id = offer.owner_id AND t.is_active
      ORDER BY t.user_id FOR SHARE
  ), assigned AS (
    SELECT CASE WHEN a.subject_id = offer.owner_id THEN
        (SELECT user_id FROM team WHERE role_base = 'owner' ORDER BY created_at LIMIT 1)
      ELSE a.subject_id END AS user_id
    FROM public."EventTypeAssignee" a
    WHERE a.event_type_id = svc.id AND a.is_active ORDER BY a.subject_id FOR SHARE
  )
  SELECT array_agg(DISTINCT t.user_id) INTO members
    FROM team t JOIN assigned a USING (user_id) WHERE t.role_base <> 'viewer';
  IF coalesce(cardinality(members), 0) < 2 OR NOT p_provider = ANY(members) THEN RETURN NULL; END IF;

  IF EXISTS (
    SELECT FROM public."UserBlock" b
      WHERE (b.blocker_user_id = p_customer AND b.blocked_user_id IN (p_provider, offer.owner_id))
         OR (b.blocked_user_id = p_customer AND b.blocker_user_id IN (p_provider, offer.owner_id))
  ) OR offer.desired_to < clock_timestamp() + make_interval(mins => offer.requested_duration_min)
  THEN RETURN NULL; END IF;

  -- The parent lock serializes replays. Even a cancelled child consumes the
  -- response. A stale tab must never start a third request from this offer.
  SELECT w.id INTO next_id FROM public."SchedulingWaitlist" w
    WHERE w.continued_from_id = offer.id FOR UPDATE;
  IF FOUND THEN
    RETURN (SELECT w.id FROM public."SchedulingWaitlist" w WHERE w.id = next_id
      AND w.status = 'waiting' AND w.invitee_user_id = p_customer);
  END IF;

  INSERT INTO public."SchedulingWaitlist" (
    continued_from_id, owner_type, owner_id, event_type_id, invitee_user_id, desired_from, desired_to,
    requested_public_host_id, requested_duration_min, reviewed_terms_revision
  ) VALUES (
    offer.id, offer.owner_type, offer.owner_id, offer.event_type_id, p_customer, offer.desired_from, offer.desired_to,
    offer.requested_public_host_id, offer.requested_duration_min, offer.reviewed_terms_revision
  ) RETURNING id INTO next_id;
  RETURN next_id;
END;
$$;

REVOKE ALL ON FUNCTION public.continue_provider_waitlist(
  uuid, uuid, uuid, uuid, timestamptz, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.continue_provider_waitlist(
  uuid, uuid, uuid, uuid, timestamptz, text, jsonb
) TO service_role;

COMMIT;
