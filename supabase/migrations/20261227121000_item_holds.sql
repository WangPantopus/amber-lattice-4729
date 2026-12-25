-- NOT FOR THE BRANCH YET, as 20261227120000_item_spending_limits.sql, which it stands on.
--
-- An offer that a search sends for its owner, the permission behind it, and what became of a hold that nobody tapped for
-- (docs/product/deal-agent/13-spending-rules.md, sections 5, 7, 10 and 11). The attempt is written before Stripe is asked (reserve_item_hold); here is what is
-- written after. Money counts as free again only with Stripe's word for it, on whatever way the payment came to its end.
--
-- Backwards compatible: yes. Two unique indexes that no row of today can break, triggers that only look at rows with a value the old backend never writes, and
-- functions that only the new backend calls.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── The permission ────────────────────────────────────────────────────────

-- One permission for a search at a time. A new one takes the place of the one before.
CREATE UNIQUE INDEX IF NOT EXISTS agent_watch_one_permission_idx ON public."AgentWatch" ((permission->>'rule_id')) WHERE permission IS NOT NULL AND status = 'active';

/*
 Writes what somebody allowed, in the words they saw: Pantopus may send one offer for this search (`permission.reserve`), and, when `permission.card` is
 there, hold that card once. Answers { ok: true, watch } or { ok: false, code }: SWITCH_OFF, TRIAL_OVER, PAUSED, SEARCH_CHANGED, MANDATE_OFF (they
 turned shopping off, or allow less for it: `most`), BUSY (a hold of this search is still open). The proof that it is them is checked before; `permission.proof` says what it was.
*/
CREATE FUNCTION public.allow_item_hold(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_title text, p_permission jsonb, p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; at timestamptz := clock_timestamp(); paused timestamptz; per_tx integer; per_month integer;
BEGIN
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 IF s.id IS NULL OR s.enabled_globally OR NOT p_user_id = ANY(s.beta_user_ids) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 IF (s.limits->>'opened_at')::timestamptz + interval '30 days' <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'TRIAL_OVER'); END IF;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = p_user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND user_id = p_user_id FOR UPDATE;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.revision <> p_rule_revision OR r.config->>'role' IS DISTINCT FROM 'buyer' THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 IF p_permission->'card' IS NOT NULL AND jsonb_typeof(p_permission->'card') = 'object' AND NOT public.item_permission_is_whole(p_permission) THEN RAISE EXCEPTION 'allow_item_hold: something is missing' USING ERRCODE = '22023'; END IF;
 IF p_expires_at IS NULL OR p_expires_at > r.ends_at OR p_permission->>'rule_id' IS DISTINCT FROM p_rule_id::text OR (p_permission->>'rule_revision')::integer IS DISTINCT FROM p_rule_revision THEN
  RAISE EXCEPTION 'allow_item_hold: not for this search' USING ERRCODE = '22023';
 END IF;
 IF EXISTS (SELECT FROM public."AgentAttempt" t JOIN public."AgentWatch" y ON y.id = t.watch_id WHERE y.user_id = p_user_id AND y.permission->>'rule_id' = p_rule_id::text AND t.reservation_state = 'reserved') THEN
  RETURN jsonb_build_object('ok', false, 'code', 'BUSY');
 END IF;
 IF p_permission->'card' IS NOT NULL AND jsonb_typeof(p_permission->'card') = 'object' THEN
  per_tx := (p_permission->>'per_purchase_cents')::integer; per_month := (p_permission->>'month_cents')::integer;
  IF per_tx IS NULL OR per_month IS NULL OR per_tx NOT BETWEEN 1 AND 25000 OR per_month NOT BETWEEN per_tx AND 50000 THEN RAISE EXCEPTION 'allow_item_hold: over the trial''s limits' USING ERRCODE = '22023'; END IF;
  -- The person's one mandate for shopping: as wide as the trial, since each permission has its own limits. One that is there keeps its numbers, and one that they
  -- turned off stays off.
  SELECT * INTO m FROM public."AgentSpendMandate" WHERE user_id = p_user_id AND identity_context = 'personal' AND category = 'shopping' FOR UPDATE;
  IF m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR m.per_tx_cap_cents < per_tx OR m.calendar_month_cap_cents < per_month THEN
   RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF', 'most', CASE WHEN m.revoked_at IS NULL AND m.paused_at IS NULL THEN least(m.per_tx_cap_cents, m.calendar_month_cap_cents) END);
  END IF;
  INSERT INTO public."AgentSpendMandate" AS x (user_id, category, initiative_mode, authority_mode, per_tx_cap_cents, calendar_month_cap_cents, cap_timezone, seller_scope)
   VALUES (p_user_id, 'shopping', 'prepare', 'rule_binding', 25000, 50000, p_permission->>'zone', 'public_listings')
   ON CONFLICT (user_id, identity_context, category) DO UPDATE SET seller_scope = 'public_listings', updated_at = at
   RETURNING * INTO m;
 END IF;
 UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = at WHERE user_id = p_user_id AND permission->>'rule_id' = p_rule_id::text AND status = 'active';
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission) VALUES (p_user_id, 'shopping_errand', left(p_title, 120), m.id, p_expires_at, p_permission) RETURNING * INTO w;
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

