-- Backwards compatible: yes. Four new functions, one new trigger that does nothing while `deal_negotiation` is off for everyone, a wider check of
-- what a step may hold, and the note about sales by hand, which now also ends or settles a negotiation about the item. No table, column or
-- row changes. Apply after 20261229000130_item_goals.sql and before the backend that uses it.
-- A negotiation about an item is the same DealThread as one about a task: at most four offers, nothing binding, one for a pair and an item
-- for good. The seller owns the item (owner_side); the buyer sends the settled terms as a ListingOffer, and the seller accepts that by today's
-- step. What it holds and why: docs/product/deal-agent/04-storage-proposal.md and 07-items-contract.md, section 9.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A step may now also hold an item's terms: these keys and nothing else. No words of a person, no limit, no address.
CREATE OR REPLACE FUNCTION public.deal_terms_ok(p_intent text, p_terms jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(CASE
  WHEN p_terms IS NULL OR jsonb_typeof(p_terms) <> 'object' THEN false
  WHEN p_intent IN ('agree', 'pass') THEN p_terms = '{}'::jsonb
  WHEN p_intent = 'proposal' AND p_terms ? 'handoff' THEN
   p_terms - ARRAY['schema', 'currency', 'total_cents', 'item_cents', 'delivery_cents', 'handoff', 'window', 'loading', 'reason_codes'] = '{}'::jsonb
   AND coalesce(p_terms->>'currency' = 'USD', false) AND coalesce(p_terms->>'handoff' IN ('pickup', 'delivery'), false)
   AND coalesce(p_terms->>'total_cents' ~ '^[1-9][0-9]{1,7}$' AND p_terms->>'item_cents' ~ '^[1-9][0-9]{1,7}$' AND p_terms->>'delivery_cents' ~ '^[0-9]{1,8}$', false)
   AND (p_terms->>'total_cents')::bigint = (p_terms->>'item_cents')::bigint + (p_terms->>'delivery_cents')::bigint
   AND (jsonb_typeof(p_terms->'window') = 'null' OR coalesce((p_terms->'window') - ARRAY['start', 'end', 'zone'] = '{}'::jsonb AND (p_terms->'window') ?& ARRAY['start', 'end', 'zone'], false))
   AND (jsonb_typeof(p_terms->'loading') = 'null' OR coalesce(p_terms->>'loading' IN ('buyer', 'seller'), false))
   AND coalesce(jsonb_typeof(p_terms->'reason_codes') = 'array', false) AND jsonb_array_length(p_terms->'reason_codes') <= 8
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'reason_codes') a WHERE coalesce(a #>> '{}' !~ '^[A-Z_]{3,40}$', true))
  WHEN p_intent = 'question' THEN p_terms - ARRAY['schema', 'ask'] = '{}'::jsonb AND coalesce(jsonb_typeof(p_terms->'ask') = 'array', false)
   AND jsonb_array_length(p_terms->'ask') BETWEEN 1 AND 8
   AND NOT jsonb_path_exists(p_terms, '$.ask[*] ? (@.type() != "object" || !(@.kind == "scope" || @.kind == "supplies" || @.kind == "time" || @.kind == "duration"))')
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'ask') a WHERE a - ARRAY['kind', 'key'] <> '{}'::jsonb)
  ELSE p_terms - ARRAY['schema', 'currency', 'total_cents', 'duration_minutes', 'window', 'answers', 'extras', 'reason_codes'] = '{}'::jsonb
   AND p_terms->>'currency' = 'USD'
   AND coalesce(p_terms->>'total_cents' ~ '^[1-9][0-9]{1,7}$', false)
   AND (jsonb_typeof(p_terms->'duration_minutes') = 'null' OR coalesce(p_terms->>'duration_minutes' ~ '^[1-9][0-9]{0,3}$', false))
   AND (jsonb_typeof(p_terms->'window') = 'null' OR coalesce((p_terms->'window') - ARRAY['start', 'end', 'zone'] = '{}'::jsonb
     AND (p_terms->'window') ?& ARRAY['start', 'end', 'zone'], false))
   AND coalesce(jsonb_typeof(p_terms->'answers') = 'array' AND jsonb_typeof(p_terms->'extras') = 'array' AND jsonb_typeof(p_terms->'reason_codes') = 'array', false)
   AND jsonb_array_length(p_terms->'answers') <= 6 AND jsonb_array_length(p_terms->'extras') <= 4 AND jsonb_array_length(p_terms->'reason_codes') <= 8
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'answers') a WHERE a - ARRAY['key', 'answer'] <> '{}'::jsonb
     OR a->>'answer' IS NULL OR a->>'answer' NOT IN ('included', 'excluded', 'poster', 'unsure'))
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'extras') a WHERE a - ARRAY['key', 'quantity', 'payer', 'amount_cents'] <> '{}'::jsonb)
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'reason_codes') a WHERE coalesce(a #>> '{}' !~ '^[A-Z_]{3,40}$', true))
 END, false)
