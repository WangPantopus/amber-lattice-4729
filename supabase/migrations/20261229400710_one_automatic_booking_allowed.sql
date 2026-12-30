-- "Book one helper for me" (docs/product/deal-agent/21-hiring-hold-contract.md, sections 2 and 4): the switch, and a poster's permission for one task. Nothing is booked or held by any of it.
--
-- Backwards compatible: yes. The switch is off, and without it nobody can give one. An older server knows neither and calls none of it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── The switch ────────────────────────────────────────────────────────────
-- With everything that the one for things has: since when it is off and who kept it, the numbers it had, and after a stop only with `limits.cleared`. Both take their turn at one lock
-- (wait_for_item_holds is asked for every switch), so that a stop waits for the holds that are being written and goes ahead of later ones.
CREATE TRIGGER guard_auto_hire_switch BEFORE INSERT OR UPDATE ON public."FeatureFlag" FOR EACH ROW WHEN (NEW.flag_name = 'deal_auto_hire') EXECUTE FUNCTION public.guard_auto_hold_switch();
CREATE TRIGGER keep_auto_hire_switch BEFORE DELETE ON public."FeatureFlag" FOR EACH ROW WHEN (OLD.flag_name = 'deal_auto_hire') EXECUTE FUNCTION public.keep_auto_hold_switch();
CREATE TRIGGER keep_auto_hire_name BEFORE UPDATE OF flag_name ON public."FeatureFlag" FOR EACH ROW WHEN (OLD.flag_name IS DISTINCT FROM NEW.flag_name AND 'deal_auto_hire' IN (OLD.flag_name, NEW.flag_name)) EXECUTE FUNCTION public.keep_auto_hold_switch();
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, description) VALUES ('deal_auto_hire', false,
 'A poster may let Pantopus book one helper for one task by itself, once, and hold their card for it: $250 at most, $500 a month together with things. Needs open_gigs, gig_scope, taken_care_of, deal_agent, deal_reserve and deal_auto_reserve. docs/product/deal-agent/21-hiring-hold-contract.md.')
 ON CONFLICT (flag_name) DO NOTHING;

