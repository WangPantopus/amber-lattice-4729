-- The deal agent: terms two people settled on end when what they are about becomes something else, and an item held for an account that is gone goes
-- back on sale (docs/product/deal-agent/05-negotiation-contract.md, section 3; design, pages 10 and 12).
-- Backwards compatible: yes. Only a task with a list has a version, and without a settled discussion, or an accepted offer that is deleted, the new
-- triggers do nothing. Before or after the backend, in either order.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. A task at another address is another job: the helper counted the way there. As count_gig_scope_version before (20261226020000), and a place more
-- than two miles from the old one raises the version too, so that bids are confirmed again and nobody is booked for it by an old yes. A corrected
-- house number or a nearer pin doesn't.
CREATE OR REPLACE FUNCTION public.count_gig_scope_version() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF OLD.status = 'open' AND (OLD.requirements IS NOT NULL OR NEW.requirements IS NOT NULL) AND (
   NEW.requirements IS DISTINCT FROM OLD.requirements OR NEW.category IS DISTINCT FROM OLD.category
   OR NEW.estimated_duration IS DISTINCT FROM OLD.estimated_duration OR NEW.schedule_type IS DISTINCT FROM OLD.schedule_type
   OR NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.time_window_start IS DISTINCT FROM OLD.time_window_start
   OR NEW.time_window_end IS DISTINCT FROM OLD.time_window_end
   OR coalesce(NOT public.st_dwithin(NEW.exact_location, OLD.exact_location, 3219), false)) AND NEW.status = 'open' THEN
  -- Someone is paying for a bid on it as it was. Taking a bid locks this row first, so the two can't cross.
  IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = OLD.id AND status = 'pending_payment') THEN
   RAISE EXCEPTION 'GIG_SCOPE_CHECKOUT' USING ERRCODE = '23514';
  END IF;
  NEW.scope_version := OLD.scope_version + 1;
 ELSE
  NEW.scope_version := OLD.scope_version;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER count_gig_scope_version ON public."Gig";
CREATE TRIGGER count_gig_scope_version BEFORE UPDATE OF requirements, scope_version, category, estimated_duration, schedule_type,
  scheduled_start, time_window_start, time_window_end, exact_location ON public."Gig"
  FOR EACH ROW EXECUTE FUNCTION public.count_gig_scope_version();

-- A task that is another one now: nobody has agreed to that. The two are told by the job, as of any end ("Terms are off"). A bid that was sent
-- already is asked to be confirmed again, as before.
CREATE FUNCTION public.end_terms_of_changed_gig() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE other record;
BEGIN
 FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state = 'agreed' ORDER BY id LOOP
  PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed');
 END LOOP;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'Settled terms were not ended with the change: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER end_terms_of_changed_gig AFTER UPDATE ON public."Gig" FOR EACH ROW
 WHEN (NEW.status = 'open' AND NEW.scope_version IS DISTINCT FROM OLD.scope_version) EXECUTE FUNCTION public.end_terms_of_changed_gig();

-- 2. An item whose facts, price or hours aren't what the settled terms were about.
CREATE FUNCTION public.end_terms_of_changed_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE other record;
BEGIN
 FOR other IN SELECT t.id FROM public."DealThread" t JOIN public."DealProposal" p ON p.thread_id = t.id AND p.revision = t.agreed_revision
   WHERE t.subject_kind = 'listing' AND t.subject_id = NEW.id AND t.state = 'agreed' AND public.deal_item_moved(NEW, p.facts_version) ORDER BY t.id LOOP
  PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed');
 END LOOP;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'Settled terms were not ended with the change: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER end_terms_of_changed_item AFTER UPDATE ON public."Listing" FOR EACH ROW
 WHEN (NEW.status = 'active' AND NEW.facts_version IS DISTINCT FROM OLD.facts_version) EXECUTE FUNCTION public.end_terms_of_changed_item();

-- 3. An accepted offer that goes with its buyer's account: nobody holds the item any more. Without this it stays on hold for good, because its week
-- was written on the offer.
CREATE FUNCTION public.release_item_of_gone_offer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 UPDATE public."Listing" l SET status = 'active', updated_at = clock_timestamp() WHERE l.id = OLD.listing_id AND l.status = 'pending_pickup'
  AND NOT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.listing_id = l.id AND x.status = 'accepted');
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'An item was not put back on sale: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER release_item_of_gone_offer AFTER DELETE ON public."ListingOffer" FOR EACH ROW WHEN (OLD.status = 'accepted') EXECUTE FUNCTION public.release_item_of_gone_offer();
REVOKE ALL ON FUNCTION public.end_terms_of_changed_gig(), public.end_terms_of_changed_item(), public.release_item_of_gone_offer() FROM PUBLIC, anon, authenticated;

COMMIT;