$$;

-- Whether an item isn't what it was at this version, for people who agree on it: something corrected, or other hours, another delivery.
-- A fact that was only added, and another asking price, change nothing that was offered.
CREATE FUNCTION public.deal_item_moved(l public."Listing", p_version integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM jsonb_each(coalesce(l.facts_changed, '{}'::jsonb)) c
  WHERE greatest(public.listing_review_version(c.value), CASE WHEN c.key = 'handoff' THEN (c.value->>'v')::integer END) > p_version)
$$;

-- What both functions check of an item and its two people before a step. NULL: go ahead.
CREATE FUNCTION public.deal_item_refusal(l public."Listing", p_buyer uuid, p_facts_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF l.status IS DISTINCT FROM 'active' OR coalesce(l.expires_at <= clock_timestamp(), false) THEN RETURN 'CLOSED'; END IF;
 IF coalesce(l.is_wanted, false) OR coalesce(l.is_free, false) OR l.listing_type IN ('wanted_request', 'free_item') OR coalesce(l.price, 0) <= 0 THEN RETURN 'NO_COUNTER'; END IF;
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = l.user_id AND blocked_user_id = p_buyer) OR (blocker_user_id = p_buyer AND blocked_user_id = l.user_id)) THEN RETURN 'BLOCKED'; END IF;
 IF l.facts_version <> p_facts_version THEN RETURN 'FACTS_CHANGED'; END IF;
 RETURN NULL;
END $$;

-- Whether an instruction may act on this item right now (deal_rule_may_act), is a buyer's or this item's seller's, and was read for the item
-- as it is: the seller's also for its price.
CREATE FUNCTION public.deal_item_rule_may_act(p_rule_id uuid, p_rule_revision integer, p_subject_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 RETURN public.deal_rule_may_act(p_rule_id, p_rule_revision, p_subject_id) AND EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = p_rule_id
  AND (r.config->>'role' = 'buyer' OR (r.config->>'role' = 'seller' AND r.config->>'listing_id' = p_subject_id::text)));
END $$;
CREATE FUNCTION public.deal_item_rule_is_current(p_rule_id uuid, l public."Listing") RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = p_rule_id AND (r.config->>'role' = 'buyer'
  OR (r.config->>'item_key' ~ '^[0-9]{1,9}$' AND NOT public.deal_item_moved(l, (r.config->>'item_key')::integer) AND r.config->>'ask_cents' = round(l.price * 100)::bigint::text)))
$$;

-- Whether an offer says exactly what was agreed: the price and its parts, how, when, and who loads.
CREATE FUNCTION public.deal_offer_is_as_agreed(p_terms jsonb, o public."ListingOffer") RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(o.terms IS NOT NULL AND round(o.amount * 100)::bigint = (p_terms->>'total_cents')::bigint AND (o.terms->>'delivery_cents')::bigint = (p_terms->>'delivery_cents')::bigint
  AND o.terms->>'handoff' = p_terms->>'handoff' AND o.terms->>'loading' IS NOT DISTINCT FROM p_terms->>'loading'
  AND (o.terms->'window'->>'start')::timestamptz IS NOT DISTINCT FROM (p_terms->'window'->>'start')::timestamptz AND (o.terms->'window'->>'end')::timestamptz IS NOT DISTINCT FROM (p_terms->'window'->>'end')::timestamptz, false)
