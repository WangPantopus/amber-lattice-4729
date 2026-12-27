-- It stands on 20261229290107_item_holds_for_everybody.sql.
--
-- The hours in which Pantopus may hold somebody's card are their own (docs/product/deal-agent/20-hold-hours-contract.md; the founder, December 27, 2026): 8 AM to 9 PM is only what the sheet opens
-- with. Wider ones, ones that go past midnight, or none at all, apart for the week and the weekend. And they can be changed later, by a new permission in the place of the old one.
--
-- Backwards compatible: yes. What was allowed before reads as it did: a range on one day, from 8 AM to 9 PM at the widest, and that is still all that an older server can write. Four functions
-- are replaced under the same names and signatures, five are new, and one trigger. No table, column or row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What one kind of day says: `{"any": true}` and nothing beside it, or two different times, each written as 08:00 and in quarters of an hour. Past midnight the second is the next day's. Whatever
-- is missing or written in another way is neither, also when Postgres could read it ("24:00", "8:00", "now"): who looks at a hold afterwards reads only this (holdWatchman.js).
CREATE FUNCTION public.hold_day_is_whole(p jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
 IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN false; END IF;
 IF p ? 'any' THEN RETURN p = '{"any": true}'::jsonb; END IF;
 RETURN coalesce(p->>'from' ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$' AND p->>'to' ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$' AND p->>'from' <> p->>'to', false);
END $$;

-- Whether the clock at home stands inside their hours. They belong to the day on which they begin: Friday 6 PM to 2 AM is a weekday's, also on Saturday at 1 AM. The first moment is in, the last one
-- isn't, so that hours which meet are one.
CREATE FUNCTION public.hold_hours_have(p_hours jsonb, p_here timestamp) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(d.today->'any' = 'true'::jsonb, false)
  OR coalesce(p_here::time >= (d.today->>'from')::time AND (p_here::time < (d.today->>'to')::time OR (d.today->>'to')::time <= (d.today->>'from')::time), false)
  OR coalesce((d.before->>'to')::time <= (d.before->>'from')::time AND p_here::time < (d.before->>'to')::time, false)
 FROM (SELECT p_hours->(CASE WHEN extract(isodow FROM p_here) >= 6 THEN 'weekend' ELSE 'week' END) AS today, p_hours->(CASE WHEN extract(isodow FROM p_here - interval '1 day') >= 6 THEN 'weekend' ELSE 'week' END) AS before) d
$$;

-- Whether the whole half hour to cancel lies inside them, from this moment on: asked for each of its minutes by the clock on the wall, so that a change of the clocks, midnight and a gap between
-- two days need no rule of their own. (Hours begin and end on a quarter.)
CREATE FUNCTION public.hold_hours_fit(p_hours jsonb, p_zone text, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(bool_and(public.hold_hours_have(p_hours, (p_at + step) AT TIME ZONE p_zone)), false)
  FROM (SELECT n * interval '1 minute' AS step FROM generate_series(0, 29) n UNION ALL SELECT interval '30 minutes' - interval '1 microsecond') minutes
$$;

-- As in 20261229020000_item_spending_limits.sql, but the hours are whatever the person chose: { ok, next }. `next`: when it may be again.
CREATE OR REPLACE FUNCTION public.item_hold_window(p_permission jsonb, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE zone text := p_permission->>'zone'; hours jsonb := p_permission->'hours'; d date; h jsonb; n timestamptz;
BEGIN
 IF NOT coalesce(public.hold_day_is_whole(hours->'week') AND public.hold_day_is_whole(hours->'weekend'), false) THEN RETURN jsonb_build_object('ok', false); END IF;
 IF public.hold_hours_fit(hours, zone, p_at) THEN RETURN jsonb_build_object('ok', true); END IF;
 FOR i IN 0..8 LOOP
  d := (p_at AT TIME ZONE zone)::date + i;
  h := hours->(CASE WHEN extract(isodow FROM d) >= 6 THEN 'weekend' ELSE 'week' END);
  n := (d + CASE WHEN h ? 'any' THEN time '00:00' ELSE (h->>'from')::time END) AT TIME ZONE zone;
  IF n > p_at AND public.hold_hours_fit(hours, zone, n) THEN RETURN jsonb_build_object('ok', false, 'next', n); END IF;
 END LOOP;
 RETURN jsonb_build_object('ok', false);
END $$;

-- As in 20261229020000_item_spending_limits.sql, but for what counts as hours.
CREATE OR REPLACE FUNCTION public.item_permission_is_whole(p jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
 IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p->'per_purchase_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'month_cents') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'rule_revision') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 IF (p->>'per_purchase_cents')::integer <= 0 OR (p->>'month_cents')::integer <= 0 OR (p->>'rule_id')::uuid IS NULL OR (p->>'until')::timestamptz IS NULL OR (p->'card'->>'id')::uuid IS NULL
  OR nullif(p->'card'->>'stripe_id', '') IS NULL OR nullif(p->'card'->>'brand', '') IS NULL OR nullif(p->'card'->>'last4', '') IS NULL OR p->>'zone' IS NULL OR (now() AT TIME ZONE (p->>'zone')) IS NULL THEN RETURN false; END IF;
 -- And that it was them, and what they read.
 IF nullif(p->'proof'->>'method', '') IS NULL OR (p->'proof'->>'at')::timestamptz IS NULL OR nullif(btrim(p->>'text'), '') IS NULL OR (p->>'text_version')::integer IS NULL THEN RETURN false; END IF;
 -- "Any time" is said, never understood: hours that are missing or can't be read are no permission.
 RETURN coalesce(public.hold_day_is_whole(p->'hours'->'week') AND public.hold_day_is_whole(p->'hours'->'weekend'), false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

/*
 Other hours for a permission that stands. It never changes itself (keep_watch_permission): a new one takes its place in this step, with the same card, limits, search and end, the hours, the
 words that they read with them and the new proof, and with the offer that the old one was used for, so that a yes which waits for the hours goes on. Never while a hold of this search is open.
 The old one reads `cancelled`, as when a new one is given (allow_item_hold), and stays in the record. Answers { ok: true, watch } or { ok: false, code }: SWITCH_OFF, PAUSED, SEARCH_CHANGED, BUSY,
 PERMISSION_OVER (it ended or was replaced since they read it), MANDATE_OFF (with `most`), SAME.
*/
CREATE FUNCTION public.change_item_hold_hours(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_watch_id uuid, p_hours jsonb, p_text text, p_text_version integer, p_proof jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; fresh jsonb; at timestamptz; paused timestamptz;
BEGIN
 -- The order of allow_item_hold and reserve_item_hold.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 PERFORM FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hold' FOR SHARE;
 at := clock_timestamp();
 IF NOT public.item_holds_on(p_user_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = p_user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 IF nullif(btrim(p_text), '') IS NULL OR p_text_version IS NULL OR nullif(p_proof->>'method', '') IS NULL OR NOT coalesce((p_proof->>'at')::timestamptz BETWEEN at - interval '15 minutes' AND at + interval '1 minute', false) THEN
  RAISE EXCEPTION 'change_item_hold_hours: no proof, or no words' USING ERRCODE = '22023';
 END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND user_id = p_user_id FOR UPDATE;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.revision <> p_rule_revision THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 SELECT x.* INTO m FROM public."AgentSpendMandate" x JOIN public."AgentWatch" y ON y.mandate_id = x.id WHERE y.id = p_watch_id FOR SHARE OF x;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = p_watch_id AND user_id = p_user_id AND permission->>'rule_id' = p_rule_id::text FOR UPDATE;
 IF EXISTS (SELECT FROM public."AgentAttempt" t JOIN public."AgentWatch" y ON y.id = t.watch_id WHERE y.user_id = p_user_id AND y.permission->>'rule_id' = p_rule_id::text AND t.reservation_state = 'reserved') THEN RETURN jsonb_build_object('ok', false, 'code', 'BUSY'); END IF;
 IF w.id IS NULL OR w.status <> 'active' OR NOT public.hold_switch_since(p_user_id, w.created_at) OR least(w.expires_at, (w.permission->>'until')::timestamptz) <= at OR jsonb_typeof(w.permission->'card') IS DISTINCT FROM 'object' OR (w.permission->>'rule_revision')::integer IS DISTINCT FROM r.revision THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 -- They turned shopping off since, or allow less for it than this permission does: nothing would be held in any hours (reserve_item_hold). Somebody who rests after two late cancellations may
 -- change theirs: it holds nothing by itself.
 IF m.id IS NULL OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off' OR m.per_tx_cap_cents < (w.permission->>'per_purchase_cents')::integer OR m.calendar_month_cap_cents < (w.permission->>'month_cents')::integer THEN
  RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF', 'most', CASE WHEN m.id IS NOT NULL AND m.revoked_at IS NULL AND m.paused_at IS NULL THEN least(m.per_tx_cap_cents, m.calendar_month_cap_cents) END);
 END IF;
 IF w.permission->'hours' = p_hours THEN RETURN jsonb_build_object('ok', false, 'code', 'SAME'); END IF;
 fresh := w.permission || jsonb_build_object('hours', p_hours, 'text', p_text, 'text_version', p_text_version, 'proof', p_proof, 'given_at', to_jsonb(at));
 IF NOT public.item_permission_is_whole(fresh) THEN RAISE EXCEPTION 'change_item_hold_hours: something is missing' USING ERRCODE = '22023'; END IF;
 UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = at WHERE id = w.id;
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission, used_for, created_at) VALUES (w.user_id, w.kind, w.title, w.mandate_id, w.expires_at, fresh, w.used_for, at) RETURNING * INTO w;
 PERFORM public.take_back_rule_offers(p_rule_id);
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

-- As in 20261229020100_item_holds.sql, but looked for twice: whoever takes it back while a new one is taking the place of the old one waits for that, and then means the new one.
CREATE OR REPLACE FUNCTION public.end_item_permission(p_user_id uuid, p_rule_id uuid DEFAULT NULL, p_own boolean DEFAULT false) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE rules uuid[] := ARRAY[]::uuid[]; more uuid[]; one uuid; n integer := 0;
BEGIN
 FOR i IN 1..2 LOOP
  WITH ended AS (UPDATE public."AgentWatch" SET status = CASE WHEN p_own THEN 'cancelled' ELSE 'expired' END, updated_at = clock_timestamp() WHERE user_id = p_user_id AND permission IS NOT NULL AND status = 'active' AND (p_rule_id IS NULL OR permission->>'rule_id' = p_rule_id::text) RETURNING permission)
  SELECT array_agg((permission->>'rule_id')::uuid) INTO more FROM ended;
  rules := rules || coalesce(more, ARRAY[]::uuid[]);
 END LOOP;
 FOREACH one IN ARRAY rules LOOP n := n + public.take_back_rule_offers(one); END LOOP;
 RETURN n;
END $$;

-- Only a server from before all of this calls it (20261229290107_item_holds_for_everybody.sql), as after going back to one. Its second look knows neither that the trial is over nor that hours are
-- somebody's own, and would call every hold of the last 45 days a mistake. What it says of the trial is left out, and what it says of the hours where the hold was inside them. When nothing else is
-- left it is no mistake: an error and no answer, so that it writes a line in its log and goes on with the next one, and nobody hears of a stop that there wasn't.
CREATE OR REPLACE FUNCTION public.stop_for_item_hold(p_attempt_id uuid, p_payment_id uuid, p_why text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; per jsonb; held timestamptz; left_over text;
BEGIN
 IF p_why IS NOT NULL THEN
  SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
  SELECT permission INTO per FROM public."AgentWatch" WHERE id = a.watch_id;
  SELECT coalesce(held_at, created_at) INTO held FROM public."Payment" WHERE id = p_payment_id;
  SELECT string_agg(one, ', ' ORDER BY n) INTO left_over FROM unnest(string_to_array(p_why, ', ')) WITH ORDINALITY x(one, n) WHERE one NOT IN ('NOT_IN_TRIAL', 'TRIAL')
   AND NOT (one = 'HOURS' AND coalesce(public.hold_hours_fit(per->'hours', per->>'zone', a.reserved_at), false))
   -- It takes one outside its hours for one that had to go.
   AND NOT (one = 'STAYED' AND NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "letting_go")') AND coalesce(public.hold_hours_fit(per->'hours', per->>'zone', held), false));
  IF left_over IS NULL THEN RAISE EXCEPTION 'NO_MISTAKE: only the trial and the hours of an older server' USING ERRCODE = '22023'; END IF;
  PERFORM public.stop_item_holds(left_over);
 END IF;
 RETURN public.mark_item_hold_stopped(p_attempt_id, p_payment_id, left_over);
END $$;

-- When somebody's role changed. The second look at a hold asks whether its buyer was one of our own people when it was sent, and can only know that while their row is unchanged since; roles are
-- given and taken by hand, without that time. (On a table that everybody writes: the last thing here, so that it is held for a moment only.)
CREATE OR REPLACE FUNCTION public.note_role_change() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.stop_for_item_hold(uuid, uuid, text), public.note_role_change(), public.hold_day_is_whole(jsonb), public.hold_hours_have(jsonb, timestamp), public.hold_hours_fit(jsonb, text, timestamptz), public.item_hold_window(jsonb, timestamptz), public.item_permission_is_whole(jsonb), public.change_item_hold_hours(uuid, uuid, integer, uuid, jsonb, text, integer, jsonb), public.end_item_permission(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stop_for_item_hold(uuid, uuid, text), public.hold_day_is_whole(jsonb), public.hold_hours_have(jsonb, timestamp), public.hold_hours_fit(jsonb, text, timestamptz), public.item_hold_window(jsonb, timestamptz), public.item_permission_is_whole(jsonb), public.change_item_hold_hours(uuid, uuid, integer, uuid, jsonb, text, integer, jsonb), public.end_item_permission(uuid, uuid, boolean) TO service_role;
CREATE OR REPLACE TRIGGER note_role_change BEFORE UPDATE OF role ON public."User" FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role) EXECUTE FUNCTION public.note_role_change();
COMMIT;
