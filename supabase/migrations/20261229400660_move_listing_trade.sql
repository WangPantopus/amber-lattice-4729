-- A trade and its items change together. Until now the server moved the trade's row, and then each item: one that stopped in between left a completed trade with items that nobody had sold,
-- or kept items for a trade that was over. And putting an item back on sale ended its trade in a step of its own, before it was known whether the item could go back at all.
--
-- The locks come in one order everywhere: items by id, then their offers by id, then trades by id. accept_listing_offer, end_item_offer, settle_item_ending and take_listing_back lock an
-- item before its offers too. Every decision is made from what is read after the locks.
-- Backwards compatible: yes. take_listing_back keeps its name, its arguments and its answer, which has one more key; the server before this one doesn't read it. No table or column changes.
BEGIN;

-- Whether somebody else than this trade holds an item: a buyer whose offer was accepted, or who is being charged for it now (it reads `completed` then, and `accepted` again when nothing was
-- charged), or a trade that was accepted after this one. Its item is locked by whoever asks.
CREATE FUNCTION public.trade_item_held_elsewhere(p_listing_id uuid, p_trade public."ListingTrade") RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = p_listing_id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'))
  OR EXISTS (SELECT FROM public."ListingTrade" x WHERE x.id <> p_trade.id AND x.status IN ('accepted', 'completed') AND (x.target_listing_id = p_listing_id OR p_listing_id = ANY (x.offered_listing_ids))
   AND (x.responded_at, x.id) > (coalesce(p_trade.responded_at, '-infinity'::timestamptz), p_trade.id));
$$;

-- Whether an item is still its giver's own: the target's, or the proposer's for what they offered. It can change hands while a trade keeps it.
CREATE FUNCTION public.trade_item_is_givers(l public."Listing", p_trade public."ListingTrade") RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(l.user_id = CASE WHEN l.id = p_trade.target_listing_id THEN p_trade.target_user_id ELSE p_trade.proposer_id END, false);
$$;

