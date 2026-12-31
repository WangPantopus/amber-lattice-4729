-- After 20261229401040, for the same server: what is given back beside a trade or a buyer, an item that is kept for nobody, and a completed trade that is
-- set back to accepted.
-- take_listing_back is replaced once more. It stands on the version of 20261229400660, with three differences:
--  * An item that is kept for nobody can be taken back, whatever it was when the request began. The older server ends an item's trade in a step of its own before it asks here, so a trade
--    that took the item in between was over by then, and the item stayed kept.
--  * Its trades end before the item changes: while one stands that took it just now, the item stays kept, by the trigger here.
--  * Whether a trade was completed in the last minute is read from the time the database wrote (updated_at), not from a server's clock.
-- New since the number was reserved: the yes itself moved to 20261229401040. Here are what goes back on sale, what a completed trade needs and becomes when it is set back, and take_listing_back.
-- Backwards compatible: yes. The function keeps its name, its arguments and its answer. No table or column changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What a trade took just now, or a buyer has whose offer was accepted, doesn't go back on sale beside that: for a trade, within ten minutes of its yes or a minute of its completion
-- (trade_just_took_item). A yes that was refused gives back what it had kept, and may have looked just before somebody else got it, or not looked at all. What it had kept was on sale a
-- moment ago, so a trade from before that has no claim to it.
CREATE FUNCTION public.kept_item_stays() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 RETURN CASE WHEN NOT public.trade_just_took_item(NEW.id)
  AND NOT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = NEW.id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging')) THEN NEW END;
END $$;
CREATE TRIGGER kept_item_stays BEFORE UPDATE OF status ON public."Listing"
 FOR EACH ROW WHEN (OLD.status = 'pending_pickup' AND NEW.status = 'active') EXECUTE FUNCTION public.kept_item_stays();

-- As in 20261229400660, but for trades that are completed. It compared the times of two yeses, which two servers may have written: after an older server with a slow clock had said yes, a trade
-- completed before that, whose item had honestly come back on sale, still seemed to have it. Then the trade that stands couldn't be completed, and called off it left the item kept. A
-- completed trade has an item only until it is marked sold (trade_just_took_item).
CREATE OR REPLACE FUNCTION public.trade_item_held_elsewhere(p_listing_id uuid, p_trade public."ListingTrade") RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = p_listing_id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))
  OR EXISTS (SELECT FROM public."ListingTrade" x WHERE x.id <> p_trade.id AND (x.target_listing_id = p_listing_id OR p_listing_id = ANY (x.offered_listing_ids))
   AND ((x.status = 'accepted' AND (x.responded_at, x.id) > (coalesce(p_trade.responded_at, '-infinity'::timestamptz), p_trade.id))
    OR (x.status = 'completed' AND x.updated_at > clock_timestamp() - interval '1 minute')));
$$;

-- An older server completes a trade first and marks its items sold after that. When that fails, it sets the trade back to accepted: the one in production without looking whether only the answer
-- was lost, the one on dev also when an item isn't kept any more. Here the items say what is true:
--  * All of them are still kept, for it: it is accepted again, and its yes counts from now.
--  * All of them were marked sold at one time, not before its completion: that was this completion, only the answer was lost, and the trade stays completed. (One server writes both times. An
--    item keeps its sold_at when it goes on sale again.)
--  * Otherwise it can't stand any more, and is called off, and what it still kept goes back on sale.
-- For the last one it must have its items, and nobody asks a second time. So it tries for about three seconds (a server waits ten), and never waits for one item as long as the second after
-- which a deadlock is broken: it is never this step that is stopped, but whoever has an item and wants this trade. If it can't have them all, and one is still kept, the trade is accepted
-- again, as that server asked, and so no item is left without anybody. Its yes doesn't count as new then, it can only be completed once every item is kept for it (see below), and calling it
-- off or taking one of its items back ends it as ever.
CREATE FUNCTION public.trade_set_back_as_its_items_say() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '400ms' AS $$
DECLARE items uuid[]; reached boolean := false; kept integer; pending integer; sold integer; times integer;
BEGIN
 SELECT array_agg(DISTINCT i) INTO items FROM unnest(NEW.offered_listing_ids || NEW.target_listing_id) i;
 LOOP
  BEGIN
   PERFORM 1 FROM public."Listing" WHERE id = ANY (items) ORDER BY id FOR UPDATE;
   reached := true;
  EXCEPTION WHEN lock_not_available THEN NULL;
  END;
  EXIT WHEN reached OR clock_timestamp() > statement_timestamp() + interval '3 seconds';
 END LOOP;
 SELECT count(*) FILTER (WHERE l.status = 'pending_pickup' AND NOT public.trade_just_took_item(l.id, NEW.id) AND NOT public.trade_item_held_elsewhere(l.id, OLD)),
  count(*) FILTER (WHERE l.status = 'pending_pickup'), count(*) FILTER (WHERE l.sold_at >= OLD.completed_at), count(DISTINCT l.sold_at) INTO kept, pending, sold, times
  FROM public."Listing" l WHERE l.id = ANY (items);
 NEW.updated_at := clock_timestamp();
 IF kept = cardinality(items) THEN RETURN NEW; END IF;
 IF sold = cardinality(items) AND times = 1 THEN RETURN NULL; END IF;
 IF reached OR pending = 0 THEN NEW.status := 'cancelled'; ELSE NEW.updated_at := NEW.updated_at - interval '10 minutes'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trade_set_back_as_its_items_say BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'completed' AND NEW.status = 'accepted') EXECUTE FUNCTION public.trade_set_back_as_its_items_say();

