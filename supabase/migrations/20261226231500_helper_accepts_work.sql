-- Backwards compatible: yes. One column that no older code reads or writes, an index, two new functions that only the new backend calls, a
-- switch that is off, a trigger function that lets go of what a withdrawn automatic yes held, and the clean-up function, which now keeps what
-- is held beside a bid that waits (nothing held that before). No existing column or row changes.
-- Apply after 20261226230000_deal_learning.sql and before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Which instruction sent a bid, when its helper didn't send it by hand. Kept for counting: a helper names the most jobs. Nobody but the
-- server reads it; a bid's own `by_pantopus` says to both sides that Pantopus sent it.
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS sent_by_rule uuid;
COMMENT ON COLUMN public."GigBid".sent_by_rule IS 'Deal agent, phase 5: the helper''s own instruction that sent this bid. Never sent to a device.';
CREATE INDEX IF NOT EXISTS gig_bid_sent_by_rule_idx ON public."GigBid" (sent_by_rule, created_at DESC) WHERE sent_by_rule IS NOT NULL;

-- Keeps a helper's hours for one bid, as claim_deal does for terms that were settled: with the time between jobs on both sides, and nothing
-- that is booked or held already in the way. Raises 23P01 when they aren't free.
CREATE FUNCTION public.deal_hold_bid_hours(p_helper uuid, p_gig_id uuid, p_during tstzrange, p_buffer integer, p_bid_id uuid, p_rule_id uuid, p_expires_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE near tstzrange := tstzrange(lower(p_during) - make_interval(mins => p_buffer), upper(p_during) + make_interval(mins => p_buffer), '[)');
BEGIN
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE claimant_id = p_helper AND kind = 'slot' AND state = 'held' AND expires_at <= clock_timestamp()), 'expired');
 IF EXISTS (SELECT FROM public."Gig" o LEFT JOIN public."GigBid" b ON b.gig_id = o.id AND b.user_id = p_helper AND b.status IN ('accepted', 'assigned')
   WHERE o.accepted_by = p_helper AND o.id <> p_gig_id AND o.status IN ('assigned', 'in_progress') AND public.deal_gig_hours(o, b) && near)
  OR EXISTS (SELECT FROM public."DealClaim" c WHERE c.claimant_id = p_helper AND c.kind = 'slot' AND c.state <> 'released' AND c.by_hand AND c.subject_id <> p_gig_id AND c.during && near) THEN
  RAISE EXCEPTION 'hours' USING ERRCODE = '23P01';
 END IF;
 INSERT INTO public."DealClaim" (kind, claimant_id, rule_id, subject_kind, subject_id, during, bid_id, expires_at)
  VALUES ('slot', p_helper, p_rule_id, 'gig', p_gig_id, tstzrange(lower(p_during), upper(p_during) + make_interval(mins => p_buffer), '[)'), p_bid_id, p_expires_at);
END $$;

-- How many yeses of an instruction stand: waiting on a task nobody was picked for, being paid for, or booked. As isLive in accept.js.
CREATE FUNCTION public.deal_yeses_standing(p_rule_id uuid, p_except uuid DEFAULT NULL) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT count(*)::integer FROM public."GigBid" b JOIN public."Gig" g ON g.id = b.gig_id WHERE b.sent_by_rule = p_rule_id AND b.id IS DISTINCT FROM p_except
  AND ((b.status IN ('pending', 'countered') AND g.status = 'open' AND coalesce(b.expires_at > clock_timestamp(), true)) OR (b.status IN ('pending_payment', 'accepted') AND g.status <> 'cancelled'))
$$;

