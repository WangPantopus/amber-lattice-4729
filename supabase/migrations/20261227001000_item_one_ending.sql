BEGIN;
-- Backwards compatible: yes. Five empty columns, one trigger that fills one of them for a Marketplace hold only, an index, and functions the
-- deployed backend doesn't call. A sale the old backend is in the middle of when the new one starts is taken over by the new one
-- (end_item_offer, 'charge' on a completed offer). Apply before the backend that uses it.
--
-- One row decides how an accepted offer ends (docs/product/deal-agent/13-spending-rules.md, section 7): the offer itself. Whoever wants to charge
-- for it, sell it or let it go asks here first. Exactly one of them wins, before Stripe is asked anything.
SET LOCAL lock_timeout = '5s';

-- charging, letting_go: Stripe is being asked. charged, let_go: it has said so. closed: it ended, and no card had to be asked about.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS ending text;
-- Which ending this is: Stripe's answer counts only for the one it was asked for.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS ending_at timestamptz;
-- { what, by, actor, why, late, from, sold_at, unclear_at }. Never leaves the server as it is: `late` and a block are nobody else's business.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS ending_note jsonb;
-- { handed_over_at, code: { opened_at, for, tries, locked_at, used_at }, problem: { what, by, at, solved_at } }. The code itself is nowhere.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS handover jsonb;
ALTER TABLE public."ListingOffer" ADD CONSTRAINT listing_offer_ending CHECK (
 (ending IS NULL OR ending IN ('charging', 'charged', 'letting_go', 'let_go', 'closed')) AND (ending IS NULL) = (ending_at IS NULL)
 AND (handover IS NULL OR jsonb_typeof(handover) = 'object') AND (ending_note IS NULL OR jsonb_typeof(ending_note) = 'object')) NOT VALID;
CREATE INDEX IF NOT EXISTS listing_offer_ending_open_idx ON public."ListingOffer" (ending_at) WHERE ending IN ('charging', 'letting_go');

-- When the bank said yes to a hold for an item. Once: neither a retry nor a card asked again starts the thirty minutes anew.
ALTER TABLE public."Payment" ADD COLUMN IF NOT EXISTS held_at timestamptz;
CREATE FUNCTION public.note_item_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.held_at := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER note_item_hold BEFORE UPDATE OF payment_status ON public."Payment"
 FOR EACH ROW WHEN (NEW.held_at IS NULL AND NEW.payment_status::text = 'authorized' AND OLD.payment_status::text IS DISTINCT FROM 'authorized' AND NEW.metadata->>'type' = 'listing_offer_checkout')
 EXECUTE FUNCTION public.note_item_hold();
CREATE TRIGGER note_item_hold_made BEFORE INSERT ON public."Payment"
 FOR EACH ROW WHEN (NEW.held_at IS NULL AND NEW.payment_status::text = 'authorized' AND NEW.metadata->>'type' = 'listing_offer_checkout')
 EXECUTE FUNCTION public.note_item_hold();

-- Where the buyer's card stands for this offer: { state, held_at, ends_at }. state: taken, taking, held, open (not approved yet) or none.
CREATE FUNCTION public.item_offer_money(o public."ListingOffer") RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce((SELECT jsonb_build_object('state', s.state, 'held_at', s.held_at, 'ends_at', s.authorization_expires_at) FROM (
  SELECT CASE WHEN p.payment_status::text IN ('canceled', 'failed') THEN NULL
    WHEN p.payment_status::text = 'capture_pending' THEN 'taking'
    WHEN p.payment_status::text = 'authorized' THEN 'held'
    WHEN p.payment_status::text IN ('setup_pending', 'ready_to_authorize', 'authorize_pending', 'authorization_failed') THEN 'open'
    ELSE 'taken' END AS state, coalesce(p.held_at, CASE WHEN p.payment_status::text = 'authorized' THEN p.created_at END) AS held_at, p.authorization_expires_at
   FROM public."Payment" p WHERE p.payment_type = 'gig_payment' AND p.gig_id IS NULL AND p.payer_id = o.buyer_id
    AND p.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)) s
  WHERE s.state IS NOT NULL ORDER BY array_position(ARRAY['taken', 'taking', 'held', 'open'], s.state) LIMIT 1), '{"state": "none"}'::jsonb)
