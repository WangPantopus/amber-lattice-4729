-- Backwards compatible: yes. Leave all existing receipts closed, including
-- uncertain deliveries. A restored request needs a fresh opening review.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public."SchedulingWaitlist"
  ADD COLUMN opening_review_id uuid,
  ADD COLUMN pending_notice_check bytea,
  ADD CONSTRAINT "SchedulingWaitlist_pending_notice" CHECK (
    (opening_review_id IS NULL OR requested_public_host_id IS NOT NULL)
    AND (pending_notice_check IS NULL OR (
      requested_public_host_id IS NOT NULL AND status IN ('waiting', 'promoted')
      AND octet_length(pending_notice_check) = 32 AND notified_at IS NULL
    ))
  ) NOT VALID;
ALTER TABLE public."SchedulingWaitlist" VALIDATE CONSTRAINT "SchedulingWaitlist_pending_notice";

CREATE OR REPLACE FUNCTION public.guard_named_waitlist() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  restoring boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.requested_public_host_id IS NOT NULL AND
       (NEW.invitee_user_id IS NULL OR NEW.status <> 'waiting') THEN
      RAISE EXCEPTION 'A named request must start with the customer' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.requested_public_host_id IS NULL AND OLD.requested_public_host_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- A worker predating review rotation must not consume a restored place.
  IF OLD.status = 'waiting' AND NEW.status = 'promoted'
     AND OLD.opening_review_id IS NOT NULL AND OLD.pending_notice_check IS NULL THEN
    RETURN NULL;
  END IF;
  IF OLD.status = 'promoted' THEN
    IF OLD.pending_notice_check IS NOT NULL AND NEW.pending_notice_check IS DISTINCT FROM OLD.pending_notice_check THEN
      -- Only the matching worker can finish an attempt. Never persist its proof.
      IF sha256(NEW.pending_notice_check) IS DISTINCT FROM OLD.pending_notice_check
         OR OLD.notified_at IS NOT NULL OR NEW.notified_at IS NOT NULL
         OR OLD.offer_fulfilled OR NEW.offer_fulfilled
         OR OLD.invitee_user_id IS NULL OR NEW.invitee_user_id IS NULL THEN
        RAISE EXCEPTION 'Invalid waitlist attempt' USING ERRCODE = '23514';
      END IF;
      NEW.pending_notice_check := NULL;
      IF NEW.status = 'waiting' AND NEW.offered_start_at IS NULL AND NEW.offered_provider_check IS NULL
         AND NEW.opening_review_id IS NOT NULL AND NEW.opening_review_id IS DISTINCT FROM OLD.opening_review_id THEN
        restoring := true;
      END IF;
    ELSIF NEW.pending_notice_check IS DISTINCT FROM OLD.pending_notice_check THEN
      RAISE EXCEPTION 'A finished notice cannot be prepared again' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NEW.id, NEW.owner_type, NEW.owner_id, NEW.event_type_id, NEW.desired_from, NEW.desired_to,
      NEW.requested_public_host_id, NEW.requested_duration_min, NEW.reviewed_terms_revision)
     IS DISTINCT FROM
     (OLD.id, OLD.owner_type, OLD.owner_id, OLD.event_type_id, OLD.desired_from, OLD.desired_to,
      OLD.requested_public_host_id, OLD.requested_duration_min, OLD.reviewed_terms_revision)
     OR (NEW.invitee_user_id IS NOT NULL AND NEW.invitee_user_id IS DISTINCT FROM OLD.invitee_user_id)
     OR (OLD.status <> 'waiting' AND NOT restoring AND
         (NEW.status, NEW.offered_start_at) IS DISTINCT FROM (OLD.status, OLD.offered_start_at)) THEN
    RAISE EXCEPTION 'Start a new waitlist request to change these choices' USING ERRCODE = '23514';
  END IF;
  IF NEW.invitee_user_id IS NULL THEN
    NEW.invitee_email := NULL;
    NEW.invitee_name := NULL;
    IF OLD.status = 'waiting' THEN NEW.status := 'cancelled'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_waitlist_fulfillment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- guard_named_waitlist runs first and verifies the one-use attempt.
    IF (OLD.status = 'promoted' AND NEW.offered_provider_check IS DISTINCT FROM OLD.offered_provider_check
        AND NOT (OLD.pending_notice_check IS NOT NULL AND NEW.pending_notice_check IS NULL
                 AND NEW.status = 'waiting' AND NEW.offered_provider_check IS NULL))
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

