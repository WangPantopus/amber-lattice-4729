-- A yes to a trade counts only while all its items are kept for it, and what a trade or a buyer has just got doesn't go back on sale beside that.
--
-- For a server that says yes in two steps, the items first and then the trade: the one from before move_listing_trade (20261229400660), alone, or beside the new one during a release. When an
-- owner put an item back on sale or marked it sold between the two steps, the trade was accepted without that item, or the item ended up in two trades. The second step now changes nothing
-- then. That server already takes that for a refusal and gives back what it had kept.
--
-- The rule, and why it is safe:
--  * Such a server only keeps items that are on sale. So whoever had an item before that has lost it, and only somebody who took it since then can stand in the way of this yes.
--  * "Since then" is the last ten minutes. The database writes the time of a yes and of a completion itself, into "ListingTrade".updated_at, so no server's clock matters. responded_at and
--    completed_at stay what the server wrote: the one on dev compares them to find out whether a step was its own.
--  * The trades from before this carry the time of a server, which may be wrong by any amount. So this looks once, while it is applied, which of them have their items at that moment, and
--    goes by that, not by their time (trade_is_new below).
--  * Why ten minutes: both servers give up on a request after ten seconds. What the one in production does after a yes it does within a minute; the one on dev looks again before each try.
--  * It is asked of trades that are accepted now. One that was refused or called off holds nothing up, however new it is.
--  * And of trades completed in the last minute: such a server completes the trade first and marks its items sold after that, so for a moment they are still kept, for that trade. Within that
--    minute nobody can put them back on sale: take_listing_back refuses it for just as long, by this same time.
--  * Before 20261229400660 the server in production left an accepted trade standing when an item of it went back on sale. Such a trade stands in nobody's way, and stays as it is.
--
-- Below that, for the same server: what is given back beside a trade or a buyer, an item that is kept for nobody, and a completed trade that is set back to accepted.
-- take_listing_back is replaced once more. It stands on the version of 20261229400660, with three differences:
--  * An item that is kept for nobody can be taken back, whatever it was when the request began. The older server ends an item's trade in a step of its own before it asks here, so a trade
--    that took the item in between was over by then, and the item stayed kept.
--  * Its trades end before the item changes: while one stands that took it just now, the item stays kept, by the trigger here.
--  * Whether a trade was completed in the last minute is read from the time the database wrote, not from a server's clock (trade_is_new).
--
-- All of it is one transaction, so that there is no moment with only a part of it: a give-back that came in between put items on sale that a trade had. What 20261229401070 was reserved for is
-- in here.
-- Backwards compatible: yes. The functions that are replaced keep their names, arguments and answers. No table or column changes, and no stored row is touched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL bytea_output = 'hex';

-- Nobody changes an item or a trade until this is in. Some of the functions here change an item first and others a trade, so whoever has one of the two may be waiting for the other. A deadlock is
-- broken after a second. So this waits for less than that in all, and otherwise lets go of both and tries again. Only when five seconds of that weren't enough does it wait longer for the first
-- one: an automatic vacuum gives way only after a second. Somebody's step can be the one that is stopped then; asking again works.
DO $lock$
DECLARE give_up timestamptz := clock_timestamp() + interval '15 seconds';
BEGIN
 LOOP
  BEGIN
   PERFORM set_config('lock_timeout', CASE WHEN clock_timestamp() < give_up - interval '10 seconds' THEN '500ms' ELSE '2s' END, true);
   LOCK TABLE public."Listing" IN SHARE ROW EXCLUSIVE MODE;
   PERFORM set_config('lock_timeout', '400ms', true);
   LOCK TABLE public."ListingTrade" IN SHARE ROW EXCLUSIVE MODE;
   PERFORM set_config('lock_timeout', '5s', true);
   EXIT;
  EXCEPTION WHEN lock_not_available THEN
   IF clock_timestamp() > give_up THEN RAISE; END IF;
  END;
  PERFORM pg_sleep(0.1);
 END LOOP;
END $lock$;

