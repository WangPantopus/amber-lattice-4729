-- After 20261229401040, for the same server: what is given back beside a trade or a buyer, and an item that is kept for nobody.
-- take_listing_back is replaced once more. It stands on the version of 20261229400660, with three differences:
--  * An item that is kept for nobody can be taken back, whatever it was when the request began. The older server ends an item's trade in a step of its own before it asks here, so a trade
--    that took the item in between was over by then, and the item stayed kept.
--  * Its trades end before the item changes: while one stands that took it just now, the item stays kept, by the trigger here.
--  * Whether a trade was completed in the last minute is read from the time the database wrote (updated_at), not from a server's clock.
-- New since the number was reserved: three parts became two. The trigger here, and take_listing_back; the yes itself is 20261229401040.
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

REVOKE ALL ON FUNCTION public.kept_item_stays(), public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.take_listing_back(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
