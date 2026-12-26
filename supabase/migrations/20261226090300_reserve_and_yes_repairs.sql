-- Backwards compatible: yes. One empty column, one trigger that only looks at a bid an instruction sent, and one more form of a function that only
-- the new backend calls. Apply after 20261226090230_reserve_by_hand.sql and before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The helper rewrote a bid that Pantopus had sent for them: from then on it is theirs. It still counts among the yeses they allowed, but nothing
-- takes it back for them, and the poster reads it as their own.
ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS by_hand_at timestamptz;
CREATE FUNCTION public.note_bid_by_hand() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.by_hand_at := clock_timestamp();
 RETURN NEW;
END $$;
-- Pantopus writes such a bid once and never changes it: whoever changes what it says is its helper, by whichever route.
CREATE TRIGGER note_bid_by_hand BEFORE UPDATE OF bid_amount, starts_at, ends_at, scope, message ON public."GigBid"
 FOR EACH ROW WHEN (NEW.sent_by_rule IS NOT NULL AND NEW.by_hand_at IS NULL AND ROW(NEW.bid_amount, NEW.starts_at, NEW.ends_at, NEW.message, NEW.scope->'answers', NEW.scope->'extras')
  IS DISTINCT FROM ROW(OLD.bid_amount, OLD.starts_at, OLD.ends_at, OLD.message, OLD.scope->'answers', OLD.scope->'extras'))
 EXECUTE FUNCTION public.note_bid_by_hand();

