-- A lower fee when a poster books a helper they already had (backend/services/taskFee.js), off until the founder turns it on.
-- 1. task_repeat_rate, the switch.
-- 2. GigPaymentAcceptance.fee_terms: the fee that was decided when a bid was accepted, written before the bank is asked, so that no retry works it out again.
-- 3. repeat_task_posters: for which of these posters this helper already did a task, by is_paid_task_completion (20261229400811): done, confirmed and paid
--    out through Pantopus, and neither refunded in full nor disputed.
-- 4. reserve_instant_gig_with_basis: reserve_instant_gig, and why its payment's fee is what it is, in one step. Asked only while the switch is on.
-- Backwards compatible: yes. Nothing that exists changes; the backend before this one reads and calls none of it. Payment.fee_basis keeps its two values:
-- 'own' (they are the helper's own customer already) and 'pantopus'.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('task_repeat_rate', false, false, ARRAY[]::uuid[],
  'Tasks: 5% with the card''s cost in it, at least $1.25 and never more than the ordinary fee, when the poster books a helper who already did a paid task for them. Goes by the helper. What was agreed before it goes on keeps its fee. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."GigPaymentAcceptance" ADD COLUMN IF NOT EXISTS fee_terms jsonb;
COMMENT ON COLUMN public."GigPaymentAcceptance".fee_terms IS 'The fee decided when the bid was accepted (backend/services/taskFee.js agreedFee): platformFee and amountToPayee in cents, basis and version. Written once.';

-- Only the tasks of these two people are looked at: what the helper did for anybody else says nothing here.
CREATE FUNCTION public.repeat_task_posters(p_helper_id uuid, p_poster_ids uuid[], p_gig_id uuid DEFAULT NULL)
RETURNS TABLE(poster_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
 SELECT asked.id
 FROM (SELECT DISTINCT id FROM unnest(p_poster_ids) AS given(id) WHERE id IS NOT NULL) asked
 WHERE EXISTS (
   SELECT FROM public."Gig" g
   WHERE g.user_id = asked.id AND g.accepted_by = p_helper_id AND g.status = 'completed'
     AND g.id IS DISTINCT FROM p_gig_id
     AND public.is_paid_task_completion(g.id, asked.id, p_helper_id)
 );
$$;

CREATE FUNCTION public.reserve_instant_gig_with_basis(p_gig_id uuid, p_helper_id uuid, p_updated_at timestamptz, p_customer_id text, p_platform_fee integer, p_fee_basis text, p_fee_version integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s'
AS $$
DECLARE done jsonb;
BEGIN
 done := public.reserve_instant_gig(p_gig_id, p_helper_id, p_updated_at, p_customer_id, p_platform_fee);
 -- One that was taken before keeps what it was taken with.
 IF NOT done ? 'code' AND NOT (done->>'reused')::boolean AND done->'gig'->>'payment_id' IS NOT NULL THEN
  UPDATE public."Payment" SET fee_basis = p_fee_basis, metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('task_fee_version', p_fee_version)
  WHERE id = (done->'gig'->>'payment_id')::uuid;
 END IF;
 RETURN done;
END
$$;

REVOKE ALL ON FUNCTION public.repeat_task_posters(uuid,uuid[],uuid), public.reserve_instant_gig_with_basis(uuid,uuid,timestamptz,text,integer,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repeat_task_posters(uuid,uuid[],uuid), public.reserve_instant_gig_with_basis(uuid,uuid,timestamptz,text,integer,text,integer) TO service_role;

COMMIT;
