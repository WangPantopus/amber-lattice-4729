-- Backwards compatible: yes. Four empty columns on a table only the deal agent's backend uses, new functions that only the new backend calls,
-- triggers that do nothing without a reservation, and a switch that is off. No existing column, function or row changes.
-- Apply after 20261229000220_helper_accepts_work.sql and before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A reservation is the claim on a task ("one person for one task"), made by the poster's own tap: until when, at what total, and the most
-- they allowed. `reserved_told`: both were told that it ended.
ALTER TABLE public."DealClaim" ADD COLUMN IF NOT EXISTS reserved_until timestamptz;
ALTER TABLE public."DealClaim" ADD COLUMN IF NOT EXISTS reserved_cents integer;
ALTER TABLE public."DealClaim" ADD COLUMN IF NOT EXISTS reserved_cap_cents integer;
ALTER TABLE public."DealClaim" ADD COLUMN IF NOT EXISTS reserved_told boolean;
GRANT UPDATE (reserved_told) ON public."DealClaim" TO service_role;
-- Asked at every change of a bid and of a task, so they have to be free where there is no reservation.
CREATE INDEX IF NOT EXISTS deal_claim_reserved_bid_idx ON public."DealClaim" (bid_id) WHERE reserved_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS deal_claim_reserved_subject_idx ON public."DealClaim" (subject_id) WHERE reserved_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS deal_claim_reserved_idx ON public."DealClaim" (updated_at) WHERE reserved_until IS NOT NULL AND state = 'released' AND reserved_told IS NOT TRUE;

-- Reserves one waiting bid for its poster: one winner for a task, until p_until, which a second tap never moves. Nothing is paid and nobody is
-- booked by it. Locks: the poster's own instruction, the task, the bid, then claims. What Pantopus only held for terms settled with somebody
-- else gives way to the poster's own tap. A bid is reserved once: kept waiting twice, a helper would hold their hours for nothing.
-- Answers { claim, reused }, or { error }: CLOSED, CHANGED (the bid isn't as they saw it), OVER_CAP, CHECKOUT_OPEN, RESERVED (somebody else),
-- ONCE, TOO_LATE.
CREATE FUNCTION public.reserve_gig_bid(p_gig_id uuid, p_bid_id uuid, p_owner_id uuid, p_bid_updated_at timestamptz, p_amount_cents integer, p_cap_cents integer, p_until timestamptz, p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; g public."Gig"; b public."GigBid"; c public."DealClaim"; most integer := p_cap_cents;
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
 -- The most they pay: what they said now, and never over the limit of their own instruction for this task.
 IF r.id IS NOT NULL AND r.config->>'limit_cents' ~ '^[0-9]{1,9}$' THEN most := least(coalesce(most, (r.config->>'limit_cents')::integer), (r.config->>'limit_cents')::integer); END IF;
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
   VALUES ('item', b.user_id, 'gig', g.id, true, b.id, p_request_id, p_until, p_until, p_amount_cents, most) RETURNING * INTO c;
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

-- The poster lets it go before its end, for free. Answers { ended } or { error }: NOT_FOUND (there is none), PAYING (cancel the checkout first).
CREATE FUNCTION public.release_gig_reservation(p_gig_id uuid, p_bid_id uuid, p_owner_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE b public."GigBid"; c public."DealClaim";
BEGIN
 PERFORM 1 FROM public."Gig" WHERE id = p_gig_id AND user_id = p_owner_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO b FROM public."GigBid" WHERE id = p_bid_id AND gig_id = p_gig_id FOR UPDATE;
 SELECT * INTO c FROM public."DealClaim" WHERE kind = 'item' AND bid_id = p_bid_id AND reserved_until IS NOT NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF c.state = 'released' THEN RETURN jsonb_build_object('ended', true, 'reused', true); END IF;
 IF b.status = 'pending_payment' THEN RETURN jsonb_build_object('error', 'PAYING'); END IF;
 IF c.state = 'firm' THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = p_bid_id AND state = 'held' AND (kind <> 'slot' OR by_hand)), 'let_go');
 RETURN jsonb_build_object('ended', true, 'reused', false);
END $$;

-- What a reservation does when its bid moves: a checkout that was only left gives it back until its own end; a bid that is another one now, or
-- gone, ends it.
CREATE FUNCTION public.note_reserved_bid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE c public."DealClaim"; g public."Gig";
BEGIN
 SELECT * INTO c FROM public."DealClaim" WHERE kind = 'item' AND bid_id = OLD.id AND reserved_until IS NOT NULL ORDER BY created_at DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF TG_OP = 'UPDATE' AND OLD.status = 'pending_payment' AND NEW.status = 'pending' THEN
  IF c.state = 'released' AND c.released_reason = 'pending' AND c.reserved_until > clock_timestamp() THEN
   UPDATE public."DealClaim" SET state = 'held', released_reason = NULL, expires_at = c.reserved_until, payment_id = NULL, updated_at = clock_timestamp() WHERE id = c.id
    AND NOT EXISTS (SELECT FROM public."DealClaim" o WHERE o.kind = 'item' AND o.subject_kind = c.subject_kind AND o.subject_id = c.subject_id AND o.state <> 'released');
   SELECT * INTO g FROM public."Gig" WHERE id = NEW.gig_id;
   IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND state <> 'released' AND claimant_id = NEW.user_id AND subject_kind = 'gig' AND subject_id = NEW.gig_id) THEN
    PERFORM public.deal_note_hours(NEW.user_id, NEW.gig_id, public.deal_gig_hours(g, NEW), 'held', NEW.id, NULL, false);
    UPDATE public."DealClaim" SET expires_at = c.reserved_until WHERE kind = 'slot' AND state = 'held' AND by_hand AND bid_id = NEW.id AND expires_at IS NULL;
   END IF;
  ELSIF c.state = 'released' AND c.released_reason = 'pending' THEN UPDATE public."DealClaim" SET released_reason = 'expired' WHERE id = c.id;
  END IF;
 ELSIF c.state = 'held' AND (TG_OP = 'DELETE' OR NEW.status NOT IN ('pending', 'pending_payment', 'accepted', 'assigned')
   OR (NEW.status = 'pending' AND ROW(NEW.bid_amount, NEW.starts_at, NEW.ends_at, NEW.scope->'answers', NEW.scope->'extras') IS DISTINCT FROM ROW(OLD.bid_amount, OLD.starts_at, OLD.ends_at, OLD.scope->'answers', OLD.scope->'extras'))) THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = OLD.id AND state = 'held' AND (kind <> 'slot' OR by_hand)), CASE WHEN TG_OP = 'DELETE' THEN 'deleted' WHEN NEW.status = 'pending' THEN 'changed' ELSE NEW.status END);
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A reserved bid was not noted: %', SQLERRM;
 RETURN NULL;