-- reserve_gig_bid as before (20261226090230), and it knows who taps: for a business that is one of several people, each with a limit of their own.
CREATE FUNCTION public.reserve_gig_bid(p_gig_id uuid, p_bid_id uuid, p_owner_id uuid, p_bid_updated_at timestamptz, p_amount_cents integer, p_cap_cents integer, p_until timestamptz, p_request_id uuid, p_actor_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; g public."Gig"; b public."GigBid"; c public."DealClaim"; most integer := p_cap_cents; own text;
BEGIN
 SELECT * INTO r FROM public."AgentRule" WHERE kind = 'deal' AND enabled AND config->>'gig_id' = p_gig_id::text AND ends_at > clock_timestamp() ORDER BY user_id = p_owner_id DESC, id LIMIT 1 FOR UPDATE;
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id AND user_id = p_owner_id FOR UPDATE;
 IF NOT FOUND OR g.status IS DISTINCT FROM 'open' OR coalesce(g.deadline <= clock_timestamp(), false) THEN RETURN jsonb_build_object('error', 'CLOSED'); END IF;
 SELECT * INTO b FROM public."GigBid" WHERE id = p_bid_id AND gig_id = g.id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 -- The same tap again, from this device or another: what it did.
 SELECT * INTO c FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = g.id AND reserved_until IS NOT NULL AND state <> 'released' ORDER BY created_at DESC LIMIT 1;
 IF FOUND AND c.state = 'held' AND (c.expires_at IS NULL OR c.expires_at > clock_timestamp()) THEN
  IF c.bid_id = b.id THEN RETURN jsonb_build_object('claim', to_jsonb(c), 'reused', true); END IF;
  RETURN jsonb_build_object('error', 'RESERVED', 'bid_id', c.bid_id, 'until', c.reserved_until);
 END IF;
 IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = g.id AND status = 'pending_payment') THEN RETURN jsonb_build_object('error', 'CHECKOUT_OPEN'); END IF;
 IF b.status <> 'pending' OR b.updated_at IS DISTINCT FROM p_bid_updated_at OR coalesce(b.expires_at <= clock_timestamp(), false) OR round(b.bid_amount * 100) IS DISTINCT FROM p_amount_cents
   OR (jsonb_typeof(g.requirements) = 'array' AND b.scope_version IS DISTINCT FROM g.scope_version) THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = g.user_id AND blocked_user_id = b.user_id) OR (blocker_user_id = b.user_id AND blocked_user_id = g.user_id)) THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 -- The most they pay: what they said now, and never over the limit of the instruction whoever taps gave for this task. A colleague's is their own business.
 SELECT config->>'limit_cents' INTO own FROM public."AgentRule" WHERE kind = 'deal' AND enabled AND config->>'gig_id' = p_gig_id::text AND ends_at > clock_timestamp() AND user_id = p_actor_id ORDER BY id LIMIT 1;
 IF own ~ '^[0-9]{1,9}$' THEN most := least(coalesce(most, own::integer), own::integer); END IF;
 most := coalesce(most, p_amount_cents);
 IF p_amount_cents > most THEN RETURN jsonb_build_object('error', 'OVER_CAP', 'cap', most); END IF;
 IF EXISTS (SELECT FROM public."DealClaim" WHERE bid_id = b.id AND reserved_until IS NOT NULL) THEN RETURN jsonb_build_object('error', 'ONCE'); END IF;
 IF p_until <= clock_timestamp() + interval '14 minutes' OR p_until > clock_timestamp() + interval '125 minutes' OR p_until > coalesce(b.expires_at, 'infinity') OR p_until > coalesce(g.deadline, 'infinity')
   OR p_until > coalesce(b.starts_at, g.time_window_start, g.scheduled_start, 'infinity') THEN RETURN jsonb_build_object('error', 'TOO_LATE'); END IF;
 -- One that ran out a moment ago ran out: whoever counted on it is told so.
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state = 'held' AND expires_at <= clock_timestamp() AND subject_kind = 'gig' AND subject_id = g.id), 'expired');
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state <> 'released' AND kind IN ('item', 'goal') AND subject_kind = 'gig' AND subject_id = g.id), 'reserved');
 BEGIN
  INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, bid_id, operation_id, expires_at, reserved_until, reserved_cents, reserved_cap_cents)
   VALUES ('item', b.user_id, 'gig', g.id, true, b.id, p_request_id, p_until, p_until, p_amount_cents, CASE WHEN p_actor_id = g.user_id THEN most END) RETURNING * INTO c; -- a business's page is read by all who manage it
  IF r.id IS NOT NULL THEN INSERT INTO public."DealClaim" (kind, claimant_id, rule_id, subject_kind, subject_id, by_hand, bid_id, operation_id, expires_at) VALUES ('goal', g.user_id, r.id, 'gig', g.id, true, b.id, p_request_id, p_until); END IF;
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error', 'CHECKOUT_OPEN'); -- one that a payment still stands behind
 END;
 -- The helper's hours, noted for as long: what Pantopus does for them doesn't promise these elsewhere.
 IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = b.user_id AND subject_kind = 'gig' AND subject_id = g.id) THEN
  PERFORM public.deal_note_hours(b.user_id, g.id, public.deal_gig_hours(g, b), 'held', b.id, NULL, false);
  UPDATE public."DealClaim" SET expires_at = p_until WHERE kind = 'slot' AND state = 'held' AND by_hand AND bid_id = b.id AND expires_at IS NULL;
 END IF;
 RETURN jsonb_build_object('claim', to_jsonb(c), 'reused', false);
END $$;
CREATE OR REPLACE FUNCTION public.reserve_gig_bid(p_gig_id uuid, p_bid_id uuid, p_owner_id uuid, p_bid_updated_at timestamptz, p_amount_cents integer, p_cap_cents integer, p_until timestamptz, p_request_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT public.reserve_gig_bid(p_gig_id, p_bid_id, p_owner_id, p_bid_updated_at, p_amount_cents, p_cap_cents, p_until, p_request_id, p_owner_id)
$$;

REVOKE ALL ON FUNCTION public.note_bid_by_hand(), public.reserve_gig_bid(uuid, uuid, uuid, timestamptz, integer, integer, timestamptz, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gig_bid(uuid, uuid, uuid, timestamptz, integer, integer, timestamptz, uuid, uuid) TO service_role;
COMMIT;
