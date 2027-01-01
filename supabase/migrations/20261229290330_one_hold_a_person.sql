-- It stands on 20261229290107_item_holds_for_everybody.sql.
--
-- Two things that have to be so before Pantopus may book a helper by itself, too (docs/product/deal-agent/21-hiring-hold-contract.md, S3 and S4). Nothing that anybody sees changes with them:
-- 1. One person's automatic holds wait for each other whatever they are for. Until now they did on the person's mandate for shopping, and hiring has one of its own.
-- 2. The switch for things ends only permissions for things.
--
-- Backwards compatible: yes. Three functions are replaced under the same names, signatures and answers, each but for one line; one is new. No table, column or row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- One automatic hold of a person after the other, whatever it is for, so that the month and the one open hold are counted right. For whoever sets one aside or writes down what the bank said: right after
-- the switch, and before any row. So nobody who has a row ever waits for this, and it can't stand in the way of what else locks a person's settings or an instruction, in whichever order.
CREATE FUNCTION public.one_hold_at_a_time(p_user_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT pg_advisory_xact_lock(hashtextextended('automatic hold of ' || p_user_id::text, 0));
$$;

-- As in 20261229290107_item_holds_for_everybody.sql, with that lock.
CREATE OR REPLACE FUNCTION public.reserve_item_hold(p_watch_id uuid, p_offer_id uuid, p_total_cents integer, p_key text, p_why text DEFAULT NULL, p_idle uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; c public."PaymentMethod";
 paused timestamptz; at timestamptz; per jsonb; clock jsonb; spent jsonb; starts timestamptz; ends timestamptz; most integer; month_most integer; item uuid; snapshot jsonb; person uuid;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 SELECT user_id, (permission->>'rule_id')::uuid INTO person, item FROM public."AgentWatch" WHERE id = p_watch_id;
 PERFORM public.one_hold_at_a_time(person);
 -- After the waits for these, not before them.
 at := clock_timestamp();
 IF s.id IS NULL OR person IS NULL OR NOT public.item_holds_on(person) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 IF p_total_cents IS NULL OR p_offer_id IS NULL OR nullif(btrim(p_key), '') IS NULL OR NOT public.item_permission_is_whole((SELECT permission FROM public."AgentWatch" WHERE id = p_watch_id)) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_BROKEN'); END IF;
 -- Somebody who never changed a setting has no row there: it is made first, as it reads without one, so that a pause in this moment has something to wait for.
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (person) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = person FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = item AND user_id = person FOR UPDATE;
 -- One for a person: from here on their holds go one after another, also those of two searches or two phones, so that the month and the one open hold are counted right.
 SELECT x.* INTO m FROM public."AgentSpendMandate" x JOIN public."AgentWatch" y ON y.mandate_id = x.id WHERE y.id = p_watch_id FOR UPDATE OF x;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = p_watch_id FOR UPDATE;
 per := w.permission;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.config->>'role' IS DISTINCT FROM 'buyer' OR r.config->>'repeat_id' IS NOT NULL OR r.revision IS DISTINCT FROM (per->>'rule_revision')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 IF m.id IS NULL OR m.user_id <> person OR m.identity_context <> 'personal' OR m.category <> 'shopping' OR m.seller_scope <> 'public_listings' OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off'
  -- A day and a week of its own, where somebody has set them.
  OR m.daily_cap_cents < p_total_cents + public.item_mandate_spent(m.id, at - interval '1 day', p_key) OR m.rolling_7d_cap_cents < p_total_cents + public.item_mandate_spent(m.id, at - interval '7 days', p_key) THEN RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF'); END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE idempotency_key = p_key FOR UPDATE;
 IF a.id IS NOT NULL AND (a.watch_id <> w.id OR a.provider_ref IS DISTINCT FROM p_offer_id::text OR a.reserved_cents <> p_total_cents OR a.reservation_state <> 'reserved' OR a.dispatch_state <> 'claiming') THEN
  RETURN jsonb_build_object('ok', false, 'code', 'SENT'); -- done with already, or another one's key
 END IF;
 IF w.status <> 'active' OR NOT public.hold_switch_since(person, w.created_at) OR least(w.expires_at, (per->>'until')::timestamptz) <= at OR EXISTS (SELECT FROM public."AgentAttempt" WHERE watch_id = w.id AND reservation_state <> 'none' AND id IS DISTINCT FROM a.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 IF EXISTS (SELECT FROM public."AgentAttempt" WHERE user_id = person AND reservation_state = 'reserved' AND processor_payment_state IN ('none', 'pending_verification', 'authorized') AND id IS DISTINCT FROM a.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'ONE_OPEN'); END IF;
 -- The bank takes a moment: one that is asked in the last two minutes is always confirmed too late.
 clock := public.item_hold_window(per, at);
 IF (clock->>'ok')::boolean THEN clock := public.item_hold_window(per, at + interval '2 minutes'); END IF;
 IF NOT (clock->>'ok')::boolean THEN RETURN jsonb_build_object('ok', false, 'code', 'HOURS', 'next', clock->'next'); END IF;

 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 -- The seller has said yes to exactly this, and nothing has ended it.
 IF o.id IS NULL OR o.buyer_id <> person OR o.status <> 'accepted' OR o.ending IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_ACCEPTED'); END IF;
 IF o.sent_by_rule IS NULL OR o.sent_by_revision IS NULL OR o.sent_by_rule <> r.id OR o.sent_by_revision <> (per->>'rule_revision')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_OURS'); END IF;
 -- For sale to everybody, and to keep: one that was made a private match, or put away, isn't `pending_pickup` any more.
 IF l.status::text <> 'pending_pickup' OR coalesce(l.listing_type::text, 'sell_item') NOT IN ('sell_item', 'free_item', 'vehicle_sale', 'flash_sale') OR EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = person AND blocked_user_id = l.user_id) OR (blocker_user_id = l.user_id AND blocked_user_id = person)) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOR_SALE'); END IF;
 IF l.user_id <> o.seller_id OR l.is_wanted OR NOT EXISTS (SELECT FROM public."StripeAccount" WHERE user_id = l.user_id AND stripe_account_id IS NOT NULL AND charges_enabled AND payouts_enabled) THEN RETURN jsonb_build_object('ok', false, 'code', 'SELLER_NOT_PAYABLE'); END IF;
 IF EXISTS (SELECT FROM public."Payment" p WHERE p.payment_type = 'gig_payment' AND p.gig_id IS NULL AND p.payer_id = person AND p.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)
   AND p.payment_status::text NOT IN ('canceled', 'failed') AND (a.id IS NULL OR p.metadata->>'agent_attempt_id' IS DISTINCT FROM a.id::text)) THEN RETURN jsonb_build_object('ok', false, 'code', 'BY_HAND'); END IF;
 -- One agreement for a permission: another offer that it sent was said yes to before, and is over. Then they allow it anew.
 IF public.item_permission_used(w, o.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 -- Never a second one for a search. Its claim is taken here, under the search's own lock, and goes when this offer ends.
 IF public.item_goal_met(r, o.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'GOAL_MET'); END IF;
 IF public.item_holds_rest(person, 'buyer', at) THEN RETURN jsonb_build_object('ok', false, 'code', 'RESTING', 'who', 'buyer'); END IF;
 IF public.item_holds_rest(l.user_id, 'seller', at) THEN RETURN jsonb_build_object('ok', false, 'code', 'RESTING', 'who', 'seller'); END IF;
 -- Something that one of the two reported, or that was reported about them, has waited too long for a person at Pantopus: nothing new for them until somebody has begun.
 IF public.item_problem_overdue(person, at) THEN RETURN jsonb_build_object('ok', false, 'code', 'PROBLEM_OVERDUE', 'who', 'buyer'); END IF;
 IF public.item_problem_overdue(l.user_id, at) THEN RETURN jsonb_build_object('ok', false, 'code', 'PROBLEM_OVERDUE', 'who', 'seller'); END IF;
 IF o.facts_version IS NULL OR o.facts_version <> l.facts_version OR public.listing_offer_is_outdated(l, o.facts_version) OR round(o.amount * 100) <> p_total_cents THEN RETURN jsonb_build_object('ok', false, 'code', 'CHANGED'); END IF;
 starts := (o.terms->'window'->>'start')::timestamptz; ends := (o.terms->'window'->>'end')::timestamptz;
 IF starts IS NULL OR ends IS NULL OR ends <= starts THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_TIME'); END IF;
 -- (The bank takes a moment here too: the hour begins with its answer, settle_item_hold.)
 IF starts < at + interval '62 minutes' THEN RETURN jsonb_build_object('ok', false, 'code', 'TOO_SOON'); END IF;
 -- Everything they need, said by the seller for this version: the kind, each fact, the condition, the way and the day. Nothing "probably".
 IF r.config->>'kind' IS NULL OR l.item_facts->>'kind' IS DISTINCT FROM r.config->>'kind' OR (coalesce(r.config->>'handoff', 'either') <> 'either' AND o.terms->>'handoff' IS DISTINCT FROM r.config->>'handoff')
  OR (r.config->>'condition' IS NOT NULL AND coalesce(l.condition > (r.config->>'condition')::public.listing_condition, true)) OR NOT public.item_meets_needs(l.item_facts, r.config->'must') OR (r.config->>'by' IS NOT NULL AND ends > (r.config->>'by')::timestamptz) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_A_MATCH'); END IF;
 -- What the person chose, never more than $250 and $500 a month, whatever is written anywhere.
 most := least((per->>'per_purchase_cents')::integer, m.per_tx_cap_cents, coalesce((s.limits->>'per_purchase_cents')::integer, 25000), 25000);
 IF p_total_cents <= 0 OR p_total_cents > most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_PURCHASE', 'most', most); END IF;
 IF r.config->>'limit_cents' IS NULL OR p_total_cents > (r.config->>'limit_cents')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_SEARCH'); END IF;
 month_most := least((per->>'month_cents')::integer, m.calendar_month_cap_cents, coalesce((s.limits->>'month_cents')::integer, 50000), 50000);
 spent := public.person_card_month(person, per->>'zone', at, a.id, p_idle);
 IF (spent->>'all')::bigint + p_total_cents > month_most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_MONTH', 'left', greatest(month_most - (spent->>'all')::bigint, 0)); END IF;
 -- The card they allowed, as it was: a new number or brand is another agreement.
 SELECT * INTO c FROM public."PaymentMethod" WHERE id = (per->'card'->>'id')::uuid AND user_id = person;
 IF c.id IS NULL OR c.stripe_payment_method_id IS DISTINCT FROM per->'card'->>'stripe_id' OR c.card_brand IS DISTINCT FROM per->'card'->>'brand' OR c.card_last4 IS DISTINCT FROM per->'card'->>'last4' OR c.card_funding IS DISTINCT FROM 'credit' THEN RETURN jsonb_build_object('ok', false, 'code', 'CARD_CHANGED'); END IF;
 IF ends + interval '24 hours' > at + public.item_hold_length(c.card_brand) THEN RETURN jsonb_build_object('ok', false, 'code', 'CARD_TOO_SHORT', 'from', ends + interval '24 hours' - public.item_hold_length(c.card_brand)); END IF;

 -- The waits for all these locks took their time: what ends by itself is asked once more.
 at := clock_timestamp();
 IF least(w.expires_at, (per->>'until')::timestamptz) <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 IF a.id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'attempt', to_jsonb(a), 'again', true); END IF;
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'goal' AND rule_id = r.id AND state = 'held' AND expires_at <= at), 'expired');
 BEGIN
  INSERT INTO public."DealClaim" (kind, claimant_id, rule_id, subject_kind, subject_id, state, offer_id) SELECT 'goal', person, r.id, 'listing', l.id, 'firm', o.id
   WHERE NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'goal' AND rule_id = r.id AND state <> 'released');
 EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok', false, 'code', 'GOAL_MET');
 END;
 snapshot := jsonb_build_object('offer_id', o.id, 'listing_id', l.id, 'seller_id', l.user_id, 'title', l.title, 'condition', l.condition, 'why', left(p_why, 500), 'facts_version', l.facts_version, 'facts', l.item_facts, 'must', coalesce(r.config->'must', '[]'::jsonb), 'terms', o.terms, 'total_cents', p_total_cents, 'most_cents', most, 'card', (per->'card') || jsonb_build_object('customer_id', c.stripe_customer_id));
 INSERT INTO public."AgentAttempt" (watch_id, user_id, attempt_seq, idempotency_key, summary, occurrence_start_at, occurrence_end_at, local_timezone, spend_category, terms_snapshot, terms_digest, silence_default, decision_deadline_at, provider_kind, provider_ref,
   offer_model, provider_state, dispatch_state, dispatch_idempotency_key, liability_mode, liability_cents, mandate_id, reservation_state, reserved_cents, reserved_at, events)
  VALUES (w.id, person, 1 + coalesce((SELECT max(attempt_seq) FROM public."AgentAttempt" WHERE watch_id = w.id), 0), p_key, left('Hold for ' || l.title, 240), starts, ends, per->>'zone', 'shopping', snapshot, encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex'),
   'Nothing is charged unless you confirm that you have it.', ends + interval '24 hours', 'pantopus_native', o.id::text, 'guaranteed_hold', 'held', 'claiming', p_key, 'individual_share', p_total_cents, m.id, 'reserved', p_total_cents, at,
   jsonb_build_array(jsonb_build_object('did', 'asked', 'at', to_jsonb(at), 'cents', p_total_cents))) RETURNING * INTO a;
 RETURN jsonb_build_object('ok', true, 'attempt', to_jsonb(a), 'again', false);
