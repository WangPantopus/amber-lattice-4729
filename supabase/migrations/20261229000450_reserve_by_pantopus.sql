-- A reservation is only for a pick that Pantopus makes for a poster who chose "Handle everything" (docs/product/deal-agent/17-founder-review.md, 1.4): a person books
-- instead, so that nobody ties up a helper for two hours with nothing held. reserve_gig_bid stays as it is; this asks everything else under the same locks
-- first, and is the only way there from now on.
--
-- Backwards compatible: yes. One function that only the new backend calls, and a switch that is off.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_auto_reserve', false, false, ARRAY[]::uuid[], 'A poster may let Pantopus reserve one helper for two hours by itself ("Handle everything"). It never pays, holds or books. Needs deal_reserve, deal_agent, gig_scope and taken_care_of. docs/product/deal-agent/17-founder-review.md, 1.4.')
ON CONFLICT (flag_name) DO NOTHING;

/*
 Reserves one bid by a poster's instruction, or says why not. Asked here, at this moment: the pause, the instruction and its version, its permission for this very
 instruction, the task as it was reviewed, the limit, the hours (8 AM to 7 PM by the poster's clock, so that the two hours are awake ones), and that not two of its
 reservations have run out unpaid already. Then reserve_gig_bid, which never reserves the same bid twice and keeps one winner for a task.
 Answers what that does, or { error }: PAUSED, RULE_CHANGED, NO_LIMIT, OVER_CAP (with `cap`), HOURS, TWICE_UNPAID.
*/
CREATE FUNCTION public.reserve_gig_bid_by_rule(p_rule_id uuid, p_rule_revision integer, p_bid_id uuid, p_bid_updated_at timestamptz, p_amount_cents integer, p_until timestamptz, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; g public."Gig"; person uuid; here timestamp;
BEGIN
 SELECT user_id INTO person FROM public."AgentRule" WHERE id = p_rule_id;
 PERFORM FROM public."UserNotificationPreferences" WHERE user_id = person AND autopilot_paused_at IS NOT NULL FOR SHARE;
 IF FOUND THEN RETURN jsonb_build_object('error', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id FOR UPDATE;
 IF r.id IS NULL OR r.kind <> 'deal' OR NOT r.enabled OR r.ends_at <= clock_timestamp() OR r.revision IS DISTINCT FROM p_rule_revision OR r.config->>'role' IS DISTINCT FROM 'poster'
  OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text OR r.config->'auto'->>'given_at' IS NULL OR r.config->>'zone' IS NULL THEN RETURN jsonb_build_object('error', 'RULE_CHANGED'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = (r.config->>'gig_id')::uuid FOR UPDATE;
 IF g.id IS NULL OR g.scope_version IS DISTINCT FROM (r.config->>'scope_version')::integer THEN RETURN jsonb_build_object('error', 'RULE_CHANGED'); END IF;
 IF coalesce(r.config->>'limit_cents', '') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error', 'NO_LIMIT'); END IF;
 IF p_amount_cents IS NULL OR p_amount_cents > (r.config->>'limit_cents')::integer THEN RETURN jsonb_build_object('error', 'OVER_CAP', 'cap', (r.config->>'limit_cents')::integer); END IF;
 here := clock_timestamp() AT TIME ZONE (r.config->>'zone');
 IF here::time < time '08:00' OR here::time > time '19:00' THEN RETURN jsonb_build_object('error', 'HOURS'); END IF;
 IF (SELECT count(*) FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = g.id AND reserved_until IS NOT NULL AND released_reason = 'expired' AND created_at >= (r.config->'auto'->>'given_at')::timestamptz) >= 2 THEN
  RETURN jsonb_build_object('error', 'TWICE_UNPAID');
 END IF;
 RETURN public.reserve_gig_bid(g.id, p_bid_id, g.user_id, p_bid_updated_at, p_amount_cents, (r.config->>'limit_cents')::integer, p_until, p_request_id);
END $$;

REVOKE ALL ON FUNCTION public.reserve_gig_bid_by_rule(uuid, integer, uuid, timestamptz, integer, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gig_bid_by_rule(uuid, integer, uuid, timestamptz, integer, timestamptz, uuid) TO service_role;
COMMIT;
