-- The deal agent: a yes to an item's offer counts only for the offer as it was read (docs/product/deal-agent/07-items-contract.md, section 6).
-- A discussion can turn a waiting offer into the terms the two settled on, in the same row. Without this, a seller's page that was open since before
-- could sell at a price they never saw.
-- Backwards compatible: yes. One more form of a function; the older forms answer as before. Apply before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_offer_updated_at: the offer as the caller read it; one that was changed since is refused with OFFER_CHANGED, under the same locks in the same
-- order as the yes itself. p_facts_version as before (20261226090110), or NULL.
CREATE FUNCTION public.accept_listing_offer(p_offer_id uuid, p_actor_id uuid, p_facts_version integer, p_offer_updated_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE o public."ListingOffer"; item uuid;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 PERFORM 1 FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 -- One that is over, or accepted already, is answered as such.
 IF o.status IN ('pending', 'countered') AND o.updated_at IS DISTINCT FROM p_offer_updated_at THEN RETURN jsonb_build_object('error', 'OFFER_CHANGED'); END IF;
 RETURN public.accept_listing_offer(p_offer_id, p_actor_id, p_facts_version);
END $$;
REVOKE ALL ON FUNCTION public.accept_listing_offer(uuid, uuid, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_listing_offer(uuid, uuid, integer, timestamptz) TO service_role;

COMMIT;
