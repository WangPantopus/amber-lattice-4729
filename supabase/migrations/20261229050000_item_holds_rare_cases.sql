-- It stands on 20261229020100_item_holds.sql.
--
-- Three rare cases of an automatic hold, before anybody tries it (docs/product/deal-agent/13-spending-rules.md): a permission whose row is taken at the very moment of the seller's yes, a new
-- handover time that is agreed on while the hold is still being written down, and a month that nobody could tell. And, also for a card held by hand, a buyer who has it and wasn't charged.
--
-- Backwards compatible: yes. One trigger that only looks while the bank is asked for a hold of ours, one function that is new, and two that are replaced by themselves: guard_rule_offer with a wait
-- of a second, end_item_offer with other answers only after a charge that failed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As in 20261229020100_item_holds.sql, but for the use of the permission at the seller's yes.
CREATE OR REPLACE FUNCTION public.guard_rule_offer() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE r public."AgentRule"; allowed public."AgentWatch"; used uuid;
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
   IF NOT public.rule_offer_stands(OLD) THEN RAISE EXCEPTION 'RULE_OFFER_TAKEN_BACK' USING ERRCODE = '23514'; END IF;
   -- Used from here on. Somebody else may have its row for a moment, and then goes on to this very offer: so it is never waited for under a lock of its own, only looked at again for a second.
   -- After that the yes is refused, and they try it again (RULE_OFFER_BUSY): one that isn't written down could leave a second offer behind when this one is deleted.
   FOR i IN 1..10 LOOP
    SELECT id INTO used FROM public."AgentWatch" WHERE user_id = OLD.buyer_id AND status = 'active' AND permission->>'rule_id' = OLD.sent_by_rule::text FOR UPDATE SKIP LOCKED;
    EXIT WHEN used IS NOT NULL;
    PERFORM pg_sleep(0.1);
   END LOOP;
   IF used IS NULL THEN RAISE EXCEPTION 'RULE_OFFER_BUSY' USING ERRCODE = '55P03'; END IF;
   UPDATE public."AgentWatch" SET used_for = OLD.id WHERE id = used AND used_for IS NULL;
  END IF;
  IF ROW(NEW.sent_by_rule, NEW.sent_by_revision) IS DISTINCT FROM ROW(OLD.sent_by_rule, OLD.sent_by_revision) THEN RAISE EXCEPTION 'RULE_OFFER_LATER' USING ERRCODE = '23514'; END IF;
  IF ROW(NEW.amount, NEW.terms, NEW.facts_version, NEW.buyer_id, NEW.listing_id) IS DISTINCT FROM ROW(OLD.amount, OLD.terms, OLD.facts_version, OLD.buyer_id, OLD.listing_id) THEN NEW.sent_by_rule := NULL; NEW.sent_by_revision := NULL; END IF;
  -- To a counter it is the buyer who says yes, themself, also when it names the same price: from then on it is their own.
  IF OLD.status = 'countered' AND NEW.status = 'accepted' THEN NEW.sent_by_rule := NULL; NEW.sent_by_revision := NULL; END IF;
  RETURN NEW;
 END IF;
 PERFORM FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 PERFORM FROM public."UserNotificationPreferences" WHERE user_id = NEW.buyer_id FOR SHARE;
 SELECT * INTO r FROM public."AgentRule" WHERE id = NEW.sent_by_rule AND user_id = NEW.buyer_id FOR SHARE;
 SELECT * INTO allowed FROM public."AgentWatch" WHERE user_id = NEW.buyer_id AND status = 'active' AND permission->>'rule_id' = NEW.sent_by_rule::text FOR SHARE;
 IF r.id IS NULL OR allowed.id IS NULL OR NOT public.rule_offer_stands(NEW)
  -- One agreement for a permission. Once a seller has said yes to one that it sent, it is used, whatever became of that.
  OR public.item_permission_used(allowed, NEW.id)
  OR NEW.terms->'window'->>'start' IS NULL OR public.item_goal_met(r, NEW.id) THEN RAISE EXCEPTION 'RULE_OFFER_NOT_ALLOWED' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;

