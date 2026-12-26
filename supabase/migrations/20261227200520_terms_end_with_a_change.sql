-- The deal agent: terms two people settled on end when what they are about becomes something else, and an item held for an account that is gone goes
-- back on sale (docs/product/deal-agent/05-negotiation-contract.md, section 3; design, pages 10 and 12).
-- Backwards compatible: yes. Three triggers, which do nothing without a settled discussion or an accepted offer that is deleted. What counts as another
-- version of a task is in 20261227200420. Before or after the backend, in either order.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. A task that is another one now: nobody has agreed to that. The two are told by the job, as of any end ("Terms are off"). A bid that was sent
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
