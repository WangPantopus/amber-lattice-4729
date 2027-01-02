-- Backwards compatible: yes. Three nullable columns and one new function; no existing row, function, policy or privilege
-- changes, and the backend before this one reads and calls none of it. Only the server reads these tables' columns
-- (anon and authenticated have no select on either table).
--
-- 1. A business's own pause of what Pantopus does for it (backend/services/ai/businessPause.js). It is not a person's pause
--    ("UserNotificationPreferences".autopilot_paused_at), and neither touches the other.
-- 2. Why somebody called off their own request for help. Only they read it again, never a business that was asked.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessProfile"
  ADD COLUMN assistant_paused_at timestamptz,
  ADD COLUMN assistant_resumed_at timestamptz;
COMMENT ON COLUMN public."BusinessProfile".assistant_paused_at IS
  'When somebody paused Pantopus''s help for this business. Empty: not paused.';
COMMENT ON COLUMN public."BusinessProfile".assistant_resumed_at IS
  'When the last pause ended. What came due before it is not made up for.';

ALTER TABLE public."Dispatch"
  ADD COLUMN cancellation_reason text
  CHECK (cancellation_reason IN ('changed_plans', 'found_someone_else', 'too_expensive', 'other'));
COMMENT ON COLUMN public."Dispatch".cancellation_reason IS
  'What the requester gave as the reason when they called it off. Theirs and Pantopus''s alone.';

-- The requester calls it off and says why, in one step: a request that was already over keeps what it has.
CREATE FUNCTION public.cancel_dispatch_with_reason(p_dispatch_id uuid, p_from_statuses text[], p_patch jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  answer jsonb := public.transition_dispatch(p_dispatch_id, p_from_statuses, 'cancelled', p_patch);
BEGIN
  IF (answer->>'ok')::boolean AND NOT coalesce((answer->>'replayed')::boolean, false) AND p_patch->>'actor' = 'origin' THEN
    UPDATE public."Dispatch" SET cancellation_reason = p_reason WHERE id = p_dispatch_id;
  END IF;
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.cancel_dispatch_with_reason(uuid, text[], jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_dispatch_with_reason(uuid, text[], jsonb, text) TO service_role;
COMMIT;