END $$;

-- The same.
CREATE OR REPLACE FUNCTION public.settle_item_hold(p_attempt_id uuid, p_said text, p_payment_id uuid DEFAULT NULL, p_ref text DEFAULT NULL, p_why text DEFAULT NULL, p_before uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; p public."Payment"; paused timestamptz; at timestamptz := clock_timestamp(); why text;
BEGIN
 IF p_said NOT IN ('held', 'nothing') OR (p_said = 'held') <> (p_payment_id IS NOT NULL) OR (p_said = 'nothing' AND nullif(btrim(p_ref), '') IS NULL) OR (p_said = 'held' AND p_why IS NOT NULL AND p_why <> 'CARD_CHANGED') THEN RAISE EXCEPTION 'settle_item_hold: %', p_said USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 IF a.id IS NULL OR a.provider_kind <> 'pantopus_native' OR a.spend_category IS DISTINCT FROM 'shopping' THEN RAISE EXCEPTION 'settle_item_hold: no such hold' USING ERRCODE = '22023'; END IF;
 -- The order of reserve_item_hold.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 PERFORM public.one_hold_at_a_time(a.user_id);
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = a.user_id FOR SHARE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id;
 SELECT * INTO r FROM public."AgentRule" WHERE id = (w.permission->>'rule_id')::uuid FOR SHARE;
 SELECT * INTO m FROM public."AgentSpendMandate" WHERE id = a.mandate_id FOR UPDATE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
 IF a.dispatch_state <> 'claiming' THEN
  RETURN jsonb_build_object('done', false, 'keep', NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "letting_go" || @.did == "nothing")'), 'why', jsonb_path_query_first(a.events, '$[*] ? (@.did == "letting_go" || @.did == "nothing").why'), 'attempt', to_jsonb(a));
 END IF;

 IF p_said = 'nothing' THEN
  -- Our own record says that a card is held for it: then it isn't nothing, whoever says so.
  IF EXISTS (SELECT FROM public."Payment" x WHERE x.payer_id = a.user_id AND x.metadata->>'agent_attempt_id' = a.id::text AND x.payment_status::text NOT IN ('canceled', 'failed')) THEN RAISE EXCEPTION 'settle_item_hold: a payment is there' USING ERRCODE = '22023'; END IF;
  UPDATE public."AgentAttempt" SET dispatch_state = 'sent', provider_state = 'rejected', processor_payment_state = 'released', processor_resolution_ref = p_ref, verified_return_cents = reserved_cents, reservation_state = 'released', updated_at = at,
   events = events || jsonb_build_array(jsonb_build_object('did', 'nothing', 'at', to_jsonb(at), 'why', coalesce(p_why, 'stopped'), 'ref', p_ref)) WHERE id = a.id RETURNING * INTO a;
  UPDATE public."AgentWatch" SET status = 'completed', updated_at = at WHERE id = w.id AND status = 'active';
  RETURN jsonb_build_object('done', true, 'keep', false, 'why', coalesce(p_why, 'stopped'), 'attempt', to_jsonb(a));
 END IF;

 SELECT listing_id INTO l.id FROM public."ListingOffer" WHERE id = a.provider_ref::uuid;
 SELECT * INTO l FROM public."Listing" WHERE id = l.id FOR SHARE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = a.provider_ref::uuid FOR SHARE;
 -- Held still, so that a cancellation in the same moment is either seen here or follows after.
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR SHARE;
 IF p.id IS NULL OR p.metadata->>'agent_attempt_id' IS DISTINCT FROM a.id::text OR p.payer_id IS DISTINCT FROM a.user_id OR p.amount_total <> a.reserved_cents OR p.payment_status::text NOT IN ('authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'canceled') THEN
  RAISE EXCEPTION 'settle_item_hold: not the payment of this hold' USING ERRCODE = '22023';
 END IF;
 -- (The buyer may have confirmed it before this was written: then there is nothing left to ask.)
 why := CASE WHEN p.payment_status::text <> 'authorized' THEN NULL WHEN o.id IS NULL OR o.status <> 'accepted' OR o.ending IS NOT NULL THEN 'OFFER_OVER'
  WHEN l.id IS NULL OR l.status::text <> 'pending_pickup' OR EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = a.user_id AND blocked_user_id = l.user_id) OR (blocker_user_id = l.user_id AND blocked_user_id = a.user_id)) THEN 'NOT_FOR_SALE'
  WHEN p_why = 'CARD_CHANGED' THEN p_why
  WHEN EXISTS (SELECT FROM public."Payment" x WHERE x.id <> p.id AND x.payment_type = 'gig_payment' AND x.gig_id IS NULL AND x.payer_id = a.user_id AND x.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)
   AND x.payment_status::text NOT IN ('canceled', 'failed')) THEN 'BY_HAND'
  WHEN r.id IS NOT NULL AND public.item_goal_met(r, o.id) THEN 'GOAL_MET'
  WHEN s.id IS NULL OR NOT public.item_holds_on(a.user_id) OR NOT public.hold_switch_since(a.user_id, w.created_at) THEN 'SWITCH_OFF'
  WHEN paused IS NOT NULL THEN 'PAUSED'
  WHEN r.id IS NULL OR NOT r.enabled OR r.revision IS DISTINCT FROM (w.permission->>'rule_revision')::integer THEN 'SEARCH_CHANGED'
  WHEN w.status <> 'active' OR m.id IS NULL OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL THEN 'TAKEN_BACK'
  -- (An offer that its buyer touched meanwhile, only to keep it, is theirs from then on: then they hold their card themself.)
  WHEN o.sent_by_rule IS DISTINCT FROM r.id OR public.listing_offer_is_outdated(l, o.facts_version) OR round(o.amount * 100) <> a.reserved_cents OR o.terms IS DISTINCT FROM a.terms_snapshot->'terms' THEN 'CHANGED'
  -- Their half hour to cancel, and the half hour in which people come early: an hour from the bank's yes to the agreed time.
  WHEN a.occurrence_start_at < coalesce(p.held_at, at) + interval '1 hour' THEN 'TOO_SOON'
  -- The thirty minutes begin when the bank's yes is known, and all of them lie inside the person's hours.
  WHEN NOT (public.item_hold_window(w.permission, coalesce(p.held_at, at))->>'ok')::boolean THEN 'HOURS'
  WHEN p.authorization_expires_at IS NULL OR p.authorization_expires_at < a.occurrence_end_at + interval '24 hours' THEN 'TOO_SHORT'
  -- What the bank approved by hand just before it counts too, and what it approved after it doesn't.
  ELSE public.item_month_says(a.id, p_before) END;
 UPDATE public."AgentAttempt" SET dispatch_state = 'sent', provider_state = 'held', processor_payment_state = 'authorized', payment_id = p.id, provider_hold_expires_at = p.authorization_expires_at, updated_at = at,
  events = events || jsonb_build_array(jsonb_build_object('did', 'held', 'at', to_jsonb(coalesce(p.held_at, at)), 'cents', p.amount_total, 'free_until', to_jsonb(coalesce(p.held_at, at) + interval '30 minutes'), 'card_until', to_jsonb(p.authorization_expires_at)))
   || CASE WHEN why IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('did', 'letting_go', 'at', to_jsonb(at), 'why', why)) END WHERE id = a.id;
 UPDATE public."AgentWatch" SET status = 'completed', updated_at = at WHERE id = w.id AND status = 'active';
 -- Let go already, before this was written.
 PERFORM public.follow_item_hold(a.id, p);
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = a.id;
 RETURN jsonb_build_object('done', true, 'keep', why IS NULL AND a.processor_payment_state IN ('authorized', 'settled'), 'why', why, 'attempt', to_jsonb(a));
