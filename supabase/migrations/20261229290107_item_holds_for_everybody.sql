-- The automatic hold without its trial (docs/product/deal-agent/13-spending-rules.md, section 2; the founder, December 27, 2026): no more twenty people, thirty days or $10,000 for all
-- together, and nobody who has to be named first. `deal_auto_hold` can be on for everybody, for our own people or for a list, as every other switch. It is off, and this doesn't turn it on.
-- What stays is each person's: $250 a purchase, $500 a month, one open hold, one purchase for a search, their hours, a credit card, their permission.
--
-- Backwards compatible: yes. Functions of ours are replaced under the same names and signatures and refuse less, others are new, and so are two triggers on the switches and five indexes. No table or column changes, and what the trial
-- wrote into `FeatureFlag.limits` (`opened_at`, `ever`, `looks_after`, `total_cents`) stays there and is read by nothing. The other switches it stands on get the time since when they are as they are. An older server beside it goes on as before while the switch is off. It must
-- not be turned on for anybody new before the last older server is gone: its second look still knows the trial, and would take the first hold for one that nobody had allowed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The switch's row and the two tables at one instant, or none of them and once more: whoever writes a hold has the one while they wait for the others.
DO $$
BEGIN
 FOR i IN 1..200 LOOP
  BEGIN
   PERFORM FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR UPDATE NOWAIT;
   LOCK TABLE public."FeatureFlag" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
   LOCK TABLE public."AgentWatch", public."AgentAttempt" IN SHARE MODE NOWAIT;
   RETURN;
  EXCEPTION WHEN lock_not_available THEN PERFORM pg_sleep(0.05);
  END;
 END LOOP;
 RAISE EXCEPTION 'The tables were busy for ten seconds. Nothing was changed: run this step again.' USING ERRCODE = '55P03';
END $$;