$$;

-- Writes one offer about an item. p_expected_revision 0 opens the thread: a buyer with a first offer, or the seller with an answer to an offer
-- that waits (p_opening: { offer_id, offer_updated_at, terms, digest }), which then counts as the buyer's first turn. It never writes a
-- ListingOffer. Locks, always in this order: the sender's instruction, the item, the buyer's offer, the thread, claims.
CREATE FUNCTION public.propose_item_deal(p_listing_id uuid, p_sender uuid, p_counterparty uuid, p_expected_revision integer, p_request_id uuid, p_terms jsonb, p_digest text, p_facts_version integer,
  p_expires_at timestamptz, p_rule_id uuid, p_rule_revision integer, p_opening jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; t public."DealThread"; last public."DealProposal"; done public."DealProposal"; made public."DealProposal";
 buyer uuid; owns boolean; mine text; refusal text; has_offer boolean; ends timestamptz; starts timestamptz;
BEGIN
 IF p_rule_id IS NOT NULL AND NOT public.deal_item_rule_may_act(p_rule_id, p_rule_revision, p_listing_id) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = p_listing_id FOR UPDATE;
 IF NOT FOUND OR p_sender = p_counterparty OR l.user_id NOT IN (p_sender, p_counterparty) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 owns := l.user_id = p_sender;
 buyer := CASE WHEN owns THEN p_counterparty ELSE p_sender END;
 SELECT * INTO o FROM public."ListingOffer" WHERE listing_id = l.id AND buyer_id = buyer AND status IN ('pending', 'countered', 'accepted', 'completed')
  AND (status NOT IN ('pending', 'countered') OR expires_at IS NULL OR expires_at > clock_timestamp()) ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 has_offer := FOUND;
 SELECT * INTO t FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = l.id
  AND least(opener_id, responder_id) = least(p_sender, p_counterparty) AND greatest(opener_id, responder_id) = greatest(p_sender, p_counterparty) FOR UPDATE;
 -- The same tap again: what it did the first time. Under the lock, so two at once can't both be first.
 SELECT * INTO done FROM public."DealProposal" WHERE sender_id = p_sender AND request_id = p_request_id;
 IF FOUND THEN
  IF done.thread_id IS DISTINCT FROM t.id OR done.intent <> 'proposal' OR done.terms_digest <> p_digest THEN RETURN jsonb_build_object('error', 'REQUEST_REUSED'); END IF;
  RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(done), 'reused', true);
 END IF;
 -- One that ended says only that, before anything else is looked at: a block reads like any other end.
 IF t.state NOT IN ('open', 'agreed') THEN RETURN jsonb_build_object('error', 'OVER', 'thread', to_jsonb(t)); END IF;
 refusal := public.deal_item_refusal(l, buyer, p_facts_version);
 IF refusal IS NOT NULL THEN RETURN jsonb_build_object('error', refusal); END IF;
 IF p_rule_id IS NOT NULL AND NOT public.deal_item_rule_is_current(p_rule_id, l) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 IF has_offer AND o.status IN ('accepted', 'completed') THEN RETURN jsonb_build_object('error', 'BOOKING_BEGUN'); END IF;
 IF has_offer AND o.status = 'countered' THEN RETURN jsonb_build_object('error', 'COUNTER_WAITING'); END IF;
 starts := (p_terms->'window'->>'start')::timestamptz;
 IF starts <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'TIME_PASSED'); END IF;
 -- Pantopus says nothing more about an item that is as good as settled with someone else: to nobody new, and to nobody for its seller.
 IF p_rule_id IS NOT NULL AND (owns OR t.id IS NULL) AND EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'listing' AND subject_id = l.id AND state <> 'released'
   AND claimant_id <> buyer AND (expires_at IS NULL OR expires_at > clock_timestamp())) THEN RETURN jsonb_build_object('error', 'TAKEN'); END IF;

 IF t.id IS NULL THEN
  IF p_expected_revision <> 0 THEN RETURN jsonb_build_object('error', 'STALE'); END IF;
  ends := least(l.expires_at, clock_timestamp() + interval '7 days');
  IF owns THEN
   IF NOT has_offer OR p_opening IS NULL OR o.terms IS NULL THEN RETURN jsonb_build_object('error', 'NO_BID'); END IF;
   IF o.id::text IS DISTINCT FROM p_opening->>'offer_id' OR o.updated_at IS DISTINCT FROM (p_opening->>'offer_updated_at')::timestamptz THEN RETURN jsonb_build_object('error', 'BID_CHANGED'); END IF;
   IF p_digest = p_opening->>'digest' THEN RETURN jsonb_build_object('error', 'REPEAT'); END IF;
   ends := least(ends, o.expires_at);
  ELSIF has_offer THEN RETURN jsonb_build_object('error', 'BID_STANDS');
  END IF;
  INSERT INTO public."DealThread" (subject_kind, subject_id, opener_id, responder_id, owner_side, expires_at) VALUES ('listing', l.id, buyer, l.user_id, 'responder', ends) RETURNING * INTO t;
  IF owns THEN
   INSERT INTO public."DealProposal" (thread_id, revision, intent, turn, sender_id, side, origin, terms, terms_digest, facts_version, request_id, expires_at, created_at)
    VALUES (t.id, 1, 'proposal', 1, buyer, 'opener', 'bid', p_opening->'terms', p_opening->>'digest', o.facts_version, gen_random_uuid(), ends, o.created_at) RETURNING * INTO last;
   t.revision := 1; t.turns_used := 1;
  END IF;
 ELSE
  mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
  IF p_expected_revision = 0 THEN RETURN jsonb_build_object('error', 'EXISTS', 'thread', to_jsonb(t)); END IF;
  IF t.state <> 'open' THEN RETURN jsonb_build_object('error', 'AGREED', 'thread', to_jsonb(t)); END IF;
  IF t.revision <> p_expected_revision THEN RETURN jsonb_build_object('error', 'STALE', 'thread', to_jsonb(t)); END IF;
  IF t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'EXPIRED', 'thread', to_jsonb(t)); END IF;
  IF p_rule_id IS NOT NULL AND (CASE mine WHEN 'opener' THEN t.manual_opener_at ELSE t.manual_responder_at END) IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
  SELECT * INTO last FROM public."DealProposal" WHERE thread_id = t.id ORDER BY revision DESC LIMIT 1;
 END IF;
 mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
 IF last.id IS NOT NULL AND last.side = mine THEN RETURN jsonb_build_object('error', 'NOT_YOUR_TURN', 'thread', to_jsonb(t)); END IF;
 IF t.turns_used >= 4 THEN RETURN jsonb_build_object('error', 'NO_TURNS', 'thread', to_jsonb(t)); END IF;
 IF EXISTS (SELECT FROM public."DealProposal" WHERE thread_id = t.id AND intent = 'proposal' AND terms_digest = p_digest) THEN RETURN jsonb_build_object('error', 'REPEAT', 'thread', to_jsonb(t)); END IF;
 INSERT INTO public."DealProposal" (thread_id, revision, replaces, intent, turn, sender_id, side, origin, rule_id, rule_revision, terms, terms_digest, facts_version, request_id, expires_at)
  VALUES (t.id, t.revision + 1, nullif(t.revision, 0), 'proposal', t.turns_used + 1, p_sender, mine, CASE WHEN p_rule_id IS NULL THEN 'person' ELSE 'agent' END, p_rule_id, p_rule_revision,
   p_terms, p_digest, p_facts_version, p_request_id, least(p_expires_at, t.expires_at, starts)) RETURNING * INTO made;
 -- A step by hand is a take-over: Pantopus says nothing more for that person here. So is an offer they had sent themselves.
 UPDATE public."DealThread" SET revision = made.revision, turns_used = made.turn, updated_at = clock_timestamp(),
   manual_opener_at = CASE WHEN (p_rule_id IS NULL AND mine = 'opener') OR last.origin = 'bid' THEN coalesce(manual_opener_at, clock_timestamp()) ELSE manual_opener_at END,
   manual_responder_at = CASE WHEN p_rule_id IS NULL AND mine = 'responder' THEN coalesce(manual_responder_at, clock_timestamp()) ELSE manual_responder_at END
  WHERE id = t.id RETURNING * INTO t;
 RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(made), 'reused', false);
