-- It stands on 20261229020000_item_spending_limits.sql.
--
-- An offer that a search sends for its owner, the permission behind it, and what became of a hold that nobody tapped for
-- (docs/product/deal-agent/13-spending-rules.md, sections 5, 7, 10 and 11). The attempt is written before Stripe is asked (reserve_item_hold); here is what is
-- written after. Money counts as free again only with Stripe's word for it, on whatever way the payment came to its end.
--
-- Backwards compatible: yes. Three columns on an offer, two unique indexes that no row of today can break, four that only find rows, triggers that only look at rows with a value the old backend never writes, and
-- functions that only the new backend calls.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── The permission ────────────────────────────────────────────────────────

/*
 Writes what somebody allowed, in the words they saw: Pantopus may send one offer for this search (`permission.reserve`), and, when `permission.card` is
 there, hold that card once. An offer that the one before it sent stays only if this one covers it too. Answers { ok: true, watch } or { ok: false, code }: SWITCH_OFF, TRIAL_OVER, PAUSED, SEARCH_CHANGED, MANDATE_OFF (they
 turned shopping off, or allow less for it: `most`), BUSY (a hold of this search is still open). The proof that it is them is checked before; `permission.proof` says what it was.
*/
CREATE FUNCTION public.allow_item_hold(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_title text, p_permission jsonb, p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; at timestamptz := clock_timestamp(); paused timestamptz; per_tx integer; per_month integer;
BEGIN
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 IF s.id IS NULL OR s.enabled_globally OR NOT coalesce(p_user_id = ANY(s.beta_user_ids), false) OR NOT public.item_holds_on(p_user_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 IF (s.limits->>'opened_at')::timestamptz + interval '30 days' <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'TRIAL_OVER'); END IF;
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = p_user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 -- Said by them, just now, to words that are kept.
 IF nullif(btrim(p_permission->>'text'), '') IS NULL OR (p_permission->>'text_version')::integer IS NULL OR nullif(p_permission->'proof'->>'method', '') IS NULL OR NOT coalesce((p_permission->'proof'->>'at')::timestamptz BETWEEN at - interval '15 minutes' AND at + interval '1 minute', false) THEN
  RAISE EXCEPTION 'allow_item_hold: no proof, or no words' USING ERRCODE = '22023';
 END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND user_id = p_user_id FOR UPDATE;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.revision <> p_rule_revision OR r.config->>'role' IS DISTINCT FROM 'buyer' THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 -- One that a repeating search started: a permission is for one search that they began themself.
 IF r.config->>'repeat_id' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'REPEATS'); END IF;
 IF p_permission->'card' IS NOT NULL AND jsonb_typeof(p_permission->'card') = 'object' AND NOT public.item_permission_is_whole(p_permission) THEN RAISE EXCEPTION 'allow_item_hold: something is missing' USING ERRCODE = '22023'; END IF;
 IF p_expires_at IS NULL OR p_expires_at > r.ends_at OR p_permission->>'rule_id' IS DISTINCT FROM p_rule_id::text OR (p_permission->>'rule_revision')::integer IS DISTINCT FROM p_rule_revision THEN
  RAISE EXCEPTION 'allow_item_hold: not for this search' USING ERRCODE = '22023';
 END IF;
 IF EXISTS (SELECT FROM public."AgentAttempt" t JOIN public."AgentWatch" y ON y.id = t.watch_id WHERE y.user_id = p_user_id AND y.permission->>'rule_id' = p_rule_id::text AND t.reservation_state = 'reserved') THEN
  RETURN jsonb_build_object('ok', false, 'code', 'BUSY');
 END IF;
 IF p_permission->'card' IS NOT NULL AND jsonb_typeof(p_permission->'card') = 'object' THEN
  -- It couldn't do what its words say (reserve_item_hold). One without a card can.
  IF public.item_holds_rest(p_user_id, 'buyer', at) THEN RETURN jsonb_build_object('ok', false, 'code', 'RESTING', 'until', public.item_rests_until(p_user_id, 'buyer', at)); END IF;
  per_tx := (p_permission->>'per_purchase_cents')::integer; per_month := (p_permission->>'month_cents')::integer;
  IF per_tx IS NULL OR per_month IS NULL OR per_tx NOT BETWEEN 1 AND 25000 OR per_month NOT BETWEEN per_tx AND 50000 THEN RAISE EXCEPTION 'allow_item_hold: over the trial''s limits' USING ERRCODE = '22023'; END IF;
  -- The person's one mandate for shopping: as wide as the trial, since each permission has its own limits. One that is there keeps its numbers, and one that they
  -- turned off stays off.
  SELECT * INTO m FROM public."AgentSpendMandate" WHERE user_id = p_user_id AND identity_context = 'personal' AND category = 'shopping' FOR UPDATE;
  IF m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR (m.id IS NOT NULL AND (m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off')) OR m.per_tx_cap_cents < per_tx OR m.calendar_month_cap_cents < per_month THEN
   RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF', 'most', CASE WHEN m.revoked_at IS NULL AND m.paused_at IS NULL THEN least(m.per_tx_cap_cents, m.calendar_month_cap_cents) END);
  END IF;
  INSERT INTO public."AgentSpendMandate" AS x (user_id, category, initiative_mode, authority_mode, per_tx_cap_cents, calendar_month_cap_cents, cap_timezone, seller_scope)
   VALUES (p_user_id, 'shopping', 'prepare', 'rule_binding', 25000, 50000, p_permission->>'zone', 'public_listings')
   ON CONFLICT (user_id, identity_context, category) DO UPDATE SET seller_scope = 'public_listings', updated_at = at
   RETURNING * INTO m;
 END IF;
 UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = at WHERE user_id = p_user_id AND permission->>'rule_id' = p_rule_id::text AND status = 'active';
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission) VALUES (p_user_id, 'shopping_errand', left(p_title, 120), m.id, p_expires_at, p_permission) RETURNING * INTO w;
 PERFORM public.take_back_rule_offers(p_rule_id);
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

-- ─── The offer a search sends ──────────────────────────────────────────────

-- Which search an offer belongs to, by its permission: also when that search was deleted since.
CREATE FUNCTION public.item_offer_rule(p_offer_id uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT (w.permission->>'rule_id')::uuid FROM public."AgentWatch" w WHERE w.permission IS NOT NULL
  AND (w.used_for = p_offer_id OR w.id = (SELECT watch_id FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = p_offer_id::text LIMIT 1)) LIMIT 1
$$;

/*
 Takes back what this search sent and may not be there any more, in the step that ends its permission, and again every two minutes (take_back_over). An offer that waits for
 an answer is withdrawn, and the seller reads no more than that. One that the seller has said yes to, while nothing is held for it yet, ends as well when its buyer
 ended a permission for their card themself (`cancelled`: they took it back, stopped the search or deleted it): nobody keeps a thing for somebody who has stopped. A pause, a change and
 whatever Pantopus ends (`expired`) never cancel an agreement (17-founder-review.md, 83B). Not when the buyer is paying it by hand, and not while the bank is being asked or
 has said yes: the hold decides about that one (settle_item_hold), and this is asked once more. Answers how many. Somebody else's lock is no reason to keep a
 permission: then it is done two minutes later, and the seller's yes is refused until then (guard_rule_offer). A yes to a search that was deleted since is found by its permission.
*/
CREATE FUNCTION public.take_back_rule_offers(p_rule_id uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE one record; o public."ListingOffer"; w public."AgentWatch"; n integer := 0;
BEGIN
 FOR one IN SELECT id, listing_id FROM public."ListingOffer" WHERE sent_by_rule = p_rule_id AND (status IN ('pending', 'countered') OR (status = 'accepted' AND ending IS NULL))
  UNION ALL SELECT x.id, x.listing_id FROM public."ListingOffer" x JOIN public."Listing" l ON l.id = x.listing_id WHERE x.sent_by_rule IS NULL AND x.sent_by_revision IS NOT NULL AND x.status = 'accepted' AND x.ending IS NULL
   AND public.item_offer_rule(x.id) = p_rule_id AND NOT public.item_sold_to_another(x, l) LOOP
  BEGIN
   PERFORM FROM public."Listing" WHERE id = one.listing_id FOR UPDATE;
   SELECT * INTO o FROM public."ListingOffer" WHERE id = one.id FOR UPDATE;
   -- (One that its buyer changed since is their own, and has neither.)
   IF o.sent_by_revision IS NULL OR (o.sent_by_rule IS NOT NULL AND o.sent_by_rule <> p_rule_id) THEN CONTINUE; END IF;
   IF o.status IN ('pending', 'countered') AND NOT public.rule_offer_stands(o) THEN
    UPDATE public."ListingOffer" SET status = 'withdrawn', updated_at = clock_timestamp() WHERE id = o.id;
    UPDATE public."Listing" SET active_offer_count = greatest(coalesce(active_offer_count, 1) - 1, 0) WHERE id = o.listing_id;
    n := n + 1;
   ELSIF o.status = 'accepted' AND o.ending IS NULL THEN
    SELECT * INTO w FROM public."AgentWatch" WHERE user_id = o.buyer_id AND permission->>'rule_id' = p_rule_id::text ORDER BY created_at DESC LIMIT 1;
    IF w.status = 'cancelled' AND jsonb_typeof(w.permission->'card') = 'object' AND public.item_offer_money(o)->>'state' = 'none'
     AND NOT EXISTS (SELECT FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = o.id::text AND reservation_state = 'reserved') THEN
     PERFORM public.end_item_offer(o.id, 'let_go', 'buyer', o.buyer_id, NULL, '{"via": "permission"}'::jsonb);
     n := n + 1;
    ELSIF o.rule_told ? 'ask' AND EXISTS (SELECT FROM public."Listing" l WHERE l.id = o.listing_id AND public.item_sold_to_another(o, l)) THEN
     -- Its buyer has heard that it went to somebody else: the search is free to go on, and so is its claim (a yes to settled terms has one, and so has a hold that was asked for).
     PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'goal' AND offer_id = o.id AND state <> 'released'), 'offer_over');
     UPDATE public."ListingOffer" SET sent_by_rule = NULL WHERE id = o.id;
    END IF;
   END IF;
  EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
   RAISE WARNING 'An offer was not taken back yet: %', SQLERRM;
  END;
 END LOOP;
 RETURN n;
END $$;

-- What a search may do by itself ends (p_rule_id null: every search of theirs), and an offer that waits goes with it. p_own: the person ended it themself, and a yes without a hold goes as
-- well. Answers how many offers were taken back.
CREATE FUNCTION public.end_item_permission(p_user_id uuid, p_rule_id uuid DEFAULT NULL, p_own boolean DEFAULT false) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE rules uuid[]; one uuid; n integer := 0;
BEGIN
 WITH ended AS (UPDATE public."AgentWatch" SET status = CASE WHEN p_own THEN 'cancelled' ELSE 'expired' END, updated_at = clock_timestamp() WHERE user_id = p_user_id AND permission IS NOT NULL AND status = 'active' AND (p_rule_id IS NULL OR permission->>'rule_id' = p_rule_id::text) RETURNING permission)
 SELECT array_agg((permission->>'rule_id')::uuid) INTO rules FROM ended;
 FOREACH one IN ARRAY coalesce(rules, ARRAY[]::uuid[]) LOOP n := n + public.take_back_rule_offers(one); END LOOP;
 RETURN n;
END $$;

-- Paused, changed in anything or over: in that very step, whoever does it. (Their own "Stop looking" ends the permission first, as theirs: services/deals/instructions.js.) Only they
-- can delete a search.
CREATE FUNCTION public.end_permission_of_search() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.end_item_permission(OLD.user_id, OLD.id, TG_OP = 'DELETE');
 RETURN OLD;
EXCEPTION WHEN OTHERS THEN
 -- It never keeps anybody from stopping a search or deleting an account: a permission for another version isn't one, and the next round takes the offer back.
 RAISE WARNING 'end_permission_of_search: %', SQLERRM;
 RETURN OLD;
END $$;
-- And "Pause all", for every search at once.
CREATE FUNCTION public.end_permissions_with_pause() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.end_item_permission(NEW.user_id);
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'end_permissions_with_pause: %', SQLERRM;
 RETURN NULL;
END $$;

-- What ran out by itself, and whatever a lock kept from being written in the step that did it: that a permission was used, that it ended with a pause or a change, and what is taken back
-- with it. Answers how many offers.
CREATE FUNCTION public.take_back_over() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE one uuid; n integer := 0;
BEGIN
 UPDATE public."AgentWatch" w SET used_for = o.id FROM public."ListingOffer" o WHERE w.id IN (SELECT id FROM public."AgentWatch" WHERE permission IS NOT NULL AND status = 'active' AND used_for IS NULL FOR UPDATE SKIP LOCKED)
  AND o.sent_by_rule::text = w.permission->>'rule_id' AND o.accepted_until IS NOT NULL AND o.responded_at >= w.created_at AND NOT EXISTS (SELECT FROM public."AgentWatch" y WHERE y.used_for = o.id AND y.id <> w.id);
 UPDATE public."AgentWatch" SET status = 'expired', updated_at = clock_timestamp() WHERE id IN (SELECT w.id FROM public."AgentWatch" w WHERE w.permission IS NOT NULL AND w.status = 'active'
  AND (w.expires_at <= clock_timestamp() OR EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = w.user_id AND autopilot_paused_at IS NOT NULL)
   OR NOT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id::text = w.permission->>'rule_id' AND r.enabled AND r.revision = (w.permission->>'rule_revision')::integer)) FOR UPDATE SKIP LOCKED);
 FOR one IN SELECT DISTINCT sent_by_rule FROM public."ListingOffer" WHERE sent_by_rule IS NOT NULL AND (status IN ('pending', 'countered') OR (status = 'accepted' AND ending IS NULL)) LOOP n := n + public.take_back_rule_offers(one); END LOOP;
 RETURN n;
