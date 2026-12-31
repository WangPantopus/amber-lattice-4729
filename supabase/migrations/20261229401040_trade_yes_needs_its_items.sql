-- A yes to a trade counts only while all its items are kept for it.
--
-- For a server that says yes in two steps, the items first and then the trade: the one from before move_listing_trade (20261229400660), alone, or beside the new one during a release. When an
-- owner put an item back on sale or marked it sold between the two steps, the trade was accepted without that item, or the item ended up in two trades. The second step now changes nothing
-- then. That server already takes that for a refusal and gives back what it had kept.
--
-- The rule, and why it is safe:
--  * Such a server only keeps items that are on sale. So whoever had an item before that has lost it, and only somebody who took it since then can stand in the way of this yes.
--  * "Since then" is the last ten minutes. The database writes the time of a yes and of a completion itself, into "ListingTrade".updated_at, so no server's clock matters (but for the first
--    minutes, for trades from before this). responded_at and completed_at stay what the server wrote: the one on dev compares them to find out whether a step was its own.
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

-- Whether a trade (other than p_not) took this item in the last ten minutes, or was completed in the last minute (see above).
CREATE FUNCTION public.trade_just_took_item(p_listing_id uuid, p_not uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingTrade" WHERE ((status = 'accepted' AND updated_at > clock_timestamp() - interval '10 minutes')
   OR (status = 'completed' AND updated_at > clock_timestamp() - interval '1 minute'))
  AND (target_listing_id = p_listing_id OR p_listing_id = ANY (offered_listing_ids)) AND id IS DISTINCT FROM p_not);
$$;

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

REVOKE ALL ON FUNCTION public.trade_just_took_item(uuid, uuid), public.trade_yes_needs_its_items(), public.trade_completed_by_this_clock() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