$$;

-- From when it can be handed over: the start of the agreed time, or, without one, the end of the thirty minutes.
CREATE FUNCTION public.item_handover_from(o public."ListingOffer", p_money jsonb) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce((o.terms->'window'->>'start')::timestamptz, (p_money->>'held_at')::timestamptz + interval '30 minutes')
$$;

/*
 The one step. p_what:
  charge       the buyer's yes: their card is charged. p_more: { payments, cents, terms_key, via: 'tap' | 'code', code_for, code_ok }, or { sale: 'taken over' }
  sell         sold without a charge: paid another way, or a card that was charged already
  let_go       canceled, by p_by: buyer, seller, block, clock or pantopus
  handed_over  the seller says so. It charges nothing and proves nothing
  problem      the buyer says that something is wrong. p_more: { has_it }
  open_code    the buyer opens the code for the door. p_more: { code_for }: the hold and the terms it is for
 Answers { won: true, offer, title, at, ending, … }, or { won: false, … } with what happened instead, or { error }: NOT_FOUND, NOT_OPEN, NOT_FOR_SALE,
 NO_CARD, CHANGED (the payment isn't what the buyer agreed to), REASON, TOO_EARLY, PROBLEM, CODE_CLOSED, CODE_LOCKED, CODE_WRONG.
*/
CREATE FUNCTION public.end_item_offer(p_offer_id uuid, p_what text, p_by text, p_actor_id uuid DEFAULT NULL, p_why text DEFAULT NULL, p_more jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; money jsonb; at timestamptz := date_trunc('milliseconds', clock_timestamp());
 card text; next text; free boolean; late boolean := false; back boolean := false; tries integer; note jsonb; found integer; doors timestamptz;
BEGIN
 IF p_what NOT IN ('charge', 'sell', 'let_go', 'handed_over', 'problem', 'open_code') OR p_by NOT IN ('buyer', 'seller', 'block', 'clock', 'pantopus') THEN
  RAISE EXCEPTION 'end_item_offer: % by %', p_what, p_by USING ERRCODE = '22023';
 END IF;
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL OR (p_by = 'buyer' AND o.buyer_id IS DISTINCT FROM p_actor_id) OR (p_by = 'seller' AND o.seller_id IS DISTINCT FROM p_actor_id) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;

 -- A sale the backend before this one had claimed, and that nobody finished: it goes on as what it was.
 IF p_what = 'charge' AND o.ending IS NULL AND o.status = 'completed' AND p_more->>'sale' = 'taken over' THEN
  UPDATE public."ListingOffer" SET ending = 'charging', ending_at = o.completed_at, ending_note = jsonb_build_object('what', 'charge', 'by', 'before', 'from', 'pending_pickup') WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending);
 END IF;
 -- Its seller marked the item sold, and the buyer's hold went with that. Saying that it was sold to this buyer is still theirs, for the record.
 IF p_what = 'sell' AND o.status = 'accepted' AND o.ending IN ('letting_go', 'let_go') THEN
  UPDATE public."ListingOffer" SET status = 'completed', completed_at = at, updated_at = at WHERE id = o.id RETURNING * INTO o;
  UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = l.id;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending, 'back', false, 'late', false, 'held', false);
 END IF;
 -- Somebody was first. What they did is the answer.
 IF o.ending IS NOT NULL OR o.status <> 'accepted' THEN
  RETURN jsonb_build_object('won', false, 'offer', to_jsonb(o), 'title', l.title, 'ending', o.ending, 'at', o.ending_at, 'status', o.status, 'what', o.ending_note->>'what', 'by', o.ending_note->>'by', 'why', o.ending_note->>'why',
   'mine', coalesce(o.ending_note->>'actor' = p_actor_id::text, false));
 END IF;
 money := public.item_offer_money(o);
 card := money->>'state';
 doors := public.item_handover_from(o, money);

 IF p_what IN ('handed_over', 'open_code', 'problem') AND card <> 'held' THEN RETURN jsonb_build_object('error', 'NO_CARD'); END IF;
 IF p_what IN ('handed_over', 'open_code') AND (doors IS NULL OR doors > at) THEN RETURN jsonb_build_object('error', 'TOO_EARLY', 'from', doors); END IF;

 IF p_what = 'handed_over' THEN
  UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('handed_over_at', coalesce(handover->>'handed_over_at', to_jsonb(at)#>>'{}')) WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL);
 END IF;

 IF p_what = 'open_code' THEN
  IF o.handover->'problem' IS NOT NULL AND o.handover->'problem'->>'solved_at' IS NULL THEN RETURN jsonb_build_object('error', 'PROBLEM'); END IF;
  IF o.handover->'code'->>'locked_at' IS NOT NULL THEN RETURN jsonb_build_object('error', 'CODE_LOCKED'); END IF;
  -- The tries stay, whatever the code is for: a correction doesn't give anybody five more.
  UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('code', jsonb_build_object('opened_at', to_jsonb(at), 'for', p_more->>'code_for', 'tries', coalesce((handover->'code'->>'tries')::integer, 0)))
   WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL);
 END IF;

 IF p_what = 'charge' THEN
  IF l.status::text NOT IN ('active', 'pending_pickup') THEN RETURN jsonb_build_object('error', 'NOT_FOR_SALE'); END IF;
  IF card NOT IN ('held', 'open', 'taking') THEN RETURN jsonb_build_object('error', 'NO_CARD'); END IF;
  IF p_more->>'via' = 'code' THEN
   IF o.handover->'problem' IS NOT NULL AND o.handover->'problem'->>'solved_at' IS NULL THEN RETURN jsonb_build_object('error', 'PROBLEM'); END IF;
   IF o.handover->'code'->>'locked_at' IS NOT NULL THEN RETURN jsonb_build_object('error', 'CODE_LOCKED'); END IF;
   IF o.handover->'code'->>'opened_at' IS NULL OR o.handover->'code'->>'for' IS DISTINCT FROM p_more->>'code_for' THEN RETURN jsonb_build_object('error', 'CODE_CLOSED'); END IF;
   IF NOT coalesce((p_more->>'code_ok')::boolean, false) THEN
    tries := coalesce((o.handover->'code'->>'tries')::integer, 0) + 1;
    UPDATE public."ListingOffer" SET handover = handover || jsonb_build_object('code', (handover->'code') || jsonb_build_object('tries', tries) || CASE WHEN tries >= 5 THEN jsonb_build_object('locked_at', to_jsonb(at)) ELSE '{}'::jsonb END) WHERE id = o.id;
    RETURN jsonb_build_object('error', CASE WHEN tries >= 5 THEN 'CODE_LOCKED' ELSE 'CODE_WRONG' END, 'left', greatest(5 - tries, 0));
   END IF;
  ELSIF p_by <> 'buyer' OR p_more->>'via' IS DISTINCT FROM 'tap' THEN
   -- Nobody confirms for the buyer: it is their own tap, or the code that only they were shown.
   RAISE EXCEPTION 'end_item_offer: a charge by %', p_by USING ERRCODE = '22023';
  END IF;
  -- Their yes and which sale it is for, on the payment in the same step: a stop right after this is finished by that.
  UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('sale_claimed_at', to_jsonb(at), 'buyer_confirmed_at', to_jsonb(at), 'buyer_confirmed_cents', amount_total, 'buyer_confirmed_key', p_more->>'terms_key', 'buyer_confirmed_via', p_more->>'via')
   WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text(coalesce(p_more->'payments', '[]'::jsonb))) AND payment_type = 'gig_payment' AND gig_id IS NULL
    AND payer_id = o.buyer_id AND payee_id = o.seller_id AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)
    AND payment_status::text IN ('authorized', 'authorize_pending', 'capture_pending') AND amount_total = round(o.amount * 100) AND amount_total = (p_more->>'cents')::integer;
  GET DIAGNOSTICS found = ROW_COUNT;
  IF found = 0 THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
  next := 'charging';
 ELSIF p_what = 'sell' THEN
  -- No card is charged for it, so the seller may have marked it sold already.
  IF card = 'taking' THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
  next := CASE card WHEN 'taken' THEN 'charged' WHEN 'none' THEN 'closed' ELSE 'letting_go' END;
 ELSE
  -- Money that was taken, or may be right now, goes back as a refund and never here.
  -- (`refund`: the seller calls off a sale that was charged and never finished. The caller gives the money back.)
  IF card = 'taking' OR (card = 'taken' AND NOT coalesce((p_more->>'refund')::boolean, false)) THEN RETURN jsonb_build_object('error', 'CHARGED'); END IF;
  IF p_what = 'problem' AND NOT coalesce((p_more->>'has_it')::boolean, false) AND o.handover->>'handed_over_at' IS NULL THEN
   next := 'letting_go';
  ELSIF p_what = 'problem' OR (card = 'held' AND p_by IN ('buyer', 'block') AND p_why IS DISTINCT FROM 'changed' AND o.handover->>'handed_over_at' IS NOT NULL) THEN
   -- The seller says the buyer has it: canceling can't take the money away as well. Somebody looks at it, and the hold stays.
   UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('problem', CASE WHEN handover->'problem' IS NOT NULL AND handover->'problem'->>'solved_at' IS NULL THEN handover->'problem'
     ELSE jsonb_build_object('what', coalesce(p_why, 'canceled'), 'by', p_by, 'at', to_jsonb(at), 'has_it', coalesce((p_more->>'has_it')::boolean, false)) END) WHERE id = o.id RETURNING * INTO o;
   RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL, 'problem', true);
  END IF;
  IF p_by = 'clock' THEN
   IF card = 'held' THEN
    -- A day after the agreed time. While something is open, or the seller says they gave it away, not before the bank's own end.
    IF o.handover->>'handed_over_at' IS NOT NULL OR (o.handover->'problem' IS NOT NULL AND o.handover->'problem'->>'solved_at' IS NULL) THEN free := (money->>'ends_at')::timestamptz <= at + interval '1 hour';
    -- Nor before a whole day with the card held. Without an agreed time only the bank's end counts.
    ELSE free := coalesce(greatest((o.terms->'window'->>'end')::timestamptz, CASE WHEN o.terms->'window'->>'end' IS NOT NULL THEN (money->>'held_at')::timestamptz END) + interval '1 day' <= at, false) OR (money->>'ends_at')::timestamptz <= at + interval '1 hour'; END IF;
   ELSE free := card = 'none' AND o.accepted_until <= at AND l.status = 'pending_pickup'; END IF;
   IF NOT coalesce(free, false) THEN RETURN jsonb_build_object('error', CASE WHEN card = 'none' THEN 'NOT_DUE' ELSE 'PAYMENT' END); END IF;
  END IF;
  IF l.status::text IN ('sold', 'traded') AND card = 'none' THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
  -- Free, without a reason, for thirty minutes. After that with one, kept as late unless the other side or Pantopus was the reason.
  -- A buyer who leaves because the seller corrected something is never late, by whichever button.
  IF card = 'held' AND p_what = 'let_go' AND p_by IN ('buyer', 'seller') AND at > (money->>'held_at')::timestamptz + interval '30 minutes'
    AND NOT (p_by = 'buyer' AND o.facts_version IS NOT NULL AND public.listing_offer_is_outdated(l, o.facts_version)) THEN
   IF p_why IS NULL THEN RETURN jsonb_build_object('error', 'REASON'); END IF;
   late := p_why NOT IN ('changed', 'pantopus');
  END IF;
  next := CASE WHEN card IN ('held', 'open') THEN 'letting_go' ELSE 'closed' END;
 END IF;

 note := jsonb_strip_nulls(jsonb_build_object('what', p_what, 'by', p_by, 'actor', p_actor_id, 'why', p_why, 'from', l.status, 'sold_at', to_jsonb(l.sold_at), 'via', p_more->>'via')) || CASE WHEN late THEN '{"late": true}'::jsonb ELSE '{}'::jsonb END;
 IF p_what IN ('charge', 'sell') THEN
  UPDATE public."ListingOffer" SET status = 'completed', completed_at = at, updated_at = at, ending = next, ending_at = at, ending_note = note,
    handover = CASE WHEN handover IS NULL THEN NULL ELSE handover
     || CASE WHEN handover->'problem' IS NOT NULL AND handover->'problem'->>'solved_at' IS NULL THEN jsonb_build_object('problem', (handover->'problem') || jsonb_build_object('solved_at', to_jsonb(at), 'solved', 'confirmed')) ELSE '{}'::jsonb END
     || CASE WHEN p_more->>'via' = 'code' THEN jsonb_build_object('code', (handover->'code') || jsonb_build_object('used_at', to_jsonb(at))) ELSE '{}'::jsonb END END
   WHERE id = o.id RETURNING * INTO o;
  UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = l.id;
 ELSE
  UPDATE public."ListingOffer" SET status = CASE WHEN p_by = 'buyer' THEN 'withdrawn' WHEN p_by = 'clock' THEN 'expired' ELSE 'declined' END::public.listing_offer_status,
    responded_at = CASE WHEN p_by = 'seller' THEN at ELSE responded_at END, updated_at = at, ending = next, ending_at = at, ending_note = note WHERE id = o.id RETURNING * INTO o;
  IF l.status = 'pending_pickup' AND NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = l.id AND status = 'accepted') THEN
   UPDATE public."Listing" SET status = 'active', updated_at = at WHERE id = l.id;
   back := true;
  END IF;
 END IF;
 RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', next, 'back', back, 'late', late, 'held', card = 'held');
