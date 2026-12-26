-- Backwards compatible: yes. Three trigger functions of 20261229000020_deal_negotiation.sql do nothing while `deal_negotiation` is off
-- for everyone, one more can no longer hold up the deletion of an account, and an index. No table, column or row changes. A file of its
-- own because that one is merged, and merged migrations stay as they are. Why: docs/product/deal-agent/04-storage-proposal.md, section 5.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX deal_claim_subject_idx ON public."DealClaim" (subject_kind, subject_id) WHERE state <> 'released';

-- Whether what someone does by hand has to be noted: the switch is on for anyone at all, or something is under way about this task or
-- listing, or for this person, and has to be finished or let go. A booking that wasn't noted is no loss: claim_deal reads the bookings.
CREATE FUNCTION public.deal_note_needed(p_subject_kind text, p_subject_id uuid, p_person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = 'deal_negotiation' AND (enabled_globally OR enabled_for_internal_team OR cardinality(beta_user_ids) > 0))
  OR EXISTS (SELECT FROM public."DealThread" WHERE subject_kind = p_subject_kind AND subject_id = p_subject_id)
  OR EXISTS (SELECT FROM public."DealClaim" WHERE subject_kind = p_subject_kind AND subject_id = p_subject_id AND state <> 'released')
  OR EXISTS (SELECT FROM public."DealClaim" WHERE claimant_id = p_person AND state <> 'released')