-- A helper's yes, said by their instruction (config.auto: { most_jobs, rule_id }, which counts only in the instruction it was given to): to the poster's own price, or the bid two people settled
-- (p_thread_id, p_thread_revision). It is an ordinary bid that waits: the poster still picks and pays, and nobody is charged. Everything is read
-- again under the locks, the instruction first, so a pause, a change of it, an edit of the task, a block, a booking or a bid by hand in between
-- wins. Never Need now, never licensed work, never a task without a day and an hour. Two instructions of one person can't promise the same hours.
-- Answers { bid }, { bid, reused } for the same one again, or { error }: STOPPED, FULL (as many as they allowed), CHANGED (the task: look again),
-- OUTSIDE (not what they allowed), NOT_ELIGIBLE, HOURS_TAKEN, or OVER (the settled terms are gone).
CREATE FUNCTION public.send_bid_by_rule(p_rule_id uuid, p_rule_revision integer, p_gig_id uuid, p_gig_updated_at timestamptz, p_bid jsonb, p_thread_id uuid DEFAULT NULL, p_thread_revision integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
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

 -- Both people, now: no block either way, a poster who lives somewhere we verified, a helper who is an adult and can be paid.
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = g.user_id AND blocked_user_id = r.user_id) OR (blocker_user_id = r.user_id AND blocked_user_id = g.user_id))
   OR NOT EXISTS (SELECT FROM public."HomeOccupancy" WHERE user_id = g.user_id AND is_active AND verification_status = 'verified')
   OR EXISTS (SELECT FROM public."HomeOccupancy" WHERE user_id = r.user_id AND is_active AND age_band IN ('child', 'teen'))
   OR NOT EXISTS (SELECT FROM public."User" u WHERE u.id = r.user_id AND (u.adult_attested_at IS NOT NULL OR u.date_of_birth IS NOT NULL) AND (u.date_of_birth IS NULL OR u.date_of_birth <= (now() AT TIME ZONE 'UTC')::date - interval '18 years'))
   OR NOT EXISTS (SELECT FROM public."StripeAccount" WHERE user_id = r.user_id AND stripe_account_id IS NOT NULL) THEN RETURN jsonb_build_object('error', 'NOT_ELIGIBLE'); END IF;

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

 BEGIN
  INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, expires_at, starts_at, ends_at, scope, scope_version, proposed_time, sent_by_rule)
   VALUES (g.id, r.user_id, b.bid_amount, b.posted_price, 'pending', b.expires_at, starts, ends, b.scope, b.scope_version, b.proposed_time, r.id) RETURNING * INTO b;
  -- Settled terms hold their hours already, as long as the bid waits (note_gig_bid_for_deals).
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = r.user_id AND subject_kind = 'gig' AND subject_id = g.id) THEN
   PERFORM public.deal_hold_bid_hours(r.user_id, g.id, tstzrange(starts, ends, '[)'), buffer, b.id, r.id, b.expires_at);
  END IF;
 EXCEPTION
  WHEN exclusion_violation THEN RETURN jsonb_build_object('error', 'HOURS_TAKEN');
  WHEN unique_violation OR check_violation THEN RETURN jsonb_build_object('error', 'CHANGED'); -- a bid by hand, or the task closed: the bid's own guards
 END;
 RETURN jsonb_build_object('bid', to_jsonb(b), 'reused', false);
