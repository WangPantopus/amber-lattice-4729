-- Backwards compatible: yes. Existing booking writers take the same short lock
-- as the new notice claim. Existing waitlist readers and guest flows are unchanged.
-- Roll out before the host route. Retire older promotion workers before relying
-- on the guarantee. Claiming a notice never holds a seat or authorizes payment.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- A class may still have spare seats when this customer has already booked.
-- Serialize only the matching account, business, service and instant. The key
-- is independent of the client's timezone and of any shared email address.
CREATE FUNCTION public.booking_waitlist_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.owner_type = 'business' AND NEW.status IN ('pending', 'confirmed')
     AND NEW.invitee_user_id IS NOT NULL AND NEW.event_type_id IS NOT NULL
     AND NEW.cohost_of_booking_id IS NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'waitlist:' || NEW.owner_id::text || ':' || NEW.event_type_id::text || ':' ||
      NEW.invitee_user_id::text || ':' || extract(epoch FROM NEW.start_at)::text, 0));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.booking_waitlist_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER booking_waitlist_guard_trg
  BEFORE INSERT OR UPDATE OF owner_type, owner_id, event_type_id, invitee_user_id,
    start_at, status, cohost_of_booking_id ON public."Booking"
  FOR EACH ROW EXECUTE FUNCTION public.booking_waitlist_guard();

-- Called by the service after the host permission, terms, fit and availability
-- checks. The account is authoritative. Email is only a stale-row comparison.
CREATE FUNCTION public.claim_business_waitlist_opening(
  p_entry_id uuid, p_business_id uuid, p_event_type_id uuid,
  p_invitee_user_id uuid, p_invitee_email text,
  p_desired_from timestamptz, p_desired_to timestamptz,
  p_start_at timestamptz, p_end_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  IF p_entry_id IS NULL OR p_business_id IS NULL OR p_event_type_id IS NULL
     OR p_invitee_user_id IS NULL OR p_start_at IS NULL OR p_end_at IS NULL
     OR NOT isfinite(p_start_at) OR NOT isfinite(p_end_at) OR p_end_at <= p_start_at
     OR p_start_at < p_desired_from OR p_end_at > p_desired_to THEN
    RETURN false;
  END IF;

  -- This statement may wait for a booking. Read committed state in the next
  -- statement, after that writer has either committed or rolled back.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'waitlist:' || p_business_id::text || ':' || p_event_type_id::text || ':' ||
    p_invitee_user_id::text || ':' || extract(epoch FROM p_start_at)::text, 0));

  PERFORM 1 FROM public."SchedulingWaitlist" AS w
    WHERE w.id = p_entry_id AND w.owner_type = 'business' AND w.owner_id = p_business_id
      AND w.event_type_id = p_event_type_id AND w.invitee_user_id = p_invitee_user_id
      AND w.invitee_email IS NOT DISTINCT FROM p_invitee_email
      AND w.desired_from IS NOT DISTINCT FROM p_desired_from
      AND w.desired_to IS NOT DISTINCT FROM p_desired_to
      AND w.status = 'waiting' AND w.notified_at IS NULL
    FOR UPDATE;
  IF NOT FOUND OR p_start_at <= clock_timestamp() THEN RETURN false; END IF;

  IF EXISTS (
    SELECT FROM public."Booking" AS b
      WHERE b.owner_type = 'business' AND b.owner_id = p_business_id
        AND b.event_type_id = p_event_type_id AND b.invitee_user_id = p_invitee_user_id
        AND b.start_at = p_start_at AND b.status IN ('pending', 'confirmed')
        AND b.cohost_of_booking_id IS NULL
  ) THEN RETURN false; END IF;

  UPDATE public."SchedulingWaitlist" SET status = 'promoted' WHERE id = p_entry_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_business_waitlist_opening(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_business_waitlist_opening(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,timestamptz,timestamptz)
  TO service_role;
COMMIT;