-- A trade is only accepted while every item is kept, and for nobody else. When it is, that is the time of the yes.
CREATE FUNCTION public.trade_yes_needs_its_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '500ms' AS $$
DECLARE items uuid[]; kept integer;
BEGIN
 SELECT array_agg(DISTINCT i) INTO items FROM unnest(NEW.offered_listing_ids || NEW.target_listing_id) i;
 -- By id, as everywhere. Whoever takes one back waits for this yes, or is seen here. But such a server's yes has locked its trade already, and everybody else locks the items first: whoever
 -- has them now may be waiting for this trade. So it waits for less than the second after which a deadlock is broken, and is refused then, like any yes that came too late.
 BEGIN
  PERFORM 1 FROM public."Listing" WHERE id = ANY (items) ORDER BY id FOR UPDATE;
 EXCEPTION WHEN lock_not_available THEN RETURN NULL;
 END;
 -- Kept in this very transaction (move_listing_trade, which looked at everything under the same locks and ends older trades itself), or kept before it.
 SELECT count(*) INTO kept FROM public."Listing" l WHERE l.id = ANY (items) AND l.status = 'pending_pickup' AND (l.xmin = pg_current_xact_id()::xid OR NOT (public.trade_just_took_item(l.id)
  OR EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = l.id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))));
 IF kept <> cardinality(items) THEN RETURN NULL; END IF;
 NEW.updated_at := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER trade_yes_needs_its_items BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'proposed' AND NEW.status = 'accepted') EXECUTE FUNCTION public.trade_yes_needs_its_items();

-- The time of a completion, by the same clock.
CREATE FUNCTION public.trade_completed_by_this_clock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
CREATE TRIGGER trade_completed_by_this_clock BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.status = 'completed') EXECUTE FUNCTION public.trade_completed_by_this_clock();

-- What was under way when this came. A trade that an older server had accepted or completed just before has that server's time, and with a slow clock it would look old already: the late give-back
-- of a yes whose answer was lost put its items on sale. Items and trades are locked by now, so nothing changes while this looks, and from here on the database writes the time. It goes only by what the database knows itself: the state of the items, their updated_at, which it writes at every change of an item (touch_updated_at), and the order in which
-- the rows were written (the age of xmin). No time that a server wrote decides anything by itself.
-- A trade stood at that moment when all its items were kept, no buyer had one of them, and
--  * accepted: every item changed in the ten minutes before. Its items were kept in the step before its yes, so one that wasn't touched for longer means an older yes, which no server is still
--    busy with;
--  * completed: its items weren't marked sold after it. (An item keeps its sold_at when it comes back on sale. This compares two servers' times, but only together with the order of writing.)
-- It didn't when its items were kept for somebody else since then. A yes keeps all its items in one step, and two items of one trade that were
-- written together, with no other kept item, show such a step until one of them is changed again. So:
--  * another trade's step has one of them, and either has an item that this trade doesn't have, or has all of the other's and came after this trade was written. A trade is always written after
--    its own step, so two items that were changed together after that aren't one;
--  * or, when its own step isn't seen in full any more, another accepted or completed trade that shares an item was written after it, and so was every item of that one.
-- This changes no row. The function below knows those trades by a fingerprint of their id and the time in their row, as long as nobody has changed it since, and keeps no id. They are new for ten
-- minutes from here, or one minute when they are completed, and every other trade from before isn't, whatever its time says. After that the fingerprints mean nothing any more.
DO $upgrade$
DECLARE at timestamptz := clock_timestamp(); accepted bytea[]; completed bytea[]; ahead bytea[];
BEGIN
 WITH kept AS MATERIALIZED (
  SELECT sha256(convert_to(x.id || ' ' || extract(epoch FROM x.updated_at), 'UTF8')) AS key, x.id, x.status, age(x.xmin) AS written, i.items, l.*
  FROM public."ListingTrade" x CROSS JOIN LATERAL (SELECT array_agg(DISTINCT e) AS items FROM unnest(x.offered_listing_ids || x.target_listing_id) e) i
  CROSS JOIN LATERAL (SELECT count(*) AS n, min(o.updated_at) AS first, max(age(o.xmin)) AS first_written,
    bool_and(coalesce(o.sold_at >= x.completed_at, false) AND age(o.xmin) < age(x.xmin)) AS sold
   FROM public."Listing" o WHERE o.id = ANY (i.items) AND o.status = 'pending_pickup') l
  WHERE x.status IN ('proposed', 'accepted', 'completed') AND l.n = cardinality(i.items)
 ), one_step AS MATERIALIZED (
  SELECT x.id, s.items, age(s.step) AS written, s.items @> (x.offered_listing_ids || x.target_listing_id) AS whole FROM public."ListingTrade" x
  CROSS JOIN LATERAL (SELECT o.xmin AS step, array_agg(o.id) AS items FROM public."Listing" o WHERE o.id = ANY (x.offered_listing_ids || x.target_listing_id) AND o.status = 'pending_pickup' GROUP BY o.xmin) s
  WHERE (x.status = 'proposed' OR (x.status IN ('accepted', 'completed') AND age(s.step) >= age(x.xmin))) AND cardinality(s.items) > 1
   AND NOT EXISTS (SELECT FROM public."Listing" o WHERE o.xmin = s.step AND o.status = 'pending_pickup' AND o.id <> ALL (x.offered_listing_ids || x.target_listing_id))
 )
 SELECT array_agg(t.key) FILTER (WHERE t.status = 'accepted' AND t.first > at - interval '10 minutes'), array_agg(t.key) FILTER (WHERE t.status = 'completed' AND NOT t.sold) INTO accepted, completed
 FROM kept t WHERE NOT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = ANY (t.items) AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))
  AND NOT EXISTS (SELECT FROM one_step s WHERE s.id <> t.id AND s.items && t.items AND (NOT s.items <@ t.items OR (s.whole AND s.written < t.written)))
  AND (EXISTS (SELECT FROM one_step s WHERE s.items @> t.items AND s.items <@ t.items AND s.written >= t.written)
   OR NOT EXISTS (SELECT FROM kept x WHERE x.id <> t.id AND x.status IN ('accepted', 'completed') AND x.items && t.items AND x.written < t.written AND x.first_written < t.written));
 -- From before as well, but by a clock that is ahead.
 SELECT array_agg(sha256(convert_to(x.id || ' ' || extract(epoch FROM x.updated_at), 'UTF8'))) INTO ahead FROM public."ListingTrade" x WHERE x.status IN ('accepted', 'completed') AND x.updated_at > at;
 EXECUTE format($make$
CREATE FUNCTION public.trade_is_new(p_trade public."ListingTrade") RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- Accepted in the last ten minutes, or completed in the last minute.
 SELECT coalesce(CASE WHEN p_trade.updated_at > %1$L::timestamptz AND k.key <> ALL (%4$L::bytea[]) THEN p_trade.updated_at > clock_timestamp() - m.lasts
  ELSE clock_timestamp() < %1$L::timestamptz + m.lasts AND k.key = ANY (CASE p_trade.status WHEN 'accepted' THEN %2$L::bytea[] ELSE %3$L::bytea[] END) END, false)
 FROM (SELECT sha256(convert_to(p_trade.id || ' ' || extract(epoch FROM p_trade.updated_at), 'UTF8')) AS key) k, (SELECT CASE p_trade.status WHEN 'accepted' THEN interval '10 minutes' WHEN 'completed' THEN interval '1 minute' END AS lasts) m;
$$ $make$, at, coalesce(accepted, '{}'), coalesce(completed, '{}'), coalesce(ahead, '{}'));
END $upgrade$;