END $$;
REVOKE ALL ON FUNCTION public.deal_hold_bid_hours(uuid, uuid, tstzrange, integer, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.send_bid_by_rule(uuid, integer, uuid, timestamptz, jsonb, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_bid_by_rule(uuid, integer, uuid, timestamptz, jsonb, uuid, integer) TO service_role;

-- A yes that stands and holds no hours any more (another booking took them, or it waits again after somebody else fell through) gets them back, if
-- they are free and there is room for it. Answers { held }, or { error }: OVER (it doesn't stand), HOURS_TAKEN or FULL.
CREATE FUNCTION public.hold_bid_by_rule(p_bid_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; g public."Gig"; b public."GigBid"; buffer integer;
BEGIN
 SELECT * INTO b FROM public."GigBid" WHERE id = p_bid_id AND sent_by_rule IS NOT NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = b.sent_by_rule FOR SHARE;
 SELECT * INTO g FROM public."Gig" WHERE id = b.gig_id FOR UPDATE;
 SELECT * INTO b FROM public."GigBid" WHERE id = p_bid_id FOR UPDATE;
 IF b.id IS NULL OR g.status IS DISTINCT FROM 'open' OR b.status NOT IN ('pending', 'countered') OR b.starts_at IS NULL OR coalesce(b.expires_at <= clock_timestamp(), false) THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
 IF EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = b.user_id AND subject_kind = 'gig' AND subject_id = g.id) THEN RETURN jsonb_build_object('held', true, 'reused', true); END IF;
 IF r.config->'auto'->>'most_jobs' ~ '^[1-5]$' AND public.deal_yeses_standing(r.id, b.id) >= (r.config->'auto'->>'most_jobs')::integer THEN RETURN jsonb_build_object('error', 'FULL'); END IF;
 buffer := coalesce((SELECT (r.config->>'buffer_minutes')::integer WHERE r.config->>'buffer_minutes' ~ '^[0-9]{1,3}$'), 0);
 BEGIN
  PERFORM public.deal_hold_bid_hours(b.user_id, g.id, tstzrange(b.starts_at, b.ends_at, '[)'), buffer, b.id, b.sent_by_rule, b.expires_at);
 EXCEPTION WHEN exclusion_violation THEN RETURN jsonb_build_object('error', 'HOURS_TAKEN');
 END;
 RETURN jsonb_build_object('held', true, 'reused', false);
END $$;
REVOKE ALL ON FUNCTION public.deal_yeses_standing(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.hold_bid_by_rule(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_bid_by_rule(uuid) TO service_role;

-- The hours of an automatic yes follow its bid: gone with it, moved with it, and kept when a checkout was only left or the poster asked for a
-- change. When the new hours aren't free nothing is held, and the job takes the yes back (hold_bid_by_rule).
CREATE FUNCTION public.note_automatic_bid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE hours tstzrange; buffer integer;
BEGIN
 IF TG_OP = 'DELETE' OR NEW.status NOT IN ('pending', 'countered', 'pending_payment', 'accepted') THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = OLD.id AND kind = 'slot' AND thread_id IS NULL AND NOT by_hand AND state = 'held'), 'bid_over');
 ELSIF NEW.status IN ('pending', 'countered') THEN
  IF ROW(NEW.starts_at, NEW.ends_at) IS DISTINCT FROM ROW(OLD.starts_at, OLD.ends_at) THEN PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = OLD.id AND kind = 'slot' AND thread_id IS NULL AND NOT by_hand AND state = 'held'), 'by_hand'); END IF;
  IF NEW.starts_at IS NOT NULL AND coalesce(NEW.expires_at > clock_timestamp(), true) AND NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = NEW.user_id AND subject_kind = 'gig' AND subject_id = NEW.gig_id) THEN
   -- What was held for the checkout, or by the discussion, went with it (note_gig_bid_for_deals): the yes still stands, so its hours do.
   SELECT CASE WHEN config->>'buffer_minutes' ~ '^[0-9]{1,3}$' THEN (config->>'buffer_minutes')::integer ELSE 0 END INTO buffer FROM public."AgentRule" WHERE id = NEW.sent_by_rule;
   BEGIN
    PERFORM public.deal_hold_bid_hours(NEW.user_id, NEW.gig_id, tstzrange(NEW.starts_at, NEW.ends_at, '[)'), coalesce(buffer, 0), NEW.id, NEW.sent_by_rule, NEW.expires_at);
   EXCEPTION WHEN exclusion_violation THEN NULL;
   END;
  END IF;
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'An automatic bid was not noted: %', SQLERRM;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.note_automatic_bid() FROM PUBLIC, anon, authenticated, service_role;
-- After note_gig_bid_for_deals: triggers of one kind run in the order of their names.
CREATE TRIGGER note_gig_bid_sent_by_rule AFTER UPDATE OF status, starts_at, ends_at ON public."GigBid"
 FOR EACH ROW WHEN (OLD.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.note_automatic_bid();
CREATE TRIGGER note_gig_bid_sent_by_rule_gone AFTER DELETE ON public."GigBid"
 FOR EACH ROW WHEN (OLD.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.note_automatic_bid();

-- As in 20261226135414_deal_negotiation.sql, but for one thing: what is held beside a bid that still waits stays until its own end.
CREATE OR REPLACE FUNCTION public.expire_deals(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE row record; ended jsonb := '[]'::jsonb;
BEGIN
 FOR row IN SELECT id, state FROM public."DealThread" d WHERE d.state IN ('open', 'agreed') AND d.expires_at <= clock_timestamp()
   -- A booking that has begun is settled by its payment, not by the clock.
   AND NOT EXISTS (SELECT FROM public."DealClaim" c WHERE c.thread_id = d.id AND c.state = 'held' AND c.expires_at IS NULL AND c.bid_id IS NOT NULL)
   ORDER BY d.expires_at LIMIT least(p_limit, 1000) FOR UPDATE SKIP LOCKED LOOP
  IF public.deal_end_thread(row.id, 'expired', 'expired') THEN ended := ended || jsonb_build_object('id', row.id, 'was', row.state); END IF;
 END LOOP;
 -- What a note missed (it may never stop a booking, so it can be lost): the tasks and the bids themselves say how things stand.
 FOR row IN SELECT d.id, o.accepted_by, CASE WHEN d.owner_side = 'opener' THEN d.responder_id ELSE d.opener_id END AS helper
   FROM public."DealThread" d JOIN public."Gig" o ON o.id = d.subject_id WHERE d.subject_kind = 'gig' AND d.state IN ('open', 'agreed') AND o.status <> 'open' LIMIT least(p_limit, 1000) FOR UPDATE OF d SKIP LOCKED LOOP
  PERFORM public.deal_end_thread(row.id, 'closed', CASE WHEN row.accepted_by IS NULL THEN 'subject_closed' WHEN row.accepted_by = row.helper THEN 'booked' ELSE 'taken' END);
 END LOOP;
 PERFORM public.deal_let_go(ARRAY(SELECT c.id FROM public."DealClaim" c WHERE c.state <> 'released' AND c.bid_id IS NOT NULL AND (c.expires_at IS NULL OR c.expires_at > clock_timestamp())
   AND NOT EXISTS (SELECT FROM public."GigBid" b WHERE b.id = c.bid_id AND (b.status IN ('pending_payment', 'accepted', 'assigned')
    -- A bid that still waits, and has something held beside it until a time of its own.
    OR (b.status IN ('pending', 'countered') AND c.expires_at IS NOT NULL))) ORDER BY c.id LIMIT 1000 FOR UPDATE SKIP LOCKED), 'settled');
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state = 'held' AND expires_at <= clock_timestamp() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED), 'expired');
 RETURN ended;
END $$;

REVOKE ALL ON FUNCTION public.expire_deals(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_deals(integer) TO service_role;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_auto_work', false, false, ARRAY[]::uuid[], 'A helper may let Pantopus say yes to jobs at the posted price, or send a settled bid, inside confirmed terms. The poster still picks and pays. Needs gig_scope, deal_agent and taken_care_of.')
ON CONFLICT (flag_name) DO NOTHING;
COMMIT;
