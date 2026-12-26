-- Backwards compatible: yes. One new function, called only by the new backend; no table, column or row changes. The deployed backend goes
-- on accepting an offer in separate steps. Apply before the backend that uses it.
--
-- A yes to an offer was five writes: hold the item, accept the offer, decline the others. A stop between the first two left the item on
-- hold for nobody, for good. Here it is one: the item's row is locked first, so two yeses wait for each other and one of them wins.
SET LOCAL lock_timeout = '5s';

-- The seller's yes to an offer that waits, or the buyer's to a counter. Answers { offer, title, by, declined: [{ id, buyer_id, was }],
-- reused }, or { error }: NOT_FOUND, NOT_YOURS (with the offer's status), EXPIRED, UNAVAILABLE. The same yes again answers with what it did.
CREATE FUNCTION public.accept_listing_offer(p_offer_id uuid, p_actor_id uuid) RETURNS jsonb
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

 -- Everyone else first: the item is this buyer's now. One that was accepted before the seller put the item back on sale is let go too.
 WITH gone AS (
  UPDATE public."ListingOffer" x SET status = 'declined', responded_at = clock_timestamp(), updated_at = clock_timestamp()
   FROM (SELECT id, status AS was FROM public."ListingOffer" WHERE listing_id = item AND id <> o.id AND status IN ('pending', 'countered', 'accepted')) before
   WHERE x.id = before.id RETURNING x.id, x.buyer_id, before.was)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'buyer_id', buyer_id, 'was', was) ORDER BY id), '[]'::jsonb) INTO others FROM gone;
 -- "Promised to a buyer, awaiting handoff": what payment and trades look for.
 UPDATE public."Listing" SET status = 'pending_pickup', active_offer_count = 0, updated_at = clock_timestamp() WHERE id = item;
 UPDATE public."ListingOffer" SET status = 'accepted', amount = CASE WHEN by_buyer THEN coalesce(counter_amount, amount) ELSE amount END,
   responded_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = o.id RETURNING * INTO o;
 RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'by', CASE WHEN by_buyer THEN 'buyer' ELSE 'seller' END, 'declined', others, 'reused', false);
END $$;
REVOKE ALL ON FUNCTION public.accept_listing_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_listing_offer(uuid, uuid) TO service_role;