END $$;

-- A yes to the newest offer, or a pass. A yes is for discussion: it sells nothing, and holds the item, and the buyer's goal when their
-- instruction speaks here, for a day at most. One goal never holds two items. Anyone may pass until a sale stands on it.
CREATE FUNCTION public.answer_item_deal(p_thread_id uuid, p_expected_revision integer, p_sender uuid, p_request_id uuid, p_answer text, p_facts_version integer, p_rule_id uuid, p_rule_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; t public."DealThread"; last public."DealProposal"; done public."DealProposal"; made public."DealProposal"; buyer uuid; subject uuid; mine text; refusal text; until timestamptz; goal uuid; failed text := 'TAKEN';
BEGIN
 IF p_answer NOT IN ('agree', 'pass') THEN RETURN jsonb_build_object('error', 'NOT_SUPPORTED'); END IF;
 SELECT subject_id, CASE WHEN owner_side = 'opener' THEN responder_id ELSE opener_id END INTO subject, buyer FROM public."DealThread"
  WHERE id = p_thread_id AND subject_kind = 'listing' AND p_sender IN (opener_id, responder_id);
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p_rule_id IS NOT NULL AND NOT public.deal_item_rule_may_act(p_rule_id, p_rule_revision, subject) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = subject FOR UPDATE;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = subject AND buyer_id = buyer ORDER BY id FOR UPDATE;
 SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id FOR UPDATE;
 SELECT * INTO done FROM public."DealProposal" WHERE sender_id = p_sender AND request_id = p_request_id;
 IF FOUND THEN
  IF done.thread_id <> t.id OR done.intent <> p_answer THEN RETURN jsonb_build_object('error', 'REQUEST_REUSED'); END IF;
  RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(done), 'reused', true);
 END IF;
 IF t.state NOT IN ('open', 'agreed') THEN RETURN jsonb_build_object('error', 'OVER', 'thread', to_jsonb(t)); END IF;
 IF t.revision <> p_expected_revision THEN RETURN jsonb_build_object('error', 'STALE', 'thread', to_jsonb(t)); END IF;
 mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
 IF p_rule_id IS NOT NULL AND (CASE mine WHEN 'opener' THEN t.manual_opener_at ELSE t.manual_responder_at END) IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO last FROM public."DealProposal" WHERE thread_id = t.id ORDER BY revision DESC LIMIT 1;
 IF EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = l.id AND buyer_id = buyer AND status = 'accepted') THEN RETURN jsonb_build_object('error', 'BOOKING_BEGUN', 'thread', to_jsonb(t)); END IF;
 IF p_answer = 'agree' THEN
  IF t.state = 'agreed' THEN RETURN jsonb_build_object('error', 'AGREED', 'thread', to_jsonb(t)); END IF;
  refusal := public.deal_item_refusal(l, buyer, p_facts_version);
  IF refusal IS NOT NULL THEN RETURN jsonb_build_object('error', refusal, 'thread', to_jsonb(t)); END IF;
  IF p_rule_id IS NOT NULL AND NOT public.deal_item_rule_is_current(p_rule_id, l) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
  IF last.side = mine THEN RETURN jsonb_build_object('error', 'NOT_YOUR_TURN', 'thread', to_jsonb(t)); END IF;
  -- The offer was about the item as it was then.
  IF public.deal_item_moved(l, last.facts_version) THEN RETURN jsonb_build_object('error', 'FACTS_CHANGED', 'thread', to_jsonb(t)); END IF;
  IF last.expires_at <= clock_timestamp() OR t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'EXPIRED', 'thread', to_jsonb(t)); END IF;
  IF jsonb_typeof(last.terms->'window') = 'null' THEN RETURN jsonb_build_object('error', 'UNSAID', 'thread', to_jsonb(t)); END IF;
  until := least(l.expires_at, clock_timestamp() + interval '24 hours', (last.terms->'window'->>'start')::timestamptz);
  -- The buyer's instruction, if one spoke here at all: also when this yes is their own tap, it is the one thing that goal was for.
  goal := coalesce(CASE WHEN p_sender = buyer THEN p_rule_id END, (SELECT p.rule_id FROM public."DealProposal" p WHERE p.thread_id = t.id AND p.side <> t.owner_side AND p.rule_id IS NOT NULL ORDER BY p.revision DESC LIMIT 1));
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state = 'held' AND expires_at <= clock_timestamp()
    AND ((subject_kind = 'listing' AND subject_id = l.id) OR (goal IS NOT NULL AND rule_id = goal))), 'expired');
  BEGIN
   INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, thread_id, proposal_revision, operation_id, expires_at) VALUES ('item', buyer, 'listing', l.id, t.id, last.revision, p_request_id, until);
   failed := 'GOAL_TAKEN';
   IF goal IS NOT NULL THEN
    INSERT INTO public."DealClaim" (kind, claimant_id, rule_id, subject_kind, subject_id, thread_id, proposal_revision, operation_id, expires_at) VALUES ('goal', buyer, goal, 'listing', l.id, t.id, last.revision, p_request_id, until);
   END IF;
  EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error', failed, 'thread', to_jsonb(t));
  END;
 END IF;
 INSERT INTO public."DealProposal" (thread_id, revision, replaces, intent, sender_id, side, origin, rule_id, rule_revision, terms, terms_digest, facts_version, request_id, expires_at)
  VALUES (t.id, t.revision + 1, t.revision, p_answer, p_sender, mine, CASE WHEN p_rule_id IS NULL THEN 'person' ELSE 'agent' END, p_rule_id, p_rule_revision, '{}'::jsonb, p_answer, p_facts_version, p_request_id, coalesce(until, t.expires_at)) RETURNING * INTO made;
 UPDATE public."DealThread" SET revision = made.revision, updated_at = clock_timestamp(),
   manual_opener_at = CASE WHEN p_rule_id IS NULL AND mine = 'opener' THEN coalesce(manual_opener_at, clock_timestamp()) ELSE manual_opener_at END,
   manual_responder_at = CASE WHEN p_rule_id IS NULL AND mine = 'responder' THEN coalesce(manual_responder_at, clock_timestamp()) ELSE manual_responder_at END,
   agreed_revision = CASE WHEN p_answer = 'agree' THEN last.revision ELSE agreed_revision END, state = CASE WHEN p_answer = 'agree' THEN 'agreed' ELSE state END,
   expires_at = coalesce(until, expires_at) WHERE id = t.id;
 IF p_answer = 'pass' THEN PERFORM public.deal_end_thread(t.id, 'passed', 'passed'); END IF;
 SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id;
 RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(made), 'reused', false);
