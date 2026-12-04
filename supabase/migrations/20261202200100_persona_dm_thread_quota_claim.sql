-- Backwards compatible: yes. Adds one service-only function; no table, column, constraint, policy or data change.
-- A backend from before this change never calls it and keeps working as it did.
--
-- A fan's paid Beacon tier allows a number of new message threads per billing period (PersonaTier
-- .msg_threads_per_period); each new thread uses one PersonaQuotaUsage row. The backend counted the period's rows
-- and then added one, so several threads opened at once could all pass the count. This function decides a claim
-- under the membership's row lock, so claims for one membership are decided one after another:
--
--   claim_persona_dm_thread_quota  for an active or past_due membership whose tier allows threads, records one
--                                  msg_thread use in the membership's current period when the period has one left.
--                                  Returns {"ok":true,"usage_id":...,"limit":n,"used":n} or {"ok":false,"code":...}
--                                  with code no_membership, tier_does_not_allow or quota_exhausted.
--
-- The period is the one the backend counted before (services/personaDmService.js getMsgThreadQuota):
-- current_period_start (or joined_at) up to current_period_end (or a year from now when the membership has none).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.claim_persona_dm_thread_quota(p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  m public."PersonaMembership"%ROWTYPE;
  v_limit integer;
  v_start timestamptz;
  v_end timestamptz;
  v_used integer;
  v_usage_id uuid;
BEGIN
  IF p_membership_id IS NULL THEN
    RETURN '{"ok":false,"code":"no_membership"}'::jsonb;
  END IF;
  SELECT * INTO m FROM public."PersonaMembership" WHERE id = p_membership_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('active', 'past_due') THEN
    RETURN '{"ok":false,"code":"no_membership"}'::jsonb;
  END IF;
  SELECT t.msg_threads_per_period INTO v_limit FROM public."PersonaTier" t WHERE t.id = m.tier_id;
  IF v_limit IS NULL OR v_limit <= 0 THEN
    RETURN '{"ok":false,"code":"tier_does_not_allow"}'::jsonb;
  END IF;
  v_start := coalesce(m.current_period_start, m.joined_at);
  v_end := coalesce(m.current_period_end, now() + interval '365 days');
  SELECT count(*)::integer INTO v_used FROM public."PersonaQuotaUsage" u
    WHERE u.membership_id = m.id AND u.capability = 'msg_thread' AND u.reverted_at IS NULL
      AND u.used_at >= v_start AND u.used_at < v_end;
  IF v_used >= v_limit THEN
    RETURN jsonb_build_object('ok', false, 'code', 'quota_exhausted', 'limit', v_limit, 'used', v_used);
  END IF;
  INSERT INTO public."PersonaQuotaUsage"
    (membership_id, period_start, period_end, capability, related_entity_type, used_at, reverted_at)
    VALUES (m.id, v_start, v_end, 'msg_thread', 'PersonaDmThread', now(), NULL)
    RETURNING id INTO v_usage_id;
  RETURN jsonb_build_object('ok', true, 'usage_id', v_usage_id, 'limit', v_limit, 'used', v_used + 1);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_persona_dm_thread_quota(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_persona_dm_thread_quota(uuid) TO service_role;

COMMIT;
