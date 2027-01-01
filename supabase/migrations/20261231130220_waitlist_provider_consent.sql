-- A person can ask to hear from one provider only. Store the public choice
-- for this service, never a staff account ID. Older requests stay open to anyone.
-- Backwards compatible: yes. All new fields are optional for existing clients.
-- Older workers can still promote every legacy request. No existing row is rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public."SchedulingWaitlist"
  ADD COLUMN requested_public_host_id uuid,
  ADD COLUMN requested_duration_min integer,
  ADD COLUMN reviewed_terms_revision text,
  ADD COLUMN offered_start_at timestamptz,
  ADD CONSTRAINT "SchedulingWaitlist_named_request" CHECK (
    CASE WHEN requested_public_host_id IS NULL THEN
      requested_duration_min IS NULL AND reviewed_terms_revision IS NULL AND offered_start_at IS NULL
    ELSE
      owner_type = 'business'
      -- Account notices only. A legacy email request cannot match this retry.
      AND invitee_email IS NULL AND invitee_name IS NULL
      AND (invitee_user_id IS NOT NULL OR status IN ('cancelled', 'promoted'))
      AND requested_duration_min IS NOT NULL AND requested_duration_min BETWEEN 5 AND 1440
      AND reviewed_terms_revision IS NOT NULL AND reviewed_terms_revision ~ '^[0-9a-f]{64}$'
      AND desired_from IS NOT NULL AND desired_to IS NOT NULL
      AND isfinite(desired_from) AND isfinite(desired_to)
      AND desired_from + make_interval(mins => requested_duration_min) <= desired_to
      -- A worker that only changes the status cannot claim a named request.
      -- A recorded offer stays claimed even if the delivery result is unknown.
      AND CASE WHEN status = 'promoted' THEN
        offered_start_at IS NOT NULL AND isfinite(offered_start_at)
        AND offered_start_at >= desired_from
        AND offered_start_at + make_interval(mins => requested_duration_min) <= desired_to
      ELSE offered_start_at IS NULL AND notified_at IS NULL END
    END
  ) NOT VALID;

ALTER TABLE public."SchedulingWaitlist"
  VALIDATE CONSTRAINT "SchedulingWaitlist_named_request";

-- Account deletion sets the foreign key to NULL. End a pending request
-- instead of turning it into a guest invitation. Keep any previous claim.
CREATE FUNCTION public.guard_named_waitlist() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
  IF (NEW.id, NEW.owner_type, NEW.owner_id, NEW.event_type_id, NEW.desired_from, NEW.desired_to,
      NEW.requested_public_host_id, NEW.requested_duration_min, NEW.reviewed_terms_revision)
     IS DISTINCT FROM
     (OLD.id, OLD.owner_type, OLD.owner_id, OLD.event_type_id, OLD.desired_from, OLD.desired_to,
      OLD.requested_public_host_id, OLD.requested_duration_min, OLD.reviewed_terms_revision)
     OR (NEW.invitee_user_id IS NOT NULL AND NEW.invitee_user_id IS DISTINCT FROM OLD.invitee_user_id)
     OR (OLD.status <> 'waiting' AND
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

REVOKE ALL ON FUNCTION public.guard_named_waitlist() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_named_waitlist BEFORE INSERT OR UPDATE ON public."SchedulingWaitlist"
  FOR EACH ROW EXECUTE FUNCTION public.guard_named_waitlist();

COMMIT;
