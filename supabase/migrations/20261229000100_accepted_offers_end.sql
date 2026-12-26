-- Backwards compatible: yes. Two empty columns, an index, a trigger that fills one of them, and one new function called only by the new
-- backend. The deployed backend reads none of it. Apply before the backend that uses it.
--
-- An accepted offer that nobody paid or picked up held the item for good. It holds a week now: long enough for any weekend, and as long as
-- a card can be held. Offers accepted before this get their week from the job's first run.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS accepted_until timestamptz;
-- When both were asked whether it is settled, a day before. Once, also when they deleted the notice.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS accepted_reminded_at timestamptz;
CREATE INDEX IF NOT EXISTS listing_offer_accepted_until_idx ON public."ListingOffer" (accepted_until) WHERE status = 'accepted';

-- Whoever writes the yes, and also one that is open again after a card that wasn't charged: a week from then.
CREATE FUNCTION public.set_offer_accepted_until() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF NEW.status = 'accepted' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
  NEW.accepted_until := clock_timestamp() + interval '7 days';
  NEW.accepted_reminded_at := NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_offer_accepted_until() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER set_offer_accepted_until BEFORE INSERT OR UPDATE OF status ON public."ListingOffer"
 FOR EACH ROW EXECUTE FUNCTION public.set_offer_accepted_until();

-- Ends an accepted offer whose time is up and puts its item back on sale, in one step. Never while a payment for it is open: anything but
-- one that was let go or failed. Answers { listing_id, title, back }, or { error }: NOT_DUE or PAYMENT.
CREATE FUNCTION public.end_accepted_offer(p_offer_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; back boolean := false;
BEGIN
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL OR o.status <> 'accepted' OR o.accepted_until IS NULL OR o.accepted_until > clock_timestamp() OR l.status IS DISTINCT FROM 'pending_pickup' THEN
  RETURN jsonb_build_object('error', 'NOT_DUE');
 END IF;
 IF EXISTS (SELECT FROM public."Payment" WHERE payment_type = 'gig_payment' AND gig_id IS NULL AND payer_id = o.buyer_id
   AND metadata @> jsonb_build_object('type', 'listing_offer_checkout', 'offer_id', o.id) AND payment_status::text NOT IN ('canceled', 'failed')) THEN
  RETURN jsonb_build_object('error', 'PAYMENT');
 END IF;
 UPDATE public."ListingOffer" SET status = 'expired', updated_at = clock_timestamp() WHERE id = o.id;
 IF NOT EXISTS (SELECT FROM public."ListingOffer" WHERE listing_id = item AND status = 'accepted') THEN
  UPDATE public."Listing" SET status = 'active', updated_at = clock_timestamp() WHERE id = item;
  back := true;
 END IF;
 RETURN jsonb_build_object('listing_id', item, 'title', l.title, 'back', back);
END $$;
REVOKE ALL ON FUNCTION public.end_accepted_offer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_accepted_offer(uuid) TO service_role;