-- Twenty people were read through each time. One person's holds, one seller's, the hold of a payment, the permissions of a search and the one that an offer used are found by these.
CREATE INDEX IF NOT EXISTS agent_attempt_native_user_idx ON public."AgentAttempt" (user_id, reserved_at) WHERE provider_kind = 'pantopus_native' AND spend_category = 'shopping';
CREATE INDEX IF NOT EXISTS agent_attempt_native_seller_idx ON public."AgentAttempt" ((terms_snapshot->>'seller_id')) WHERE provider_kind = 'pantopus_native' AND spend_category = 'shopping';
CREATE INDEX IF NOT EXISTS agent_attempt_payment_idx ON public."AgentAttempt" (payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_watch_permission_rule_idx ON public."AgentWatch" ((permission->>'rule_id'), created_at) WHERE permission IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_watch_used_for_idx ON public."AgentWatch" (used_for) WHERE used_for IS NOT NULL;

-- ─── The switch ────────────────────────────────────────────────────────────

-- For everybody, for our own people or for a list. After a stop only the founder opens it again, whoever it is for: by writing the time of that stop into `limits.cleared` themself, in the
-- database, before or in the step that opens it. No page and no address of ours writes `limits`, so an admin's button alone is refused, and changing the numbers meanwhile doesn't lose the stop.
CREATE OR REPLACE FUNCTION public.guard_auto_hold_switch() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE old_limits jsonb := '{}'::jsonb; off jsonb; key text;
BEGIN
 -- The admin page writes "insert, or else update": what counts is the update.
 IF TG_OP = 'INSERT' AND EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = NEW.flag_name) THEN RETURN NEW; END IF;
 -- An empty entry would make every question "is this person on it" unanswered, and unanswered isn't no.
 IF array_position(NEW.beta_user_ids, NULL) IS NOT NULL THEN RAISE EXCEPTION 'AUTO_HOLD_EMPTY_ENTRY' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'UPDATE' THEN old_limits := coalesce(OLD.limits, '{}'::jsonb); END IF;
 -- Written here and nowhere else: what the numbers were, and since when it is on or off as it is now. (`opened_at` and `ever` are the trial's. Nothing reads them, and they stay as they are.)
 NEW.limits := (coalesce(NEW.limits, '{}'::jsonb) - 'opened_at' - 'ever' - 'was' - 'changed_at' - 'offs') || jsonb_strip_nulls(jsonb_build_object('opened_at', old_limits->'opened_at', 'ever', old_limits->'ever', 'was', old_limits->'was', 'changed_at', old_limits->'changed_at', 'offs', old_limits->'offs'));
 IF TG_OP = 'INSERT' OR NOT old_limits ? 'changed_at' OR ROW(NEW.enabled_globally, NEW.enabled_for_internal_team, NEW.beta_user_ids) IS DISTINCT FROM ROW(OLD.enabled_globally, OLD.enabled_for_internal_team, OLD.beta_user_ids) THEN NEW.limits := NEW.limits || jsonb_build_object('changed_at', to_jsonb(clock_timestamp())); END IF;
 -- Somebody loses it with this: since when, and who keeps it. A permission from before that is over for everybody else, whatever comes afterwards (hold_switch_since), so nothing has to be written
 -- for each of them here: a stop takes as long for one permission as for a million. One that a later and stricter one makes needless goes.
 IF TG_OP = 'UPDATE' AND NOT NEW.enabled_globally AND (OLD.enabled_globally OR (OLD.enabled_for_internal_team AND NOT NEW.enabled_for_internal_team) OR NOT OLD.beta_user_ids <@ NEW.beta_user_ids) THEN
  off := jsonb_build_object('at', to_jsonb(clock_timestamp()), 'keep', to_jsonb(NEW.beta_user_ids), 'team', NEW.enabled_for_internal_team);
  NEW.limits := NEW.limits || jsonb_build_object('offs', coalesce((SELECT jsonb_agg(e ORDER BY n) FROM jsonb_array_elements(coalesce(old_limits->'offs', '[]'::jsonb)) WITH ORDINALITY x(e, n) WHERE NOT ((e->'keep') @> (off->'keep') AND (NOT NEW.enabled_for_internal_team OR (e->>'team')::boolean))), '[]'::jsonb) || jsonb_build_array(off));
 END IF;
 -- What a stop still has to do about a purchase isn't lost with new numbers either (hold_stop_settled).
 IF old_limits ? 'unsettled' AND NOT NEW.limits ? 'unsettled' THEN NEW.limits := NEW.limits || jsonb_build_object('unsettled', old_limits->'unsettled'); END IF;
 IF old_limits->>'stopped_at' IS NOT NULL AND NEW.limits->>'stopped_at' IS NULL THEN
  NEW.limits := NEW.limits || jsonb_strip_nulls(jsonb_build_object('stopped_at', old_limits->'stopped_at', 'stopped_why', old_limits->'stopped_why', 'told_at', old_limits->'told_at'));
 END IF;
 -- Whole cents, or none at all: one that can't be read would keep a hold from being counted that the bank has just confirmed. (Only what is new is looked at: nothing may keep a stop away.)
 FOREACH key IN ARRAY ARRAY['per_purchase_cents', 'month_cents'] LOOP
  IF NEW.limits->key = 'null'::jsonb THEN NEW.limits := NEW.limits - key; END IF;
  IF NEW.limits ? key AND NEW.limits->key IS DISTINCT FROM old_limits->key AND NOT coalesce(jsonb_typeof(NEW.limits->key) = 'number' AND NEW.limits->>key ~ '^[0-9]{1,9}$', false) THEN
   RAISE EXCEPTION 'AUTO_HOLD_NUMBER: % is whole cents', key USING ERRCODE = '23514';
  END IF;
 END LOOP;
 -- A purchase is judged by the numbers of its own moment.
 IF ROW(NEW.limits->'per_purchase_cents', NEW.limits->'month_cents') IS DISTINCT FROM ROW(old_limits->'per_purchase_cents', old_limits->'month_cents') THEN
  NEW.limits := NEW.limits || jsonb_build_object('was', coalesce(old_limits->'was', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('until', to_jsonb(clock_timestamp()), 'per_purchase_cents', old_limits->'per_purchase_cents', 'month_cents', old_limits->'month_cents'))));
 END IF;
 IF NEW.enabled_globally OR NEW.enabled_for_internal_team OR cardinality(coalesce(NEW.beta_user_ids, ARRAY[]::uuid[])) > 0 THEN
  IF old_limits->>'stopped_at' IS NOT NULL AND NEW.limits->>'cleared' IS DISTINCT FROM old_limits->>'stopped_at' THEN RAISE EXCEPTION 'AUTO_HOLD_STOPPED' USING ERRCODE = '23514'; END IF;
  NEW.limits := NEW.limits - 'stopped_at' - 'stopped_why' - 'told_at' - 'cleared';
 END IF;
 RETURN NEW;