END $$;

-- A search may send one only while its permission stands, asked under a lock in the same step. And `sent_by_rule` says that this is exactly what it sent: one
-- that anybody changed since is the buyer's own. A seller's yes to one whose permission is over is refused (RULE_OFFER_TAKEN_BACK): nothing would be held for it.
CREATE FUNCTION public.guard_rule_offer() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE r public."AgentRule"; allowed public."AgentWatch";
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
   IF NOT public.rule_offer_stands(OLD) THEN RAISE EXCEPTION 'RULE_OFFER_TAKEN_BACK' USING ERRCODE = '23514'; END IF;
   -- Used from here on. Never waited for: whoever has it goes on to this very offer, and the offer says it too (item_permission_used).
   UPDATE public."AgentWatch" SET used_for = OLD.id WHERE id = (SELECT id FROM public."AgentWatch" WHERE user_id = OLD.buyer_id AND status = 'active' AND permission->>'rule_id' = OLD.sent_by_rule::text AND used_for IS NULL FOR UPDATE SKIP LOCKED);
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

-- ─── Paying by hand beside it ──────────────────────────────────────────────

-- The checkout by hand takes the same lock on the offer as reserve_item_hold. Whichever is second sees the first, so that a card is never held twice for one
-- item: here while Pantopus asks the bank, or once it holds. Nothing for an offer that no search sent.
CREATE FUNCTION public.guard_item_payment() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE about uuid := CASE WHEN NEW.metadata->>'offer_id' ~* '^[0-9a-f-]{36}$' THEN (NEW.metadata->>'offer_id')::uuid END;
BEGIN
 -- Nearly every one: a quick look, and no lock. (An offer that anybody changed since has no search any more, but the bank may still be asked for it.)
 IF NOT EXISTS (SELECT FROM public."ListingOffer" WHERE id = about AND sent_by_rule IS NOT NULL) AND NOT EXISTS (SELECT FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = about::text) THEN RETURN NEW; END IF;
 PERFORM FROM public."ListingOffer" WHERE id = about FOR UPDATE;
 IF EXISTS (SELECT FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = about::text AND (dispatch_state = 'claiming' OR processor_payment_state IN ('authorized', 'settled'))) THEN
  RAISE EXCEPTION 'ITEM_BEING_HELD' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;

