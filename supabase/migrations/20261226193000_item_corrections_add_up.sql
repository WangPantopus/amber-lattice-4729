-- Backwards compatible: yes. Three functions as they were, each with a repair; no table, column or row changes. A file of its own because the
-- ones they come from are merged. Apply after 20261226191500_item_goals.sql.
--
-- 1. A correction stays one. Each key of `facts_changed` kept only its newest change, so a second change that was no reason to look again
--    ("for parts", then "fair") hid the first. It now also keeps `rv`, the version of the last change people should look at.
-- 2. A listing without facts or hours can have offers with terms too: a worse condition then counts as well.
-- 3. A yes tells the winner's side first: whoever was still discussing the item hears that it went to someone else, not just that it ended.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The version of the last change of one key that people who had an offer should look at; 0 when there was none.
CREATE FUNCTION public.listing_review_version(p_change jsonb) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce((p_change->>'rv')::integer, CASE WHEN coalesce((p_change->>'review')::boolean, false) THEN (p_change->>'v')::integer END, 0)
$$;

CREATE OR REPLACE FUNCTION public.count_listing_facts_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE changed jsonb := '{}'::jsonb; next integer := OLD.facts_version + 1; was jsonb; now_is jsonb; name text; again boolean; one record; kept jsonb;
BEGIN
 NEW.facts_version := OLD.facts_version;
 NEW.facts_changed := OLD.facts_changed;
 IF OLD.item_facts IS NULL AND NEW.item_facts IS NULL AND OLD.handoff IS NULL AND NEW.handoff IS NULL THEN
  -- Nothing here rests on a version, unless somebody has an offer with terms on it.
  IF NEW.price IS NOT DISTINCT FROM OLD.price AND NEW.is_free IS NOT DISTINCT FROM OLD.is_free AND NEW.condition IS NOT DISTINCT FROM OLD.condition THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = OLD.id AND facts_version IS NOT NULL AND status IN ('pending', 'countered', 'accepted'))
   AND NOT EXISTS (SELECT FROM public."DealThread" WHERE subject_kind = 'listing' AND subject_id = OLD.id AND state IN ('open', 'agreed')) THEN RETURN NEW; END IF;
 END IF;
 FOR name IN SELECT jsonb_object_keys(coalesce(OLD.item_facts->'facts', '{}'::jsonb) || coalesce(NEW.item_facts->'facts', '{}'::jsonb)) LOOP
  was := OLD.item_facts->'facts'->name->'value';
  now_is := NEW.item_facts->'facts'->name->'value';
  -- One that was confirmed and isn't so any more, or a new one that people would rather have known.
  IF was IS DISTINCT FROM now_is THEN
   changed := changed || jsonb_build_object(name, was IS NOT NULL OR coalesce((NEW.item_facts->'facts'->name->>'drawback')::boolean, false));
  END IF;
 END LOOP;
 IF NEW.item_facts->>'kind' IS DISTINCT FROM OLD.item_facts->>'kind' THEN changed := changed || jsonb_build_object('kind', OLD.item_facts IS NOT NULL); END IF;
 -- Worse than it was: the conditions stand from new to for parts.
 IF NEW.condition IS DISTINCT FROM OLD.condition THEN changed := changed || jsonb_build_object('condition', coalesce(NEW.condition > OLD.condition, false)); END IF;
 IF NEW.handoff IS DISTINCT FROM OLD.handoff THEN changed := changed || jsonb_build_object('handoff', false); END IF;
 IF NEW.price IS DISTINCT FROM OLD.price OR NEW.is_free IS DISTINCT FROM OLD.is_free THEN changed := changed || jsonb_build_object('price', false); END IF;
 IF changed = '{}'::jsonb THEN RETURN NEW; END IF;
 NEW.facts_version := next;
 kept := coalesce(OLD.facts_changed, '{}'::jsonb);
 FOR one IN SELECT key, value::text::boolean AS look FROM jsonb_each(changed) LOOP
  again := one.look;
  kept := kept || jsonb_build_object(one.key, jsonb_build_object('v', next, 'review', again, 'rv', CASE WHEN again THEN next ELSE public.listing_review_version(kept->one.key) END));
 END LOOP;
 NEW.facts_changed := kept;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.count_listing_facts_version(), public.listing_review_version(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.listing_review_version(jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.listing_offer_is_outdated(l public."Listing", p_facts_version integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT p_facts_version IS NOT NULL AND EXISTS (SELECT FROM jsonb_each(coalesce(l.facts_changed, '{}'::jsonb)) c WHERE public.listing_review_version(c.value) > p_facts_version)
$$;

-- As in 20261226154815_accept_listing_offer.sql, but for the order of the last three steps.
CREATE OR REPLACE FUNCTION public.accept_listing_offer(p_offer_id uuid, p_actor_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; by_buyer boolean; others jsonb;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = item AND status IN ('pending', 'countered', 'accepted') ORDER BY id FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF NOT FOUND OR p_actor_id NOT IN (o.seller_id, o.buyer_id) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 by_buyer := p_actor_id = o.buyer_id;
 -- Accepted at the price of a counter: that was the buyer's yes. Any other was the seller's.
 IF o.status = 'accepted' AND l.status = 'pending_pickup' AND by_buyer = coalesce(o.counter_amount IS NOT NULL AND o.amount = o.counter_amount, false) THEN
  RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'by', CASE WHEN by_buyer THEN 'buyer' ELSE 'seller' END, 'declined', '[]'::jsonb, 'reused', true);
 END IF;
 IF o.status IS DISTINCT FROM (CASE WHEN by_buyer THEN 'countered' ELSE 'pending' END)::public.listing_offer_status THEN
  RETURN jsonb_build_object('error', 'NOT_YOURS', 'status', o.status);
 END IF;
 IF o.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'EXPIRED'); END IF;
 IF l.status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('error', 'UNAVAILABLE'); END IF;

 -- "Promised to a buyer, awaiting handoff": what payment and trades look for.
 UPDATE public."Listing" SET status = 'pending_pickup', active_offer_count = 0, updated_at = clock_timestamp() WHERE id = item;
 UPDATE public."ListingOffer" SET status = 'accepted', amount = CASE WHEN by_buyer THEN coalesce(counter_amount, amount) ELSE amount END,
   responded_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
 -- Everyone else: the item is this buyer's now. One that was accepted before the seller put the item back on sale is let go too.
 WITH gone AS (
  UPDATE public."ListingOffer" x SET status = 'declined', responded_at = clock_timestamp(), updated_at = clock_timestamp()
   FROM (SELECT id, status AS was FROM public."ListingOffer" WHERE listing_id = item AND id <> o.id AND status IN ('pending', 'countered', 'accepted')) before
   WHERE x.id = before.id RETURNING x.id, x.buyer_id, before.was)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'buyer_id', buyer_id, 'was', was) ORDER BY id), '[]'::jsonb) INTO others FROM gone;
 RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'by', CASE WHEN by_buyer THEN 'buyer' ELSE 'seller' END, 'declined', others, 'reused', false);
END $$;
REVOKE ALL ON FUNCTION public.accept_listing_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_listing_offer(uuid, uuid) TO service_role;
COMMIT;