-- All that hiring needs, but `open_gigs`, which only the server knows.
CREATE FUNCTION public.task_holds_on(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT bool_and(public.person_has_switch(name, p_user_id)) FROM unnest(ARRAY['taken_care_of', 'deal_agent', 'gig_scope', 'deal_reserve', 'deal_auto_reserve', 'deal_auto_hire']) name
$$;
-- As hold_switch_since: whether they have had it without a break since then.
CREATE FUNCTION public.hire_switch_since(p_user_id uuid, p_since timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT public.person_has_switch('deal_auto_hire', p_user_id) AND NOT EXISTS (SELECT FROM public."FeatureFlag" f CROSS JOIN LATERAL jsonb_array_elements(coalesce(f.limits->'offs', '[]'::jsonb)) e WHERE f.flag_name = 'deal_auto_hire' AND (e->>'at')::timestamptz > p_since
  AND NOT coalesce(e->'keep' ? p_user_id::text, false) AND NOT (coalesce((e->>'team')::boolean, false) AND EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id AND lower(u.role::text) IN ('admin', 'staff'))))
$$;

-- ─── What was allowed ──────────────────────────────────────────────────────

-- A mandate of its own for hiring, so that somebody who may hire may not buy with it: only the functions for a task ask for this one.
ALTER TABLE public."AgentSpendMandate" DROP CONSTRAINT "AgentSpendMandate_seller_scope_check", ADD CONSTRAINT "AgentSpendMandate_seller_scope_check" CHECK (seller_scope IN ('listed', 'public_listings', 'task_helpers'));
CREATE INDEX IF NOT EXISTS agent_watch_task_idx ON public."AgentWatch" ((permission->>'gig_id')) WHERE permission IS NOT NULL AND kind = 'home_service' AND status = 'active';

-- As for a thing, and the one task it is for with the key of what that said.
CREATE FUNCTION public.task_permission_is_whole(p jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
 RETURN coalesce(public.item_permission_is_whole(p) AND p->>'kind' = 'home_service' AND (p->>'gig_id')::uuid IS NOT NULL AND p->>'read_key' ~ '^[0-9a-f]{32}$', false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

-- Whether this task still is what they allowed it for: theirs, open, nobody chosen or being paid for, and every word as it was.
CREATE FUNCTION public.task_permission_fits(p jsonb, p_user_id uuid, g public."Gig") RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce(g.id = (p->>'gig_id')::uuid AND g.user_id = p_user_id AND g.status = 'open'
   AND (g.undo_expires_at IS NULL OR g.undo_expires_at <= statement_timestamp())
   AND public.gig_read_key(g) = p->>'read_key', false)
$$;

/*
 Their yes for one task. The order of every hold: the switch, the person, their instruction, the mandate, the permission, and the task last.
 The instruction goes on for as long as somebody could be booked (p_expires_at): it may have been set to end before their card can hold the money.
*/
CREATE FUNCTION public.allow_task_hold(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_title text, p_permission jsonb, p_expires_at timestamptz, p_home_policy jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; g public."Gig"; at timestamptz; paused timestamptz; per_tx integer; per_month integer;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 PERFORM FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire' FOR SHARE;
 -- After the wait for that: it is given now, and not before an "off" that this has waited for.
 at := clock_timestamp();
 IF NOT coalesce(public.task_holds_on(p_user_id), false) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = p_user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 IF NOT coalesce((p_permission->'proof'->>'at')::timestamptz BETWEEN at - interval '15 minutes' AND at + interval '1 minute', false) OR NOT public.task_permission_is_whole(p_permission) THEN
  RAISE EXCEPTION 'allow_task_hold: no proof, no words, or something is missing' USING ERRCODE = '22023';
 END IF;
 per_tx := (p_permission->>'per_purchase_cents')::integer; per_month := (p_permission->>'month_cents')::integer;
 IF per_tx NOT BETWEEN 1 AND 25000 OR per_month NOT BETWEEN per_tx AND 50000 THEN RAISE EXCEPTION 'allow_task_hold: over the limits' USING ERRCODE = '22023'; END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND user_id = p_user_id FOR UPDATE;
 -- Only beside "Handle everything", their first yes, and inside its limit. One that a repeating instruction started never has one.
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.revision <> p_rule_revision OR r.config->>'role' IS DISTINCT FROM 'poster' OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text OR r.config->>'gig_id' IS DISTINCT FROM p_permission->>'gig_id'
   OR NOT coalesce(per_tx <= (r.config->>'limit_cents')::integer, false) THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 IF r.config->>'repeat_id' IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'REPEATS'); END IF;
 IF p_expires_at IS NULL OR p_permission->>'rule_id' IS DISTINCT FROM p_rule_id::text OR (p_permission->>'rule_revision')::integer IS DISTINCT FROM p_rule_revision OR (p_permission->>'until')::timestamptz IS DISTINCT FROM p_expires_at THEN
  RAISE EXCEPTION 'allow_task_hold: not for this instruction' USING ERRCODE = '22023';
 END IF;
 IF p_expires_at <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 IF EXISTS (SELECT FROM public."AgentAttempt" t JOIN public."AgentWatch" y ON y.id = t.watch_id WHERE y.user_id = p_user_id AND y.permission->>'rule_id' = p_rule_id::text AND t.reservation_state = 'reserved') THEN RETURN jsonb_build_object('ok', false, 'code', 'BUSY'); END IF;
 IF public.item_holds_rest(p_user_id, 'buyer', at) THEN RETURN jsonb_build_object('ok', false, 'code', 'RESTING', 'until', public.item_rests_until(p_user_id, 'buyer', at)); END IF;
 -- The person's one mandate for hiring. One that is there keeps its numbers, and one that they turned off stays off.
 SELECT * INTO m FROM public."AgentSpendMandate" WHERE user_id = p_user_id AND identity_context = 'personal' AND category = 'home_service' FOR UPDATE;
 IF m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR (m.id IS NOT NULL AND (m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off')) OR m.per_tx_cap_cents < per_tx OR m.calendar_month_cap_cents < per_month THEN
  RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF', 'most', CASE WHEN m.revoked_at IS NULL AND m.paused_at IS NULL THEN least(m.per_tx_cap_cents, m.calendar_month_cap_cents) END);
 END IF;
 INSERT INTO public."AgentSpendMandate" AS x (user_id, category, initiative_mode, authority_mode, per_tx_cap_cents, calendar_month_cap_cents, cap_timezone, seller_scope)
  VALUES (p_user_id, 'home_service', 'prepare', 'rule_binding', 25000, 50000, p_permission->>'zone', 'task_helpers')
  ON CONFLICT (user_id, identity_context, category) DO UPDATE SET seller_scope = 'task_helpers', updated_at = at
  RETURNING * INTO m;
 PERFORM FROM public."AgentWatch" WHERE user_id = p_user_id AND permission->>'rule_id' = p_rule_id::text AND status = 'active' FOR UPDATE;
 -- Shared: what changes the task waits for this, and then ends what was given here (end_task_permission).
 SELECT * INTO g FROM public."Gig" WHERE id = (p_permission->>'gig_id')::uuid FOR SHARE;
 IF g.id IS NULL OR g.user_id <> p_user_id OR g.status IS DISTINCT FROM 'open' OR EXISTS (SELECT FROM public."GigBid" WHERE gig_id = g.id AND status = 'pending_payment')
   OR EXISTS (SELECT FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = g.id AND kind = 'item' AND state <> 'released' AND (state = 'firm' OR expires_at IS NULL OR expires_at > at)) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_OPEN'); END IF;
 PERFORM public.lock_hiring_people(p_user_id, NULL);
 IF cardinality(public.hiring_lacks(p_user_id, p_home_policy)) > 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_VERIFIED'); END IF;
 IF NOT public.task_permission_fits(p_permission, p_user_id, g) THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = at WHERE user_id = p_user_id AND permission->>'rule_id' = p_rule_id::text AND status = 'active';
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission, created_at) VALUES (p_user_id, 'home_service', left(p_title, 120), m.id, p_expires_at, p_permission, at) RETURNING * INTO w;
 -- Not a change of the instruction, so its revision stays.
 UPDATE public."AgentRule" SET ends_at = p_expires_at, updated_at = at WHERE id = r.id AND ends_at < p_expires_at;
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

/*
 Other hours for one that stands, as change_item_hold_hours: a new one takes its place in this step, with the same card, limits, task, key and end, the hours, the words that they read with them and
 the new proof. Never while a hold of this task is open.
*/
CREATE FUNCTION public.change_task_hold_hours(p_user_id uuid, p_rule_id uuid, p_rule_revision integer, p_watch_id uuid, p_hours jsonb, p_text text, p_text_version integer, p_proof jsonb, p_home_policy jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; g public."Gig"; fresh jsonb; at timestamptz; paused timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 PERFORM FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire' FOR SHARE;
 at := clock_timestamp();
 IF NOT coalesce(public.task_holds_on(p_user_id), false) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = p_user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 IF NOT coalesce((p_proof->>'at')::timestamptz BETWEEN at - interval '15 minutes' AND at + interval '1 minute', false) THEN RAISE EXCEPTION 'change_task_hold_hours: no proof' USING ERRCODE = '22023'; END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND user_id = p_user_id FOR UPDATE;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.revision <> p_rule_revision THEN RETURN jsonb_build_object('ok', false, 'code', 'SEARCH_CHANGED'); END IF;
 SELECT x.* INTO m FROM public."AgentSpendMandate" x JOIN public."AgentWatch" y ON y.mandate_id = x.id WHERE y.id = p_watch_id FOR SHARE OF x;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = p_watch_id AND user_id = p_user_id AND kind = 'home_service' AND permission->>'rule_id' = p_rule_id::text FOR UPDATE;
 IF EXISTS (SELECT FROM public."AgentAttempt" t JOIN public."AgentWatch" y ON y.id = t.watch_id WHERE y.user_id = p_user_id AND y.permission->>'rule_id' = p_rule_id::text AND t.reservation_state = 'reserved') THEN RETURN jsonb_build_object('ok', false, 'code', 'BUSY'); END IF;
 IF w.id IS NULL OR w.status <> 'active' OR NOT public.hire_switch_since(p_user_id, w.created_at) OR least(w.expires_at, (w.permission->>'until')::timestamptz) <= at OR (w.permission->>'rule_revision')::integer IS DISTINCT FROM r.revision THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 IF m.id IS NULL OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off' OR m.per_tx_cap_cents < (w.permission->>'per_purchase_cents')::integer OR m.calendar_month_cap_cents < (w.permission->>'month_cents')::integer THEN
  RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF', 'most', CASE WHEN m.id IS NOT NULL AND m.revoked_at IS NULL AND m.paused_at IS NULL THEN least(m.per_tx_cap_cents, m.calendar_month_cap_cents) END);
 END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = (w.permission->>'gig_id')::uuid FOR SHARE;
 -- (Whatever changed the task couldn't end this one while it was held here: it is over all the same.)
 IF NOT coalesce(public.task_permission_fits(w.permission, p_user_id, g), false) THEN
  UPDATE public."AgentWatch" SET status = 'expired', updated_at = at WHERE id = w.id;
  RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER');
 END IF;
 PERFORM public.lock_hiring_people(p_user_id, NULL);
 IF cardinality(public.hiring_lacks(p_user_id, p_home_policy)) > 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_VERIFIED'); END IF;
 IF w.permission->'hours' = p_hours THEN RETURN jsonb_build_object('ok', false, 'code', 'SAME'); END IF;
 fresh := w.permission || jsonb_build_object('hours', p_hours, 'text', p_text, 'text_version', p_text_version, 'proof', p_proof, 'given_at', to_jsonb(at));
 IF NOT public.task_permission_is_whole(fresh) THEN RAISE EXCEPTION 'change_task_hold_hours: something is missing' USING ERRCODE = '22023'; END IF;
 UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = at WHERE id = w.id;
 INSERT INTO public."AgentWatch" (user_id, kind, title, mandate_id, expires_at, permission, created_at) VALUES (w.user_id, w.kind, w.title, w.mandate_id, w.expires_at, fresh, at) RETURNING * INTO w;
 RETURN jsonb_build_object('ok', true, 'watch', to_jsonb(w));
END $$;

-- ─── When it ends ──────────────────────────────────────────────────────────
-- Taken back, paused, and with a deleted account: end_item_permission, which asks for no kind. Here is what only a task has.

-- For good, when the task is another one, taken or closed, or when its poster began to pay for or reserved somebody themself. It never waits: whoever has the permission in hand at that moment asks for the task
-- next and sees the same (task_permission_fits), so no two can wait for each other. And it never keeps anybody from changing their task.
CREATE FUNCTION public.end_task_permission(p_gig_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 WITH gone AS (SELECT id FROM public."AgentWatch" WHERE permission->>'gig_id' = p_gig_id::text AND permission IS NOT NULL AND kind = 'home_service' AND status = 'active' FOR UPDATE SKIP LOCKED)
 UPDATE public."AgentWatch" w SET status = 'expired', updated_at = clock_timestamp() FROM gone WHERE w.id = gone.id;
END $$;
CREATE FUNCTION public.end_permission_of_changed_task() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 -- (Looked for first: next to no task has one.)
 IF EXISTS (SELECT FROM public."AgentWatch" WHERE permission->>'gig_id' = NEW.id::text AND permission IS NOT NULL AND kind = 'home_service' AND status = 'active' AND NOT public.task_permission_fits(permission, user_id, NEW)) THEN PERFORM public.end_task_permission(NEW.id); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER end_permission_of_changed_task AFTER UPDATE ON public."Gig" FOR EACH ROW WHEN (OLD IS DISTINCT FROM NEW) EXECUTE FUNCTION public.end_permission_of_changed_task();
CREATE FUNCTION public.end_permission_of_chosen_task() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.end_task_permission(CASE TG_TABLE_NAME WHEN 'GigBid' THEN (to_jsonb(NEW)->>'gig_id')::uuid ELSE (to_jsonb(NEW)->>'subject_id')::uuid END);
 RETURN NULL;
END $$;
CREATE TRIGGER end_permission_of_paid_task AFTER UPDATE OF status ON public."GigBid" FOR EACH ROW WHEN (NEW.status IN ('pending_payment', 'accepted') AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.end_permission_of_chosen_task();
CREATE TRIGGER end_permission_of_reserved_task AFTER INSERT ON public."DealClaim" FOR EACH ROW WHEN (NEW.reserved_until IS NOT NULL AND NEW.subject_kind = 'gig') EXECUTE FUNCTION public.end_permission_of_chosen_task();

-- With its instruction, as a search's.
CREATE TRIGGER end_permission_of_instruction AFTER UPDATE OF enabled, revision ON public."AgentRule" FOR EACH ROW WHEN (OLD.kind = 'deal' AND OLD.config->>'role' = 'poster' AND (NOT NEW.enabled OR NEW.revision IS DISTINCT FROM OLD.revision)) EXECUTE FUNCTION public.end_permission_of_search();
CREATE TRIGGER end_permission_of_deleted_instruction BEFORE DELETE ON public."AgentRule" FOR EACH ROW WHEN (OLD.kind = 'deal' AND OLD.config->>'role' = 'poster') EXECUTE FUNCTION public.end_permission_of_search();

-- Those that are over are written down, in portions, as end_permissions_over does for things. Each of the two looks at its own kind and asks for its own switch.
CREATE FUNCTION public.end_task_permissions_over(p_most integer DEFAULT 5000) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
 WITH gone AS (SELECT w.id FROM public."AgentWatch" w WHERE w.permission IS NOT NULL AND w.kind = 'home_service' AND w.status = 'active' AND (w.expires_at <= clock_timestamp() OR NOT public.hire_switch_since(w.user_id, w.created_at)
   OR EXISTS (SELECT FROM public."UserNotificationPreferences" WHERE user_id = w.user_id AND autopilot_paused_at IS NOT NULL)
   OR NOT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = (w.permission->>'rule_id')::uuid AND r.enabled AND r.revision = (w.permission->>'rule_revision')::integer)
   OR NOT EXISTS (SELECT FROM public."Gig" g WHERE g.id = (w.permission->>'gig_id')::uuid AND public.task_permission_fits(w.permission, w.user_id, g))) LIMIT p_most FOR UPDATE OF w SKIP LOCKED)
 UPDATE public."AgentWatch" w SET status = 'expired', updated_at = clock_timestamp() FROM gone WHERE w.id = gone.id;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.task_holds_on(uuid), public.hire_switch_since(uuid, timestamptz), public.task_permission_is_whole(jsonb), public.task_permission_fits(jsonb, uuid, public."Gig"), public.allow_task_hold(uuid, uuid, integer, text, jsonb, timestamptz, jsonb),
 public.change_task_hold_hours(uuid, uuid, integer, uuid, jsonb, text, integer, jsonb, jsonb), public.end_task_permission(uuid), public.end_permission_of_changed_task(), public.end_permission_of_chosen_task(), public.end_task_permissions_over(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_holds_on(uuid), public.hire_switch_since(uuid, timestamptz), public.task_permission_is_whole(jsonb), public.task_permission_fits(jsonb, uuid, public."Gig"), public.allow_task_hold(uuid, uuid, integer, text, jsonb, timestamptz, jsonb),
 public.change_task_hold_hours(uuid, uuid, integer, uuid, jsonb, text, integer, jsonb, jsonb), public.end_task_permission(uuid), public.end_task_permissions_over(integer) TO service_role;
COMMIT;
