-- It stands on Autopilot's tables (20261225191842_autopilot_v2_foundation_restore.sql) and on the deal agent's steps before it
-- (docs/product/deal-agent/13-spending-rules.md, section 13). The next step belongs to it.
--
-- Backwards compatible: yes. Eight columns, guards that only look at them, one switch that is off and can't be turned on for everybody, and functions
-- that only the new backend calls. reserve_mandate_spend stays as it is and never pays a private seller.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- Whatever is quiet is waited for first. ListingOffer, which people are using, is only touched at the very end.
LOCK TABLE public."FeatureFlag" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public."AgentRule" IN SHARE ROW EXCLUSIVE MODE;

-- ─── What is stored ────────────────────────────────────────────────────────

-- Whom a mandate may pay: the businesses on its list, as before, or whoever sells a public listing. Only reserve_item_hold accepts the second.
ALTER TABLE public."AgentSpendMandate" ADD COLUMN IF NOT EXISTS seller_scope text NOT NULL DEFAULT 'listed' CHECK (seller_scope IN ('listed', 'public_listings'));
-- What the person allowed, in the words they saw: { text_version, text, given_at, rule_id, rule_revision, per_purchase_cents, month_cents, zone,
-- hours: { week: { from, to }, weekend: { from, to } }, until, card: { id, stripe_id, brand, last4, funding }, proof: { method, at, device } }. Never changes.
ALTER TABLE public."AgentWatch" ADD COLUMN IF NOT EXISTS permission jsonb CHECK (permission IS NULL OR jsonb_typeof(permission) = 'object');
-- What happened, each with its time: only ever longer.
ALTER TABLE public."AgentAttempt" ADD COLUMN IF NOT EXISTS events jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(events) = 'array');
-- The offer that a seller has said yes to under this permission. Then it is used, whatever becomes of that one, also when its listing is deleted.
ALTER TABLE public."AgentWatch" ADD COLUMN IF NOT EXISTS used_for uuid;
-- Every hold is found by the offer it is for.
CREATE INDEX IF NOT EXISTS agent_attempt_native_ref_idx ON public."AgentAttempt" (provider_ref) WHERE provider_kind = 'pantopus_native';
-- Apart from `config`, which services read freely: this one has people's ids in it. { opened_at, ever: [uuid], looks_after: uuid, per_purchase_cents,
-- month_cents, total_cents, was: [{ until, per_purchase_cents, month_cents, total_cents }], stopped_at, stopped_why, told_at (that the founder has the email about it) }
ALTER TABLE public."FeatureFlag" ADD COLUMN IF NOT EXISTS limits jsonb CHECK (limits IS NULL OR jsonb_typeof(limits) = 'object');

CREATE FUNCTION public.keep_watch_permission() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'AGENT_WATCH_PERMISSION_FROZEN' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER keep_watch_permission BEFORE UPDATE ON public."AgentWatch" FOR EACH ROW WHEN (OLD.permission IS NOT NULL AND (NEW.permission IS DISTINCT FROM OLD.permission OR NEW.user_id IS DISTINCT FROM OLD.user_id))
 EXECUTE FUNCTION public.keep_watch_permission();

CREATE FUNCTION public.keep_attempt_record() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE n integer := jsonb_array_length(OLD.events);
BEGIN
 IF NEW.events IS DISTINCT FROM OLD.events AND (jsonb_array_length(NEW.events) < n
   OR (n > 0 AND (SELECT jsonb_agg(value ORDER BY ordinality) FROM jsonb_array_elements(NEW.events) WITH ORDINALITY WHERE ordinality <= n) IS DISTINCT FROM OLD.events)) THEN
  RAISE EXCEPTION 'AGENT_ATTEMPT_EVENTS_FROZEN' USING ERRCODE = '23514';
 END IF;
 -- While money is set aside agent_attempt_freeze_reserved_terms holds these. Afterwards they are the record of what was agreed.
 IF OLD.reservation_state = 'released' AND ROW(NEW.terms_snapshot, NEW.terms_digest, NEW.liability_cents, NEW.reserved_cents, NEW.reserved_at, NEW.mandate_id, NEW.provider_ref, NEW.reservation_state)
   IS DISTINCT FROM ROW(OLD.terms_snapshot, OLD.terms_digest, OLD.liability_cents, OLD.reserved_cents, OLD.reserved_at, OLD.mandate_id, OLD.provider_ref, OLD.reservation_state) THEN
  RAISE EXCEPTION 'AGENT_ATTEMPT_TERMS_FROZEN' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_attempt_record BEFORE UPDATE ON public."AgentAttempt" FOR EACH ROW EXECUTE FUNCTION public.keep_attempt_record();

