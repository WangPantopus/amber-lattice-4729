-- A yes to a trade counts only while all its items are kept for it.
--
-- For a server that says yes in two steps, the items first and then the trade: the one from before move_listing_trade (20261229400660), alone, or beside the new one during a release. When an
-- owner put an item back on sale or marked it sold between the two steps, the trade was accepted without that item, or the item ended up in two trades. The second step now changes nothing
-- then. That server already takes that for a refusal and gives back what it had kept.
--
-- The rule, and why it is safe:
--  * Such a server only keeps items that are on sale. So whoever had an item before that has lost it, and only somebody who took it since then can stand in the way of this yes.
--  * "Since then" is the last ten minutes, by "ListingTrade".responded_at, the time of the yes. move_listing_trade writes it with the database's clock, the servers before it with their own.
--    Ten minutes are far more than lie between two steps of one request, or between two clocks. An empty time counts as long ago.
--  * It is asked of trades that are accepted now. One that was refused or called off holds nothing up, however new it is.
--  * And of trades completed in the last minute: such a server completes the trade first and marks its items sold after that, so for a moment they are still kept, for that trade. Within that
--    minute nobody can put them back on sale honestly: take_listing_back refuses it for just as long. A minute is less than two clocks can differ, so the database writes this time itself:
--    "ListingTrade".updated_at, when the trade is completed. completed_at stays what the server wrote: the one on dev compares it to find out whether a step was its own.
--  * The server in production leaves an accepted trade standing when an item of it goes back on sale. Such a trade from before stands in nobody's way, and stays as it is.
--
-- New since the number was reserved: only this is left here. What goes back on sale beside a trade or a buyer, and take_listing_back, follow in 20261229401070. The two belong together: until
-- the second is in, a server that is refused here can still put an item on sale that somebody else got meanwhile.
-- Backwards compatible: yes. It replaces no function, changes no table or column, and touches no stored row.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Whether a trade took this item in the last ten minutes, or was completed in the last minute (see above).
CREATE FUNCTION public.trade_just_took_item(p_listing_id uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingTrade" WHERE ((status = 'accepted' AND responded_at > clock_timestamp() - interval '10 minutes')
   OR (status = 'completed' AND updated_at > clock_timestamp() - interval '1 minute'))
  AND (target_listing_id = p_listing_id OR p_listing_id = ANY (offered_listing_ids)));
$$;

-- A trade is only accepted while every item is kept, and for nobody else.
CREATE FUNCTION public.trade_yes_needs_its_items() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE items uuid[]; kept integer;
BEGIN
 SELECT array_agg(DISTINCT i) INTO items FROM unnest(NEW.offered_listing_ids || NEW.target_listing_id) i;
 -- By id, as everywhere. Whoever takes one back waits for this yes, or is seen here.
 PERFORM 1 FROM public."Listing" WHERE id = ANY (items) ORDER BY id FOR UPDATE;
 -- Kept in this very transaction (move_listing_trade, which looked at everything under the same locks and ends older trades itself), or kept before it.
 SELECT count(*) INTO kept FROM public."Listing" l WHERE l.id = ANY (items) AND l.status = 'pending_pickup' AND (l.xmin = pg_current_xact_id()::xid OR NOT (public.trade_just_took_item(l.id)
  OR EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = l.id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))));
 RETURN CASE WHEN kept = cardinality(items) THEN NEW END;
END $$;
CREATE TRIGGER trade_yes_needs_its_items BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'proposed' AND NEW.status = 'accepted') EXECUTE FUNCTION public.trade_yes_needs_its_items();

-- When a trade was completed, by the one clock that everybody here reads.
CREATE FUNCTION public.trade_completed_by_this_clock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;
CREATE TRIGGER trade_completed_by_this_clock BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status = 'accepted' AND NEW.status = 'completed') EXECUTE FUNCTION public.trade_completed_by_this_clock();

REVOKE ALL ON FUNCTION public.trade_just_took_item(uuid), public.trade_yes_needs_its_items(), public.trade_completed_by_this_clock() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