-- ─── The offer a search sends ──────────────────────────────────────────────

-- One at a time for a search, whatever two servers do in the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS listing_offer_one_by_rule_idx ON public."ListingOffer" (sent_by_rule) WHERE sent_by_rule IS NOT NULL AND status IN ('pending', 'countered', 'accepted');

-- A search may send one only while its permission stands, asked under a lock in the same step. And `sent_by_rule` says that this is exactly what it sent: one
-- that anybody changed since is the buyer's own.
CREATE FUNCTION public.guard_rule_offer() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; paused timestamptz; allowed uuid; most integer;
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF ROW(NEW.sent_by_rule, NEW.sent_by_revision) IS DISTINCT FROM ROW(OLD.sent_by_rule, OLD.sent_by_revision) THEN RAISE EXCEPTION 'RULE_OFFER_LATER' USING ERRCODE = '23514'; END IF;
  IF ROW(NEW.amount, NEW.terms, NEW.facts_version, NEW.buyer_id, NEW.listing_id) IS DISTINCT FROM ROW(OLD.amount, OLD.terms, OLD.facts_version, OLD.buyer_id, OLD.listing_id) THEN NEW.sent_by_rule := NULL; NEW.sent_by_revision := NULL; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = NEW.buyer_id FOR SHARE;
 SELECT * INTO r FROM public."AgentRule" WHERE id = NEW.sent_by_rule AND user_id = NEW.buyer_id FOR SHARE;
 SELECT w.id, (w.permission->>'per_purchase_cents')::integer INTO allowed, most FROM public."AgentWatch" w WHERE w.user_id = NEW.buyer_id AND w.status = 'active' AND w.expires_at > clock_timestamp() AND w.permission->>'rule_id' = NEW.sent_by_rule::text
  AND (w.permission->>'rule_revision')::integer = r.revision AND coalesce((w.permission->>'reserve')::boolean, false) FOR SHARE;
 IF s.id IS NULL OR s.enabled_globally OR NOT NEW.buyer_id = ANY(s.beta_user_ids) OR paused IS NOT NULL OR r.id IS NULL OR NOT r.enabled OR r.ends_at <= clock_timestamp() OR NEW.sent_by_revision IS DISTINCT FROM r.revision OR allowed IS NULL
  OR NEW.terms->'window'->>'start' IS NULL OR r.config->>'limit_cents' IS NULL OR NOT coalesce(round(NEW.amount * 100) BETWEEN 1 AND least((r.config->>'limit_cents')::integer, most, 25000) AND most IS NOT NULL, false) OR public.item_goal_met(r, NEW.id) THEN RAISE EXCEPTION 'RULE_OFFER_NOT_ALLOWED' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_rule_offer_made BEFORE INSERT ON public."ListingOffer" FOR EACH ROW WHEN (NEW.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.guard_rule_offer();
CREATE TRIGGER guard_rule_offer BEFORE UPDATE ON public."ListingOffer" FOR EACH ROW WHEN (NEW.sent_by_rule IS NOT NULL) EXECUTE FUNCTION public.guard_rule_offer();

-- ─── Paying by hand beside it ──────────────────────────────────────────────

-- The checkout by hand takes the same lock on the offer as reserve_item_hold. Whichever is second sees the first, so that a card is never held twice for one
-- item: here while Pantopus asks the bank, or once it holds. Nothing for an offer that no search sent.
CREATE FUNCTION public.guard_item_payment() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE about uuid := CASE WHEN NEW.metadata->>'offer_id' ~ '^[0-9a-f-]{36}$' THEN (NEW.metadata->>'offer_id')::uuid END;
BEGIN
 -- Nearly every one: a quick look, and no lock.
 IF NOT EXISTS (SELECT FROM public."ListingOffer" WHERE id = about AND sent_by_rule IS NOT NULL) THEN RETURN NEW; END IF;
 PERFORM FROM public."ListingOffer" WHERE id = about FOR UPDATE;
 IF EXISTS (SELECT FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND provider_ref = NEW.metadata->>'offer_id' AND (dispatch_state = 'claiming' OR processor_payment_state IN ('authorized', 'settled'))) THEN
  RAISE EXCEPTION 'ITEM_BEING_HELD' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_item_payment BEFORE INSERT ON public."Payment" FOR EACH ROW WHEN (NEW.metadata->>'type' = 'listing_offer_checkout' AND NOT NEW.metadata ? 'agent_attempt_id') EXECUTE FUNCTION public.guard_item_payment();

-- ─── What became of the hold ───────────────────────────────────────────────

-- What the payment says now, written on its attempt: let go, charged or given back. Each once, and only forward.
CREATE FUNCTION public.follow_item_hold(p_attempt_id uuid, p public."Payment") RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public."AgentAttempt"; now_is text; at timestamptz := clock_timestamp();
BEGIN
 now_is := CASE WHEN p.payment_status::text = 'canceled' THEN 'released' WHEN p.payment_status::text = 'refunded_full' THEN 'refunded'
  WHEN p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred') THEN 'settled' END;
 IF now_is IS NULL THEN RETURN; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND payment_id = p.id FOR UPDATE;
 IF a.id IS NULL OR a.processor_payment_state = now_is OR a.processor_payment_state IN ('released', 'refunded') THEN RETURN; END IF;
 UPDATE public."AgentAttempt" SET processor_payment_state = now_is, updated_at = at,
  processor_resolution_ref = CASE WHEN now_is IN ('released', 'refunded') THEN coalesce(p.stripe_payment_intent_id, p.id::text) ELSE processor_resolution_ref END,
  verified_return_cents = CASE WHEN now_is IN ('released', 'refunded') THEN reserved_cents ELSE verified_return_cents END,
  reservation_state = CASE WHEN now_is IN ('released', 'refunded') THEN 'released' ELSE reservation_state END,
  provider_state = CASE now_is WHEN 'settled' THEN 'confirmed' ELSE 'cancelled' END,
  outcome_state = CASE now_is WHEN 'settled' THEN 'confirmed_happened' ELSE outcome_state END, outcome_source = CASE now_is WHEN 'settled' THEN 'user_confirmed' ELSE outcome_source END,
  outcome_recorded_at = CASE now_is WHEN 'settled' THEN at ELSE outcome_recorded_at END,
  events = events || jsonb_build_array(jsonb_build_object('did', CASE now_is WHEN 'released' THEN 'let_go' WHEN 'refunded' THEN 'given_back' ELSE 'charged' END, 'at', to_jsonb(at), 'cents', p.amount_total)) WHERE id = a.id;
END $$;
CREATE FUNCTION public.follow_item_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.follow_item_hold((NEW.metadata->>'agent_attempt_id')::uuid, NEW);
 RETURN NULL;
END $$;
CREATE TRIGGER follow_item_hold AFTER UPDATE OF payment_status ON public."Payment"
 FOR EACH ROW WHEN (NEW.metadata ? 'agent_attempt_id' AND NEW.payment_status IS DISTINCT FROM OLD.payment_status) EXECUTE FUNCTION public.follow_item_hold();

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
           stay, and `why` not: OFFER_OVER, BY_HAND (the buyer is paying it themself), GOAL_MET (they have another one), SWITCH_OFF, PAUSED, TAKEN_BACK, SEARCH_CHANGED, CHANGED, HOURS, TOO_SHORT.
           Then the caller lets it go, and asks the buyer.
  nothing  Stripe holds nothing and never will under this key: declined, or never asked. p_ref: Stripe's word for it; p_why: declined, needs_you, stopped
 Either way the permission is used. Answers { done, keep, why, attempt }; `done` false when it was written before, with what was written then.
*/
CREATE FUNCTION public.settle_item_hold(p_attempt_id uuid, p_said text, p_payment_id uuid DEFAULT NULL, p_ref text DEFAULT NULL, p_why text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; p public."Payment"; paused timestamptz; at timestamptz := clock_timestamp(); why text;
BEGIN
 IF p_said NOT IN ('held', 'nothing') OR (p_said = 'held') <> (p_payment_id IS NOT NULL) OR (p_said = 'nothing' AND nullif(btrim(p_ref), '') IS NULL) THEN RAISE EXCEPTION 'settle_item_hold: %', p_said USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 IF a.id IS NULL OR a.provider_kind <> 'pantopus_native' OR a.spend_category IS DISTINCT FROM 'shopping' THEN RAISE EXCEPTION 'settle_item_hold: no such hold' USING ERRCODE = '22023'; END IF;
 -- The order of reserve_item_hold.
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = a.user_id FOR SHARE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id;
 SELECT * INTO r FROM public."AgentRule" WHERE id = (w.permission->>'rule_id')::uuid FOR SHARE;
 PERFORM FROM public."AgentSpendMandate" WHERE id = a.mandate_id FOR UPDATE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
 IF a.dispatch_state <> 'claiming' THEN
  RETURN jsonb_build_object('done', false, 'keep', NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "letting_go" || @.did == "nothing")'), 'why', jsonb_path_query_first(a.events, '$[*] ? (@.did == "letting_go" || @.did == "nothing").why'), 'attempt', to_jsonb(a));
 END IF;

 IF p_said = 'nothing' THEN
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
  WHEN EXISTS (SELECT FROM public."Payment" x WHERE x.id <> p.id AND x.payment_type = 'gig_payment' AND x.gig_id IS NULL AND x.payer_id = a.user_id AND x.metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id)
   AND x.payment_status::text NOT IN ('canceled', 'failed')) THEN 'BY_HAND'
  WHEN r.id IS NOT NULL AND public.item_goal_met(r, o.id) THEN 'GOAL_MET'
  WHEN s.id IS NULL OR s.enabled_globally OR NOT a.user_id = ANY(s.beta_user_ids) THEN 'SWITCH_OFF'
  WHEN paused IS NOT NULL THEN 'PAUSED'
  WHEN w.status <> 'active' THEN 'TAKEN_BACK'
  WHEN r.id IS NULL OR NOT r.enabled OR r.revision IS DISTINCT FROM (w.permission->>'rule_revision')::integer THEN 'SEARCH_CHANGED'
  WHEN l.id IS NULL OR public.listing_offer_is_outdated(l, o.facts_version) OR round(o.amount * 100) <> a.reserved_cents OR o.terms IS DISTINCT FROM a.terms_snapshot->'terms' THEN 'CHANGED'
  -- The thirty minutes begin when the bank's yes is known, and all of them lie inside the person's hours.
  WHEN NOT (public.item_hold_window(w.permission, coalesce(p.held_at, at))->>'ok')::boolean THEN 'HOURS'
  WHEN p.authorization_expires_at IS NULL OR p.authorization_expires_at < a.occurrence_end_at + interval '24 hours' THEN 'TOO_SHORT' END;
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
 everybody, the purchase keeps the reason, and, once it was charged or the handover time has begun, a person has to look, all in one step. Before that the
 caller lets the hold go. p_why null: it was stopped before, and only the last of these is asked for, as letting go hasn't worked. p_attempt_id is null for a payment that has none. Answers { first, person, offer_id }: `first` once for each purchase.
*/
CREATE FUNCTION public.stop_for_item_hold(p_attempt_id uuid, p_payment_id uuid, p_why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; o public."ListingOffer"; p public."Payment"; at timestamptz := clock_timestamp(); said boolean; person boolean := false; about uuid;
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
 said := coalesce(p.metadata ? 'hold_stopped_at', false) OR coalesce(jsonb_path_exists(a.events, '$[*] ? (@.did == "stopped")'), false);
 IF p.id IS NOT NULL AND NOT said THEN UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('hold_stopped_at', to_jsonb(at)) WHERE id = p.id; END IF;
 IF a.id IS NOT NULL AND NOT said THEN UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'stopped', 'at', to_jsonb(at), 'why', left(p_why, 200))), updated_at = at WHERE id = a.id; END IF;
 person := o.id IS NOT NULL AND (coalesce(o.ending IN ('charging', 'charged'), false) OR (o.ending IS NULL AND o.status = 'accepted' AND public.item_offer_money(o)->>'state' = 'held' AND coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false)));
 IF person AND (o.handover->'problem' IS NULL OR (o.handover->'problem'->>'solved_at' IS NOT NULL AND o.handover->'problem'->>'what' <> 'pantopus')) THEN
  UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('problem', jsonb_strip_nulls(jsonb_build_object('what', 'pantopus', 'by', 'pantopus', 'at', to_jsonb(at), 'has_it', false, 'after', CASE WHEN ending = 'charged' THEN true END))) WHERE id = o.id;
 END IF;
 RETURN jsonb_build_object('first', NOT said, 'person', person, 'offer_id', o.id);
END $$;

REVOKE ALL ON FUNCTION public.catch_up_item_holds(), public.guard_item_payment(), public.stop_for_item_hold(uuid, uuid, text), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz), public.guard_rule_offer(), public.follow_item_hold(uuid, public."Payment"), public.follow_item_hold(),
 public.settle_item_hold(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catch_up_item_holds(), public.stop_for_item_hold(uuid, uuid, text), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz), public.settle_item_hold(uuid, text, uuid, text, text) TO service_role;
COMMIT;
