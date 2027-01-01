-- A trade is finished when both people say that they swapped. When only one does and the other one never answers, it ends as swapped 7 days after that word, without reviews. An offer of a trade
-- that nobody answers ends after 7 days.
--
-- Until now one of the two could finish a trade for both. Now the first one's word is kept with the trade, which stays accepted with everything in it kept, and the second one's word finishes it.
--
-- Backwards compatible: yes. Columns are only added, and no stored row is changed. move_listing_trade keeps its name and arguments. A server from before this can't finish a trade with one tap any
-- more: its own completion changes no row, as for a trade that isn't open, and through move_listing_trade it is refused, unless the other one had said that they swapped. Trades that were completed
-- before this stay so. Older reviews stay in place. New reviews need a single matching, mutually confirmed trade.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- When each of the two said that they swapped. Empty again when they take it back, or when the other one says "not yet".
-- swap_reminders: how often the other one was reminded of the question since then.
ALTER TABLE public."ListingTrade" ADD COLUMN owner_swapped_at timestamptz, ADD COLUMN proposer_swapped_at timestamptz, ADD COLUMN swap_reminders smallint NOT NULL DEFAULT 0;
-- Whoever closes their account takes their trades with them, as their offers of money (ListingOffer). Until now a single trade, whatever became of it, kept their sign-in from ever being deleted.
ALTER TABLE public."ListingTrade" DROP CONSTRAINT "ListingTrade_proposer_id_fkey", DROP CONSTRAINT "ListingTrade_target_user_id_fkey",
 ADD CONSTRAINT "ListingTrade_proposer_id_fkey" FOREIGN KEY (proposer_id) REFERENCES auth.users(id) ON DELETE CASCADE,
 ADD CONSTRAINT "ListingTrade_target_user_id_fkey" FOREIGN KEY (target_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
CREATE INDEX idx_listing_trade_swap_asked ON public."ListingTrade" (id) WHERE status = 'accepted' AND (owner_swapped_at IS NOT NULL OR proposer_swapped_at IS NOT NULL);

-- A pending or reviewed report keeps the evidence. Serialize with report inserts
-- through their foreign keys. Re-read after any wait, including moderation edits.
CREATE FUNCTION public.check_trade_removal(t public."ListingTrade") RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE items uuid[] := t.offered_listing_ids || t.target_listing_id;
BEGIN
 PERFORM 1 FROM public."User" WHERE id IN (t.proposer_id, t.target_user_id) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."Listing" WHERE id = ANY(items) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."ListingReport" WHERE listing_id = ANY(items) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public."UserReport" WHERE (reported_by, reported_user_id) IN
   ((t.proposer_id, t.target_user_id), (t.target_user_id, t.proposer_id)) ORDER BY id FOR UPDATE;
 IF EXISTS (SELECT FROM public."ListingReport" WHERE listing_id = ANY(items) AND status IN ('pending','reviewed'))
 OR EXISTS (SELECT FROM public."UserReport" WHERE (reported_by, reported_user_id) IN
   ((t.proposer_id, t.target_user_id), (t.target_user_id, t.proposer_id)) AND status IN ('pending','reviewed')) THEN
  RAISE EXCEPTION 'Trade records must be retained' USING ERRCODE = '23514', CONSTRAINT = 'trade_records_retained';
 END IF;
END $$;

-- Run before any account cascade can remove reports. This also runs (and
-- rolls back) inside account_deletion_dry_run. Do not depend on later auth cleanup.
CREATE FUNCTION public.remove_trades_of_departing_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 DELETE FROM public."ListingTrade" WHERE proposer_id = OLD.id OR target_user_id = OLD.id;
 RETURN OLD;
END $$;
CREATE TRIGGER remove_trades_of_departing_user BEFORE DELETE ON public."User"
 FOR EACH ROW EXECUTE FUNCTION public.remove_trades_of_departing_user();

-- Check before listing_id can be cleared on a report. The target has a cascading
-- foreign key. Offered items are stored in an array, so end open trades explicitly
-- after removing the item (never update the row that triggered its own removal).
CREATE FUNCTION public.trade_item_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE t public."ListingTrade";
BEGIN
 IF TG_WHEN = 'BEFORE' THEN
  FOR t IN SELECT * FROM public."ListingTrade" WHERE target_listing_id = OLD.id OR offered_listing_ids @> ARRAY[OLD.id]
    ORDER BY id FOR UPDATE LOOP
   PERFORM public.check_trade_removal(t);
  END LOOP;
 ELSE
  DELETE FROM public."ListingTrade" WHERE offered_listing_ids @> ARRAY[OLD.id] AND status IN ('proposed','accepted');
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER check_trade_item_removal BEFORE DELETE ON public."Listing" FOR EACH ROW EXECUTE FUNCTION public.trade_item_removal();
CREATE TRIGGER finish_trade_item_removal AFTER DELETE ON public."Listing" FOR EACH ROW EXECUTE FUNCTION public.trade_item_removal();

-- Also covers direct removal and either auth cascade.
CREATE FUNCTION public.retain_disputed_trade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 PERFORM public.check_trade_removal(OLD);
 RETURN OLD;
END $$;
CREATE TRIGGER retain_disputed_trade BEFORE DELETE ON public."ListingTrade" FOR EACH ROW EXECUTE FUNCTION public.retain_disputed_trade();

-- If release fails, roll back the removal as well. A retry still has the trade
-- and every item needed for recovery. Do not release another owner's hold.
CREATE FUNCTION public.release_items_of_gone_trade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 UPDATE public."Listing" l SET status = 'active', updated_at = clock_timestamp() WHERE (l.id = OLD.target_listing_id OR l.id = ANY (OLD.offered_listing_ids)) AND l.status = 'pending_pickup'
  AND public.trade_item_is_givers(l, OLD) AND NOT public.trade_item_held_elsewhere(l.id, OLD);
 RETURN NULL;
END $$;
CREATE TRIGGER release_items_of_gone_trade AFTER DELETE ON public."ListingTrade" FOR EACH ROW WHEN (OLD.status = 'accepted') EXECUTE FUNCTION public.release_items_of_gone_trade();

-- The trade that a review is about, so that each one has a review of its own. Without a foreign key: a review outlives a trade that is deleted with its item, and stays the only one for it.
ALTER TABLE public."TransactionReview" ADD COLUMN trade_id uuid;
DROP INDEX public.idx_review_unique_per_transaction;
CREATE UNIQUE INDEX idx_review_unique_per_transaction ON public."TransactionReview" (reviewer_id, COALESCE(offer_id, '00000000-0000-0000-0000-000000000000'::uuid),
 COALESCE(gig_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(trade_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Whoever writes it: a trade isn't completed without both words, or one that had no answer for 7 days. For a server from before this it is a trade that isn't open any more, before it has touched an item.
CREATE FUNCTION public.trade_completed_needs_both() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$ BEGIN
 RETURN CASE WHEN coalesce(NEW.owner_swapped_at, NEW.proposer_swapped_at) + interval '7 days' <= clock_timestamp() THEN NEW END;
END $$;
CREATE TRIGGER a_trade_completed_needs_both BEFORE UPDATE OF status ON public."ListingTrade"
 FOR EACH ROW WHEN (OLD.status <> 'completed' AND NEW.status = 'completed' AND (NEW.owner_swapped_at IS NULL OR NEW.proposer_swapped_at IS NULL)) EXECUTE FUNCTION public.trade_completed_needs_both();

-- Old writers identify the trade by the pair and target alone. Bind the
-- review to that trade only when the completed match is unique. A timeout,
-- a historical completion without both confirmations or an ambiguous match
-- cannot qualify. Keep existing reviews when a listing is deleted.
CREATE FUNCTION public.trade_review_needs_both() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE matched public."ListingTrade";
BEGIN
 IF TG_OP = 'UPDATE' AND OLD.context = 'listing_trade' THEN
  IF (NEW.context, NEW.trade_id, NEW.reviewer_id, NEW.reviewed_id, NEW.offer_id, NEW.gig_id) IS NOT DISTINCT FROM
     (OLD.context, OLD.trade_id, OLD.reviewer_id, OLD.reviewed_id, OLD.offer_id, OLD.gig_id)
    AND (NEW.listing_id IS NOT DISTINCT FROM OLD.listing_id OR (NEW.listing_id IS NULL
         AND NOT EXISTS (SELECT FROM public."Listing" WHERE id = OLD.listing_id))) THEN
   RETURN NEW;
  END IF;
 ELSIF NEW.context = 'listing_trade' AND NEW.offer_id IS NULL AND NEW.gig_id IS NULL THEN
  BEGIN
   SELECT t.* INTO STRICT matched FROM public."ListingTrade" t
    WHERE t.status = 'completed' AND (NEW.trade_id IS NULL OR t.id = NEW.trade_id)
     AND t.target_listing_id = NEW.listing_id
     AND (t.proposer_id, t.target_user_id) IN ((NEW.reviewer_id, NEW.reviewed_id), (NEW.reviewed_id, NEW.reviewer_id))
    FOR SHARE;
   IF matched.owner_swapped_at IS NOT NULL AND matched.proposer_swapped_at IS NOT NULL THEN
    NEW.trade_id := matched.id;
    RETURN NEW;
   END IF;
  EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN NULL;
  END;
 ELSIF NEW.context IS DISTINCT FROM 'listing_trade' AND NEW.trade_id IS NULL THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Trade reviews require one matching trade confirmed by both participants'
  USING ERRCODE = '23514', CONSTRAINT = 'trade_review_needs_both';
END $$;
CREATE TRIGGER trade_review_needs_both BEFORE INSERT OR UPDATE OF context, trade_id, listing_id, reviewer_id, reviewed_id, offer_id, gig_id
 ON public."TransactionReview" FOR EACH ROW EXECUTE FUNCTION public.trade_review_needs_both();

-- As in 20261229400660, and also: swapped (one of the two says so; the second word completes the trade), not_yet (the other one's word goes), take_back (one's own word goes), run_out (nobody
-- asks: an offer that had no answer for 7 days), and settle (nobody asks: one word that had no answer for 7 days. Everything is sold as with both words, and the other word stays empty. If something
-- in it isn't kept for it any more, it is called off instead). `again`: it stood like that already, so there is nothing to tell anybody. More errors: ENDED (an offer after its 7 days),
-- NOT_BOTH (complete, from a server from before this, while the other one hasn't said it).
CREATE OR REPLACE FUNCTION public.move_listing_trade(p_trade_id uuid, p_actor_id uuid, p_what text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE by_owner boolean; mine timestamptz; theirs timestamptz; over boolean; t public."ListingTrade"; one public."ListingTrade"; items uuid[]; locked uuid[]; at timestamptz; fit integer; closed jsonb := '[]'::jsonb;
BEGIN
 IF p_what IS NULL OR p_what NOT IN ('accept', 'decline', 'complete', 'call_off', 'swapped', 'not_yet', 'take_back', 'run_out', 'settle') THEN RAISE EXCEPTION 'move_listing_trade: %', p_what USING ERRCODE = '22023'; END IF;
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
 -- An offer without an answer runs out by itself.
 IF (p_what IN ('run_out', 'settle')) <> (p_actor_id IS NULL) OR p_actor_id NOT IN (t.target_user_id, t.proposer_id) THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 over := t.status = 'proposed' AND t.created_at + interval '7 days' <= clock_timestamp();
 IF p_what = 'run_out' THEN
  IF NOT over THEN RETURN jsonb_build_object('error', 'NOT_OPEN', 'status', t.status); END IF;
  UPDATE public."ListingTrade" SET status = 'cancelled', updated_at = clock_timestamp() WHERE id = t.id RETURNING * INTO t;
  RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed);
 END IF;
 IF p_what = 'settle' AND (t.status <> 'accepted' OR (least(t.owner_swapped_at, t.proposer_swapped_at) + interval '7 days' <= clock_timestamp()) IS NOT TRUE) THEN
  RETURN jsonb_build_object('error', 'NOT_OPEN', 'status', t.status);
 END IF;
 IF over THEN RETURN jsonb_build_object('error', 'ENDED'); END IF;
 by_owner := p_actor_id = t.target_user_id;
 mine := CASE WHEN by_owner THEN t.owner_swapped_at ELSE t.proposer_swapped_at END;
 theirs := CASE WHEN by_owner THEN t.proposer_swapped_at ELSE t.owner_swapped_at END;
 -- Asked again, or answered by the other one in this very moment: it stands as it was asked for.
 IF (p_what = 'swapped' AND (t.status = 'completed' OR (t.status = 'accepted' AND mine IS NOT NULL)))
   OR (t.status = 'accepted' AND ((p_what = 'take_back' AND mine IS NULL) OR (p_what = 'not_yet' AND theirs IS NULL))) THEN
  RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed, 'again', true);
 END IF;
 IF (p_what IN ('accept', 'decline') AND t.status <> 'proposed') OR (p_what IN ('complete', 'swapped', 'not_yet', 'take_back') AND t.status <> 'accepted') OR (p_what = 'call_off' AND t.status NOT IN ('proposed', 'accepted')) THEN RETURN jsonb_build_object('error', 'NOT_OPEN', 'status', t.status); END IF;
 IF (p_what IN ('accept', 'decline') AND p_actor_id <> t.target_user_id) OR (p_what = 'call_off' AND t.status = 'proposed' AND p_actor_id <> t.proposer_id) THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 at := date_trunc('milliseconds', clock_timestamp());

 -- A server from before this asks to complete with one tap: that counts as the second word, never as both.
 IF p_what = 'complete' AND theirs IS NULL THEN RETURN jsonb_build_object('error', 'NOT_BOTH'); END IF;
 -- A word taken back, one's own or, with "not yet", the other one's. (updated_at stays: it is the time of the yes to the trade, see trade_is_new.)
 IF p_what IN ('not_yet', 'take_back') THEN
  UPDATE public."ListingTrade" SET swap_reminders = 0, owner_swapped_at = CASE WHEN by_owner = (p_what = 'take_back') THEN NULL ELSE owner_swapped_at END,
    proposer_swapped_at = CASE WHEN by_owner = (p_what = 'take_back') THEN proposer_swapped_at END WHERE id = t.id RETURNING * INTO t;
  RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed);
 END IF;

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
 ELSIF p_what IN ('complete', 'swapped', 'settle') THEN
  -- Every item is still kept, for this very trade, is still its giver's own, and wasn't taken down.
  SELECT count(*) INTO fit FROM public."Listing" l WHERE l.id = ANY (items) AND l.status = 'pending_pickup' AND l.taken_down_at IS NULL AND public.trade_item_is_givers(l, t)
   AND NOT public.trade_item_held_elsewhere(l.id, t);
  IF fit <> cardinality(items) AND p_what <> 'settle' THEN RETURN jsonb_build_object('error', 'TRADE_OVER'); END IF;
  -- The first word: nothing else changes, and everything stays kept.
  IF p_what <> 'settle' AND theirs IS NULL THEN
   UPDATE public."ListingTrade" SET swap_reminders = 0, owner_swapped_at = CASE WHEN by_owner THEN at ELSE owner_swapped_at END, proposer_swapped_at = CASE WHEN by_owner THEN proposer_swapped_at ELSE at END
    WHERE id = t.id RETURNING * INTO t;
   RETURN jsonb_build_object('trade', to_jsonb(t), 'title', (SELECT title FROM public."Listing" WHERE id = t.target_listing_id), 'closed', closed);
  END IF;
  IF fit <> cardinality(items) THEN
   p_what := 'call_off';
  ELSE
   UPDATE public."Listing" SET status = 'sold', sold_at = at, updated_at = at WHERE id = ANY (items);
   UPDATE public."ListingTrade" SET status = 'completed', completed_at = at, updated_at = at, owner_swapped_at = CASE WHEN p_what = 'settle' THEN owner_swapped_at ELSE coalesce(owner_swapped_at, at) END,
     proposer_swapped_at = CASE WHEN p_what = 'settle' THEN proposer_swapped_at ELSE coalesce(proposer_swapped_at, at) END WHERE id = t.id RETURNING * INTO t;
  END IF;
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

REVOKE ALL ON FUNCTION public.check_trade_removal(public."ListingTrade"), public.remove_trades_of_departing_user(),
 public.trade_item_removal(), public.retain_disputed_trade(), public.release_items_of_gone_trade(), public.trade_completed_needs_both(), public.trade_review_needs_both(), public.move_listing_trade(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.move_listing_trade(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
