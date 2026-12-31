-- A yes to a trade counts only while all its items are kept for it.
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
--    minute nobody can put them back on sale: take_listing_back refuses it for just as long (by this same time, once 20261229401070 is in).
--  * Before 20261229400660 the server in production left an accepted trade standing when an item of it went back on sale. Such a trade stands in nobody's way, and stays as it is.
--
-- New since the number was reserved: only this is left here. What goes back on sale beside a trade or a buyer, and take_listing_back, follow in 20261229401070. The two belong together: until
-- the second is in, a server that is refused here can still put an item on sale that somebody else got meanwhile.
-- Backwards compatible: yes. It replaces no function, changes no table or column, and touches no stored row.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
-- of a yes whose answer was lost put its items on sale. The two triggers above have locked the trades by now, so nobody accepts or completes one while this looks, and from here on the database
-- writes the time. It goes only by what the database knows itself: the state of the items, their updated_at, which it writes at every change of an item (touch_updated_at), and the order in which
-- the rows were written (the age of xmin). No time that a server wrote decides anything by itself.
-- A trade stood at that moment when all its items were kept, no buyer had one of them, and
--  * accepted: every item changed in the ten minutes before. Its items were kept in the step before its yes, so one that wasn't touched for longer means an older yes, which no server is still
--    busy with;
--  * completed: its items weren't marked sold after it. (An item keeps its sold_at when it comes back on sale. This compares two servers' times, but only together with the order of writing.)
-- It didn't when its items were kept for somebody else since then. A yes keeps all its items in one step, and two items of one trade that were
-- written together, with no other kept item, show such a step until one of them is changed again. So:
--  * another trade's step has one of them, and either has an item that this trade doesn't have, or came after this trade was written. A trade is always written after its own step;
--  * or, when its own step isn't seen in full any more, another accepted or completed trade that shares an item was written after it, and so was every item of that one.
-- This changes no row. The function below knows those trades by id and by the time in their row, as long as nobody has changed it since. They are new for ten minutes from here, or one minute when
-- they are completed, and every other trade from before isn't, whatever its time says. After that the lists mean nothing any more.
DO $upgrade$
DECLARE at timestamptz := clock_timestamp(); accepted text[]; completed text[]; ahead text[];
BEGIN
 WITH kept AS MATERIALIZED (
  SELECT x.id || ' ' || extract(epoch FROM x.updated_at) AS key, x.id, x.status, age(x.xmin) AS written, i.items, l.*
  FROM public."ListingTrade" x CROSS JOIN LATERAL (SELECT array_agg(DISTINCT e) AS items FROM unnest(x.offered_listing_ids || x.target_listing_id) e) i
  CROSS JOIN LATERAL (SELECT count(*) AS n, min(o.updated_at) AS first, max(age(o.xmin)) AS first_written,
    bool_and(coalesce(o.sold_at >= x.completed_at, false) AND age(o.xmin) < age(x.xmin)) AS sold
   FROM public."Listing" o WHERE o.id = ANY (i.items) AND o.status = 'pending_pickup') l
  WHERE x.status IN ('proposed', 'accepted', 'completed') AND l.n = cardinality(i.items)
 ), one_step AS MATERIALIZED (
  SELECT s.items, age(s.step) AS written FROM public."ListingTrade" x
  CROSS JOIN LATERAL (SELECT o.xmin AS step, array_agg(o.id) AS items FROM public."Listing" o WHERE o.id = ANY (x.offered_listing_ids || x.target_listing_id) AND o.status = 'pending_pickup' GROUP BY o.xmin) s
  WHERE x.status IN ('proposed', 'accepted', 'completed') AND cardinality(s.items) > 1
   AND NOT EXISTS (SELECT FROM public."Listing" o WHERE o.xmin = s.step AND o.status = 'pending_pickup' AND o.id <> ALL (x.offered_listing_ids || x.target_listing_id))
 )
 SELECT array_agg(t.key) FILTER (WHERE t.status = 'accepted' AND t.first > at - interval '10 minutes'), array_agg(t.key) FILTER (WHERE t.status = 'completed' AND NOT t.sold) INTO accepted, completed
 FROM kept t WHERE NOT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = ANY (t.items) AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))
  AND NOT EXISTS (SELECT FROM one_step s WHERE s.items && t.items AND (NOT s.items <@ t.items OR s.written < t.written))
  AND (EXISTS (SELECT FROM one_step s WHERE s.items @> t.items AND s.items <@ t.items)
   OR NOT EXISTS (SELECT FROM kept x WHERE x.id <> t.id AND x.status IN ('accepted', 'completed') AND x.items && t.items AND x.written < t.written AND x.first_written < t.written));
 -- From before as well, but by a clock that is ahead.
 SELECT array_agg(x.id || ' ' || extract(epoch FROM x.updated_at)) INTO ahead FROM public."ListingTrade" x WHERE x.status IN ('accepted', 'completed') AND x.updated_at > at;
 EXECUTE format($make$
CREATE FUNCTION public.trade_is_new(p_trade public."ListingTrade") RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- Accepted in the last ten minutes, or completed in the last minute.
 SELECT coalesce(CASE WHEN p_trade.updated_at > %1$L::timestamptz AND k.key <> ALL (%4$L::text[]) THEN p_trade.updated_at > clock_timestamp() - m.lasts
  ELSE clock_timestamp() < %1$L::timestamptz + m.lasts AND k.key = ANY (CASE p_trade.status WHEN 'accepted' THEN %2$L::text[] ELSE %3$L::text[] END) END, false)
 FROM (SELECT p_trade.id || ' ' || extract(epoch FROM p_trade.updated_at) AS key) k, (SELECT CASE p_trade.status WHEN 'accepted' THEN interval '10 minutes' WHEN 'completed' THEN interval '1 minute' END AS lasts) m;
$$ $make$, at, coalesce(accepted, '{}'), coalesce(completed, '{}'), coalesce(ahead, '{}'));
END $upgrade$;

-- Whether such a trade, other than p_not, has this item.
CREATE FUNCTION public.trade_just_took_item(p_listing_id uuid, p_not uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingTrade" x WHERE x.status IN ('accepted', 'completed') AND (x.target_listing_id = p_listing_id OR p_listing_id = ANY (x.offered_listing_ids))
  AND x.id IS DISTINCT FROM p_not AND public.trade_is_new(x));
$$;

REVOKE ALL ON FUNCTION public.trade_is_new(public."ListingTrade"), public.trade_just_took_item(uuid, uuid), public.trade_yes_needs_its_items(), public.trade_completed_by_this_clock() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
