-- A listing goes back on sale in several ways: its seller puts it there (take_listing_back), its sale falls through (end_item_offer), a paid sale is given back (settle_item_ending), an
-- accepted offer is deleted with its buyer (release_item_of_gone_offer), or a swap can't finish (tradeService.js). None of them looked at the listing's own end. After a sale that outlasted
-- it, the seller was told that it is back on sale, nobody found it, and the expiry job put it away again within a quarter of an hour.
--
-- Here it is one rule for all of them, in the same write: it isn't put away any more, and one that has ended, or would within a day, gets the time that a new listing of its kind gets. One
-- that has time left keeps its own end, and one without an end stays without one.
--
-- Backwards compatible: yes. One new function and one trigger, which only looks when a listing's status is written as active. Nothing that is stored changes by itself.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The hours are those of EXPIRATION_RULES in backend/routes/listings.js, which a new and a refreshed listing get. They belong together: change both.
CREATE FUNCTION public.listing_comes_back() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.archived_at := NULL;
 -- Said once more of one that is on sale already, it is no way around the wait between two refreshes: only once it has ended.
 IF NEW.expires_at <= clock_timestamp() + (CASE WHEN OLD.status = 'active' THEN interval '0' ELSE interval '1 day' END) THEN
  NEW.expires_at := clock_timestamp() + make_interval(hours => CASE NEW.listing_type::text
   WHEN 'free_item' THEN 48 WHEN 'wanted_request' THEN 168 WHEN 'pre_order' THEN 168 WHEN 'recurring' THEN 2160 WHEN 'flash_sale' THEN 4 ELSE 720 END);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.listing_comes_back() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER listing_comes_back BEFORE UPDATE OF status ON public."Listing" FOR EACH ROW WHEN (NEW.status = 'active') EXECUTE FUNCTION public.listing_comes_back();
COMMIT;