-- Whether such a trade, other than p_not, has this item.
CREATE FUNCTION public.trade_just_took_item(p_listing_id uuid, p_not uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingTrade" x WHERE x.status IN ('accepted', 'completed') AND (x.target_listing_id = p_listing_id OR p_listing_id = ANY (x.offered_listing_ids))
  AND x.id IS DISTINCT FROM p_not AND public.trade_is_new(x));
$$;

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
    OR (x.status = 'completed' AND public.trade_is_new(x))));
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

-- A trade is completed only while every item is kept for it, like its yes, or marked sold in this very step, at the very time of the completion (move_listing_trade, which looks itself). The server in
-- production doesn't look: it marked items sold that somebody else had by then. It takes this for a trade that isn't open any more. The one on dev looks before it asks.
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
 -- It changed since the request began, but it is kept for nobody: no trade and no buyer has it. A yes that has kept it, but isn't one yet, is refused then.
 IF l.status::text IS DISTINCT FROM p_from AND NOT (l.status = 'pending_pickup'
   AND NOT EXISTS (SELECT FROM public."ListingTrade" x WHERE x.status = 'accepted' AND (x.target_listing_id = l.id OR l.id = ANY (x.offered_listing_ids)))
   AND NOT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.listing_id = l.id AND (x.status = 'accepted' OR x.ending = 'charging')))
  THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = ANY (locked) AND (status = 'accepted' OR ending = 'charging') ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingTrade" WHERE status = 'accepted' AND (target_listing_id = l.id OR l.id = ANY (offered_listing_ids)) ORDER BY id FOR UPDATE;
 at := date_trunc('milliseconds', clock_timestamp());
 IF EXISTS (SELECT FROM public."ListingTrade" x WHERE (x.target_listing_id = l.id OR l.id = ANY (x.offered_listing_ids))
   AND ((x.status = 'accepted' AND NOT (x.offered_listing_ids || x.target_listing_id) <@ locked) OR (x.status = 'completed' AND public.trade_is_new(x)))) THEN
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

REVOKE ALL ON FUNCTION public.trade_is_new(public."ListingTrade"), public.trade_just_took_item(uuid, uuid), public.trade_yes_needs_its_items(), public.trade_completed_by_this_clock(),
 public.kept_item_stays(), public.trade_item_held_elsewhere(uuid, public."ListingTrade"), public.trade_set_back_as_its_items_say(), public.trade_set_back_gives_back(), public.trade_completed_needs_its_items(), public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.take_listing_back(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
