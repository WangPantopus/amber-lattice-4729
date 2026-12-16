-- A plan spot held again for someone whose payment arrives after their hold ran out
-- (services/plans/planPaid.js holdAgain), one at a time under a lock on the plan's row: of two people paying late for
-- the last spot, one holds it and the other is turned away before their card is charged.
--
-- Backwards compatible: yes. One new service-only function; no table or row changes. Code that doesn't know it never
-- calls it. Deploy this migration before the backend that does.

SET LOCAL lock_timeout = '5s';

-- p_seen is who the caller counted as holding a seat: [{ "id": ..., "updated_at": ... }] of the plan's other accepted
-- and paying requests. The seats themselves are counted in one place only (planService.seatsTaken). Answers:
--   'held'     the spot is this request's for p_hold_until;
--   'changed'  someone has taken a seat, or changed who is coming, since the caller counted: count again;
--   'moved'    the request isn't waiting for this payment any more: read it again;
--   'ended'    the plan isn't open.
CREATE OR REPLACE FUNCTION public.hold_plan_spot_again(
  p_post_id uuid,
  p_request_id uuid,
  p_payment_id uuid,
  p_seen jsonb,
  p_hold_until timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '5s'
AS $$
BEGIN
  PERFORM 1 FROM public."Plan" WHERE post_id = p_post_id AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'ended';
  END IF;

  IF EXISTS (
    SELECT r.id, r.updated_at
    FROM public."PlanRequest" r
    WHERE r.post_id = p_post_id AND r.id <> p_request_id AND r.status IN ('accepted', 'paying')
    EXCEPT
    SELECT s.id, s.updated_at
    FROM jsonb_to_recordset(coalesce(p_seen, '[]'::jsonb)) AS s(id uuid, updated_at timestamptz)
  ) THEN
    RETURN 'changed';
  END IF;

  UPDATE public."PlanRequest"
  SET status = 'paying', hold_expires_at = p_hold_until, updated_at = clock_timestamp()
  WHERE id = p_request_id AND post_id = p_post_id AND payment_id = p_payment_id AND status = 'expired';
  IF NOT FOUND THEN
    RETURN 'moved';
  END IF;
  RETURN 'held';
END $$;

REVOKE ALL ON FUNCTION public.hold_plan_spot_again(uuid, uuid, uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_plan_spot_again(uuid, uuid, uuid, jsonb, timestamptz) TO service_role;