-- As in 20261229000540_back_on_sale_without_a_reason.sql, but for a buyer who said that they have it and wasn't charged: what somebody says after the clock's report (`not_charged`) takes its
-- place, and at the bank's end the item isn't put back on sale by itself.
CREATE OR REPLACE FUNCTION public.end_item_offer(p_offer_id uuid, p_what text, p_by text, p_actor_id uuid DEFAULT NULL, p_why text DEFAULT NULL, p_more jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; money jsonb; at timestamptz := date_trunc('milliseconds', clock_timestamp());
 card text; next text; free boolean; late boolean := false; back boolean := false; tries integer; note jsonb; found integer; doors timestamptz;
 hand jsonb; wrong boolean; mine boolean; asked boolean; stamp text; by_whom text := p_by; reason text := p_why;
BEGIN
 IF p_what NOT IN ('charge', 'sell', 'let_go', 'still_have', 'handed_over', 'problem', 'dont_have', 'open_code') OR p_by NOT IN ('buyer', 'seller', 'block', 'clock', 'pantopus') THEN
  RAISE EXCEPTION 'end_item_offer: % by %', p_what, p_by USING ERRCODE = '22023';
 END IF;
 -- Each side speaks for itself: "I still have it" gives a buyer all their money back, and nobody else can say it for the seller.
 IF (p_what IN ('still_have', 'handed_over') AND p_by <> 'seller') OR (p_what IN ('dont_have', 'open_code') AND p_by <> 'buyer') OR (p_what = 'problem' AND p_by NOT IN ('buyer', 'clock')) THEN
  RAISE EXCEPTION 'end_item_offer: % said by %', p_what, p_by USING ERRCODE = '22023';
 END IF;
 stamp := to_jsonb(at)#>>'{}';
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL OR (p_by = 'buyer' AND o.buyer_id IS DISTINCT FROM p_actor_id) OR (p_by = 'seller' AND o.seller_id IS DISTINCT FROM p_actor_id) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 hand := coalesce(o.handover, '{}'::jsonb);
 wrong := hand->'problem' IS NOT NULL AND hand->'problem'->>'solved_at' IS NULL;
 asked := hand->'cancel' IS NOT NULL AND hand->'cancel'->>'answer' IS NULL;
 -- What a person says takes the place of what only the clock had noted, that they have it and weren't charged: it is told as new. What was done about that stays in its log.
 mine := wrong AND p_by <> 'clock' AND hand->'problem'->>'what' = 'not_charged' AND hand->'problem'->>'by' = 'clock';

 -- A sale the backend before this one had claimed, and that nobody finished: it goes on as what it was.
 IF p_what = 'charge' AND o.ending IS NULL AND o.status = 'completed' AND p_more->>'sale' = 'taken over' THEN
  UPDATE public."ListingOffer" SET ending = 'charging', ending_at = o.completed_at, ending_note = jsonb_build_object('what', 'charge', 'by', 'before', 'from', 'pending_pickup') WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending);
 END IF;
 -- Its seller marked the item sold, and the buyer's hold went with that. Saying that it was sold to this buyer is still theirs, for the record.
 IF p_what = 'sell' AND o.status = 'accepted' AND o.ending IN ('letting_go', 'let_go') THEN
  UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('sale_completed_at', stamp) WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text IN ('authorized', 'authorize_pending', 'authorization_failed');
  UPDATE public."ListingOffer" SET status = 'completed', completed_at = at, updated_at = at WHERE id = o.id RETURNING * INTO o;
  UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = l.id;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending, 'back', false, 'late', false, 'held', false);
 END IF;
 -- While nobody knows what became of a charge, whoever goes home without it says so. The seller's word is enough to give everything back, once Stripe
 -- has answered (settle_item_ending). The buyer's alone isn't: a person looks.
 IF o.ending = 'charging' AND (p_what = 'still_have' OR p_what = 'dont_have') THEN
  IF p_what = 'still_have' THEN hand := hand || jsonb_build_object('still_have_at', coalesce(hand->>'still_have_at', stamp));
  ELSIF NOT wrong OR mine THEN hand := hand || jsonb_build_object('problem', coalesce(CASE WHEN mine THEN jsonb_strip_nulls(jsonb_build_object('log', hand->'problem'->'log')) END, '{}'::jsonb) || jsonb_build_object('what', 'not_received', 'by', p_by, 'at', stamp, 'has_it', false)); END IF;
  UPDATE public."ListingOffer" SET handover = hand WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending, 'problem', p_what = 'dont_have');
 END IF;
 -- It was charged, and something is wrong with it after all: for two days, while the seller's money hasn't gone on yet.
 IF p_what = 'problem' AND p_by = 'buyer' AND o.ending = 'charged' AND o.status = 'completed' THEN
  IF o.completed_at < at - interval '48 hours' THEN RETURN jsonb_build_object('error', 'TOO_LATE'); END IF;
  IF NOT wrong THEN UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('problem', jsonb_build_object('what', coalesce(p_why, 'wrong'), 'by', p_by, 'at', stamp, 'has_it', coalesce((p_more->>'has_it')::boolean, false), 'after', true)) WHERE id = o.id RETURNING * INTO o; END IF;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', o.ending_at, 'ending', o.ending, 'problem', true, 'after', true, 'again', wrong);
 END IF;
 -- Somebody was first. What they did is the answer.
 IF o.ending IS NOT NULL OR o.status <> 'accepted' THEN
  RETURN jsonb_build_object('won', false, 'offer', to_jsonb(o), 'title', l.title, 'ending', o.ending, 'at', o.ending_at, 'status', o.status, 'what', o.ending_note->>'what', 'by', o.ending_note->>'by', 'why', o.ending_note->>'why',
   'mine', coalesce(o.ending_note->>'actor' = p_actor_id::text, false));
 END IF;
 money := public.item_offer_money(o);
 card := money->>'state';
 doors := public.item_handover_from(o, money);

 IF p_what = 'dont_have' OR (p_what = 'still_have' AND NOT asked) THEN RETURN jsonb_build_object('error', 'NOT_ASKED'); END IF;
 IF p_what IN ('handed_over', 'open_code', 'problem') AND card <> 'held' THEN RETURN jsonb_build_object('error', 'NO_CARD'); END IF;

 -- Before the handover time nobody can have seen it: that is a cancellation, with its own button.
 IF p_what = 'problem' AND p_by = 'buyer' AND doors > at THEN RETURN jsonb_build_object('error', 'TOO_EARLY', 'from', doors); END IF;
 IF p_what = 'handed_over' THEN
  IF doors IS NULL OR doors > at THEN RETURN jsonb_build_object('error', 'TOO_EARLY', 'from', doors); END IF;
  hand := hand || jsonb_build_object('handed_over_at', coalesce(hand->>'handed_over_at', stamp));
  -- "No, they have it", to a buyer who canceled: nobody's word decides.
  IF asked THEN
   hand := hand || jsonb_build_object('cancel', (hand->'cancel') || jsonb_build_object('answer', 'they_have_it', 'answered_at', stamp));
   IF NOT wrong OR mine THEN hand := hand || jsonb_build_object('problem', coalesce(CASE WHEN mine THEN jsonb_strip_nulls(jsonb_build_object('log', hand->'problem'->'log')) END, '{}'::jsonb) || jsonb_build_object('what', coalesce(hand->'cancel'->>'why', 'canceled'), 'by', hand->'cancel'->>'by', 'at', stamp, 'has_it', false, 'disputed', true)); wrong := true; END IF;
  END IF;
  UPDATE public."ListingOffer" SET handover = hand WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL, 'problem', wrong AND asked);
 END IF;

 IF p_what = 'open_code' THEN
  IF wrong THEN RETURN jsonb_build_object('error', 'PROBLEM'); END IF;
  IF asked THEN RETURN jsonb_build_object('error', 'CODE_CLOSED'); END IF;
  IF hand->'code'->>'locked_at' IS NOT NULL THEN RETURN jsonb_build_object('error', 'CODE_LOCKED'); END IF;
  -- The tries stay, whatever the code is for: a correction doesn't give anybody five more.
  UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('code', jsonb_build_object('opened_at', stamp, 'for', p_more->>'code_for', 'tries', coalesce((hand->'code'->>'tries')::integer, 0), 'round', coalesce((hand->'code'->>'round')::integer, 0))) WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL, 'from', doors);
 END IF;

 IF p_what = 'charge' THEN
  IF l.status::text NOT IN ('active', 'pending_pickup') THEN RETURN jsonb_build_object('error', 'NOT_FOR_SALE'); END IF;
  IF card NOT IN ('held', 'open', 'taking') THEN RETURN jsonb_build_object('error', 'NO_CARD'); END IF;
  -- Nobody is talked into confirming in advance. Without an agreed time their own tap works at any time, as it always did.
  IF doors > at AND (p_more->>'via' = 'code' OR o.terms->'window'->>'start' IS NOT NULL) THEN RETURN jsonb_build_object('error', 'TOO_EARLY', 'from', doors); END IF;
  IF p_more->>'via' = 'code' THEN
   IF wrong THEN RETURN jsonb_build_object('error', 'PROBLEM'); END IF;
   IF hand->'code'->>'locked_at' IS NOT NULL THEN RETURN jsonb_build_object('error', 'CODE_LOCKED'); END IF;
   IF asked OR hand->'code'->>'opened_at' IS NULL OR hand->'code'->>'for' IS DISTINCT FROM p_more->>'code_for' THEN RETURN jsonb_build_object('error', 'CODE_CLOSED'); END IF;
   IF NOT coalesce((p_more->>'code_ok')::boolean, false) THEN
    tries := coalesce((hand->'code'->>'tries')::integer, 0) + 1;
    UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('code', (hand->'code') || jsonb_build_object('tries', tries) || CASE WHEN tries >= 5 THEN jsonb_build_object('locked_at', stamp) ELSE '{}'::jsonb END) WHERE id = o.id;
    RETURN jsonb_build_object('error', CASE WHEN tries >= 5 THEN 'CODE_LOCKED' ELSE 'CODE_WRONG' END, 'left', greatest(5 - tries, 0));
   END IF;
  ELSIF p_by <> 'buyer' OR p_more->>'via' IS DISTINCT FROM 'tap' THEN
   -- Nobody confirms for the buyer: it is their own tap, or the code that only they were shown.
   RAISE EXCEPTION 'end_item_offer: a charge by %', p_by USING ERRCODE = '22023';
  END IF;
  -- Their yes and which sale it is for, on the payment in the same step: a stop right after this is finished by that.
  UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('sale_claimed_at', stamp, 'buyer_confirmed_at', stamp, 'buyer_confirmed_cents', amount_total, 'buyer_confirmed_key', p_more->>'terms_key', 'buyer_confirmed_via', p_more->>'via')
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
  -- Money that was taken, or may be right now, goes back as a refund and never here. (`refund`: the seller calls off a sale that was charged and never
  -- finished. The caller gives the money back.)
  IF card = 'taking' OR (card = 'taken' AND NOT coalesce((p_more->>'refund')::boolean, false)) THEN RETURN jsonb_build_object('error', 'CHARGED'); END IF;
  -- Free, without a reason, for thirty minutes. After that with one, kept as late unless the other side or Pantopus was the reason. A buyer who leaves
  -- because the seller corrected something is never late, by whichever button.
  IF card = 'held' AND p_what = 'let_go' AND p_by IN ('buyer', 'seller') AND at > (money->>'held_at')::timestamptz + interval '30 minutes'
    AND NOT (p_by = 'buyer' AND o.facts_version IS NOT NULL AND public.listing_offer_is_outdated(l, o.facts_version)) THEN
   IF p_why IS NULL THEN RETURN jsonb_build_object('error', 'REASON'); END IF;
   -- Nor is an emergency, or somebody who doesn't feel safe (17-founder-review.md, 2.4).
   late := p_why NOT IN ('changed', 'pantopus', 'emergency', 'safety_concern');
  END IF;
  IF p_what = 'problem' AND coalesce((p_more->>'has_it')::boolean, false) OR (card = 'held' AND (p_what = 'problem' OR p_by IN ('buyer', 'block')) AND (wrong OR hand->>'handed_over_at' IS NOT NULL OR hand->>'received_at' IS NOT NULL)) THEN
   -- They have it (a confirmation whose charge failed says so too), or the seller says so: canceling can't take the money away as well. Somebody looks at it, and the hold stays.
   IF NOT wrong OR mine THEN hand := hand || jsonb_build_object('problem', coalesce(CASE WHEN mine THEN jsonb_strip_nulls(jsonb_build_object('log', hand->'problem'->'log')) END, '{}'::jsonb) || jsonb_build_object('what', coalesce(p_why, 'canceled'), 'by', p_by, 'at', stamp, 'has_it', coalesce((p_more->>'has_it')::boolean, false))); END IF;
   IF asked THEN hand := hand || jsonb_build_object('cancel', (hand->'cancel') || jsonb_build_object('answer', 'problem', 'answered_at', stamp)); END IF;
   UPDATE public."ListingOffer" SET handover = hand WHERE id = o.id RETURNING * INTO o;
   RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL, 'problem', true, 'again', wrong AND NOT mine);
  ELSIF card = 'held' AND (p_what = 'problem' OR p_what = 'let_go' AND p_by IN ('buyer', 'block'))
   AND doors <= at THEN
   -- From the handover time on somebody could take it and then cancel, and the seller would have neither: so the seller is asked whether they still have it.
   -- Without an agreed hour that is from the first minute: the buyer may be standing at the door.
   IF NOT asked THEN UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('cancel', jsonb_strip_nulls(jsonb_build_object('by', p_by, 'actor', p_actor_id, 'why', p_why, 'what', p_what, 'late', CASE WHEN late THEN true END, 'at', stamp))) WHERE id = o.id RETURNING * INTO o; END IF;
   RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', NULL, 'asked', true, 'again', asked);
  END IF;
  IF p_what = 'still_have' THEN
   -- The seller has it: what the buyer asked for happens, as theirs.
   by_whom := hand->'cancel'->>'by'; reason := hand->'cancel'->>'why'; late := coalesce((hand->'cancel'->>'late')::boolean, false);
   hand := hand || jsonb_build_object('cancel', (hand->'cancel') || jsonb_build_object('answer', 'still_here', 'answered_at', stamp));
  END IF;
  IF p_by = 'clock' THEN
   IF card = 'held' THEN
    -- While something is open, or the seller says they gave it away, not before the bank's own end. Else a day after the agreed time, or after the seller
    -- was asked, and never before a whole day with the card held. Without an agreed time and a question only the bank's end counts.
    free := (money->>'ends_at')::timestamptz <= at + interval '1 hour';
    IF NOT coalesce(free, false) AND NOT wrong AND hand->>'handed_over_at' IS NULL AND hand->>'received_at' IS NULL THEN
     free := greatest((o.terms->'window'->>'end')::timestamptz, CASE WHEN asked THEN (hand->'cancel'->>'at')::timestamptz END, CASE WHEN o.terms->'window'->>'end' IS NOT NULL THEN (money->>'held_at')::timestamptz END) + interval '1 day' <= at;
    END IF;
   ELSE free := card = 'none' AND o.accepted_until <= at AND l.status = 'pending_pickup'; END IF;
   IF NOT coalesce(free, false) THEN RETURN jsonb_build_object('error', CASE WHEN card = 'none' THEN 'NOT_DUE' ELSE 'PAYMENT' END); END IF;
  END IF;
  -- (An item sold for cash that its seller takes back: the offer that stood by it ends with that.)
  IF l.status::text IN ('sold', 'traded') AND card = 'none' AND p_why IS DISTINCT FROM 'taken_down' THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
  next := CASE WHEN card IN ('held', 'open', 'taken') THEN 'letting_go' ELSE 'closed' END;
 END IF;

 note := jsonb_strip_nulls(jsonb_build_object('what', CASE WHEN p_what = 'still_have' THEN 'let_go' ELSE p_what END, 'by', by_whom, 'actor', CASE WHEN p_what = 'still_have' THEN hand->'cancel'->'actor' ELSE to_jsonb(p_actor_id) END, 'why', reason, 'from', l.status, 'sold_at', to_jsonb(l.sold_at), 'via', p_more->>'via'))
  -- Whether a card was held at this moment: a page that was only opened, or a card that was declined, never was.
  || jsonb_build_object('held', card = 'held')
  || CASE WHEN late THEN '{"late": true}'::jsonb ELSE '{}'::jsonb END;
 IF p_what = 'sell' AND next = 'letting_go' THEN
  -- Nobody pays this by card any more. Said on the hold as well, in the words the backend before this one reads, so that it could never charge it.
  UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('sale_completed_at', stamp) WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text IN ('authorized', 'authorize_pending', 'authorization_failed');
 END IF;
 IF p_what IN ('charge', 'sell') THEN
  IF wrong THEN hand := hand || jsonb_build_object('problem', (hand->'problem') || jsonb_build_object('solved_at', stamp, 'solved', 'confirmed')); END IF;
  IF asked THEN hand := hand || jsonb_build_object('cancel', (hand->'cancel') || jsonb_build_object('answer', 'confirmed', 'answered_at', stamp)); END IF;
  IF p_what = 'charge' THEN hand := hand || jsonb_build_object('received_at', stamp); END IF;
  IF p_more->>'via' = 'code' THEN hand := hand || jsonb_build_object('code', (hand->'code') || jsonb_build_object('used_at', stamp)); END IF;
  UPDATE public."ListingOffer" SET status = 'completed', completed_at = at, updated_at = at, ending = next, ending_at = at, ending_note = note, handover = nullif(hand, '{}'::jsonb) WHERE id = o.id RETURNING * INTO o;
  UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = l.id;
 ELSE
  UPDATE public."ListingOffer" SET status = CASE WHEN by_whom = 'buyer' THEN 'withdrawn' WHEN by_whom = 'clock' THEN 'expired' ELSE 'declined' END::public.listing_offer_status,
    responded_at = CASE WHEN p_by = 'seller' THEN at ELSE responded_at END, updated_at = at, ending = next, ending_at = at, ending_note = note, handover = nullif(hand, '{}'::jsonb) WHERE id = o.id RETURNING * INTO o;
  IF l.status = 'pending_pickup' AND NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = l.id AND status = 'accepted') THEN
   -- On sale again, unless its seller said why it can't be: it is sold, or it isn't what the page says any more.
   -- No reason, and a private one that is kept as none, is no reason to take it off sale: NULL would be neither yes nor no here.
   back := NOT coalesce(by_whom = 'seller' AND reason IN ('sold_elsewhere', 'broken_or_changed'), false)
    -- Nor by the clock when its buyer said that they have it, and was never charged: its seller puts it back themself, if they still have it.
    AND NOT (p_by = 'clock' AND hand->>'received_at' IS NOT NULL);
   UPDATE public."Listing" SET status = (CASE WHEN back THEN 'active' WHEN reason = 'sold_elsewhere' THEN 'sold' ELSE 'archived' END)::public.listing_status,
     sold_at = CASE WHEN NOT back AND reason = 'sold_elsewhere' THEN at ELSE sold_at END, updated_at = at WHERE id = l.id;
  END IF;
 END IF;
 RETURN jsonb_build_object('won', true, 'offer', to_jsonb(o), 'title', l.title, 'at', at, 'ending', next, 'back', back, 'late', late, 'held', card = 'held');