END $$;

-- Whether this person has had it without a break since then. An "off" in between counts, also when it is on again.
CREATE FUNCTION public.hold_switch_since(p_user_id uuid, p_since timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT public.person_has_switch('deal_auto_hold', p_user_id) AND NOT EXISTS (SELECT FROM public."FeatureFlag" f CROSS JOIN LATERAL jsonb_array_elements(coalesce(f.limits->'offs', '[]'::jsonb)) e WHERE f.flag_name = 'deal_auto_hold' AND (e->>'at')::timestamptz > p_since
  AND NOT coalesce(e->'keep' ? p_user_id::text, false) AND NOT (coalesce((e->>'team')::boolean, false) AND EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id AND lower(u.role::text) IN ('admin', 'staff'))))
$$;

-- Since when each of the other switches that it stands on is as it is: for whoever looks at the holds afterwards. (The hold's own: guard_auto_hold_switch.)
CREATE FUNCTION public.note_switch_change() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.limits := coalesce(NEW.limits, '{}'::jsonb) || jsonb_build_object('changed_at', to_jsonb(clock_timestamp()));
 RETURN NEW;
END $$;

-- Holds share the switch while they are written, so that different people don't wait for each other. Whoever changes a switch, and a stop above all, takes its turn among them: it waits for those
-- that are being written, and whoever comes after waits behind it. (On the row alone each new one would go ahead of whoever waits to change it, and with enough of them a stop would never come.)
-- Before the statement, as it holds nothing then that one of them could be waiting for. For every switch: which one it is isn't known yet, and they are changed by hand.
CREATE FUNCTION public.wait_for_item_holds() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('deal_auto_hold', 0));
 RETURN NULL;
END $$;