-- ─── The switch and the trial ──────────────────────────────────────────────

-- Whether one of our switches is on for this person, as the server reads it (services/featureFlagService.js): for everybody, for our own people, or on its list.
CREATE FUNCTION public.person_has_switch(p_name text, p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce((SELECT f.enabled_globally OR coalesce(p_user_id = ANY(f.beta_user_ids), false) OR (f.enabled_for_internal_team AND EXISTS (SELECT FROM public."User" WHERE id = p_user_id AND lower(role::text) IN ('admin', 'staff')))
  FROM public."FeatureFlag" f WHERE f.flag_name = p_name), false)
$$;
-- Every switch that it stands on. (The Marketplace itself is a setting of the server, which asks that one.)
CREATE FUNCTION public.item_holds_on(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT bool_and(public.person_has_switch(name, p_user_id)) FROM unnest(ARRAY['taken_care_of', 'deal_agent', 'deal_items', 'deal_negotiation', 'deal_reserve', 'deal_auto_hold']) name
$$;

-- Only for people on its list, never for everybody. Twenty who were ever on it, thirty days from the first of them, written down once. Not without
-- somebody who looks at problems. And after a stop only the founder opens it again: by writing the time of that stop into `limits.cleared` themself, in the
-- database. No page and no address of ours writes `limits`, so an admin's list alone is refused.
CREATE FUNCTION public.guard_auto_hold_switch() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE old_limits jsonb := '{}'::jsonb; ever text[]; most integer;
BEGIN
 -- The admin page writes "insert, or else update": what counts is the update.
 IF TG_OP = 'INSERT' AND EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = NEW.flag_name) THEN RETURN NEW; END IF;
 IF NEW.enabled_globally OR NEW.enabled_for_internal_team THEN RAISE EXCEPTION 'AUTO_HOLD_LIST_ONLY' USING ERRCODE = '23514'; END IF;
 -- An empty entry would make every question "is this person on it" unanswered, and unanswered isn't no.
 IF array_position(NEW.beta_user_ids, NULL) IS NOT NULL THEN RAISE EXCEPTION 'AUTO_HOLD_EMPTY_ENTRY' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'UPDATE' THEN old_limits := coalesce(OLD.limits, '{}'::jsonb); END IF;
 -- When it opened and who was ever let in are written here and nowhere else, also the first time.
 NEW.limits := (coalesce(NEW.limits, '{}'::jsonb) - 'opened_at' - 'ever' - 'was') || CASE WHEN old_limits ? 'opened_at' THEN jsonb_build_object('opened_at', old_limits->'opened_at') ELSE '{}'::jsonb END
  || CASE WHEN old_limits ? 'was' THEN jsonb_build_object('was', old_limits->'was') ELSE '{}'::jsonb END;
 -- What the numbers were until now: a purchase is judged by those of its own moment.
 IF ROW(NEW.limits->'per_purchase_cents', NEW.limits->'month_cents', NEW.limits->'total_cents') IS DISTINCT FROM ROW(old_limits->'per_purchase_cents', old_limits->'month_cents', old_limits->'total_cents') THEN
  NEW.limits := NEW.limits || jsonb_build_object('was', coalesce(old_limits->'was', '[]'::jsonb) || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('until', to_jsonb(clock_timestamp()), 'per_purchase_cents', old_limits->'per_purchase_cents', 'month_cents', old_limits->'month_cents', 'total_cents', old_limits->'total_cents'))));
 END IF;
 ever := ARRAY(SELECT DISTINCT who FROM (SELECT jsonb_array_elements_text(coalesce(old_limits->'ever', '[]'::jsonb)) UNION SELECT unnest(coalesce(NEW.beta_user_ids, ARRAY[]::uuid[]))::text) x(who) ORDER BY 1);
 most := least(coalesce((NEW.limits->>'people')::integer, 20), 20);
 IF cardinality(ever) > most THEN RAISE EXCEPTION 'AUTO_HOLD_PEOPLE' USING ERRCODE = '23514'; END IF;
 NEW.limits := NEW.limits || jsonb_build_object('ever', to_jsonb(ever));
 IF cardinality(coalesce(NEW.beta_user_ids, ARRAY[]::uuid[])) > 0 THEN
  IF NOT EXISTS (SELECT FROM public."User" WHERE id::text = NEW.limits->>'looks_after' AND role = 'admin') THEN RAISE EXCEPTION 'AUTO_HOLD_NOBODY_LOOKS' USING ERRCODE = '23514'; END IF;
  IF NOT NEW.limits ? 'opened_at' THEN NEW.limits := NEW.limits || jsonb_build_object('opened_at', to_jsonb(clock_timestamp())); END IF;
  IF old_limits->>'stopped_at' IS NOT NULL AND NEW.limits->>'cleared' IS DISTINCT FROM old_limits->>'stopped_at' THEN RAISE EXCEPTION 'AUTO_HOLD_STOPPED' USING ERRCODE = '23514'; END IF;
  NEW.limits := NEW.limits - 'stopped_at' - 'stopped_why' - 'told_at' - 'cleared';
 END IF;
 -- Whoever isn't on the list any more: a permission that wasn't used has run out, and has to be given again. (Not `cancelled`: that is the person's own.)
 IF TG_OP = 'UPDATE' THEN
  UPDATE public."AgentWatch" SET status = 'expired', updated_at = clock_timestamp() WHERE permission IS NOT NULL AND status = 'active' AND NOT user_id = ANY(coalesce(NEW.beta_user_ids, ARRAY[]::uuid[]));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_auto_hold_switch BEFORE INSERT OR UPDATE ON public."FeatureFlag" FOR EACH ROW WHEN (NEW.flag_name = 'deal_auto_hold') EXECUTE FUNCTION public.guard_auto_hold_switch();
-- Taken away and made anew, or renamed, the trial would begin again.
CREATE FUNCTION public.keep_auto_hold_switch() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'AUTO_HOLD_SWITCH_STAYS' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER keep_auto_hold_switch BEFORE DELETE ON public."FeatureFlag" FOR EACH ROW WHEN (OLD.flag_name = 'deal_auto_hold') EXECUTE FUNCTION public.keep_auto_hold_switch();
CREATE TRIGGER keep_auto_hold_name BEFORE UPDATE OF flag_name ON public."FeatureFlag" FOR EACH ROW WHEN (OLD.flag_name IS DISTINCT FROM NEW.flag_name AND 'deal_auto_hold' IN (OLD.flag_name, NEW.flag_name)) EXECUTE FUNCTION public.keep_auto_hold_switch();

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_auto_hold', false, false, ARRAY[]::uuid[], 'A buyer may let Pantopus hold their card for one item, once, for one search. The people on its list alone, at most 20. Needs deal_reserve, deal_items, deal_agent and the Marketplace. docs/product/deal-agent/13-spending-rules.md.')
ON CONFLICT (flag_name) DO NOTHING;

-- Off, at once and for everybody. It can't turn it on. Written down also when nobody is on the list right now: whoever fills it next has to have read it, and the founder hears of the newest one.
CREATE FUNCTION public.stop_item_holds(p_why text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 UPDATE public."FeatureFlag" SET beta_user_ids = ARRAY[]::uuid[], limits = (coalesce(limits, '{}'::jsonb) - 'told_at') || jsonb_build_object('stopped_at', to_jsonb(clock_timestamp()), 'stopped_why', left(p_why, 200)), updated_at = clock_timestamp()
  WHERE flag_name = 'deal_auto_hold';
 RETURN FOUND;
END $$;

-- ─── The clock, the card, the month ────────────────────────────────────────

-- Whether a permission says everything a hold needs. What is missing or can't be read is never the widest limit: it is no permission.
CREATE FUNCTION public.item_permission_is_whole(p jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE d text; f time; t time;
BEGIN
 IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p->'per_purchase_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'month_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'rule_revision') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 IF (p->>'per_purchase_cents')::integer <= 0 OR (p->>'month_cents')::integer <= 0 OR (p->>'rule_id')::uuid IS NULL OR (p->>'until')::timestamptz IS NULL OR (p->'card'->>'id')::uuid IS NULL
  OR nullif(p->'card'->>'stripe_id', '') IS NULL OR nullif(p->'card'->>'brand', '') IS NULL OR nullif(p->'card'->>'last4', '') IS NULL OR p->>'zone' IS NULL OR (now() AT TIME ZONE (p->>'zone')) IS NULL THEN RETURN false; END IF;
 -- And that it was them, and what they read.
 IF nullif(p->'proof'->>'method', '') IS NULL OR (p->'proof'->>'at')::timestamptz IS NULL OR nullif(btrim(p->>'text'), '') IS NULL OR (p->>'text_version')::integer IS NULL THEN RETURN false; END IF;
 FOREACH d IN ARRAY ARRAY['week', 'weekend'] LOOP
  f := (p->'hours'->d->>'from')::time; t := (p->'hours'->d->>'to')::time;
  IF f IS NULL OR t IS NULL OR t <= f THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

-- Whether a hold may be placed at this moment: { ok, next }. The whole half hour to cancel lies inside the person's hours by the clock of their home, never
-- wider than 8 AM to 9 PM. `next`: when it may be again.
CREATE FUNCTION public.item_hold_window(p_permission jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE zone text := p_permission->>'zone'; here timestamp := p_at AT TIME ZONE zone; there timestamp := (p_at + interval '30 minutes') AT TIME ZONE zone; d date; h jsonb; f time; t time; n timestamptz;
BEGIN
 FOR i IN 0..8 LOOP
  d := here::date + i;
  h := p_permission->'hours'->(CASE WHEN extract(isodow FROM d) >= 6 THEN 'weekend' ELSE 'week' END);
  f := greatest(time '08:00', (h->>'from')::time); t := least(time '21:00', (h->>'to')::time);
  IF f IS NULL OR t IS NULL OR t < f + interval '30 minutes' THEN CONTINUE; END IF;
  IF i = 0 AND here::time >= f AND there::date = d AND there::time <= t THEN RETURN jsonb_build_object('ok', true); END IF;
  n := (d + f) AT TIME ZONE zone;
  IF n > p_at THEN RETURN jsonb_build_object('ok', false, 'next', n); END IF;
 END LOOP;
 RETURN jsonb_build_object('ok', false);
END $$;

-- How long the bank keeps a hold that was placed with nobody there. A brand Stripe promises nothing for counts as the shortest.
CREATE FUNCTION public.item_hold_length(p_brand text) RETURNS interval LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN lower(p_brand) IN ('mastercard', 'amex', 'american_express', 'discover') THEN interval '7 days' ELSE interval '4 days 18 hours' END
$$;

-- What the bank sent back of the refunds of a payment, and nobody has paid out again since: the person doesn't have it.
CREATE FUNCTION public.item_refunds_returned(p_payment_id uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce(sum(greatest(f.amount - coalesce((SELECT sum((one->>'cents')::integer) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(f.metadata->'returned'->'repaid') = 'array' THEN f.metadata->'returned'->'repaid' ELSE '[]'::jsonb END) one WHERE one->>'status' = 'succeeded'), 0), 0)), 0)
  FROM public."Refund" f WHERE f.payment_id = p_payment_id AND jsonb_typeof(f.metadata->'returned') = 'object'
$$;

-- What this person paid or has held by card in Pantopus this month, by the clock of their home, each thing once: { automatic, all } in cents. A hold counts in
-- the month it was placed, as long as it is open also in the next, and in the month it is charged. Only what Stripe confirmed as given back is free again, so a
-- refund that isn't through counts whole, and so does one that the bank sent back (Refund.metadata.returned) until it was paid again. A payment page that is open counts too, also one
-- from last month and one whose first card was declined, unless Stripe has just said that nobody approved anything there (p_idle). p_except: an attempt that is asked about again, with whatever was recorded for it.
CREATE FUNCTION public.person_card_month(p_user_id uuid, p_zone text, p_at timestamptz DEFAULT clock_timestamp(), p_except uuid DEFAULT NULL, p_idle uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH begun AS (SELECT date_trunc('month', p_at AT TIME ZONE p_zone) AT TIME ZONE p_zone AS at),
 cards AS (SELECT p.id, CASE WHEN p.payment_status::text = 'refund_pending' THEN p.amount_total ELSE least(p.amount_total, greatest(p.amount_total - coalesce(p.refunded_amount, 0), 0) + public.item_refunds_returned(p.id)) END AS cents, EXISTS (SELECT FROM public."AgentAttempt" a WHERE a.payment_id = p.id AND a.mandate_id IS NOT NULL) AS automatic
  FROM public."Payment" p, begun WHERE p.payer_id = p_user_id AND (p_except IS NULL OR p.metadata->>'agent_attempt_id' IS DISTINCT FROM p_except::text) AND (p.payment_status::text NOT IN ('authorize_pending', 'authorization_failed') OR (NOT coalesce(p.id = ANY(p_idle), false) AND p.created_at > p_at - interval '60 days')) AND p.payment_status::text IN ('authorize_pending', 'authorization_failed', 'authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'disputed', 'refunded_full')
   AND (p.payment_status::text <> 'refunded_full' OR public.item_refunds_returned(p.id) > 0) AND (p.payment_status::text IN ('authorize_pending', 'authorization_failed', 'authorized', 'capture_pending') OR coalesce(p.held_at, p.created_at) >= begun.at OR p.captured_at >= begun.at)),
 -- Set aside, and no payment of ours knows of it yet.
 asked AS (SELECT a.reserved_cents AS cents FROM public."AgentAttempt" a WHERE a.user_id = p_user_id AND a.reservation_state = 'reserved' AND a.payment_id IS NULL AND a.id IS DISTINCT FROM p_except)
 SELECT jsonb_build_object('automatic', coalesce((SELECT sum(cents) FROM cards WHERE automatic), 0) + coalesce((SELECT sum(cents) FROM asked), 0),
  'all', coalesce((SELECT sum(cents) FROM cards), 0) + coalesce((SELECT sum(cents) FROM asked), 0))
$$;

-- Whether what the seller confirmed has everything the buyer needs. What nobody said is no. As facts.meets in the server.
CREATE FUNCTION public.item_meets_needs(p_facts jsonb, p_must jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(bool_and(coalesce(CASE
   WHEN need ? 'min' THEN (p_facts->'facts'->(need->>'key')->>'value')::numeric >= (need->>'min')::numeric
   WHEN need ? 'max' THEN (SELECT bool_and(coalesce((p_facts->'facts'->(need->>'key')->'value'->>side)::numeric <= (need->'max'->>side)::numeric, false)) FROM jsonb_object_keys(need->'max') side)
   ELSE p_facts->'facts'->(need->>'key')->>'value' = need->>'value' END, false)), true)
 FROM jsonb_array_elements(coalesce(p_must, '[]'::jsonb)) need
$$;

-- Whether Pantopus rests for this person after two late cancellations of theirs within thirty days: for thirty days from the second. p_side: buyer or seller.
-- Counted from the record of each hold (`ended`, note_item_hold_sale), which stays when a listing is deleted. A card held by hand has none.
CREATE FUNCTION public.item_rests_until(p_user_id uuid, p_side text, p_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 WITH late AS (SELECT t.id, (e->>'at')::timestamptz AS at FROM public."AgentAttempt" t CROSS JOIN LATERAL jsonb_array_elements(t.events) e WHERE t.provider_kind = 'pantopus_native' AND t.spend_category = 'shopping'
  AND e->>'did' = 'ended' AND e->>'late' = 'true' AND e->>'by' = p_side AND CASE p_side WHEN 'buyer' THEN t.user_id::text ELSE t.terms_snapshot->>'seller_id' END = p_user_id::text)
 SELECT max(second.at) + interval '30 days' FROM late second JOIN late first ON first.id <> second.id AND first.at <= second.at AND first.at > second.at - interval '30 days' WHERE second.at > p_at - interval '30 days' AND second.at <= p_at
$$;
CREATE FUNCTION public.item_holds_rest(p_user_id uuid, p_side text, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$ SELECT public.item_rests_until(p_user_id, p_side, p_at) IS NOT NULL $$;

-- What one mandate has set aside since then, and not got back. p_key: the attempt that is asked about again.
CREATE FUNCTION public.item_mandate_spent(p_mandate_id uuid, p_since timestamptz, p_key text) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce(sum(reserved_cents), 0) FROM public."AgentAttempt" WHERE mandate_id = p_mandate_id AND reservation_state = 'reserved' AND reserved_at > p_since AND idempotency_key <> p_key
$$;

-- ─── The one step that sets money aside ────────────────────────────────────

/*
 Sets aside the money for one automatic hold and claims the sending of it, or says why not. Everything of sections 2 to 6 of the rules is asked here, at this
 moment, under one lock after the other: the switch, the person's row with the pause, the search, the mandate, the permission, the attempt, then listing and
 offer in the order every other step uses. Whoever retries asks everything again (`p_key`: the same attempt).
 What is missing anywhere is refused first of all, with one code: PERMISSION_BROKEN.
 Answers { ok: true, attempt, again } or { ok: false, code, … }: PERMISSION_BROKEN, GOAL_MET (the search has another one), SWITCH_OFF, TRIAL_OVER, TRIAL_FULL, PROBLEM_OVERDUE, PAUSED, SEARCH_CHANGED, MANDATE_OFF,
 PERMISSION_OVER, ONE_OPEN, RESTING, HOURS (with `next`), NOT_ACCEPTED, NOT_OURS (made or changed by hand, or sent by another search or an older version of this one), NOT_FOR_SALE, SELLER_NOT_PAYABLE, BY_HAND (the buyer has begun to pay it themself), CHANGED, NO_TIME, TOO_SOON, NOT_A_MATCH, OVER_PURCHASE, OVER_SEARCH,
 OVER_MONTH (with `left`), CARD_CHANGED, CARD_TOO_SHORT (with `from`), NOBODY_LOOKS, SENT.
 `p_why`: why it was this one, in the words the buyer reads. Kept with the purchase. `p_idle`: as in person_card_month.
*/
CREATE FUNCTION public.reserve_item_hold(p_watch_id uuid, p_offer_id uuid, p_total_cents integer, p_key text, p_why text DEFAULT NULL, p_idle uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; c public."PaymentMethod";
 paused timestamptz; at timestamptz; per jsonb; clock jsonb; spent jsonb; starts timestamptz; ends timestamptz; most integer; month_most integer; item uuid; snapshot jsonb; person uuid;
BEGIN
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR UPDATE;
 -- After the wait for that, not before it.
 at := clock_timestamp();
 SELECT user_id, (permission->>'rule_id')::uuid INTO person, item FROM public."AgentWatch" WHERE id = p_watch_id;
 IF s.id IS NULL OR person IS NULL OR s.enabled_globally OR NOT coalesce(person = ANY(s.beta_user_ids), false) OR NOT public.item_holds_on(person) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 IF p_total_cents IS NULL OR p_offer_id IS NULL OR nullif(btrim(p_key), '') IS NULL OR s.limits->>'opened_at' IS NULL OR (s.limits->>'opened_at')::timestamptz > at OR NOT coalesce(s.limits->'ever' @> to_jsonb(person::text), false)
  OR NOT public.item_permission_is_whole((SELECT permission FROM public."AgentWatch" WHERE id = p_watch_id)) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_BROKEN'); END IF;
 IF (s.limits->>'opened_at')::timestamptz + interval '30 days' <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'TRIAL_OVER'); END IF;
 -- Whoever looks at problems may have left since it was opened.
 IF NOT EXISTS (SELECT FROM public."User" WHERE id::text = s.limits->>'looks_after' AND role = 'admin') THEN RETURN jsonb_build_object('ok', false, 'code', 'NOBODY_LOOKS'); END IF;
 -- Somebody waits for a person who hasn't begun in time: nothing new for anybody.
 IF EXISTS (SELECT FROM public."ListingOffer" x WHERE x.handover->'problem' IS NOT NULL AND x.handover->'problem'->>'solved_at' IS NULL AND x.handover->'problem'->>'begun_at' IS NULL
   AND (x.ending IN ('charging', 'charged') OR (x.ending IS NULL AND x.status = 'accepted')) AND public.item_problem_due(x) <= at) THEN RETURN jsonb_build_object('ok', false, 'code', 'PROBLEM_OVERDUE'); END IF;
 -- Somebody who never changed a setting has no row there: it is made first, as it reads without one, so that a pause in this moment has something to wait for.
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (person) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = person FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = item AND user_id = person FOR UPDATE;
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
 IF w.status <> 'active' OR least(w.expires_at, (per->>'until')::timestamptz) <= at OR EXISTS (SELECT FROM public."AgentAttempt" WHERE watch_id = w.id AND reservation_state <> 'none' AND id IS DISTINCT FROM a.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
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
 IF o.facts_version IS NULL OR o.facts_version <> l.facts_version OR public.listing_offer_is_outdated(l, o.facts_version) OR round(o.amount * 100) <> p_total_cents THEN RETURN jsonb_build_object('ok', false, 'code', 'CHANGED'); END IF;
 starts := (o.terms->'window'->>'start')::timestamptz; ends := (o.terms->'window'->>'end')::timestamptz;
 IF starts IS NULL OR ends IS NULL OR ends <= starts THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_TIME'); END IF;
 -- (The bank takes a moment here too: the hour begins with its answer, settle_item_hold.)
 IF starts < at + interval '62 minutes' THEN RETURN jsonb_build_object('ok', false, 'code', 'TOO_SOON'); END IF;
 -- Everything they need, said by the seller for this version: the kind, each fact, the condition, the way and the day. Nothing "probably".
 IF r.config->>'kind' IS NULL OR l.item_facts->>'kind' IS DISTINCT FROM r.config->>'kind' OR (coalesce(r.config->>'handoff', 'either') <> 'either' AND o.terms->>'handoff' IS DISTINCT FROM r.config->>'handoff')
  OR (r.config->>'condition' IS NOT NULL AND coalesce(l.condition > (r.config->>'condition')::public.listing_condition, true)) OR NOT public.item_meets_needs(l.item_facts, r.config->'must') OR (r.config->>'by' IS NOT NULL AND ends > (r.config->>'by')::timestamptz) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_A_MATCH'); END IF;
 -- What the person chose, never more than the trial allows, whatever is written anywhere.
 most := least((per->>'per_purchase_cents')::integer, m.per_tx_cap_cents, coalesce((s.limits->>'per_purchase_cents')::integer, 25000), 25000);
 IF p_total_cents <= 0 OR p_total_cents > most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_PURCHASE', 'most', most); END IF;
 IF r.config->>'limit_cents' IS NULL OR p_total_cents > (r.config->>'limit_cents')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_SEARCH'); END IF;
 month_most := least((per->>'month_cents')::integer, m.calendar_month_cap_cents, coalesce((s.limits->>'month_cents')::integer, 50000), 50000);
 spent := public.person_card_month(person, per->>'zone', at, a.id, p_idle);
 IF (spent->>'all')::bigint + p_total_cents > month_most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_MONTH', 'left', greatest(month_most - (spent->>'all')::bigint, 0)); END IF;
 IF coalesce((SELECT sum(reserved_cents) FROM public."AgentAttempt" WHERE spend_category = 'shopping' AND provider_kind = 'pantopus_native' AND reservation_state = 'reserved' AND reserved_at >= (s.limits->>'opened_at')::timestamptz AND id IS DISTINCT FROM a.id), 0) + p_total_cents
   > least(coalesce((s.limits->>'total_cents')::bigint, 1000000), 1000000) THEN RETURN jsonb_build_object('ok', false, 'code', 'TRIAL_FULL'); END IF;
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

-- ─── On the offer ──────────────────────────────────────────────────────────

-- The search that sent this offer for its owner, and its version then. An offer somebody made by hand, or changed since, never leads to a hold that nobody
-- tapped for, and neither does one of another search or of an older version of this one.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS sent_by_rule uuid REFERENCES public."AgentRule"(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS sent_by_revision integer;
-- Whoever deletes a search looks here (ON DELETE SET NULL).
CREATE INDEX IF NOT EXISTS listing_offer_sent_by_rule_idx ON public."ListingOffer" (sent_by_rule) WHERE sent_by_rule IS NOT NULL;
-- Those whose search was deleted since, while they are reserved (services/deals/spend/hold.js, sweep).
CREATE INDEX IF NOT EXISTS listing_offer_without_search_idx ON public."ListingOffer" (id) WHERE sent_by_rule IS NULL AND sent_by_revision IS NOT NULL AND status = 'accepted' AND ending IS NULL;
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

REVOKE ALL ON FUNCTION public.item_sold_to_another(public."ListingOffer", public."Listing"), public.item_permission_used(public."AgentWatch", uuid), public.person_has_switch(text, uuid), public.item_holds_on(uuid), public.item_refunds_returned(uuid), public.item_mandate_spent(uuid, timestamptz, text), public.keep_auto_hold_switch(), public.item_permission_is_whole(jsonb), public.item_goal_met(public."AgentRule", uuid), public.item_rests_until(uuid, text, timestamptz), public.item_holds_rest(uuid, text, timestamptz), public.keep_watch_permission(), public.keep_attempt_record(), public.guard_auto_hold_switch(), public.stop_item_holds(text), public.item_hold_window(jsonb, timestamptz), public.item_hold_length(text),
 public.person_card_month(uuid, text, timestamptz, uuid, uuid[]), public.item_meets_needs(jsonb, jsonb), public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_sold_to_another(public."ListingOffer", public."Listing"), public.item_permission_used(public."AgentWatch", uuid), public.person_has_switch(text, uuid), public.item_holds_on(uuid), public.item_permission_is_whole(jsonb), public.item_goal_met(public."AgentRule", uuid), public.item_rests_until(uuid, text, timestamptz), public.item_holds_rest(uuid, text, timestamptz), public.stop_item_holds(text), public.item_hold_window(jsonb, timestamptz), public.item_hold_length(text), public.person_card_month(uuid, text, timestamptz, uuid, uuid[]), public.item_meets_needs(jsonb, jsonb),
 public.reserve_item_hold(uuid, uuid, integer, text, text, uuid[]) TO service_role;
COMMIT;