END $$;

-- An hour that both agree on, while the bank has said yes and nobody has written that down: the hold was asked for with the old one, and would be let go as "changed" (settle_item_hold).
-- It is over in seconds, or two minutes after a stop of the server. 55P03, as for any other moment in which something else is happening with a sale.
CREATE FUNCTION public.guard_item_time_while_asked() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF EXISTS (SELECT FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = NEW.id::text AND dispatch_state = 'claiming') THEN RAISE EXCEPTION 'ITEM_BEING_HELD' USING ERRCODE = '55P03'; END IF;
 RETURN NEW;
END $$;

-- What a round found out about the month of a hold: whether Stripe could say of every payment when it was approved. Kept on the hold (`month`), so that one it couldn't tell us about is
-- asked again until it can, and the first one says when the hold was written down. Answers whether it was written: only what is new is.
CREATE FUNCTION public.note_item_month(p_attempt_id uuid, p_open boolean) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt";
BEGIN
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND provider_kind = 'pantopus_native' FOR UPDATE;
 IF a.id IS NULL OR (SELECT (e->>'open')::boolean FROM jsonb_array_elements(a.events) WITH ORDINALITY x(e, n) WHERE e->>'did' = 'month' ORDER BY n DESC LIMIT 1) IS NOT DISTINCT FROM p_open THEN RETURN false; END IF;
 UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'month', 'at', to_jsonb(clock_timestamp()), 'open', p_open)), updated_at = clock_timestamp() WHERE id = a.id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.end_item_offer(uuid, text, text, uuid, text, jsonb), public.guard_rule_offer(), public.guard_item_time_while_asked(), public.note_item_month(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_item_offer(uuid, text, text, uuid, text, jsonb), public.note_item_month(uuid, boolean) TO service_role;

-- The only table that people are using, last and alone.
CREATE TRIGGER guard_item_time_while_asked BEFORE UPDATE OF terms ON public."ListingOffer" FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.terms->'window' IS DISTINCT FROM OLD.terms->'window') EXECUTE FUNCTION public.guard_item_time_while_asked();
COMMIT;