-- ─── What became of the hold ───────────────────────────────────────────────

-- Whether a sale that was marked sold had begun to change hands. Then its buyer may have paid at the door, and nobody says that it went to somebody else.
CREATE FUNCTION public.item_sold_at_the_door(o public."ListingOffer") RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(o.ending_at >= (o.terms->'window'->>'start')::timestamptz - interval '30 minutes', true)
$$;

-- What the sale says of its end, written on the hold it had, once: who ended it, and whether that was late. Not for a hold that had to go before: what comes after
-- that is a card held by hand, and counts for nothing. A private reason is kept as none: that it was private is
-- enough. `by` buyer or seller counts for the thirty days of rest (item_holds_rest), so a listing that is deleted afterwards takes nothing with it.
CREATE FUNCTION public.item_sale_ended(p_events jsonb, o public."ListingOffer") RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN o.ending IS NULL OR o.ending_note->>'what' IS DISTINCT FROM 'let_go' AND o.ending_note->>'what' IS DISTINCT FROM 'problem' OR NOT jsonb_path_exists(p_events, '$[*] ? (@.did == "held")') OR jsonb_path_exists(p_events, '$[*] ? (@.did == "ended" || @.did == "let_go" || @.did == "letting_go")') THEN NULL
  ELSE jsonb_build_object('did', 'ended', 'at', to_jsonb(coalesce(o.ending_at, clock_timestamp())), 'by', o.ending_note->>'by', 'late', coalesce(o.ending_note->>'late' = 'true', false)
    -- Marked sold elsewhere on the listing's own page: the same as canceling with that reason.
    OR (o.ending_note->>'by' = 'seller' AND o.ending_note->>'why' = 'sold_elsewhere' AND NOT public.item_sold_at_the_door(o) AND o.ending_at > (jsonb_path_query_first(p_events, '$[*] ? (@.did == "held")')->>'at')::timestamptz + interval '30 minutes'),
   'why', CASE WHEN o.ending_note->>'why' IN ('rather_not_say', 'emergency', 'safety_concern', 'blocked') THEN NULL ELSE o.ending_note->>'why' END) END
$$;