-- Off, at once and for everybody: every way in which it can be on. It can't turn it on. Written down also when nobody has it right now: whoever turns it on next has to have read it, and the
-- founder hears of the newest one.
-- `p_payment_id`: the purchase it is for, noted until everything about that one is done as well (mark_item_hold_stopped, hold_stop_settled).
CREATE FUNCTION public.stop_item_holds_for(p_payment_id uuid, p_why text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 -- Its time is said once it has had its turn (wait_for_item_holds): after the last hold that was written, and before anybody reads the switch again.
 UPDATE public."FeatureFlag" SET enabled_globally = false, enabled_for_internal_team = false, beta_user_ids = ARRAY[]::uuid[],
   limits = (coalesce(limits, '{}'::jsonb) - 'told_at') || jsonb_build_object('stopped_at', to_jsonb(clock_timestamp()), 'stopped_why', left(p_why, 200))
    || CASE WHEN p_payment_id IS NULL OR coalesce(limits->'unsettled', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('payment', p_payment_id)) THEN '{}'::jsonb ELSE jsonb_build_object('unsettled', coalesce(limits->'unsettled', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('payment', p_payment_id, 'why', left(p_why, 200)))) END,
   updated_at = clock_timestamp()
  WHERE flag_name = 'deal_auto_hold';
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION public.stop_item_holds(p_why text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT public.stop_item_holds_for(NULL, p_why) $$;
-- Everything about this purchase is done.
CREATE FUNCTION public.hold_stop_settled(p_payment_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 UPDATE public."FeatureFlag" SET limits = limits || jsonb_build_object('unsettled', coalesce((SELECT jsonb_agg(e) FROM jsonb_array_elements(limits->'unsettled') e WHERE e->>'payment' IS DISTINCT FROM p_payment_id::text), '[]'::jsonb))
  WHERE flag_name = 'deal_auto_hold' AND limits->'unsettled' @> jsonb_build_array(jsonb_build_object('payment', p_payment_id))
$$;

-- What the stop does to the purchase it was for, apart from the switch: that is off already, in a step that waits for nothing of the sale. Whoever has the sale's rows for a while keeps only this
-- waiting, and it is tried again. As in 20261229020100_item_holds.sql otherwise.
CREATE FUNCTION public.mark_item_hold_stopped(p_attempt_id uuid, p_payment_id uuid, p_why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; o public."ListingOffer"; p public."Payment"; at timestamptz; said boolean; person boolean := false; go boolean := false; about uuid;
BEGIN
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

-- For an older server, which asks for both in one.
CREATE OR REPLACE FUNCTION public.stop_for_item_hold(p_attempt_id uuid, p_payment_id uuid, p_why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
 IF p_why IS NOT NULL THEN PERFORM public.stop_item_holds(p_why); END IF;
 RETURN public.mark_item_hold_stopped(p_attempt_id, p_payment_id, p_why);
END $$;

UPDATE public."FeatureFlag" SET description = 'A buyer may let Pantopus hold their card for one item, once, for one search: $250 at most, $500 a month. For everybody, our own people or a list. Needs deal_reserve, deal_items, deal_negotiation, deal_agent, taken_care_of and the Marketplace. After a stop it opens again only with limits.cleared. docs/product/deal-agent/13-spending-rules.md.'
 WHERE flag_name = 'deal_auto_hold';

-- Those that stand there now are as they are since this moment, as far as anybody can know.
UPDATE public."FeatureFlag" SET limits = coalesce(limits, '{}'::jsonb) || jsonb_build_object('changed_at', to_jsonb(clock_timestamp())) WHERE flag_name IN ('taken_care_of', 'deal_agent', 'deal_items', 'deal_negotiation', 'deal_reserve') AND NOT coalesce(limits, '{}'::jsonb) ? 'changed_at';
CREATE TRIGGER note_switch_change BEFORE UPDATE ON public."FeatureFlag" FOR EACH ROW WHEN (NEW.flag_name IN ('taken_care_of', 'deal_agent', 'deal_items', 'deal_negotiation', 'deal_reserve') AND ROW(NEW.enabled_globally, NEW.enabled_for_internal_team, NEW.beta_user_ids) IS DISTINCT FROM ROW(OLD.enabled_globally, OLD.enabled_for_internal_team, OLD.beta_user_ids))
 EXECUTE FUNCTION public.note_switch_change();
CREATE TRIGGER wait_for_item_holds BEFORE UPDATE ON public."FeatureFlag" FOR EACH STATEMENT EXECUTE FUNCTION public.wait_for_item_holds();

-- ─── What it asks of the two people ────────────────────────────────────────

-- Whether something about a sale of this person's, as buyer or seller, has waited too long for somebody at Pantopus to begin (item_problem_due).
CREATE FUNCTION public.item_problem_overdue(p_user_id uuid, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.handover->'problem' IS NOT NULL AND x.handover->'problem'->>'solved_at' IS NULL AND x.handover->'problem'->>'begun_at' IS NULL AND p_user_id IN (x.buyer_id, x.seller_id)
  AND (x.ending IN ('charging', 'charged') OR (x.ending IS NULL AND x.status = 'accepted')) AND public.item_problem_due(x) <= p_at)
$$;

-- As in 20261229020000_item_spending_limits.sql, but each side by its own index.
CREATE OR REPLACE FUNCTION public.item_rests_until(p_user_id uuid, p_side text, p_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 WITH late AS (SELECT t.id, (e->>'at')::timestamptz AS at FROM public."AgentAttempt" t CROSS JOIN LATERAL jsonb_array_elements(t.events) e WHERE t.provider_kind = 'pantopus_native' AND t.spend_category = 'shopping'
  AND e->>'did' = 'ended' AND e->>'late' = 'true' AND e->>'by' = p_side AND ((p_side = 'buyer' AND t.user_id = p_user_id) OR (p_side = 'seller' AND t.terms_snapshot->>'seller_id' = p_user_id::text)))
 SELECT max(second.at) + interval '30 days' FROM late second JOIN late first ON first.id <> second.id AND first.at <= second.at AND first.at > second.at - interval '30 days' WHERE second.at > p_at - interval '30 days' AND second.at <= p_at
$$;

-- What this hold does to its buyer's month: null when it fits, OVER_MONTH, or MONTH_UNKNOWN when it can't be counted. Then it goes, as with every other doubt.
CREATE FUNCTION public.item_month_says(p_attempt_id uuid, p_only uuid[] DEFAULT NULL) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 RETURN CASE (public.item_month_of_hold(p_attempt_id, p_only)->>'over')::boolean WHEN true THEN 'OVER_MONTH' WHEN false THEN NULL ELSE 'MONTH_UNKNOWN' END;
EXCEPTION WHEN data_exception THEN RETURN 'MONTH_UNKNOWN';
END $$;

-- ─── The steps that ask the switch ─────────────────────────────────────────

/*
 As in 20261229020000_item_spending_limits.sql, without TRIAL_OVER, TRIAL_FULL and NOBODY_LOOKS, and with PROBLEM_OVERDUE only for the two people of that sale (`who`: buyer or seller, whose it
 is). The switch is only shared here (wait_for_item_holds): different people don't wait for each other any more, and no hold is written after a stop. What is counted for one person stands under the lock on their mandate, and the item under its own.
*/
CREATE OR REPLACE FUNCTION public.reserve_item_hold(p_watch_id uuid, p_offer_id uuid, p_total_cents integer, p_key text, p_why text DEFAULT NULL, p_idle uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; c public."PaymentMethod";
 paused timestamptz; at timestamptz; per jsonb; clock jsonb; spent jsonb; starts timestamptz; ends timestamptz; most integer; month_most integer; item uuid; snapshot jsonb; person uuid;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 -- After the wait for that, not before it.
 at := clock_timestamp();
 SELECT user_id, (permission->>'rule_id')::uuid INTO person, item FROM public."AgentWatch" WHERE id = p_watch_id;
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

-- As in 20261229020100_item_holds.sql, without TRIAL_OVER, and for whoever has the switch.
CREATE OR REPLACE FUNCTION public.allow_item_hold(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_title text, p_permission jsonb, p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; at timestamptz; paused timestamptz; per_tx integer; per_month integer;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 -- After the wait for that: it is given now, and not before an "off" that this has waited for.
 at := clock_timestamp();
 IF s.id IS NULL OR NOT public.item_holds_on(p_user_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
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
  IF per_tx IS NULL OR per_month IS NULL OR per_tx NOT BETWEEN 1 AND 25000 OR per_month NOT BETWEEN per_tx AND 50000 THEN RAISE EXCEPTION 'allow_item_hold: over the limits' USING ERRCODE = '22023'; END IF;
  -- The person's one mandate for shopping: as wide as the highest limits, since each permission has its own. One that is there keeps its numbers, and one that they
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
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission, created_at) VALUES (p_user_id, 'shopping_errand', left(p_title, 120), m.id, p_expires_at, p_permission, at) RETURNING * INTO w;
 PERFORM public.take_back_rule_offers(p_rule_id);
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

-- The same: whoever has the switch.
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

-- The same: item_holds_on asks for the switch.
CREATE OR REPLACE FUNCTION public.rule_offer_stands(o public."ListingOffer") RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT o.sent_by_rule IS NOT NULL AND public.item_holds_on(o.buyer_id)
  AND NOT EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = o.buyer_id AND autopilot_paused_at IS NOT NULL)
  AND EXISTS (SELECT FROM public."AgentRule" r JOIN public."AgentWatch" w ON w.user_id = r.user_id AND w.status = 'active' AND public.hold_switch_since(w.user_id, w.created_at) AND w.expires_at > clock_timestamp() AND w.permission->>'rule_id' = r.id::text AND (w.used_for IS NULL OR w.used_for = o.id)
    AND (w.permission->>'rule_revision')::integer = r.revision AND coalesce((w.permission->>'reserve')::boolean, false)
   WHERE r.id = o.sent_by_rule AND r.user_id = o.buyer_id AND r.enabled AND r.ends_at > clock_timestamp() AND r.revision = o.sent_by_revision
    AND coalesce(round(o.amount * 100) BETWEEN 1 AND least((r.config->>'limit_cents')::integer, (w.permission->>'per_purchase_cents')::integer, 25000) AND r.config->>'limit_cents' IS NOT NULL AND w.permission->>'per_purchase_cents' IS NOT NULL, false)
    AND (jsonb_typeof(w.permission->'card') IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM public."PaymentMethod" c WHERE c.user_id = o.buyer_id AND c.id::text = w.permission->'card'->>'id' AND c.stripe_payment_method_id = w.permission->'card'->>'stripe_id')))
$$;

-- As in 20261229050000_item_holds_rare_cases.sql: it takes its turn too.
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
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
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

-- Permissions that are over, for whatever reason: the switch went off since they were given (hold_switch_since), they ran out, or a pause or a change that a lock kept from being written. In
-- portions, each a step of its own, as there can be very many after a stop. Nothing waits for it: every hold, every offer and every yes asks the same for its own. Answers how many.
CREATE FUNCTION public.end_permissions_over(p_most integer DEFAULT 5000) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE everybody boolean; last_off timestamptz; n integer;
BEGIN
 SELECT f.enabled_globally, (SELECT max((e->>'at')::timestamptz) FROM jsonb_array_elements(coalesce(f.limits->'offs', '[]'::jsonb)) e) INTO everybody, last_off FROM public."FeatureFlag" f WHERE f.flag_name = 'deal_auto_hold';
 WITH gone AS (SELECT w.id FROM public."AgentWatch" w WHERE w.permission IS NOT NULL AND w.status = 'active' AND (w.expires_at <= clock_timestamp()
   -- (With the switch on for everybody, whoever was given one since the last "off" isn't asked about.)
   OR (NOT (coalesce(everybody, false) AND (last_off IS NULL OR w.created_at > last_off)) AND NOT public.hold_switch_since(w.user_id, w.created_at))
   OR EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = w.user_id AND autopilot_paused_at IS NOT NULL)
   OR NOT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = (w.permission->>'rule_id')::uuid AND r.enabled AND r.revision = (w.permission->>'rule_revision')::integer)) LIMIT p_most FOR UPDATE OF w SKIP LOCKED)
 UPDATE public."AgentWatch" w SET status = 'expired', updated_at = clock_timestamp() FROM gone WHERE w.id = gone.id;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;

-- The same, with the permissions that are over ended by themselves (end_permissions_over).
CREATE OR REPLACE FUNCTION public.take_back_over() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE one uuid; n integer := 0;
BEGIN
 UPDATE public."AgentWatch" w SET used_for = o.id FROM public."ListingOffer" o WHERE w.id IN (SELECT id FROM public."AgentWatch" WHERE permission IS NOT NULL AND status = 'active' AND used_for IS NULL FOR UPDATE SKIP LOCKED)
  AND o.sent_by_rule::text = w.permission->>'rule_id' AND o.accepted_until IS NOT NULL AND o.responded_at >= w.created_at AND NOT EXISTS (SELECT FROM public."AgentWatch" y WHERE y.used_for = o.id AND y.id <> w.id);
 PERFORM public.end_permissions_over();
 FOR one IN SELECT DISTINCT sent_by_rule FROM public."ListingOffer" WHERE sent_by_rule IS NOT NULL AND (status IN ('pending', 'countered') OR (status = 'accepted' AND ending IS NULL)) LOOP n := n + public.take_back_rule_offers(one); END LOOP;
 RETURN n;
END $$;

-- As before for those that were replaced.
REVOKE ALL ON FUNCTION public.note_switch_change(), public.hold_switch_since(uuid, timestamptz), public.stop_item_holds_for(uuid, text), public.hold_stop_settled(uuid), public.mark_item_hold_stopped(uuid, uuid, text), public.stop_for_item_hold(uuid, uuid, text), public.item_month_says(uuid, uuid[]), public.end_permissions_over(integer), public.item_problem_overdue(uuid, timestamptz), public.item_rests_until(uuid, text, timestamptz), public.stop_item_holds(text), public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz),
 public.settle_item_hold(uuid, text, uuid, text, text, uuid[]), public.rule_offer_stands(public."ListingOffer"), public.take_back_over(), public.guard_auto_hold_switch(), public.guard_rule_offer(), public.wait_for_item_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_switch_since(uuid, timestamptz), public.stop_item_holds_for(uuid, text), public.hold_stop_settled(uuid), public.mark_item_hold_stopped(uuid, uuid, text), public.stop_for_item_hold(uuid, uuid, text), public.item_month_says(uuid, uuid[]), public.end_permissions_over(integer), public.item_problem_overdue(uuid, timestamptz), public.item_rests_until(uuid, text, timestamptz), public.stop_item_holds(text), public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]), public.allow_item_hold(uuid, uuid, integer, text, jsonb, timestamptz),
 public.settle_item_hold(uuid, text, uuid, text, text, uuid[]), public.rule_offer_stands(public."ListingOffer"), public.take_back_over() TO service_role;
COMMIT;