-- Called off that way, what it still kept goes back on sale, but for what somebody else has, as when any trade ends (end_listing_trade). What there is to give back is locked by
-- the trigger above.
CREATE FUNCTION public.trade_set_back_gives_back() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '400ms' AS $$
BEGIN
 UPDATE public."Listing" l SET status = 'active', updated_at = NEW.updated_at WHERE (l.id = NEW.target_listing_id OR l.id = ANY (NEW.offered_listing_ids)) AND l.status = 'pending_pickup'
  AND public.trade_item_is_givers(l, NEW) AND NOT public.trade_item_held_elsewhere(l.id, NEW);
 RETURN NULL;
END $$;
CREATE TRIGGER trade_set_back_gives_back AFTER UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'completed' AND NEW.status = 'cancelled') EXECUTE FUNCTION public.trade_set_back_gives_back();

-- A trade is completed only while every item is kept for it, like its yes (20261229401040), or marked sold in this very step, at the
-- very time of the completion (move_listing_trade, which looks itself). The server in production
-- doesn't look: it marked items sold that somebody else had by then. It takes this for a trade that isn't open any more. The one on dev looks before it asks.
CREATE FUNCTION public.trade_completed_needs_its_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE items uuid[]; kept integer;
BEGIN
 SELECT array_agg(DISTINCT i) INTO items FROM unnest(NEW.offered_listing_ids || NEW.target_listing_id) i;
 BEGIN
  PERFORM 1 FROM public."Listing" WHERE id = ANY (items) ORDER BY id FOR UPDATE;
 EXCEPTION WHEN lock_not_available THEN RETURN NULL;
 END;
 SELECT count(*) INTO kept FROM public."Listing" l WHERE l.id = ANY (items) AND ((l.xmin = pg_current_xact_id()::xid AND l.status = 'sold' AND l.sold_at = NEW.completed_at) OR (l.status = 'pending_pickup'
  AND NOT public.trade_just_took_item(l.id, NEW.id) AND NOT public.trade_item_held_elsewhere(l.id, OLD)));
 RETURN CASE WHEN kept = cardinality(items) THEN NEW END;
END $$;
CREATE TRIGGER trade_completed_needs_its_items BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.status = 'completed') EXECUTE FUNCTION public.trade_completed_needs_its_items();