-- What the payment says now, written on its attempt: let go, charged or given back. Each once, and only forward.
CREATE FUNCTION public.follow_item_hold(p_attempt_id uuid, p public."Payment") RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public."AgentAttempt"; o public."ListingOffer"; ended jsonb; now_is text; at timestamptz := clock_timestamp();
BEGIN
 now_is := CASE WHEN p.payment_status::text = 'canceled' THEN 'released' WHEN p.payment_status::text = 'refunded_full' THEN 'refunded'
  WHEN p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred') THEN 'settled' END;
 IF now_is IS NULL THEN RETURN; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND payment_id = p.id FOR UPDATE;
 -- The seller has it: the last line of the record.
 IF a.processor_payment_state = 'settled' AND p.payment_status::text = 'transferred' AND NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "paid_out")') THEN
  UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'paid_out', 'at', to_jsonb(at), 'cents', p.amount_to_payee)), updated_at = at WHERE id = a.id;
 END IF;
 IF a.id IS NULL OR a.processor_payment_state = now_is OR a.processor_payment_state IN ('released', 'refunded') THEN RETURN; END IF;
 SELECT * INTO o FROM public."ListingOffer" WHERE id::text = a.provider_ref;
 ended := public.item_sale_ended(a.events, o);
 UPDATE public."AgentAttempt" SET processor_payment_state = now_is, updated_at = at,
  processor_resolution_ref = CASE WHEN now_is IN ('released', 'refunded') THEN coalesce(p.stripe_payment_intent_id, p.id::text) ELSE processor_resolution_ref END,
  verified_return_cents = CASE WHEN now_is IN ('released', 'refunded') THEN reserved_cents ELSE verified_return_cents END,
  reservation_state = CASE WHEN now_is IN ('released', 'refunded') THEN 'released' ELSE reservation_state END,
  provider_state = CASE now_is WHEN 'settled' THEN 'confirmed' ELSE 'cancelled' END,
  outcome_state = CASE now_is WHEN 'settled' THEN 'confirmed_happened' ELSE outcome_state END, outcome_source = CASE now_is WHEN 'settled' THEN 'user_confirmed' ELSE outcome_source END,
  outcome_recorded_at = CASE now_is WHEN 'settled' THEN at ELSE outcome_recorded_at END,
  events = events || CASE WHEN ended IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(ended) END || jsonb_build_array(jsonb_build_object('did', CASE now_is WHEN 'released' THEN 'let_go' WHEN 'refunded' THEN 'given_back' ELSE 'charged' END, 'at', to_jsonb(at), 'cents', p.amount_total)) WHERE id = a.id;
END $$;
CREATE FUNCTION public.follow_item_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.follow_item_hold((NEW.metadata->>'agent_attempt_id')::uuid, NEW);
 RETURN NULL;
END $$;

-- The same in the step that ends the sale, and what a person at Pantopus had to look at: reported, and settled. Not when the hold is being written in this very
-- moment (its lock is taken, and this one waits for nobody): then follow_item_hold writes the end, and what was reported stands on the sale.
CREATE FUNCTION public.note_item_hold_sale() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public."AgentAttempt"; more jsonb := '[]'::jsonb; ended jsonb; was jsonb := OLD.handover->'problem'; now_is jsonb := NEW.handover->'problem';
BEGIN
 -- Sold another way, it still reads "accepted", and its search is free to agree on something else all the same. Not when it may have been sold to them, at the door.
 IF NEW.status = 'accepted' AND NEW.ending IN ('letting_go', 'let_go', 'closed') AND NEW.ending IS DISTINCT FROM OLD.ending AND NOT public.item_sold_at_the_door(NEW) THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'goal' AND offer_id = NEW.id AND state <> 'released'), 'offer_over');
 END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = NEW.id::text AND jsonb_path_exists(events, '$[*] ? (@.did == "held")') FOR UPDATE SKIP LOCKED;
 IF a.id IS NULL THEN RETURN NULL; END IF;
 IF NEW.ending IS DISTINCT FROM OLD.ending THEN ended := public.item_sale_ended(a.events, NEW); IF ended IS NOT NULL THEN more := more || ended; END IF; END IF;
 IF now_is->>'at' IS NOT NULL AND now_is->>'at' IS DISTINCT FROM was->>'at' THEN more := more || jsonb_build_object('did', 'reported', 'at', now_is->'at', 'by', now_is->>'by'); END IF;
 -- A code that wasn't theirs. (The last try locks it.)
 IF (NEW.handover->'code'->>'tries')::integer > coalesce((OLD.handover->'code'->>'tries')::integer, 0) THEN more := more || jsonb_build_object('did', 'code_wrong', 'at', to_jsonb(clock_timestamp()), 'tries', (NEW.handover->'code'->>'tries')::integer); END IF;
 -- (Their own yes after all isn't anybody's looking.)
 IF now_is->>'solved_at' IS NOT NULL AND was->>'solved_at' IS NULL AND now_is->>'solved' IS DISTINCT FROM 'confirmed' THEN more := more || jsonb_build_object('did', 'looked_at', 'at', now_is->'solved_at', 'solved', now_is->>'solved', 'by', now_is->>'begun_by'); END IF;
 IF jsonb_array_length(more) > 0 THEN UPDATE public."AgentAttempt" SET events = events || more, updated_at = clock_timestamp() WHERE id = a.id; END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- A record that couldn't be written never keeps anybody from canceling or from being paid (follow_item_hold writes the end as well).
 RAISE WARNING 'note_item_hold_sale: %', SQLERRM;
 RETURN NULL;
END $$;

-- A mistake of ours that a person looks at isn't settled by the buyer's yes: they still have to look.
CREATE FUNCTION public.keep_pantopus_problem() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 NEW.handover := jsonb_set(NEW.handover, '{problem}', ((NEW.handover->'problem') - 'solved_at' - 'solved') || '{"after": true}'::jsonb);
 RETURN NEW;
END $$;

-- ─── Letting one go that may not stay ──────────────────────────────────────