$$;
REVOKE ALL ON FUNCTION public.deal_note_needed(text, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The three as they were, each with that question first, inside their own safety net.
CREATE OR REPLACE FUNCTION public.note_gig_bid_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE b public."GigBid"; g public."Gig"; t public."DealThread"; other record; was text := ''; now_is text := ''; same boolean; changed boolean; booked boolean; agreed jsonb;
BEGIN
 IF TG_OP = 'DELETE' THEN b := OLD; ELSE b := NEW; now_is := NEW.status; END IF;
 IF NOT public.deal_note_needed('gig', b.gig_id, b.user_id) THEN RETURN NULL; END IF;
 IF TG_OP <> 'INSERT' THEN was := OLD.status; END IF;
 changed := TG_OP = 'INSERT';
 IF TG_OP = 'UPDATE' THEN
  changed := ROW(NEW.bid_amount, NEW.starts_at, NEW.ends_at, NEW.scope->'answers', NEW.scope->'extras') IS DISTINCT FROM ROW(OLD.bid_amount, OLD.starts_at, OLD.ends_at, OLD.scope->'answers', OLD.scope->'extras');
  IF now_is = was AND NOT changed AND NEW.expires_at IS NOT DISTINCT FROM OLD.expires_at AND NEW.pending_payment_intent_id IS NOT DISTINCT FROM OLD.pending_payment_intent_id THEN RETURN NULL; END IF;
 END IF;
 SELECT * INTO t FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND b.user_id IN (opener_id, responder_id) FOR UPDATE;
 IF t.id IS NOT NULL AND t.agreed_revision IS NOT NULL THEN
  SELECT terms INTO agreed FROM public."DealProposal" WHERE thread_id = t.id AND revision = t.agreed_revision;
  same := public.deal_bid_is_as_agreed(agreed, b);
 END IF;

 IF now_is IN ('pending_payment', 'accepted', 'assigned') THEN
  SELECT * INTO g FROM public."Gig" WHERE id = b.gig_id;
  booked := now_is <> 'pending_payment';
  -- A checkout holds what it can beside what is held already: it may still be let go. Once it is a booking, that is the one.
  IF booked THEN
   FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state IN ('open', 'agreed') AND id IS DISTINCT FROM t.id ORDER BY id LOOP
    PERFORM public.deal_end_thread(other.id, 'closed', 'taken');
   END LOOP;
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released' AND claimant_id <> b.user_id AND kind <> 'goal'), 'taken');
   -- The hours that were booked, which needn't be those that were settled, and without the time between jobs.
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = b.gig_id AND claimant_id = b.user_id AND state <> 'released'), 'booked');
  END IF;
  UPDATE public."DealClaim" SET bid_id = b.id, by_hand = by_hand OR booked, expires_at = NULL, state = CASE WHEN booked THEN 'firm' ELSE 'held' END,
    payment_id = CASE WHEN b.pending_payment_intent_id ~* '^[0-9a-f]{8}-[0-9a-f-]{27}$' THEN b.pending_payment_intent_id::uuid ELSE payment_id END, updated_at = clock_timestamp()
   WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released' AND (claimant_id = b.user_id OR (kind = 'goal' AND thread_id = t.id));
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released') THEN
   INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, state, bid_id, thread_id) VALUES ('item', b.user_id, 'gig', b.gig_id, true, CASE WHEN booked THEN 'firm' ELSE 'held' END, b.id, t.id);
  END IF;
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = b.gig_id AND claimant_id = b.user_id AND state <> 'released') THEN
   PERFORM public.deal_note_hours(b.user_id, b.gig_id, public.deal_gig_hours(g, b), CASE WHEN booked THEN 'firm' ELSE 'held' END, b.id, t.id, booked);
  END IF;
  IF booked THEN
   IF t.state = 'agreed' AND same THEN UPDATE public."DealThread" SET state = 'committed', updated_at = clock_timestamp() WHERE id = t.id;
   ELSIF t.id IS NOT NULL THEN PERFORM public.deal_end_thread(t.id, 'closed', 'booked'); END IF;
  END IF;
  RETURN NULL;
 END IF;

 IF was IN ('pending_payment', 'accepted', 'assigned') THEN
  -- A checkout that was let go, or a booking that ended. What was agreed is held a little longer, if it still stands.
  -- Whichever of their bids it was for: settled terms don't depend on it.
  IF now_is = 'pending' AND t.state = 'agreed' AND t.expires_at > clock_timestamp() THEN
   UPDATE public."DealClaim" SET state = 'held', bid_id = NULL, payment_id = NULL, expires_at = t.expires_at, updated_at = clock_timestamp()
    WHERE bid_id = b.id AND thread_id = t.id AND proposal_revision IS NOT NULL AND state <> 'released';
  END IF;
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = b.id AND state <> 'released'), CASE WHEN now_is = '' THEN 'deleted' ELSE now_is END);
  RETURN NULL;
 END IF;

 IF t.id IS NULL OR t.state NOT IN ('open', 'agreed') THEN RETURN NULL; END IF;
 IF now_is = 'pending' AND t.state = 'agreed' AND same THEN
  -- The bid that was agreed is sent: it waits as long as any bid does, and the hold with it.
  UPDATE public."DealThread" SET expires_at = coalesce(least(b.expires_at, b.starts_at, public.deal_gig_ends(o)), t.expires_at), updated_at = clock_timestamp() FROM public."Gig" o WHERE "DealThread".id = t.id AND o.id = b.gig_id RETURNING "DealThread".expires_at INTO t.expires_at;
  UPDATE public."DealClaim" SET expires_at = t.expires_at, updated_at = clock_timestamp() WHERE thread_id = t.id AND state = 'held' AND bid_id IS NULL;
 ELSIF now_is = 'expired' THEN
  RETURN NULL; -- Its own end ends the negotiation that came from it.
 ELSIF changed OR now_is IN ('countered', 'withdrawn', 'rejected', '') THEN
  PERFORM public.deal_end_thread(t.id, 'closed', 'by_hand');
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A bid was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.note_gig_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE other record; b public."GigBid";
BEGIN
 IF NOT public.deal_note_needed('gig', OLD.id, CASE WHEN TG_OP = 'DELETE' THEN OLD.accepted_by ELSE coalesce(NEW.accepted_by, OLD.accepted_by) END) THEN RETURN NULL; END IF;
 IF TG_OP = 'DELETE' THEN
  DELETE FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = OLD.id AND state <> 'committed';
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = OLD.id AND state <> 'released'), 'deleted');
  RETURN NULL;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'open' THEN
  FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state IN ('open', 'agreed') ORDER BY id LOOP
   -- Taking a bid ends them with its own words, just before or after this.
   IF NEW.accepted_by IS NULL THEN PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed'); END IF;
  END LOOP;
  IF NEW.status IN ('cancelled', 'completed') THEN
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state <> 'released' AND (NEW.status = 'cancelled' OR kind = 'slot')), NEW.status);
  END IF;
 ELSIF NEW.status = 'open' AND public.deal_gig_is_fixed(NEW) AND NOT public.deal_gig_is_fixed(OLD) THEN
  -- A set price now: there is nothing left to discuss.
  FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state IN ('open', 'agreed') ORDER BY id LOOP
   PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed');
  END LOOP;
 ELSIF NEW.accepted_by IS NOT NULL AND NEW.status IN ('assigned', 'in_progress') THEN
  -- Moved after it was booked: the hours move with it.
  SELECT * INTO b FROM public."GigBid" WHERE gig_id = NEW.id AND user_id = NEW.accepted_by AND status IN ('accepted', 'assigned') ORDER BY created_at DESC LIMIT 1;
  IF public.deal_gig_hours(NEW, b) IS DISTINCT FROM public.deal_gig_hours(OLD, b) THEN
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = NEW.id AND state <> 'released'), 'moved');
   PERFORM public.deal_note_hours(NEW.accepted_by, NEW.id, public.deal_gig_hours(NEW, b), 'firm', b.id, NULL, true);
  END IF;
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A task was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.note_listing_offer_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE was text := ''; now_is text := ''; o public."ListingOffer";
BEGIN
 IF TG_OP = 'DELETE' THEN o := OLD; ELSE o := NEW; now_is := NEW.status::text; END IF;
 IF NOT public.deal_note_needed('listing', o.listing_id, o.buyer_id) THEN RETURN NULL; END IF;
 IF TG_OP <> 'INSERT' THEN was := OLD.status::text; END IF;
 IF now_is = was THEN RETURN NULL; END IF;
 IF now_is = 'accepted' AND was <> 'completed' THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'listing' AND subject_id = o.listing_id AND state <> 'released'), 'taken');
  INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, state, offer_id) VALUES ('item', o.buyer_id, 'listing', o.listing_id, true, 'firm', o.id);
 ELSIF was IN ('accepted', 'completed') AND now_is NOT IN ('accepted', 'completed') THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE offer_id = o.id AND state <> 'released'), CASE WHEN now_is = '' THEN 'deleted' ELSE now_is END);
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'An offer was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;

-- An account can always go. What can't be removed in the moment (someone holds its row) keeps no name, ends when its time is up and is
-- deleted 90 days later like any other.
CREATE OR REPLACE FUNCTION public.remove_deal_threads_of_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 DELETE FROM public."DealThread" WHERE (opener_id = OLD.id OR responder_id = OLD.id) AND state <> 'committed';
 RETURN OLD;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'Negotiations of a deleted account were not removed: %', SQLERRM;
 RETURN OLD;
END $$;

REVOKE ALL ON FUNCTION public.note_gig_bid_for_deals(), public.note_gig_for_deals(), public.note_listing_offer_for_deals(), public.remove_deal_threads_of_user() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
