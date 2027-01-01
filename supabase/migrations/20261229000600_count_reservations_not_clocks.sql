-- "Released, so the choice is theirs" and "two ran out unpaid" compared the time of a reservation, which is the database's, with the time of the permission, which
-- is the server's. With clocks two seconds apart a reservation could look older than the permission, and the next helper was reserved right after the poster had
-- released one. Now the permission keeps how many reservations had ended before it (`auto.before`), and what came after them counts.
--
-- Backwards compatible: yes. The same function; a permission without the number counts every reservation of the task, which stops earlier, never later. The
-- switch is off.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reserve_gig_bid_by_rule(p_rule_id uuid, p_rule_revision integer, p_bid_id uuid, p_bid_updated_at timestamptz, p_amount_cents integer, p_until timestamptz, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; g public."Gig"; person uuid; here timestamp; before integer; released integer; unpaid integer;
BEGIN
 SELECT user_id INTO person FROM public."AgentRule" WHERE id = p_rule_id;
 PERFORM FROM public."UserNotificationPreferences" WHERE user_id = person AND autopilot_paused_at IS NOT NULL FOR SHARE;
 IF FOUND THEN RETURN jsonb_build_object('error', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id FOR UPDATE;
 IF r.id IS NULL OR r.kind <> 'deal' OR NOT r.enabled OR r.ends_at <= clock_timestamp() OR r.revision IS DISTINCT FROM p_rule_revision OR r.config->>'role' IS DISTINCT FROM 'poster'
  OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text OR r.config->'auto'->>'given_at' IS NULL OR r.config->>'zone' IS NULL THEN RETURN jsonb_build_object('error', 'RULE_CHANGED'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = (r.config->>'gig_id')::uuid FOR UPDATE;
 IF g.id IS NULL OR g.scope_version IS DISTINCT FROM (r.config->>'scope_version')::integer THEN RETURN jsonb_build_object('error', 'RULE_CHANGED'); END IF;
 -- For a business: whoever gave the instruction may still book for it.
 IF NOT public.paid_gig_actor_allowed(g.user_id, r.user_id) THEN RETURN jsonb_build_object('error', 'NOT_ALLOWED'); END IF;
 IF coalesce(r.config->>'limit_cents', '') !~ '^[0-9]{1,9}$' THEN RETURN jsonb_build_object('error', 'NO_LIMIT'); END IF;
 IF p_amount_cents IS NULL OR p_amount_cents > (r.config->>'limit_cents')::integer THEN RETURN jsonb_build_object('error', 'OVER_CAP', 'cap', (r.config->>'limit_cents')::integer); END IF;
 here := clock_timestamp() AT TIME ZONE (r.config->>'zone');
 IF here::time < time '08:00' OR here::time > time '19:00' THEN RETURN jsonb_build_object('error', 'HOURS'); END IF;
 -- What became of the reservations since this permission: those that had ended when it was given are left out by their number, never by a clock, because the
 -- permission's time is the server's and a reservation's is the database's. One that was running then counts as well: it is still theirs to release.
 before := CASE WHEN r.config->'auto'->>'before' ~ '^[0-9]{1,6}$' THEN (r.config->'auto'->>'before')::integer ELSE 0 END;
 SELECT count(*) FILTER (WHERE c.released_reason = 'let_go'), count(*) FILTER (WHERE c.released_reason = 'expired') INTO released, unpaid FROM (
  SELECT released_reason FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = g.id AND reserved_until IS NOT NULL ORDER BY created_at, id OFFSET before) c;
 -- They released one: from there on the choice is theirs again.
 IF released > 0 THEN RETURN jsonb_build_object('error', 'RELEASED'); END IF;
 IF unpaid >= 2 THEN RETURN jsonb_build_object('error', 'TWICE_UNPAID'); END IF;
 RETURN public.reserve_gig_bid(g.id, p_bid_id, g.user_id, p_bid_updated_at, p_amount_cents, (r.config->>'limit_cents')::integer, p_until, p_request_id);
END $$;

REVOKE ALL ON FUNCTION public.reserve_gig_bid_by_rule(uuid, integer, uuid, timestamptz, integer, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gig_bid_by_rule(uuid, integer, uuid, timestamptz, integer, timestamptz, uuid) TO service_role;
COMMIT;