END $$;
-- After note_gig_bid_for_deals and note_gig_bid_sent_by_rule: triggers of one kind run in the order of their names.
CREATE TRIGGER note_reserved_bid AFTER UPDATE OF status, bid_amount, starts_at, ends_at, scope OR DELETE ON public."GigBid"
 FOR EACH ROW EXECUTE FUNCTION public.note_reserved_bid();

-- The task asks for something else now: its helper has to confirm first, so nothing is reserved any more.
CREATE FUNCTION public.note_reserved_gig() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 PERFORM public.deal_let_go(ARRAY(SELECT c.id FROM public."DealClaim" c WHERE c.state = 'held' AND c.subject_kind = 'gig' AND c.subject_id = NEW.id AND (c.kind <> 'slot' OR c.by_hand)
   AND c.bid_id IN (SELECT o.bid_id FROM public."DealClaim" o WHERE o.kind = 'item' AND o.subject_kind = 'gig' AND o.subject_id = NEW.id AND o.reserved_until IS NOT NULL AND o.state = 'held' AND o.expires_at IS NOT NULL)), 'changed');
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A reserved task was not noted: %', SQLERRM;
 RETURN NULL;
END $$;
-- Without a list of columns: the version is raised by another trigger, which such a list wouldn't notice.
CREATE TRIGGER note_reserved_gig AFTER UPDATE ON public."Gig"
 FOR EACH ROW WHEN (NEW.status = 'open' AND ROW(NEW.scope_version, NEW.scheduled_start, NEW.time_window_start, NEW.time_window_end) IS DISTINCT FROM ROW(OLD.scope_version, OLD.scheduled_start, OLD.time_window_start, OLD.time_window_end))
 EXECUTE FUNCTION public.note_reserved_gig();

-- An item that is held for a buyer (their offer was accepted): the buyer lets it go, for free, as long as nothing was charged. Its item is on
-- sale again. Answers { offer, title, back, reused }, or { error }: NOT_FOUND, NOT_HELD, CHARGED (a card that was charged, or may be right now).
CREATE FUNCTION public.let_go_listing_offer(p_offer_id uuid, p_buyer_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; back boolean := false; charged boolean;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id AND buyer_id = p_buyer_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.status = 'withdrawn' AND o.accepted_until IS NOT NULL THEN RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'back', false, 'reused', true); END IF;
 charged := EXISTS (SELECT FROM public."Payment" WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text NOT IN ('canceled', 'failed', 'authorize_pending', 'authorization_failed', 'authorized'));
 -- Being claimed for its sale right now, with a card to charge: as good as charged.
 IF charged OR (o.status = 'completed' AND EXISTS (SELECT FROM public."Payment" WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text = 'authorized')) THEN RETURN jsonb_build_object('error', 'CHARGED'); END IF;
 IF o.status <> 'accepted' OR l.status IN ('sold', 'traded') THEN RETURN jsonb_build_object('error', 'NOT_HELD'); END IF;
 UPDATE public."ListingOffer" SET status = 'withdrawn', updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
 IF l.status = 'pending_pickup' AND NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = item AND status = 'accepted') THEN
  UPDATE public."Listing" SET status = 'active', updated_at = clock_timestamp() WHERE id = item;
  back := true;
 END IF;
 RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'back', back, 'reused', false);
END $$;

REVOKE ALL ON FUNCTION public.reserve_gig_bid(uuid, uuid, uuid, timestamptz, integer, integer, timestamptz, uuid), public.release_gig_reservation(uuid, uuid, uuid), public.let_go_listing_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_gig_bid(uuid, uuid, uuid, timestamptz, integer, integer, timestamptz, uuid), public.release_gig_reservation(uuid, uuid, uuid), public.let_go_listing_offer(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.note_reserved_bid(), public.note_reserved_gig() FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_reserve', false, false, ARRAY[]::uuid[], 'A poster may reserve one offer for two hours before paying, and a buyer may let go of an item that is held for them. Nothing is held on a card. Needs gig_scope, or deal_items for items.')
ON CONFLICT (flag_name) DO NOTHING;
COMMIT;
