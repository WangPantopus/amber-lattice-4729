-- Backwards compatible: yes. One new function called only by the new backend, and a switch that is off. No table, column or row changes.
-- Apply after 20261226090150_item_negotiation.sql and before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The seller's yes, said by their instruction: one offer on one item, once, inside the terms they confirmed (config.auto: { from_cents }).
-- Everything is read again under the locks, the instruction first, so a pause, a change of it, a correction of the item, another price, a
-- newer offer or a sale by hand in between wins. So do terms that are settled with somebody else. The permission is used up in the same
-- step. The buyer still pays by hand. The price is the item's alone, as the seller named it: the delivery comes on top.
-- Answers accept_listing_offer's own answer, or { error }: STOPPED, MOVED (another item or price than they allowed it for), CHANGED (just
-- now: look again), HELD, OUTSIDE, or one of that function's.
CREATE FUNCTION public.accept_listing_offer_by_rule(p_offer_id uuid, p_offer_updated_at timestamptz, p_rule_id uuid, p_rule_revision integer, p_facts_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."AgentRule"; l public."Listing"; o public."ListingOffer"; paused timestamptz; done jsonb;
BEGIN
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND kind = 'deal' FOR UPDATE;
 IF NOT FOUND OR NOT r.enabled OR r.revision <> p_rule_revision OR r.ends_at <= clock_timestamp() OR r.config->>'role' IS DISTINCT FROM 'seller'
   OR coalesce(r.config->'auto'->>'from_cents' !~ '^[1-9][0-9]{1,8}$', true) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = r.user_id FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id::text = r.config->>'listing_id' AND user_id = r.user_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 -- The item, its hours and its price as the seller read them when they allowed this.
 IF NOT public.deal_item_rule_is_current(r.id, l) THEN RETURN jsonb_build_object('error', 'MOVED'); END IF;
 IF l.facts_version <> p_facts_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id AND listing_id = l.id FOR UPDATE;
 IF NOT FOUND OR o.status <> 'pending' OR o.updated_at IS DISTINCT FROM p_offer_updated_at THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 -- The price, an hour, in time, and who loads: what they confirmed, not what the caller says.
 IF o.terms IS NULL OR coalesce((o.terms->>'item_cents')::bigint, 0) < (r.config->'auto'->>'from_cents')::bigint OR jsonb_typeof(o.terms->'window') IS DISTINCT FROM 'object'
   OR (o.terms->'window'->>'start')::timestamptz <= clock_timestamp() OR coalesce((o.terms->'window'->>'end')::timestamptz > (r.config->>'by')::timestamptz, false)
   OR (r.config->>'loading' = 'buyer' AND o.terms->>'handoff' = 'pickup' AND o.terms->>'loading' IS DISTINCT FROM 'buyer')
   OR (o.terms->>'loading' = 'seller' AND r.config->>'loading' IS DISTINCT FROM 'seller') THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = l.user_id AND blocked_user_id = o.buyer_id) OR (blocker_user_id = o.buyer_id AND blocked_user_id = l.user_id)) THEN RETURN jsonb_build_object('error', 'OUTSIDE'); END IF;
 IF EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'listing' AND subject_id = l.id AND state <> 'released' AND claimant_id <> o.buyer_id
   AND (expires_at IS NULL OR expires_at > clock_timestamp())) THEN RETURN jsonb_build_object('error', 'HELD'); END IF;
 done := public.accept_listing_offer(o.id, l.user_id, p_facts_version);
 IF done ? 'error' THEN RETURN done; END IF;
 -- Once: another yes takes another permission, also when this sale falls through.
 UPDATE public."AgentRule" SET config = config || jsonb_build_object('auto', NULL, 'accepted_offer', o.id), revision = revision + 1, updated_at = clock_timestamp() WHERE id = r.id;
 RETURN done;
END $$;
REVOKE ALL ON FUNCTION public.accept_listing_offer_by_rule(uuid, timestamptz, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_listing_offer_by_rule(uuid, timestamptz, uuid, integer, integer) TO service_role;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_auto_accept', false, false, ARRAY[]::uuid[], 'A seller may let Pantopus say yes to one offer on one item, once, inside confirmed terms. The buyer still pays by hand. Needs deal_items, deal_agent and taken_care_of.')
ON CONFLICT (flag_name) DO NOTHING;
COMMIT;