CREATE OR REPLACE FUNCTION public.take_listing_back(p_listing_id uuid, p_seller_id uuid, p_from text, p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; t public."ListingTrade"; done jsonb; ended jsonb := '[]'::jsonb; trades jsonb := '[]'::jsonb; locked uuid[]; at timestamptz; goes text := CASE p_to WHEN 'gone' THEN 'archived' ELSE p_to END;
BEGIN
 IF p_to NOT IN ('active', 'archived', 'draft', 'sold', 'gone') THEN RAISE EXCEPTION 'take_listing_back: %', p_to USING ERRCODE = '22023'; END IF;
 IF NOT EXISTS (SELECT FROM public."Listing" WHERE id = p_listing_id AND user_id = p_seller_id) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- The other items of its trades go back on sale with it, so all of them are locked first, in the one order.
 SELECT array_append(coalesce(array_agg(i), '{}'), p_listing_id) INTO locked FROM public."ListingTrade" x CROSS JOIN LATERAL unnest(x.offered_listing_ids || x.target_listing_id) i
  WHERE x.status = 'accepted' AND (x.target_listing_id = p_listing_id OR p_listing_id = ANY (x.offered_listing_ids));
 PERFORM 1 FROM public."Listing" WHERE id = ANY (locked) ORDER BY id FOR UPDATE;
 SELECT * INTO l FROM public."Listing" WHERE id = p_listing_id AND user_id = p_seller_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- It changed since the request began, but it is kept for nobody: no trade and no buyer has it. A yes that has kept it, but isn't one yet, is refused then (20261229401040).
 IF l.status::text IS DISTINCT FROM p_from AND NOT (l.status = 'pending_pickup'
   AND NOT EXISTS (SELECT FROM public."ListingTrade" x WHERE x.status = 'accepted' AND (x.target_listing_id = l.id OR l.id = ANY (x.offered_listing_ids)))
   AND NOT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.listing_id = l.id AND (x.status = 'accepted' OR x.ending = 'charging')))
  THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = ANY (locked) AND (status = 'accepted' OR ending = 'charging') ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingTrade" WHERE status = 'accepted' AND (target_listing_id = l.id OR l.id = ANY (offered_listing_ids)) ORDER BY id FOR UPDATE;
 at := date_trunc('milliseconds', clock_timestamp());
 IF EXISTS (SELECT FROM public."ListingTrade" x WHERE (x.target_listing_id = l.id OR l.id = ANY (x.offered_listing_ids))
   AND ((x.status = 'accepted' AND NOT (x.offered_listing_ids || x.target_listing_id) <@ locked) OR (x.status = 'completed' AND x.updated_at > at - interval '1 minute'))) THEN
  RETURN jsonb_build_object('error', 'CHANGED');
 END IF;
 -- All of them are looked at before the first one ends.
 FOR o IN SELECT * FROM public."ListingOffer" WHERE listing_id = l.id AND (status = 'accepted' OR ending = 'charging') ORDER BY id LOOP
  IF o.ending = 'charging' OR (o.ending IS NULL AND public.item_offer_money(o)->>'state' = 'taking') THEN RETURN jsonb_build_object('error', 'CHARGING', 'offer_id', o.id); END IF;
 END LOOP;
 -- Its trades end first: while one of them stands, the item stays kept for it.
 FOR t IN SELECT * FROM public."ListingTrade" WHERE status = 'accepted' AND (target_listing_id = l.id OR l.id = ANY (offered_listing_ids)) ORDER BY id LOOP
  trades := trades || public.end_listing_trade(t.id, l.id, at);
 END LOOP;
 FOR o IN SELECT * FROM public."ListingOffer" WHERE listing_id = l.id AND status = 'accepted' ORDER BY id LOOP
  IF p_to = 'sold' THEN
   IF o.ending IS NOT NULL OR public.item_offer_money(o)->>'state' NOT IN ('held', 'open') THEN CONTINUE; END IF;
   UPDATE public."ListingOffer" SET ending = 'letting_go', ending_at = at, updated_at = at, ending_note = jsonb_build_object('what', 'let_go', 'by', 'seller', 'actor', p_seller_id, 'why', 'sold_elsewhere', 'from', l.status) WHERE id = o.id RETURNING * INTO o;
  ELSIF o.ending IS NULL THEN
   done := public.end_item_offer(o.id, 'let_go', 'seller', p_seller_id, 'taken_down', '{"refund": true}'::jsonb);
   IF NOT coalesce((done->>'won')::boolean, false) THEN RAISE EXCEPTION 'take_listing_back: %', done; END IF;
   SELECT * INTO o FROM public."ListingOffer" WHERE id = o.id;
  ELSE UPDATE public."ListingOffer" SET status = 'declined', responded_at = at, updated_at = at WHERE id = o.id RETURNING * INTO o; END IF;
  ended := ended || jsonb_build_object('id', o.id, 'buyer_id', o.buyer_id, 'at', o.ending_at, 'ending', o.ending);
 END LOOP;
 UPDATE public."Listing" SET status = goes::public.listing_status, archived_at = CASE WHEN goes = 'archived' THEN at ELSE archived_at END, sold_at = CASE WHEN goes = 'sold' AND l.status::text <> 'sold' THEN at ELSE sold_at END,
   updated_at = at WHERE id = l.id RETURNING * INTO l;
 RETURN jsonb_build_object('listing', jsonb_build_object('id', l.id, 'status', l.status, 'sold_at', l.sold_at, 'archived_at', l.archived_at), 'title', l.title, 'ended', ended, 'trades', trades);
END $$;

REVOKE ALL ON FUNCTION public.kept_item_stays(), public.trade_item_held_elsewhere(uuid, public."ListingTrade"), public.trade_set_back_as_its_items_say(), public.trade_set_back_gives_back(), public.trade_completed_needs_its_items(), public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.take_listing_back(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
