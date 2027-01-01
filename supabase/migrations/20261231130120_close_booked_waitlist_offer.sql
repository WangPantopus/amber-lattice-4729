-- Backwards compatible: yes. Older offers have no provider check and cannot
-- start a new chain. Keep every promoted receipt, including delivery failures.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A public host choice is not a user id. Bind the server's resolved provider
-- to this one offer, without adding a staff identifier to the waitlist.
ALTER TABLE public."SchedulingWaitlist"
  ADD COLUMN offered_provider_check bytea,
  ADD COLUMN offer_fulfilled boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT "SchedulingWaitlist_offer_check" CHECK (
    (offered_provider_check IS NULL AND NOT offer_fulfilled)
    OR (offered_provider_check IS NOT NULL AND octet_length(offered_provider_check) = 32
        AND status = 'promoted' AND requested_public_host_id IS NOT NULL)
  ) NOT VALID;

ALTER TABLE public."SchedulingWaitlist" VALIDATE CONSTRAINT "SchedulingWaitlist_offer_check";

-- One new offer per account, service and instant. Old rows stay untouched.
CREATE UNIQUE INDEX "SchedulingWaitlist_offered_instant"
  ON public."SchedulingWaitlist" (event_type_id, invitee_user_id, offered_start_at)
  WHERE offered_provider_check IS NOT NULL;

-- Walk the immutable parent links. Each writer holds its own row first, so
-- never block on an ancestor's instant while a booking could need this row.
-- Under READ COMMITTED re-read after acquiring the same lock as the booking.
CREATE FUNCTION public.provider_waitlist_open(p_entry_id uuid, p_provider uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  item public."SchedulingWaitlist"%ROWTYPE;
  current_id uuid := p_entry_id;
BEGIN
  IF current_id IS NULL OR p_provider IS NULL THEN RETURN false; END IF;
  WHILE current_id IS NOT NULL LOOP
    SELECT w.* INTO item FROM public."SchedulingWaitlist" w WHERE w.id = current_id;
    IF NOT FOUND OR item.invitee_user_id IS NULL OR item.requested_public_host_id IS NULL
       OR item.status NOT IN ('promoted', 'waiting') THEN RETURN false; END IF;

    IF item.status = 'promoted' THEN
      IF item.offered_provider_check IS DISTINCT FROM sha256(uuid_send(item.id) || uuid_send(p_provider))
        OR NOT pg_try_advisory_xact_lock(hashtextextended(
          'waitlist:' || item.owner_id::text || ':' || item.event_type_id::text || ':' ||
          item.invitee_user_id::text || ':' || extract(epoch FROM item.offered_start_at)::text, 0))
      THEN RETURN false; END IF;

      IF NOT EXISTS (
        SELECT FROM public."SchedulingWaitlist" w WHERE w.id = item.id
          AND w.invitee_user_id = item.invitee_user_id AND NOT w.offer_fulfilled
      ) OR EXISTS (
        SELECT FROM public."Booking" b WHERE b.status IN ('pending', 'confirmed')
          AND b.owner_type = 'business' AND b.owner_id = item.owner_id
          AND b.event_type_id = item.event_type_id AND b.invitee_user_id = item.invitee_user_id
          AND b.host_user_id = p_provider AND b.cohost_of_booking_id IS NULL
          AND b.start_at = item.offered_start_at
          AND b.end_at = b.start_at + make_interval(mins => item.requested_duration_min)
      ) THEN RETURN false; END IF;
    END IF;
    current_id := item.continued_from_id;
  END LOOP;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.provider_waitlist_open(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_waitlist_open(uuid, uuid) TO service_role;

CREATE FUNCTION public.guard_waitlist_fulfillment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status = 'promoted' AND NEW.offered_provider_check IS DISTINCT FROM OLD.offered_provider_check)
       OR (OLD.offer_fulfilled AND NOT NEW.offer_fulfilled) THEN
      RAISE EXCEPTION 'A completed offer cannot be reopened' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.continued_from_id IS NOT NULL THEN
    PERFORM FROM public."SchedulingWaitlist" w WHERE w.id = NEW.continued_from_id
      AND w.offered_provider_check IS NOT NULL AND NOT w.offer_fulfilled FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose a current offer' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_waitlist_fulfillment() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_waitlist_fulfillment BEFORE INSERT OR UPDATE OF offered_provider_check, offer_fulfilled
  ON public."SchedulingWaitlist" FOR EACH ROW EXECUTE FUNCTION public.guard_waitlist_fulfillment();

-- Host or duration changes alone also participate in booking_waitlist_guard.
CREATE TRIGGER booking_waitlist_terms_guard BEFORE UPDATE OF host_user_id, end_at
  ON public."Booking" FOR EACH ROW EXECUTE FUNCTION public.booking_waitlist_guard();

CREATE FUNCTION public.close_booked_waitlist_offer() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  current_id uuid;
BEGIN
  -- The account and instant lock is held by the booking writer. Read the
  -- latest claim after any wait. An unpaid hold only suppresses further sends.
  SELECT w.id INTO current_id FROM public."SchedulingWaitlist" w
    WHERE w.owner_type = 'business' AND w.owner_id = NEW.owner_id
      AND w.event_type_id = NEW.event_type_id AND w.invitee_user_id = NEW.invitee_user_id
      AND w.offered_provider_check IS NOT NULL
      AND w.offered_start_at = NEW.start_at AND w.status = 'promoted' AND NOT w.offer_fulfilled
      AND NEW.end_at = NEW.start_at + make_interval(mins => w.requested_duration_min)
      AND w.offered_provider_check = sha256(uuid_send(w.id) || uuid_send(NEW.host_user_id))
    FOR UPDATE;

  -- The unique continuation index gives each parent at most one child.
  -- Lock in parent order. A later cancellation never restores consent.
  WHILE current_id IS NOT NULL LOOP
    UPDATE public."SchedulingWaitlist" SET
      offer_fulfilled = (status = 'promoted'),
      status = CASE WHEN status = 'waiting' THEN 'cancelled' ELSE status END
      WHERE id = current_id AND status IN ('waiting', 'promoted');
    SELECT w.id INTO current_id FROM public."SchedulingWaitlist" w
      WHERE w.continued_from_id = current_id FOR UPDATE;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.close_booked_waitlist_offer() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER close_booked_waitlist_offer AFTER INSERT OR UPDATE OF
  owner_type, owner_id, event_type_id, invitee_user_id, host_user_id, start_at, end_at, status, cohost_of_booking_id
  ON public."Booking" FOR EACH ROW WHEN (
    NEW.status = 'confirmed' AND NEW.owner_type = 'business' AND NEW.invitee_user_id IS NOT NULL
    AND NEW.host_user_id IS NOT NULL AND NEW.event_type_id IS NOT NULL AND NEW.cohost_of_booking_id IS NULL
  ) EXECUTE FUNCTION public.close_booked_waitlist_offer();

CREATE OR REPLACE FUNCTION public.claim_provider_waitlist_opening(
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

  IF NOT public.provider_waitlist_open(p_entry_id, p_provider) THEN RETURN false; END IF;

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
  UPDATE public."SchedulingWaitlist" SET status = 'promoted', offered_start_at = p_start_at,
    offered_provider_check = sha256(uuid_send(p_entry_id) || uuid_send(p_provider))
    WHERE id = p_entry_id AND status = 'waiting' AND notified_at IS NULL;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.continue_provider_waitlist(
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

  IF NOT public.provider_waitlist_open(p_entry_id, p_provider) THEN RETURN NULL; END IF;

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

COMMIT;