-- An accepted trade is over, and what it kept goes back on sale, but for what somebody else holds or owns by now, which stays as it is, and `p_except`, whose owner says themself what becomes
-- of it. What Pantopus took down is put away instead (listing_comes_back). Its items and its row are locked by whoever calls. Answers what its two people are told, `back` being what is on
-- sale again.
CREATE FUNCTION public.end_listing_trade(p_trade_id uuid, p_except uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t public."ListingTrade"; back uuid[];
BEGIN
 UPDATE public."ListingTrade" SET status = 'cancelled', updated_at = p_at WHERE id = p_trade_id AND status = 'accepted' RETURNING * INTO t;
 IF NOT FOUND THEN RAISE EXCEPTION 'end_listing_trade: % is not accepted', p_trade_id USING ERRCODE = '22023'; END IF;
 WITH free AS (
  UPDATE public."Listing" l SET status = 'active', updated_at = p_at WHERE (l.id = t.target_listing_id OR l.id = ANY (t.offered_listing_ids)) AND l.id IS DISTINCT FROM p_except
   AND l.status = 'pending_pickup' AND public.trade_item_is_givers(l, t) AND NOT public.trade_item_held_elsewhere(l.id, t) RETURNING l.id, l.status)
 SELECT coalesce(array_agg(id ORDER BY id) FILTER (WHERE status = 'active'), '{}') INTO back FROM free;
 RETURN jsonb_build_object('id', t.id, 'target_listing_id', t.target_listing_id, 'target_user_id', t.target_user_id, 'proposer_id', t.proposer_id,
  'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'back', to_jsonb(back));
END $$;

-- One step of a trade, with every item of it: accept, decline, complete, or call_off (its proposer takes a proposal back, or either side calls off an accepted trade).
-- Answers { trade, title, closed }, `closed` being accepted trades of the same items from before this one, which end with it (as end_listing_trade answers them), or { error }:
-- NOT_FOUND, NOT_YOURS, NOT_OPEN (`status`: what it is by now), UNAVAILABLE (an item can't be promised), TRADE_OVER (an item isn't kept for it any more,
-- is somebody else's by now, or was taken down), CHANGED (something moved this very moment: ask again).
CREATE FUNCTION public.move_listing_trade(p_trade_id uuid, p_actor_id uuid, p_what text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE t public."ListingTrade"; one public."ListingTrade"; items uuid[]; locked uuid[]; at timestamptz; fit integer; closed jsonb := '[]'::jsonb;
BEGIN
 IF p_what IS NULL OR p_what NOT IN ('accept', 'decline', 'complete', 'call_off') THEN RAISE EXCEPTION 'move_listing_trade: %', p_what USING ERRCODE = '22023'; END IF;
 SELECT * INTO t FROM public."ListingTrade" WHERE id = p_trade_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- What a trade is about never changes. With it are locked the items of every other accepted trade that shares one, as that may end here too.
 SELECT array_agg(DISTINCT i) INTO items FROM unnest(t.offered_listing_ids || t.target_listing_id) i;
 SELECT items || coalesce(array_agg(i), '{}') INTO locked FROM public."ListingTrade" x CROSS JOIN LATERAL unnest(x.offered_listing_ids || x.target_listing_id) i
  WHERE x.status = 'accepted' AND (x.target_listing_id = ANY (items) OR x.offered_listing_ids && items);
 PERFORM 1 FROM public."Listing" WHERE id = ANY (locked) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = ANY (locked) AND (status = 'accepted' OR ending = 'charging') ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingTrade" WHERE id = t.id OR (status = 'accepted' AND (target_listing_id = ANY (items) OR offered_listing_ids && items)) ORDER BY id FOR UPDATE;

 -- Everything again, as it is now that nobody else can change it.
 SELECT * INTO t FROM public."ListingTrade" WHERE id = p_trade_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p_actor_id IS NULL OR p_actor_id NOT IN (t.target_user_id, t.proposer_id) THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 IF (p_what IN ('accept', 'decline') AND t.status <> 'proposed') OR (p_what = 'complete' AND t.status <> 'accepted') OR (p_what = 'call_off' AND t.status NOT IN ('proposed', 'accepted')) THEN RETURN jsonb_build_object('error', 'NOT_OPEN', 'status', t.status); END IF;
 IF (p_what IN ('accept', 'decline') AND p_actor_id <> t.target_user_id) OR (p_what = 'call_off' AND t.status = 'proposed' AND p_actor_id <> t.proposer_id) THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 at := date_trunc('milliseconds', clock_timestamp());

 IF p_what = 'decline' OR (p_what = 'call_off' AND t.status = 'proposed') THEN
  -- A proposal keeps no item.
  UPDATE public."ListingTrade" SET status = (CASE p_what WHEN 'decline' THEN 'declined' ELSE 'cancelled' END)::public.trade_status, responded_at = CASE p_what WHEN 'decline' THEN at ELSE responded_at END, updated_at = at
   WHERE id = t.id RETURNING * INTO t;
  RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed);
 END IF;

 -- A trade that was accepted between the first look and the locks, with an item that isn't locked here.
 IF EXISTS (SELECT FROM public."ListingTrade" x WHERE x.status = 'accepted' AND (x.target_listing_id = ANY (items) OR x.offered_listing_ids && items)
   AND NOT (x.offered_listing_ids || x.target_listing_id) <@ locked) THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF p_what = 'accept' THEN
  -- Every item is on sale, its giver's own, and promised to nobody.
  SELECT count(*) INTO fit FROM public."Listing" l WHERE l.id = ANY (items) AND l.status = 'active' AND l.taken_down_at IS NULL AND public.trade_item_is_givers(l, t)
   AND NOT EXISTS (SELECT FROM public."ListingOffer" o WHERE o.listing_id = l.id AND ((o.status = 'accepted' AND o.ending IS NULL) OR o.ending = 'charging'));
  IF fit <> cardinality(items) THEN RETURN jsonb_build_object('error', 'UNAVAILABLE'); END IF;
  -- Later than every yes before it, whatever the clocks did.
  SELECT greatest(at, max(x.responded_at) + interval '1 millisecond') INTO at FROM public."ListingTrade" x WHERE x.id <> t.id AND x.status IN ('accepted', 'completed')
   AND (x.target_listing_id = ANY (items) OR x.offered_listing_ids && items);
  UPDATE public."Listing" SET status = 'pending_pickup', updated_at = at WHERE id = ANY (items);
  UPDATE public."ListingTrade" SET status = 'accepted', responded_at = at, updated_at = at WHERE id = t.id RETURNING * INTO t;
 ELSIF p_what = 'complete' THEN
  -- Every item is still kept, for this very trade, is still its giver's own, and wasn't taken down.
  SELECT count(*) INTO fit FROM public."Listing" l WHERE l.id = ANY (items) AND l.status = 'pending_pickup' AND l.taken_down_at IS NULL AND public.trade_item_is_givers(l, t)
   AND NOT public.trade_item_held_elsewhere(l.id, t);
  IF fit <> cardinality(items) THEN RETURN jsonb_build_object('error', 'TRADE_OVER'); END IF;
  UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = ANY (items);
  UPDATE public."ListingTrade" SET status = 'completed', completed_at = at, updated_at = at WHERE id = t.id RETURNING * INTO t;
 END IF;

 -- Accepted trades of these items from before this one have nothing left to keep: none of them can be completed later over whoever has the item then.
 FOR one IN SELECT * FROM public."ListingTrade" x WHERE x.id <> t.id AND x.status = 'accepted' AND (x.target_listing_id = ANY (items) OR x.offered_listing_ids && items)
   AND (x.responded_at IS NULL OR (x.responded_at, x.id) < (t.responded_at, t.id)) ORDER BY x.id LOOP
  closed := closed || public.end_listing_trade(one.id, NULL, at);
 END LOOP;
 IF p_what = 'call_off' THEN
  PERFORM public.end_listing_trade(t.id, NULL, at);
  SELECT * INTO t FROM public."ListingTrade" WHERE id = p_trade_id;
 END IF;
 RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed);
END $$;

-- As in 20261229000340_item_one_ending, and every accepted trade of the item ends in the same step, or, when this is refused, stands as it did. Answers those trades too, under `trades`.
-- An item that a trade took a moment ago is CHANGED: whoever taps couldn't know of it yet.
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
 IF l.status::text IS DISTINCT FROM p_from THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 PERFORM 1 FROM public."ListingOffer" WHERE listing_id = ANY (locked) AND (status = 'accepted' OR ending = 'charging') ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingTrade" WHERE status = 'accepted' AND (target_listing_id = l.id OR l.id = ANY (offered_listing_ids)) ORDER BY id FOR UPDATE;
 at := date_trunc('milliseconds', clock_timestamp());
 IF EXISTS (SELECT FROM public."ListingTrade" x WHERE (x.target_listing_id = l.id OR l.id = ANY (x.offered_listing_ids))
   AND ((x.status = 'accepted' AND NOT (x.offered_listing_ids || x.target_listing_id) <@ locked) OR (x.status = 'completed' AND x.completed_at > at - interval '1 minute'))) THEN
  RETURN jsonb_build_object('error', 'CHANGED');
 END IF;
 -- All of them are looked at before the first one ends.
 FOR o IN SELECT * FROM public."ListingOffer" WHERE listing_id = l.id AND (status = 'accepted' OR ending = 'charging') ORDER BY id LOOP
  IF o.ending = 'charging' OR (o.ending IS NULL AND public.item_offer_money(o)->>'state' = 'taking') THEN RETURN jsonb_build_object('error', 'CHARGING', 'offer_id', o.id); END IF;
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
 FOR t IN SELECT * FROM public."ListingTrade" WHERE status = 'accepted' AND (target_listing_id = l.id OR l.id = ANY (offered_listing_ids)) ORDER BY id LOOP
  trades := trades || public.end_listing_trade(t.id, l.id, at);
 END LOOP;
 RETURN jsonb_build_object('listing', jsonb_build_object('id', l.id, 'status', l.status, 'sold_at', l.sold_at, 'archived_at', l.archived_at), 'title', l.title, 'ended', ended, 'trades', trades);
END $$;

REVOKE ALL ON FUNCTION public.trade_item_held_elsewhere(uuid, public."ListingTrade"), public.trade_item_is_givers(public."Listing", public."ListingTrade"), public.end_listing_trade(uuid, uuid, timestamptz), public.move_listing_trade(uuid, uuid, text),
 public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.move_listing_trade(uuid, uuid, text), public.take_listing_back(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
