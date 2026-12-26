-- It stands on 20261229020100_item_holds.sql.
--
-- Three rare cases of an automatic hold, before anybody tries it (docs/product/deal-agent/13-spending-rules.md): a permission whose row is taken at the very moment of the seller's yes, a new
-- handover time that is agreed on while the hold is still being written down, and a month that nobody could tell.
--
-- Backwards compatible: yes. One trigger that only looks while the bank is asked for a hold of ours, one function that is new, and one that is replaced by itself with a wait of a second.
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

REVOKE ALL ON FUNCTION public.guard_item_time_while_asked(), public.note_item_month(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_item_month(uuid, boolean) TO service_role;

-- The only table that people are using, last and alone.
CREATE TRIGGER guard_item_time_while_asked BEFORE UPDATE OF terms ON public."ListingOffer" FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.terms->'window' IS DISTINCT FROM OLD.terms->'window') EXECUTE FUNCTION public.guard_item_time_while_asked();
COMMIT;
