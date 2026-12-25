-- Backwards compatible: yes. Empty columns, triggers that do nothing for a listing or an offer without them, two new functions, a wider
-- answer from accept_listing_offer under a third argument, and a switch that is off. The deployed backend writes none of it.
-- Apply after 20261226155600_accepted_offers_end.sql and before the backend that uses it. No new table.
-- Rules: docs/product/deal-agent/07-items-contract.md. The columns rest on the founder's word of December 25, 2026.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. What the seller confirmed: { "kind": "sofa", "facts": { "removable_legs": { "value": "yes", "at", "via", "drawback"? } } }, only rows of
-- backend/config/itemFacts.js. NULL: a listing from before, or from an app without the list.
ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS item_facts jsonb;
-- How it changes hands: { "pickup": { "windows" }, "delivery": { "miles", "price_cents", "windows" }, "loading": "buyer" | "seller", "zone" }.
ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS handoff jsonb;
-- Goes up with every change of the facts, the handoff, the price or the condition of a listing that has either of the two above.
ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS facts_version integer NOT NULL DEFAULT 1;
-- What changed last, and when: { "removable_legs": { "v": 3, "review": true } }. `review`: people who made an offer before it look again.
ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS facts_changed jsonb;
ALTER TABLE public."Listing" ADD CONSTRAINT listing_item_facts CHECK (
  (item_facts IS NULL OR (jsonb_typeof(item_facts) = 'object' AND coalesce(jsonb_typeof(item_facts->'facts') = 'object', false) AND char_length(coalesce(item_facts->>'kind', '')) BETWEEN 1 AND 40))
  AND (handoff IS NULL OR jsonb_typeof(handoff) = 'object') AND (facts_changed IS NULL OR jsonb_typeof(facts_changed) = 'object')
  AND char_length(coalesce(item_facts::text, '')) <= 8000 AND char_length(coalesce(handoff::text, '')) <= 4000) NOT VALID;

-- 2. What an offer says beside its price: { "total_cents", "item_cents", "delivery_cents", "handoff", "window", "loading" }. `amount` stays what the
-- buyer pays, delivery included, so that what is compared is what the checkout charges. NULL: only a price.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS terms jsonb;
-- The item as the buyer knew it when they made the offer, or last kept it.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS facts_version integer;
ALTER TABLE public."ListingOffer" ADD CONSTRAINT listing_offer_terms CHECK (terms IS NULL OR (
  jsonb_typeof(terms) = 'object' AND terms - ARRAY['total_cents', 'item_cents', 'delivery_cents', 'handoff', 'window', 'loading'] = '{}'::jsonb
  AND coalesce(terms->>'handoff' IN ('pickup', 'delivery'), false) AND facts_version IS NOT NULL)) NOT VALID;

-- Every way a listing is edited counts, so this is the database's to do.
CREATE FUNCTION public.count_listing_facts_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE changed jsonb := '{}'::jsonb; next integer := OLD.facts_version + 1; was jsonb; now_is jsonb; name text;
BEGIN
 NEW.facts_version := OLD.facts_version;
 NEW.facts_changed := OLD.facts_changed;
 IF OLD.item_facts IS NULL AND NEW.item_facts IS NULL AND OLD.handoff IS NULL AND NEW.handoff IS NULL THEN RETURN NEW; END IF;
 FOR name IN SELECT jsonb_object_keys(coalesce(OLD.item_facts->'facts', '{}'::jsonb) || coalesce(NEW.item_facts->'facts', '{}'::jsonb)) LOOP
  was := OLD.item_facts->'facts'->name->'value';
  now_is := NEW.item_facts->'facts'->name->'value';
  -- One that was confirmed and isn't so any more, or a new one that people would rather have known.
  IF was IS DISTINCT FROM now_is THEN
   changed := changed || jsonb_build_object(name, jsonb_build_object('v', next, 'review', was IS NOT NULL OR coalesce((NEW.item_facts->'facts'->name->>'drawback')::boolean, false)));
  END IF;
 END LOOP;
 IF NEW.item_facts->>'kind' IS DISTINCT FROM OLD.item_facts->>'kind' THEN changed := changed || jsonb_build_object('kind', jsonb_build_object('v', next, 'review', OLD.item_facts IS NOT NULL)); END IF;
 -- Worse than it was: the conditions stand from new to for parts.
 IF NEW.condition IS DISTINCT FROM OLD.condition THEN changed := changed || jsonb_build_object('condition', jsonb_build_object('v', next, 'review', coalesce(NEW.condition > OLD.condition, false))); END IF;
 IF NEW.handoff IS DISTINCT FROM OLD.handoff THEN changed := changed || jsonb_build_object('handoff', jsonb_build_object('v', next, 'review', false)); END IF;
 IF NEW.price IS DISTINCT FROM OLD.price OR NEW.is_free IS DISTINCT FROM OLD.is_free THEN changed := changed || jsonb_build_object('price', jsonb_build_object('v', next, 'review', false)); END IF;
 IF changed = '{}'::jsonb THEN RETURN NEW; END IF;
 NEW.facts_version := next;
 NEW.facts_changed := coalesce(OLD.facts_changed, '{}'::jsonb) || changed;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.count_listing_facts_version() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER count_listing_facts_version BEFORE UPDATE OF item_facts, handoff, facts_version, facts_changed, price, is_free, condition ON public."Listing"
 FOR EACH ROW EXECUTE FUNCTION public.count_listing_facts_version();