END $$;

-- What Stripe said, for the ending it was asked for and no other. p_outcome: charged, not_charged (nothing was taken and nothing can be: it is
-- reserved again as before), let_go, or unclear. Answers { done, offer }.
CREATE FUNCTION public.settle_item_ending(p_offer_id uuid, p_at timestamptz, p_outcome text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid;
BEGIN
 IF p_outcome NOT IN ('charged', 'not_charged', 'let_go', 'unclear') THEN RAISE EXCEPTION 'settle_item_ending: %', p_outcome USING ERRCODE = '22023'; END IF;
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL OR o.ending_at IS DISTINCT FROM p_at OR o.ending NOT IN ('charging', 'letting_go')
   OR (p_outcome IN ('charged', 'not_charged') AND o.ending <> 'charging') OR (p_outcome = 'let_go' AND o.ending <> 'letting_go') THEN RETURN jsonb_build_object('done', false, 'offer', to_jsonb(o)); END IF;
 IF p_outcome = 'unclear' THEN
  UPDATE public."ListingOffer" SET ending_note = ending_note || jsonb_build_object('unclear_at', coalesce(ending_note->>'unclear_at', to_jsonb(clock_timestamp())#>>'{}')) WHERE id = o.id RETURNING * INTO o;
 ELSIF p_outcome = 'not_charged' THEN
  -- Their yes was for now: it isn't kept for a day when they may think otherwise.
  UPDATE public."Payment" SET metadata = metadata || '{"buyer_confirmed_at": null, "buyer_confirmed_cents": null, "buyer_confirmed_key": null, "buyer_confirmed_via": null}'::jsonb
   WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND metadata->>'sale_completed_at' IS NULL;
  IF l.status = 'sold' AND l.sold_at = p_at THEN
   UPDATE public."Listing" SET status = CASE WHEN o.ending_note->>'from' = 'active' THEN 'active' ELSE 'pending_pickup' END::public.listing_status, sold_at = NULL, updated_at = clock_timestamp() WHERE id = l.id;
  END IF;
  -- The code was used for this one try. The buyer's own tap is left, or a new one they open.
  UPDATE public."ListingOffer" SET status = 'accepted', completed_at = NULL, updated_at = clock_timestamp(), ending = NULL, ending_at = NULL, ending_note = NULL, handover = handover - 'code',
    final_item_cents = NULL, final_delivery_cents = NULL, final_fee_cents = NULL, payment_evidence = NULL, sale_payment_id = NULL, reversal = NULL, reversed_at = NULL WHERE id = o.id RETURNING * INTO o;
 ELSE
  UPDATE public."ListingOffer" SET ending = p_outcome, ending_note = ending_note - 'unclear_at' WHERE id = o.id RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('done', true, 'offer', to_jsonb(o));
END $$;

-- The ways out there were before, through the same step.
CREATE OR REPLACE FUNCTION public.let_go_listing_offer(p_offer_id uuid, p_buyer_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT public.end_item_offer(p_offer_id, 'let_go', 'buyer', p_buyer_id) $$;

CREATE OR REPLACE FUNCTION public.end_accepted_offer(p_offer_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE done jsonb := public.end_item_offer(p_offer_id, 'let_go', 'clock', NULL, 'time_over');
BEGIN
 IF done ? 'error' THEN RETURN jsonb_build_object('error', CASE done->>'error' WHEN 'PAYMENT' THEN 'PAYMENT' WHEN 'CHARGED' THEN 'PAYMENT' ELSE 'NOT_DUE' END); END IF;
 IF NOT (done->>'won')::boolean THEN RETURN jsonb_build_object('error', 'NOT_DUE'); END IF;
 RETURN jsonb_build_object('listing_id', done->'offer'->>'listing_id', 'title', done->>'title', 'back', done->'back', 'held', done->'held', 'offer', done->'offer');
END $$;

-- As before (20261226171500), and a buyer who leaves after a correction leaves through the one step: never late, whatever the hour.
CREATE OR REPLACE FUNCTION public.review_listing_offer(p_offer_id uuid, p_buyer_id uuid, p_facts_version integer, p_keep boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; done jsonb;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id AND buyer_id = p_buyer_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.status NOT IN ('pending', 'countered', 'accepted') OR o.ending IS NOT NULL THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
 IF l.facts_version <> p_facts_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF p_keep THEN
  UPDATE public."ListingOffer" SET facts_version = l.facts_version, updated_at = clock_timestamp() WHERE id = o.id AND facts_version IS DISTINCT FROM l.facts_version RETURNING * INTO o;
  IF NOT FOUND THEN SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id; END IF;
  RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'left', false, 'back', false);
 END IF;
 IF o.status <> 'accepted' OR NOT public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('error', 'NOT_OUTDATED'); END IF;
 done := public.end_item_offer(o.id, 'let_go', 'buyer', p_buyer_id, 'changed');
 IF NOT coalesce((done->>'won')::boolean, false) THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
 RETURN jsonb_build_object('offer', done->'offer', 'title', l.title, 'left', true, 'back', done->'back');
END $$;

-- The seller puts the item back on sale or away, marks it sold themself, or is about to delete it (`gone`: put away first, so that nothing new
-- can begin). Every offer that was accepted for it ends in the same step, or, while a card is being charged for one, nothing happens at all.
-- Marked sold, an accepted offer keeps its place, so that its seller can still say it was this buyer; only a hold on their card goes.
-- Answers { listing, title, ended: [{ id, buyer_id, at, ending, held }] }, or { error }: NOT_FOUND, CHANGED, CHARGING.
CREATE OR REPLACE FUNCTION public.take_listing_back(p_listing_id uuid, p_seller_id uuid, p_from text, p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; done jsonb; ended jsonb := '[]'::jsonb; at timestamptz := date_trunc('milliseconds', clock_timestamp()); goes text := CASE p_to WHEN 'gone' THEN 'archived' ELSE p_to END;
BEGIN
 IF p_to NOT IN ('active', 'archived', 'draft', 'sold', 'gone') THEN RAISE EXCEPTION 'take_listing_back: %', p_to USING ERRCODE = '22023'; END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = p_listing_id AND user_id = p_seller_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF l.status::text IS DISTINCT FROM p_from THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 -- All of them are looked at before the first one ends.
 FOR o IN SELECT * FROM public."ListingOffer" WHERE listing_id = l.id AND (status = 'accepted' OR ending = 'charging') ORDER BY id FOR UPDATE LOOP
  IF o.ending = 'charging' OR (o.ending IS NULL AND public.item_offer_money(o)->>'state' = 'taking') THEN RETURN jsonb_build_object('error', 'CHARGING', 'offer_id', o.id); END IF;
 END LOOP;
 FOR o IN SELECT * FROM public."ListingOffer" WHERE listing_id = l.id AND status = 'accepted' ORDER BY id LOOP
  IF p_to = 'sold' THEN
   IF o.ending IS NOT NULL OR public.item_offer_money(o)->>'state' NOT IN ('held', 'open') THEN CONTINUE; END IF;
   UPDATE public."ListingOffer" SET ending = 'letting_go', ending_at = at, updated_at = at, ending_note = jsonb_build_object('what', 'let_go', 'by', 'seller', 'actor', p_seller_id, 'why', 'sold_elsewhere', 'from', l.status) WHERE id = o.id RETURNING * INTO o;
  ELSIF o.ending IS NULL THEN
   done := public.end_item_offer(o.id, 'let_go', 'seller', p_seller_id, 'taken_down', '{"refund": true}'::jsonb);
   IF NOT coalesce((done->>'won')::boolean, false) THEN RAISE EXCEPTION 'take_listing_back: %', done; END IF;
   SELECT * INTO o FROM public."ListingOffer" WHERE id = o.id;
  ELSE UPDATE public."ListingOffer" SET status = 'declined', responded_at = at, updated_at = at WHERE id = o.id RETURNING * INTO o; END IF;
  ended := ended || jsonb_build_object('id', o.id, 'buyer_id', o.buyer_id, 'at', o.ending_at, 'ending', o.ending);
 END LOOP;
 UPDATE public."Listing" SET status = goes::public.listing_status, archived_at = CASE WHEN goes = 'archived' THEN at ELSE archived_at END, sold_at = CASE WHEN goes = 'sold' AND l.status::text <> 'sold' THEN at ELSE sold_at END,
   updated_at = at WHERE id = l.id RETURNING * INTO l;
 RETURN jsonb_build_object('listing', jsonb_build_object('id', l.id, 'status', l.status, 'sold_at', l.sold_at, 'archived_at', l.archived_at), 'title', l.title, 'ended', ended);
END $$;

REVOKE ALL ON FUNCTION public.note_item_hold(), public.item_offer_money(public."ListingOffer"), public.item_handover_from(public."ListingOffer", jsonb),
 public.end_item_offer(uuid, text, text, uuid, text, jsonb), public.settle_item_ending(uuid, timestamptz, text), public.let_go_listing_offer(uuid, uuid), public.end_accepted_offer(uuid),
 public.review_listing_offer(uuid, uuid, integer, boolean), public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_offer_money(public."ListingOffer"), public.item_handover_from(public."ListingOffer", jsonb),
 public.end_item_offer(uuid, text, text, uuid, text, jsonb), public.settle_item_ending(uuid, timestamptz, text) TO service_role;
COMMIT;