END $$;

-- What people do by hand, in any app. It only takes note: whatever goes wrong in here never stops an offer or a sale.
CREATE OR REPLACE FUNCTION public.note_listing_offer_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE was text := ''; now_is text := ''; o public."ListingOffer"; t public."DealThread"; other record; agreed jsonb; same boolean := false; changed boolean;
BEGIN
 IF TG_OP = 'DELETE' THEN o := OLD; ELSE o := NEW; now_is := NEW.status::text; END IF;
 IF TG_OP <> 'INSERT' THEN was := OLD.status::text; END IF;
 changed := TG_OP = 'INSERT';
 IF TG_OP = 'UPDATE' THEN changed := NEW.amount IS DISTINCT FROM OLD.amount OR NEW.terms IS DISTINCT FROM OLD.terms; END IF;
 IF now_is = was AND NOT changed THEN RETURN NULL; END IF;
 IF NOT public.deal_note_needed('listing', o.listing_id, o.buyer_id) THEN RETURN NULL; END IF;
 SELECT * INTO t FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = o.listing_id AND o.buyer_id IN (opener_id, responder_id) FOR UPDATE;
 IF t.agreed_revision IS NOT NULL THEN
  SELECT terms INTO agreed FROM public."DealProposal" WHERE thread_id = t.id AND revision = t.agreed_revision;
  same := public.deal_offer_is_as_agreed(agreed, o);
 END IF;
 IF now_is = 'accepted' AND was NOT IN ('accepted', 'completed') THEN
  -- One winner: every other negotiation about it ends, and what it held is let go.
  FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = o.listing_id AND state IN ('open', 'agreed') AND id IS DISTINCT FROM t.id ORDER BY id LOOP
   PERFORM public.deal_end_thread(other.id, 'closed', 'taken');
  END LOOP;
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'listing' AND subject_id = o.listing_id AND state <> 'released'), 'taken');
  INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, state, offer_id, thread_id) VALUES ('item', o.buyer_id, 'listing', o.listing_id, true, 'firm', o.id, t.id);
  UPDATE public."DealClaim" SET state = 'firm', offer_id = o.id, expires_at = NULL, updated_at = clock_timestamp() WHERE kind = 'goal' AND thread_id = t.id AND state = 'held';
  IF t.state = 'agreed' AND same THEN UPDATE public."DealThread" SET state = 'committed', updated_at = clock_timestamp() WHERE id = t.id;
  ELSIF t.id IS NOT NULL THEN PERFORM public.deal_end_thread(t.id, 'closed', 'booked'); END IF;
  RETURN NULL;
 END IF;
 IF was IN ('accepted', 'completed') THEN
  IF now_is NOT IN ('accepted', 'completed') THEN PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE offer_id = o.id AND state <> 'released'), CASE WHEN now_is = '' THEN 'deleted' ELSE now_is END); END IF;
  RETURN NULL;
 END IF;
 IF t.id IS NULL OR t.state NOT IN ('open', 'agreed') OR now_is = 'expired' THEN RETURN NULL; END IF;
 IF now_is = 'pending' AND t.state = 'agreed' AND same THEN
  -- The offer that was agreed is sent: it waits as long as any offer does, and the hold with it.
  UPDATE public."DealThread" SET expires_at = coalesce(o.expires_at, expires_at), updated_at = clock_timestamp() WHERE id = t.id RETURNING expires_at INTO t.expires_at;
  UPDATE public."DealClaim" SET expires_at = t.expires_at, updated_at = clock_timestamp() WHERE thread_id = t.id AND state = 'held';
 ELSIF changed OR now_is IN ('countered', 'withdrawn', 'declined', '') THEN
  PERFORM public.deal_end_thread(t.id, 'closed', 'by_hand');
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'An offer was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
-- Replaced, not dropped: a dropped trigger makes Supabase lock its sign-in tables until the step ends.
CREATE OR REPLACE TRIGGER note_listing_offer_for_deals AFTER INSERT OR UPDATE OF status, amount, terms OR DELETE ON public."ListingOffer"
 FOR EACH ROW EXECUTE FUNCTION public.note_listing_offer_for_deals();