-- Bind a new server-generated attempt to the actor. Only its digest survives
-- the transaction. Use the booking lock before the row lock, as in the claim.
CREATE FUNCTION public.prepare_provider_waitlist_notice(
  p_entry_id uuid, p_business_id uuid, p_event_type_id uuid,
  p_customer uuid, p_actor uuid, p_provider uuid, p_public_host uuid,
  p_terms_revision text, p_service jsonb, p_page_slug text, p_timezone text,
  p_start_at timestamptz, p_end_at timestamptz, p_review_id uuid
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE
  attempt uuid := gen_random_uuid();
BEGIN
  IF p_actor IS NULL OR p_start_at IS NULL OR NOT isfinite(p_start_at) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'waitlist:' || p_business_id::text || ':' || p_event_type_id::text || ':' ||
    p_customer::text || ':' || extract(epoch FROM p_start_at)::text, 0));

  UPDATE public."SchedulingWaitlist" SET
    pending_notice_check = sha256(sha256(uuid_send(p_entry_id) || uuid_send(p_actor) || uuid_send(attempt)))
    WHERE id = p_entry_id AND status = 'waiting' AND requested_public_host_id = p_public_host
      AND owner_id = p_business_id AND event_type_id = p_event_type_id AND invitee_user_id = p_customer
      AND opening_review_id IS NOT DISTINCT FROM p_review_id AND pending_notice_check IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF public.claim_provider_waitlist_opening(
    p_entry_id, p_business_id, p_event_type_id, p_customer, p_actor, p_provider, p_public_host,
    p_terms_revision, p_service, p_page_slug, p_timezone, p_start_at, p_end_at
  ) IS TRUE THEN RETURN attempt; END IF;

  UPDATE public."SchedulingWaitlist" SET pending_notice_check = NULL WHERE id = p_entry_id;
  RETURN NULL;
END;
$$;

-- Only a definitive stop before calling the notification service may restore
-- the original row. Dispatch consumes the same proof BEFORE the external call.
-- Lost replies, old workers and crashed senders never cause an automatic retry.
CREATE FUNCTION public.finish_provider_waitlist_notice(
  p_entry_id uuid, p_actor uuid, p_provider uuid, p_attempt uuid, p_dispatch boolean
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE
  proof bytea := sha256(uuid_send(p_entry_id) || uuid_send(p_actor) || uuid_send(p_attempt));
  item public."SchedulingWaitlist"%ROWTYPE;
BEGIN
  IF proof IS NULL OR p_provider IS NULL OR p_dispatch IS NULL THEN RETURN false; END IF;
  SELECT w.* INTO item FROM public."SchedulingWaitlist" w
    WHERE w.id = p_entry_id AND w.status = 'promoted' AND w.pending_notice_check = sha256(proof)
      AND NOT w.offer_fulfilled AND w.notified_at IS NULL AND w.invitee_user_id IS NOT NULL
      AND w.offered_provider_check = sha256(uuid_send(w.id) || uuid_send(p_provider))
    FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  IF (p_actor <> item.owner_id AND
      public.business_has_permission(item.owner_id, 'bookings.manage', p_actor) IS NOT TRUE)
    OR public.provider_waitlist_open(item.id, p_provider) IS NOT TRUE
    OR EXISTS (SELECT FROM public."Notification" n WHERE n.user_id = item.invitee_user_id
      AND n.idempotency_key = 'waitlist:' || item.id::text)
    OR EXISTS (SELECT FROM public."Booking" b WHERE b.event_type_id = item.event_type_id
      AND b.invitee_user_id = item.invitee_user_id AND b.start_at = item.offered_start_at
      AND b.status IN ('pending', 'confirmed'))
    OR item.desired_to < clock_timestamp() + make_interval(mins => item.requested_duration_min)
  THEN RETURN false; END IF;

  IF p_dispatch THEN
    IF item.offered_start_at <= clock_timestamp() OR EXISTS (
      SELECT FROM public."UserBlock" b
        WHERE (b.blocker_user_id = item.invitee_user_id AND b.blocked_user_id IN (p_actor, p_provider, item.owner_id))
           OR (b.blocked_user_id = item.invitee_user_id AND b.blocker_user_id IN (p_actor, p_provider, item.owner_id))
    ) THEN RETURN false; END IF;
    UPDATE public."SchedulingWaitlist" SET pending_notice_check = proof WHERE id = item.id;
  ELSE
    UPDATE public."SchedulingWaitlist" SET pending_notice_check = proof,
      status = 'waiting', offered_start_at = NULL, offered_provider_check = NULL, opening_review_id = gen_random_uuid()
      WHERE id = item.id;
  END IF;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_provider_waitlist_notice(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb, text, text, timestamptz, timestamptz, uuid
), public.finish_provider_waitlist_notice(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_provider_waitlist_notice(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, jsonb, text, text, timestamptz, timestamptz, uuid
), public.finish_provider_waitlist_notice(uuid, uuid, uuid, uuid, boolean) TO service_role;
COMMIT;
