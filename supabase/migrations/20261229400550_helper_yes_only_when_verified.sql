-- Pantopus says yes to a job for a helper only when the poster and helper each have a verified home and identity (the founder, December 29, 2026; docs/product/deal-agent/21-hiring-hold-contract.md, section 3.1): the same question
-- as for a booking by itself (hiring_lacks, 20261229400214). Nothing else in send_bid_by_rule changes (20261229400440).
--
-- Backwards compatible: yes. The server before this one reads "not eligible" and goes on to the next job.
BEGIN;
CREATE OR REPLACE FUNCTION public.send_bid_by_rule(p_rule_id uuid, p_rule_revision integer, p_gig_id uuid, p_gig_updated_at timestamp with time zone, p_bid jsonb, p_thread_id uuid DEFAULT NULL::uuid, p_thread_revision integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE r public."AgentRule"; g public."Gig"; b public."GigBid"; t public."DealThread"; paused timestamptz; most integer; buffer integer; agreed jsonb; starts timestamptz; ends timestamptz; until timestamptz;
BEGIN
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND kind = 'deal' FOR UPDATE;
 IF NOT FOUND OR NOT r.enabled OR r.revision <> p_rule_revision OR r.ends_at <= clock_timestamp() OR r.config->>'role' IS DISTINCT FROM 'helper'
   OR coalesce(r.config->'auto'->>'most_jobs' !~ '^[1-5]$', true) OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text OR jsonb_typeof(r.config->'plan') = 'object' THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = r.user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 most := (r.config->'auto'->>'most_jobs')::integer;
 buffer := coalesce((SELECT (r.config->>'buffer_minutes')::integer WHERE r.config->>'buffer_minutes' ~ '^[0-9]{1,3}$'), 0);
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 SELECT * INTO b FROM public."GigBid" WHERE gig_id = g.id AND user_id = r.user_id AND sent_by_rule = r.id AND status IN ('pending', 'countered', 'pending_payment', 'accepted') LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('bid', to_jsonb(b), 'reused', true); END IF;
 IF public.deal_yeses_standing(r.id) >= most THEN RETURN jsonb_build_object('error', 'FULL'); END IF;

 -- The task as it was judged: open, unchanged, theirs to take.
 IF g.status IS DISTINCT FROM 'open' OR g.updated_at IS DISTINCT FROM p_gig_updated_at OR coalesce(g.deadline <= clock_timestamp(), false)
   OR (p_bid->>'scope_version')::integer IS DISTINCT FROM g.scope_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF g.user_id = r.user_id OR g.engagement_mode = 'instant_accept' OR g.requires_license OR jsonb_typeof(g.requirements) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 starts := (p_bid->>'starts_at')::timestamptz; ends := (p_bid->>'ends_at')::timestamptz; until := (r.config->>'until')::timestamptz;
 IF starts IS NULL OR ends IS NULL OR ends <= starts OR starts <= clock_timestamp() + interval '2 hours' OR ends > until OR ends > r.ends_at THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;

 -- Both people, now: no block either way, a poster with a verified home and identity, a helper who is an adult, whom Stripe hasn't refused to pay out (gigEligibility.payeeRefusal), and whose home and identity are verified (hiring_lacks).
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = g.user_id AND blocked_user_id = r.user_id) OR (blocker_user_id = r.user_id AND blocked_user_id = g.user_id))
   OR cardinality(public.hiring_lacks(g.user_id)) IS DISTINCT FROM 0
   OR EXISTS (SELECT FROM public."HomeOccupancy" WHERE user_id = r.user_id AND is_active AND age_band IN ('child', 'teen'))
   OR NOT EXISTS (SELECT FROM public."User" u WHERE u.id = r.user_id AND (u.adult_attested_at IS NOT NULL OR u.date_of_birth IS NOT NULL) AND (u.date_of_birth IS NULL OR u.date_of_birth <= (now() AT TIME ZONE 'UTC')::date - interval '18 years'))
   OR EXISTS (SELECT FROM public."StripeAccount" WHERE user_id = r.user_id AND requirements->>'disabled_reason' LIKE 'rejected%')
   OR cardinality(public.hiring_lacks(r.user_id)) IS DISTINCT FROM 0 THEN RETURN jsonb_build_object('error', 'NOT_ELIGIBLE'); END IF;

 b := jsonb_populate_record(NULL::public."GigBid", p_bid);
 IF p_thread_id IS NULL THEN
  -- The poster's price to the cent, and once for one poster: a second yes, or its absence, would tell them where it begins.
  IF NOT public.deal_gig_is_fixed(g) OR round(b.bid_amount * 100) IS DISTINCT FROM round(g.price * 100) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
  IF EXISTS (SELECT FROM public."GigBid" o JOIN public."Gig" og ON og.id = o.gig_id WHERE o.sent_by_rule = r.id AND og.user_id = g.user_id) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 ELSE
  SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id AND subject_kind = 'gig' AND subject_id = g.id AND r.user_id IN (opener_id, responder_id) FOR UPDATE;
  IF NOT FOUND OR t.state <> 'agreed' OR t.agreed_revision IS DISTINCT FROM p_thread_revision OR t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
  SELECT terms INTO agreed FROM public."DealProposal" WHERE thread_id = t.id AND revision = t.agreed_revision;
  IF NOT public.deal_bid_is_as_agreed(agreed, b) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 END IF;

 -- Waiting for the agreed terms can outlast a verification. Read both people again under
 -- the same locks until the bid is written. The caller gets no details about the other person.
 PERFORM 1 FROM public."User" WHERE id IN (g.user_id, r.user_id) ORDER BY id FOR SHARE;
 PERFORM 1 FROM public."HomeOccupancy" WHERE user_id IN (g.user_id, r.user_id) AND is_active ORDER BY id FOR SHARE;
 IF cardinality(public.hiring_lacks(g.user_id)) IS DISTINCT FROM 0 OR cardinality(public.hiring_lacks(r.user_id)) IS DISTINCT FROM 0 THEN
  RETURN jsonb_build_object('error', 'NOT_ELIGIBLE');
 END IF;

 BEGIN
  INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, expires_at, starts_at, ends_at, scope, scope_version, proposed_time, sent_by_rule, read_key, read_at)
   VALUES (g.id, r.user_id, b.bid_amount, b.posted_price, 'pending', b.expires_at, starts, ends, b.scope, b.scope_version, b.proposed_time, r.id, public.gig_read_key(g), clock_timestamp()) RETURNING * INTO b;
  -- Settled terms hold their hours already, as long as the bid waits (note_gig_bid_for_deals).
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = r.user_id AND subject_kind = 'gig' AND subject_id = g.id) THEN
   PERFORM public.deal_hold_bid_hours(r.user_id, g.id, tstzrange(starts, ends, '[)'), buffer, b.id, r.id, b.expires_at);
  END IF;
 EXCEPTION
  WHEN exclusion_violation THEN RETURN jsonb_build_object('error', 'HOURS_TAKEN');
  WHEN unique_violation OR check_violation THEN RETURN jsonb_build_object('error', 'CHANGED'); -- a bid by hand, or the task closed: the bid's own guards
 END;
 RETURN jsonb_build_object('bid', to_jsonb(b), 'reused', false);
END $function$;
REVOKE ALL ON FUNCTION public.send_bid_by_rule(uuid, integer, uuid, timestamptz, jsonb, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_bid_by_rule(uuid, integer, uuid, timestamptz, jsonb, uuid, integer) TO service_role;
COMMIT;