CREATE FUNCTION public.note_listing_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE other record;
BEGIN
 IF TG_OP = 'DELETE' THEN
  IF NOT public.deal_note_needed('listing', OLD.id, OLD.user_id) THEN RETURN NULL; END IF;
  DELETE FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = OLD.id AND state <> 'committed';
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'listing' AND subject_id = OLD.id AND state <> 'released'), 'deleted');
  RETURN NULL;
 END IF;
 IF NEW.status IS NOT DISTINCT FROM OLD.status OR NOT public.deal_note_needed('listing', NEW.id, NEW.user_id) THEN RETURN NULL; END IF;
 -- On sale again, also after a sale that didn't stand: nobody has it any more.
 IF NEW.status = 'active' THEN
  PERFORM public.deal_let_go(ARRAY(SELECT c.id FROM public."DealClaim" c WHERE c.kind = 'item' AND c.subject_kind = 'listing' AND c.subject_id = NEW.id AND c.state = 'firm'
    AND NOT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.id = c.offer_id AND x.status = 'accepted')), 'back_on_sale');
  RETURN NULL;
 END IF;
 -- On hold is a yes to an offer, which ends the others with its own words.
 IF NEW.status = 'pending_pickup' THEN RETURN NULL; END IF;
 FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = NEW.id AND state IN ('open', 'agreed') ORDER BY id LOOP
  PERFORM public.deal_end_thread(other.id, 'closed', CASE WHEN NEW.status = 'sold' THEN 'taken' ELSE 'subject_closed' END);
 END LOOP;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A listing was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER note_listing_for_deals AFTER UPDATE OF status OR DELETE ON public."Listing"
 FOR EACH ROW EXECUTE FUNCTION public.note_listing_for_deals();