-- Asked right before the bank is: whether it may be let go now. Not when the buyer has confirmed it, or is confirming: then it is theirs, and stays (CONFIRMED). And not
-- once the handover of a sale that stands has begun, or somebody said something about it: then it is for the two of them, or for a person (BEGUN). Only when neither of them was ever told
-- of a hold (`rule_told`), as after a long stop of the server, may it still go then. Answers { go, why }.
-- For the two minutes that the bank may take no confirmation begins (guard_item_charge), so that nobody goes home with something whose hold is leaving.
-- p_why, both asked here once more, and only before the handover begins (BEGUN, FINE): CHANGED, the seller corrected something after it was held; OVER_MONTH, it passes the buyer's month
-- together with payments that the bank had approved before it, by Stripe's clock (p_before: those, and no others count).
CREATE FUNCTION public.release_item_hold(p_attempt_id uuid, p_why text DEFAULT NULL, p_before uuid[] DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; p public."Payment"; at timestamptz;
BEGIN
 IF p_why IS NOT NULL AND p_why NOT IN ('CHANGED', 'OVER_MONTH') THEN RAISE EXCEPTION 'release_item_hold: %', p_why USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND provider_kind = 'pantopus_native';
 IF a.id IS NULL THEN RETURN jsonb_build_object('go', false, 'why', 'GONE'); END IF;
 -- Item, offer, payment: as every step that ends a sale.
 SELECT * INTO l FROM public."Listing" WHERE id = (SELECT listing_id FROM public."ListingOffer" WHERE id::text = a.provider_ref) FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id::text = a.provider_ref FOR UPDATE;
 -- After the wait for them.
 at := clock_timestamp();
 -- Marked done without a card (for cash, or another way) is no confirmation of this one: nobody pays with it.
 IF o.ending IN ('charging', 'charged') THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 -- The buyer said that they have it, and the charge didn't go through: it is theirs all the same.
 IF o.status = 'accepted' AND o.ending IS NULL AND o.handover->>'received_at' IS NOT NULL THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 IF p_why IS NULL AND o.status = 'accepted' AND o.ending IS NULL AND ((coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false) AND coalesce(o.rule_told ? 'held', false)) OR o.handover->>'handed_over_at' IS NOT NULL OR (o.handover->'problem' IS NOT NULL AND o.handover->'problem'->>'solved_at' IS NULL)) THEN
  RETURN jsonb_build_object('go', false, 'why', 'BEGUN');
 END IF;
 -- By its own number: one that the bank confirmed after the attempt was closed stands on no attempt.
 SELECT * INTO p FROM public."Payment" WHERE metadata->>'agent_attempt_id' = a.id::text AND payment_status::text = 'authorized' ORDER BY created_at LIMIT 1 FOR UPDATE;
 IF p.id IS NULL THEN RETURN jsonb_build_object('go', false, 'why', 'GONE'); END IF;
 -- Its buyer said yes to it, and the charge didn't go through: they have it all the same.
 IF p.metadata->>'buyer_confirmed_at' IS NOT NULL THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 IF p_why IS NOT NULL THEN
  IF o.id IS NULL OR o.ending IS NOT NULL OR o.status <> 'accepted' THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF p_why = 'CHANGED' AND NOT public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF p_why = 'OVER_MONTH' AND NOT coalesce((public.item_month_of_hold(a.id, coalesce(p_before, ARRAY[]::uuid[]))->>'over')::boolean, false) THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false) THEN RETURN jsonb_build_object('go', false, 'why', 'BEGUN'); END IF;
  UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'letting_go', 'at', to_jsonb(at), 'why', p_why, 'after', true)), updated_at = at WHERE id = a.id AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "letting_go")');
 END IF;
 UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('leaving_until', to_jsonb(at + interval '2 minutes')) WHERE id = p.id;
 RETURN jsonb_build_object('go', true);