END $$;

-- As there, but only for things (`kind`). A permission for something else has a switch of its own.
CREATE OR REPLACE FUNCTION public.end_permissions_over(p_most integer DEFAULT 5000) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE everybody boolean; last_off timestamptz; n integer;
BEGIN
 SELECT f.enabled_globally, (SELECT max((e->>'at')::timestamptz) FROM jsonb_array_elements(coalesce(f.limits->'offs', '[]'::jsonb)) e) INTO everybody, last_off FROM public."FeatureFlag" f WHERE f.flag_name = 'deal_auto_hold';
 WITH gone AS (SELECT w.id FROM public."AgentWatch" w WHERE w.permission IS NOT NULL AND w.kind = 'shopping_errand' AND w.status = 'active' AND (w.expires_at <= clock_timestamp()
   -- (With the switch on for everybody, whoever was given one since the last "off" isn't asked about.)
   OR (NOT (coalesce(everybody, false) AND (last_off IS NULL OR w.created_at > last_off)) AND NOT public.hold_switch_since(w.user_id, w.created_at))
   OR EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = w.user_id AND autopilot_paused_at IS NOT NULL)
   OR NOT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = (w.permission->>'rule_id')::uuid AND r.enabled AND r.revision = (w.permission->>'rule_revision')::integer)) LIMIT p_most FOR UPDATE OF w SKIP LOCKED)
 UPDATE public."AgentWatch" w SET status = 'expired', updated_at = clock_timestamp() FROM gone WHERE w.id = gone.id;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.one_hold_at_a_time(uuid), public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]), public.settle_item_hold(uuid, text, uuid, text, text, uuid[]), public.end_permissions_over(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.one_hold_at_a_time(uuid), public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]), public.settle_item_hold(uuid, text, uuid, text, text, uuid[]), public.end_permissions_over(integer) TO service_role;
COMMIT;