-- What a note missed (it may never stop a sale, so it can be lost): the items and the offers themselves say how things stand.
-- expire_deals ends what ran out, of both kinds.
CREATE FUNCTION public.settle_item_deals(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE row record; n integer := 0;
BEGIN
 FOR row IN SELECT d.id, i.status, a.buyer_id AS winner, CASE WHEN d.owner_side = 'opener' THEN d.responder_id ELSE d.opener_id END AS buyer
   FROM public."DealThread" d LEFT JOIN public."Listing" i ON i.id = d.subject_id LEFT JOIN public."ListingOffer" a ON a.listing_id = i.id AND a.status = 'accepted'
   WHERE d.subject_kind = 'listing' AND d.state IN ('open', 'agreed') AND i.status IS DISTINCT FROM 'active' LIMIT least(p_limit, 1000) FOR UPDATE OF d SKIP LOCKED LOOP
  IF public.deal_end_thread(row.id, 'closed', CASE WHEN row.winner = row.buyer THEN 'booked' WHEN row.winner IS NOT NULL OR row.status = 'sold' THEN 'taken' ELSE 'subject_closed' END) THEN n := n + 1; END IF;
 END LOOP;
 PERFORM public.deal_let_go(ARRAY(SELECT c.id FROM public."DealClaim" c WHERE c.state <> 'released' AND c.offer_id IS NOT NULL
   AND NOT EXISTS (SELECT FROM public."ListingOffer" x LEFT JOIN public."Listing" i ON i.id = x.listing_id WHERE x.id = c.offer_id AND (x.status = 'accepted' OR (x.status = 'completed' AND i.status IS DISTINCT FROM 'active'))) ORDER BY c.id LIMIT 1000 FOR UPDATE SKIP LOCKED), 'settled');
 RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.deal_item_moved(public."Listing", integer), public.deal_item_refusal(public."Listing", uuid, integer), public.deal_item_rule_may_act(uuid, integer, uuid), public.deal_item_rule_is_current(uuid, public."Listing"),
 public.deal_offer_is_as_agreed(jsonb, public."ListingOffer"), public.propose_item_deal(uuid, uuid, uuid, integer, uuid, jsonb, text, integer, timestamptz, uuid, integer, jsonb),
 public.answer_item_deal(uuid, integer, uuid, uuid, text, integer, uuid, integer), public.note_listing_for_deals(), public.note_listing_offer_for_deals(), public.settle_item_deals(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.propose_item_deal(uuid, uuid, uuid, integer, uuid, jsonb, text, integer, timestamptz, uuid, integer, jsonb),
 public.answer_item_deal(uuid, integer, uuid, uuid, text, integer, uuid, integer), public.settle_item_deals(integer) TO service_role;
COMMIT;