END $$;
CREATE FUNCTION public.guard_item_charge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF EXISTS (SELECT FROM public."Payment" p WHERE p.payer_id = NEW.buyer_id AND p.payment_type = 'gig_payment' AND p.gig_id IS NULL AND p.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', NEW.id) AND p.payment_status::text = 'authorized' AND (p.metadata->>'leaving_until')::timestamptz > clock_timestamp()) THEN
  RAISE EXCEPTION 'ITEM_HOLD_LEAVING' USING ERRCODE = '55P03';
 END IF;
 RETURN NEW;
END $$;

-- Whatever ended without its attempt hearing of it: once more, for all that are open. Answers how many.
CREATE FUNCTION public.catch_up_item_holds() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE one record; p public."Payment"; n integer := 0;
BEGIN
 FOR one IN SELECT t.id AS attempt, x.id AS payment FROM public."AgentAttempt" t JOIN public."Payment" x ON x.id = t.payment_id WHERE t.provider_kind = 'pantopus_native' AND t.spend_category = 'shopping' AND t.reservation_state = 'reserved'
   AND (x.payment_status::text IN ('canceled', 'refunded_full') OR (t.processor_payment_state = 'authorized' AND x.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred'))) LIMIT 100 LOOP
  SELECT * INTO p FROM public."Payment" WHERE id = one.payment;
  PERFORM public.follow_item_hold(one.attempt, p); n := n + 1;
 END LOOP;
 RETURN n;
END $$;

/*
 Writes what Stripe said to one hold, once. p_said:
  held     the bank said yes, and p_payment_id is our record of it. Everything that can have changed on the way is asked again: `keep` says whether it may
           stay, and `why` not: OFFER_OVER, NOT_FOR_SALE (sold another way, or a block), BY_HAND (the buyer is paying it themself), GOAL_MET (they have another one), SWITCH_OFF, PAUSED, TAKEN_BACK, SEARCH_CHANGED, CHANGED, TOO_SOON, HOURS,
           TOO_SHORT, OVER_MONTH (with p_before: what the bank had approved by hand before this one, by Stripe's clock; without it everything counts), CARD_CHANGED (p_why: the bank says it was another card). Then the caller lets it go, and asks the buyer.
  nothing  Stripe holds nothing and never will under this key: declined, or never asked. p_ref: Stripe's word for it; p_why: declined, needs_you, stopped
 Either way the permission is used. Answers { done, keep, why, attempt }; `done` false when it was written before, with what was written then.
*/
CREATE FUNCTION public.settle_item_hold(p_attempt_id uuid, p_said text, p_payment_id uuid DEFAULT NULL, p_ref text DEFAULT NULL, p_why text DEFAULT NULL, p_before uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; p public."Payment"; paused timestamptz; at timestamptz := clock_timestamp(); why text;
BEGIN
 IF p_said NOT IN ('held', 'nothing') OR (p_said = 'held') <> (p_payment_id IS NOT NULL) OR (p_said = 'nothing' AND nullif(btrim(p_ref), '') IS NULL) OR (p_said = 'held' AND p_why IS NOT NULL AND p_why <> 'CARD_CHANGED') THEN RAISE EXCEPTION 'settle_item_hold: %', p_said USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 IF a.id IS NULL OR a.provider_kind <> 'pantopus_native' OR a.spend_category IS DISTINCT FROM 'shopping' THEN RAISE EXCEPTION 'settle_item_hold: no such hold' USING ERRCODE = '22023'; END IF;
 -- The order of reserve_item_hold.
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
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
  WHEN s.id IS NULL OR s.enabled_globally OR NOT a.user_id = ANY(s.beta_user_ids) OR NOT public.item_holds_on(a.user_id) THEN 'SWITCH_OFF'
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
  WHEN (public.item_month_of_hold(a.id, p_before)->>'over')::boolean THEN 'OVER_MONTH' END;
 UPDATE public."AgentAttempt" SET dispatch_state = 'sent', provider_state = 'held', processor_payment_state = 'authorized', payment_id = p.id, provider_hold_expires_at = p.authorization_expires_at, updated_at = at,
  events = events || jsonb_build_array(jsonb_build_object('did', 'held', 'at', to_jsonb(coalesce(p.held_at, at)), 'cents', p.amount_total, 'free_until', to_jsonb(coalesce(p.held_at, at) + interval '30 minutes'), 'card_until', to_jsonb(p.authorization_expires_at)))
   || CASE WHEN why IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('did', 'letting_go', 'at', to_jsonb(at), 'why', why)) END WHERE id = a.id;
 UPDATE public."AgentWatch" SET status = 'completed', updated_at = at WHERE id = w.id AND status = 'active';
 -- Let go already, before this was written.
 PERFORM public.follow_item_hold(a.id, p);
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = a.id;
 RETURN jsonb_build_object('done', true, 'keep', why IS NULL AND a.processor_payment_state IN ('authorized', 'settled'), 'why', why, 'attempt', to_jsonb(a));
END $$;

-- ─── When nobody allowed it ────────────────────────────────────────────────

/*
 The second look found something that nobody allowed (services/marketplace/holdWatchman.js, which shares nothing with what places a hold): the switch goes off for
 everybody, the purchase keeps the reason, and, once it was charged or the handover time has begun, a person has to look, all in one step. Before that it is let go: `go`, decided at
 this moment and under the sale's own lock as in release_item_hold, and for two minutes nobody confirms it (guard_item_charge). p_why null: it was stopped before, and only this is asked
 once more, as letting go hasn't worked. p_attempt_id is null for a payment that has none. Answers { first, person, go, offer_id }: `first` once for each purchase.
*/
CREATE FUNCTION public.stop_for_item_hold(p_attempt_id uuid, p_payment_id uuid, p_why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; o public."ListingOffer"; p public."Payment"; at timestamptz; said boolean; person boolean := false; go boolean := false; about uuid;
BEGIN
 IF p_why IS NOT NULL THEN PERFORM public.stop_item_holds(p_why); END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id;
 about := coalesce(p.metadata->>'offer_id', a.provider_ref)::uuid;
 -- Item, offer, payment, attempt: as every other step.
 PERFORM FROM public."Listing" WHERE id = (SELECT listing_id FROM public."ListingOffer" WHERE id = about) FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = about FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
 -- After the waits for all of these.
 at := clock_timestamp();
 said := coalesce(p.metadata ? 'hold_stopped_at', false) OR coalesce(jsonb_path_exists(a.events, '$[*] ? (@.did == "stopped")'), false);
 IF p.id IS NOT NULL AND NOT said THEN UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('hold_stopped_at', to_jsonb(at)) WHERE id = p.id; END IF;
 IF a.id IS NOT NULL AND NOT said THEN UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'stopped', 'at', to_jsonb(at), 'why', left(p_why, 200))), updated_at = at WHERE id = a.id; END IF;
 person := o.id IS NOT NULL AND (coalesce(o.ending IN ('charging', 'charged'), false) OR (o.ending IS NULL AND o.status = 'accepted' AND public.item_offer_money(o)->>'state' = 'held' AND coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false)));
 IF person AND (o.handover->'problem' IS NULL OR (o.handover->'problem'->>'solved_at' IS NOT NULL AND o.handover->'problem'->>'what' <> 'pantopus')) THEN
  UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('problem', jsonb_strip_nulls(jsonb_build_object('what', 'pantopus', 'by', 'pantopus', 'at', to_jsonb(at), 'has_it', false, 'after', CASE WHEN ending = 'charged' THEN true END))) WHERE id = o.id;
 END IF;
 go := NOT person AND coalesce(p.payment_status::text = 'authorized', false);
 IF go THEN UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('leaving_until', to_jsonb(at + interval '2 minutes')) WHERE id = p.id; END IF;
 RETURN jsonb_build_object('first', NOT said, 'person', person, 'go', go, 'offer_id', o.id);
END $$;

-- That the founder has the email about a stop. Until then it is sent again: about each payment, and about the stop itself (`limits.told_at`), as Stripe may hold one that we have no
-- payment for.
CREATE FUNCTION public.note_hold_stop_told(p_payment_id uuid DEFAULT NULL) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 UPDATE public."FeatureFlag" SET limits = limits || jsonb_build_object('told_at', to_jsonb(clock_timestamp())) WHERE flag_name = 'deal_auto_hold' AND limits ? 'stopped_at';
 UPDATE public."Payment" SET metadata = metadata || jsonb_build_object('hold_stop_told_at', to_jsonb(clock_timestamp())) WHERE id = p_payment_id AND metadata ? 'hold_stopped_at'
$$;

-- What was said of an offer that a search sent, once, whatever becomes of the notice. p_more: what its page says of it too. Answers whether it is new.
CREATE FUNCTION public.note_rule_told(p_offer_id uuid, p_key text, p_more jsonb DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 UPDATE public."ListingOffer" SET rule_told = coalesce(rule_told, '{}'::jsonb) || jsonb_build_object(p_key, jsonb_build_object('at', to_jsonb(clock_timestamp())) || coalesce(p_more, '{}'::jsonb)) WHERE id = p_offer_id AND NOT coalesce(rule_told ? p_key, false);
 RETURN FOUND;
END $$;

-- ─── On the tables that people are using ───────────────────────────────────

-- Last, and only for as long as this takes. All five at one instant, or none of them and once more: people's own steps take a sale and its payment in both orders, so whoever waits for one
-- of these with another in hand can stand in the way of somebody who waits for that. From here on this step waits for nobody.
DO $$
BEGIN
 FOR i IN 1..200 LOOP
  BEGIN
   LOCK TABLE public."UserNotificationPreferences", public."AgentRule", public."AgentWatch", public."Payment" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
   LOCK TABLE public."ListingOffer" IN ACCESS EXCLUSIVE MODE NOWAIT;
   RETURN;
  EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05);
  END;
 END LOOP;
 RAISE EXCEPTION 'The tables were busy for ten seconds. Nothing was changed: run this step again.' USING ERRCODE = '55P03';
END $$;

-- The search that sent this offer for its owner, and its version then. An offer somebody made by hand, or changed since, never leads to a hold that nobody
-- tapped for, and neither does one of another search or of an older version of this one.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS sent_by_rule uuid REFERENCES public."AgentRule"(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS sent_by_revision integer;
-- Whoever deletes a search looks here (ON DELETE SET NULL).
CREATE INDEX IF NOT EXISTS listing_offer_sent_by_rule_idx ON public."ListingOffer" (sent_by_rule) WHERE sent_by_rule IS NOT NULL;
-- Those whose search was deleted since, while they are reserved (services/deals/spend/hold.js, sweep).
CREATE INDEX IF NOT EXISTS listing_offer_without_search_idx ON public."ListingOffer" (id) WHERE sent_by_rule IS NULL AND sent_by_revision IS NOT NULL AND status = 'accepted' AND ending IS NULL;
-- Those that ended with their permission, whose sellers are told (tellSellers), also when the search is gone.
CREATE INDEX IF NOT EXISTS listing_offer_by_search_ended_idx ON public."ListingOffer" (ending_at) WHERE sent_by_revision IS NOT NULL AND ending_at IS NOT NULL;
-- What was said of it because Pantopus had sent it: { ask: { at, line }, held: { at }, … }. Kept here, since anybody can delete a notice, and for its page.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS rule_told jsonb;

-- Said yes to, no card was held, and then its seller marked it sold before the handover time: it went to somebody else, and is nobody's agreement any more.
CREATE FUNCTION public.item_sold_to_another(o public."ListingOffer", l public."Listing") RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT o.status = 'accepted' AND o.ending IS NULL AND l.status::text IN ('sold', 'traded') AND coalesce(l.sold_at < (o.terms->'window'->>'start')::timestamptz - interval '30 minutes', false) AND public.item_offer_money(o)->>'state' = 'none'
$$;

-- Whether this search has what it looked for, apart from this offer: another one of the kind was accepted or bought since it began, by hand too (but not what
-- another search of theirs is for, nor one that its seller then sold to somebody else), something private was agreed on, or its claim is somebody else's. (`config.agreed` alone says nothing: the yes to this very offer sets it.)
CREATE FUNCTION public.item_goal_met(r public."AgentRule", p_offer_id uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT r.config->>'agreed_in' IS NOT NULL
  OR EXISTS (SELECT FROM public."DealClaim" c WHERE c.kind = 'goal' AND c.rule_id = r.id AND c.state <> 'released' AND (c.expires_at IS NULL OR c.expires_at > now()) AND c.offer_id IS DISTINCT FROM p_offer_id
   AND NOT (c.offer_id IS NULL AND c.subject_kind = 'listing' AND c.subject_id = (SELECT listing_id FROM public."ListingOffer" WHERE id = p_offer_id)))
  OR EXISTS (SELECT FROM public."ListingOffer" x JOIN public."Listing" y ON y.id = x.listing_id WHERE x.buyer_id = r.user_id AND x.id IS DISTINCT FROM p_offer_id AND NOT public.item_sold_to_another(x, y) AND (x.sent_by_rule IS NULL OR x.sent_by_rule = r.id) AND (x.status = 'completed' OR (x.status = 'accepted' AND x.ending IS NULL))
   AND y.item_facts->>'kind' = r.config->>'kind' AND coalesce(x.completed_at, x.responded_at, x.updated_at) >= coalesce((r.config->'period'->>'from')::timestamptz, r.created_at))
$$;

-- Whether a seller has said yes under this permission to another offer than this one: "one" was allowed. Written on the permission at that yes (guard_rule_offer). When a lock
-- kept it from being written, the offers themselves say so, apart from one that belongs to an earlier permission.
CREATE FUNCTION public.item_permission_used(w public."AgentWatch", p_offer_id uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(w.used_for IS DISTINCT FROM p_offer_id AND w.used_for IS NOT NULL, false)
  OR EXISTS (SELECT FROM public."ListingOffer" x WHERE x.sent_by_rule::text = w.permission->>'rule_id' AND x.id IS DISTINCT FROM p_offer_id AND x.accepted_until IS NOT NULL AND x.responded_at >= w.created_at
   AND NOT EXISTS (SELECT FROM public."AgentWatch" y WHERE y.user_id = w.user_id AND y.used_for = x.id AND y.id <> w.id))
$$;

-- Whether this offer still has the permission of the search that sent it: the switches, the pause, the search in the same version, and the person's yes with the card
-- and the most that they allowed. Read without a lock: whoever ends one of these takes the offer back in the same step, and waits for whoever says yes to it in that moment.
CREATE FUNCTION public.rule_offer_stands(o public."ListingOffer") RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT o.sent_by_rule IS NOT NULL AND public.item_holds_on(o.buyer_id)
  AND EXISTS (SELECT FROM public."FeatureFlag" s WHERE s.flag_name = 'deal_auto_hold' AND NOT s.enabled_globally AND (s.limits->>'opened_at')::timestamptz + interval '30 days' > clock_timestamp())
  AND NOT EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = o.buyer_id AND autopilot_paused_at IS NOT NULL)
  AND EXISTS (SELECT FROM public."AgentRule" r JOIN public."AgentWatch" w ON w.user_id = r.user_id AND w.status = 'active' AND w.expires_at > clock_timestamp() AND w.permission->>'rule_id' = r.id::text AND (w.used_for IS NULL OR w.used_for = o.id)
    AND (w.permission->>'rule_revision')::integer = r.revision AND coalesce((w.permission->>'reserve')::boolean, false)
   WHERE r.id = o.sent_by_rule AND r.user_id = o.buyer_id AND r.enabled AND r.ends_at > clock_timestamp() AND r.revision = o.sent_by_revision
    AND coalesce(round(o.amount * 100) BETWEEN 1 AND least((r.config->>'limit_cents')::integer, (w.permission->>'per_purchase_cents')::integer, 25000) AND r.config->>'limit_cents' IS NOT NULL AND w.permission->>'per_purchase_cents' IS NOT NULL, false)
    AND (jsonb_typeof(w.permission->'card') IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM public."PaymentMethod" c WHERE c.user_id = o.buyer_id AND c.id::text = w.permission->'card'->>'id' AND c.stripe_payment_method_id = w.permission->'card'->>'stripe_id')))
$$;

-- One permission for a search at a time. A new one takes the place of the one before.
CREATE UNIQUE INDEX IF NOT EXISTS agent_watch_one_permission_idx ON public."AgentWatch" ((permission->>'rule_id')) WHERE permission IS NOT NULL AND status = 'active';
-- One at a time for a search, whatever two servers do in the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS listing_offer_one_by_rule_idx ON public."ListingOffer" (sent_by_rule) WHERE sent_by_rule IS NOT NULL AND (status IN ('pending', 'countered') OR (status = 'accepted' AND (ending IS NULL OR ending IN ('charging', 'charged'))));
CREATE TRIGGER end_permission_of_search AFTER UPDATE OF enabled, revision ON public."AgentRule" FOR EACH ROW WHEN (OLD.kind = 'deal' AND OLD.config->>'role' = 'buyer' AND (NOT NEW.enabled OR NEW.revision IS DISTINCT FROM OLD.revision))
 EXECUTE FUNCTION public.end_permission_of_search();
CREATE TRIGGER end_permission_of_deleted_search BEFORE DELETE ON public."AgentRule" FOR EACH ROW WHEN (OLD.kind = 'deal' AND OLD.config->>'role' = 'buyer') EXECUTE FUNCTION public.end_permission_of_search();
CREATE TRIGGER end_permissions_with_pause AFTER INSERT OR UPDATE OF autopilot_paused_at ON public."UserNotificationPreferences" FOR EACH ROW WHEN (NEW.autopilot_paused_at IS NOT NULL) EXECUTE FUNCTION public.end_permissions_with_pause();
CREATE TRIGGER guard_rule_offer_made BEFORE INSERT ON public."ListingOffer" FOR EACH ROW WHEN (NEW.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.guard_rule_offer();
CREATE TRIGGER guard_rule_offer BEFORE UPDATE ON public."ListingOffer" FOR EACH ROW WHEN (NEW.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.guard_rule_offer();
-- Every one of them is found by its hold.
CREATE INDEX IF NOT EXISTS payment_agent_attempt_idx ON public."Payment" ((metadata->>'agent_attempt_id')) WHERE metadata->>'agent_attempt_id' IS NOT NULL;
CREATE TRIGGER guard_item_payment BEFORE INSERT ON public."Payment" FOR EACH ROW WHEN (NEW.metadata->>'type' = 'listing_offer_checkout' AND NOT NEW.metadata ? 'agent_attempt_id') EXECUTE FUNCTION public.guard_item_payment();
CREATE TRIGGER follow_item_hold AFTER UPDATE OF payment_status ON public."Payment"
 FOR EACH ROW WHEN (NEW.metadata ? 'agent_attempt_id' AND NEW.payment_status IS DISTINCT FROM OLD.payment_status) EXECUTE FUNCTION public.follow_item_hold();
CREATE TRIGGER note_item_hold_sale AFTER UPDATE ON public."ListingOffer" FOR EACH ROW WHEN (NEW.ending IS DISTINCT FROM OLD.ending OR NEW.handover->'problem' IS DISTINCT FROM OLD.handover->'problem' OR NEW.handover->'code'->'tries' IS DISTINCT FROM OLD.handover->'code'->'tries') EXECUTE FUNCTION public.note_item_hold_sale();
CREATE TRIGGER keep_pantopus_problem BEFORE UPDATE ON public."ListingOffer" FOR EACH ROW WHEN (NEW.handover->'problem'->>'what' = 'pantopus' AND NEW.handover->'problem'->>'solved' = 'confirmed' AND OLD.handover->'problem'->>'solved_at' IS NULL)
 EXECUTE FUNCTION public.keep_pantopus_problem();
CREATE TRIGGER guard_item_charge BEFORE UPDATE OF ending ON public."ListingOffer" FOR EACH ROW WHEN (NEW.ending = 'charging' AND OLD.ending IS NULL) EXECUTE FUNCTION public.guard_item_charge();

REVOKE ALL ON FUNCTION public.item_offer_rule(uuid), public.item_sold_to_another(public."ListingOffer", public."Listing"), public.item_goal_met(public."AgentRule", uuid), public.item_permission_used(public."AgentWatch", uuid), public.rule_offer_stands(public."ListingOffer"), public.take_back_rule_offers(uuid), public.note_rule_told(uuid, text, jsonb), public.end_item_permission(uuid, uuid, boolean), public.end_permission_of_search(), public.end_permissions_with_pause(), public.take_back_over(), public.item_sold_at_the_door(public."ListingOffer"), public.item_sale_ended(jsonb, public."ListingOffer"), public.note_item_hold_sale(), public.keep_pantopus_problem(), public.release_item_hold(uuid, text, uuid[]), public.guard_item_charge(), public.note_hold_stop_told(uuid), public.catch_up_item_holds(), public.guard_item_payment(), public.stop_for_item_hold(uuid, uuid, text), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz), public.guard_rule_offer(), public.follow_item_hold(uuid, public."Payment"), public.follow_item_hold(),
 public.settle_item_hold(uuid, text, uuid, text, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_offer_rule(uuid), public.item_sold_to_another(public."ListingOffer", public."Listing"), public.item_goal_met(public."AgentRule", uuid), public.item_permission_used(public."AgentWatch", uuid), public.rule_offer_stands(public."ListingOffer"), public.take_back_rule_offers(uuid), public.note_rule_told(uuid, text, jsonb), public.end_item_permission(uuid, uuid, boolean), public.take_back_over(), public.release_item_hold(uuid, text, uuid[]), public.note_hold_stop_told(uuid), public.catch_up_item_holds(), public.stop_for_item_hold(uuid, uuid, text), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz), public.settle_item_hold(uuid, text, uuid, text, text, uuid[]) TO service_role;
COMMIT;