-- An offer's parts always add up to what is paid, whoever writes the amount: a counter changes the price of the item, not of the delivery.
CREATE FUNCTION public.keep_listing_offer_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE total bigint; brings bigint;
BEGIN
 IF NEW.terms IS NULL THEN RETURN NEW; END IF;
 total := round(coalesce(NEW.amount, 0) * 100);
 brings := coalesce((NEW.terms->>'delivery_cents')::bigint, 0);
 IF brings < 0 OR total < brings THEN RAISE EXCEPTION 'OFFER_TERMS_TOTAL' USING ERRCODE = '23514'; END IF;
 NEW.terms := NEW.terms || jsonb_build_object('total_cents', total, 'delivery_cents', brings, 'item_cents', total - brings);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.keep_listing_offer_terms() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER keep_listing_offer_terms BEFORE INSERT OR UPDATE OF amount, terms ON public."ListingOffer"
 FOR EACH ROW EXECUTE FUNCTION public.keep_listing_offer_terms();

-- Whether something people should know changed after this offer was made or last kept.
CREATE FUNCTION public.listing_offer_is_outdated(l public."Listing", p_facts_version integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT p_facts_version IS NOT NULL AND EXISTS (SELECT FROM jsonb_each(coalesce(l.facts_changed, '{}'::jsonb)) c
  WHERE coalesce((c.value->>'review')::boolean, false) AND (c.value->>'v')::integer > p_facts_version)
$$;

-- 3. The yes, with the item as it was read. p_facts_version: the version the caller checked the offer against; another one now is refused
-- with CHANGED, under the item's lock, so a correction and a yes can't cross. NULL: as before.
CREATE FUNCTION public.accept_listing_offer(p_offer_id uuid, p_actor_id uuid, p_facts_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid;
BEGIN
 IF p_facts_version IS NOT NULL THEN
  SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
  SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
  SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id;
  IF o.id IS NOT NULL AND o.status IN ('pending', 'countered') AND l.status = 'active' THEN
   IF l.facts_version <> p_facts_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
   IF public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('error', 'OUTDATED'); END IF;
  END IF;
 END IF;
 RETURN public.accept_listing_offer(p_offer_id, p_actor_id);
END $$;

-- The buyer read what changed and keeps their offer, or, once it was accepted, leaves it: the item is on sale again in the same step.
-- Answers { offer, title, left, back }, or { error }: NOT_FOUND, CHANGED (read it again), NOT_OPEN, NOT_OUTDATED.
CREATE FUNCTION public.review_listing_offer(p_offer_id uuid, p_buyer_id uuid, p_facts_version integer, p_keep boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; back boolean := false;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id AND buyer_id = p_buyer_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.status NOT IN ('pending', 'countered', 'accepted') THEN RETURN jsonb_build_object('error', 'NOT_OPEN'); END IF;
 IF l.facts_version <> p_facts_version THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF p_keep THEN
  UPDATE public."ListingOffer" SET facts_version = l.facts_version, updated_at = clock_timestamp() WHERE id = o.id AND facts_version IS DISTINCT FROM l.facts_version RETURNING * INTO o;
  IF NOT FOUND THEN SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id; END IF;
  RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'left', false, 'back', false);
 END IF;
 IF o.status <> 'accepted' OR NOT public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('error', 'NOT_OUTDATED'); END IF;
 -- A card that was charged is a sale: that is settled between them, or by a refund.
 IF EXISTS (SELECT FROM public."Payment" WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text NOT IN ('canceled', 'failed', 'authorize_pending', 'authorization_failed', 'authorized')) THEN
  RETURN jsonb_build_object('error', 'NOT_OPEN');
 END IF;
 UPDATE public."ListingOffer" SET status = 'withdrawn', updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
 IF l.status = 'pending_pickup' AND NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = item AND status = 'accepted') THEN
  UPDATE public."Listing" SET status = 'active', updated_at = clock_timestamp() WHERE id = item;
  back := true;
 END IF;
 RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'left', true, 'back', back);
END $$;
REVOKE ALL ON FUNCTION public.listing_offer_is_outdated(public."Listing", integer), public.accept_listing_offer(uuid, uuid, integer), public.review_listing_offer(uuid, uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_listing_offer(uuid, uuid, integer), public.review_listing_offer(uuid, uuid, integer, boolean) TO service_role;

-- 4. The switch, off for everyone. Only the founder turns it on.
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_items', false, false, ARRAY[]::uuid[], 'Marketplace: confirmed facts, delivery and pickup as terms, one question for everyone, goals for buying and selling. Needs marketplace.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;

-- The checks above are for new rows at once. Reading the old rows needs no lock that stops anyone, so it has a transaction of its own.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."Listing" VALIDATE CONSTRAINT listing_item_facts;
ALTER TABLE public."ListingOffer" VALIDATE CONSTRAINT listing_offer_terms;
COMMIT;
