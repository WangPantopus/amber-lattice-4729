-- Backwards compatible: yes. One empty column and two triggers that fill it for a Marketplace hold only. The deployed backend doesn't read it.
-- Apply before 20261227200440_item_one_ending.sql. A step of its own: it holds "Payment" and nothing else, so that a payment that changes, which
-- goes on to its sale's offer, and this never wait for each other.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- When the bank said yes to a hold for an item. Once: neither a retry nor a card asked again starts the thirty minutes anew.
ALTER TABLE public."Payment" ADD COLUMN IF NOT EXISTS held_at timestamptz;
CREATE FUNCTION public.note_item_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 NEW.held_at := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER note_item_hold BEFORE UPDATE OF payment_status ON public."Payment"
 FOR EACH ROW WHEN (NEW.held_at IS NULL AND NEW.payment_status::text = 'authorized' AND OLD.payment_status::text IS DISTINCT FROM 'authorized' AND NEW.metadata->>'type' = 'listing_offer_checkout')
 EXECUTE FUNCTION public.note_item_hold();
CREATE TRIGGER note_item_hold_made BEFORE INSERT ON public."Payment"
 FOR EACH ROW WHEN (NEW.held_at IS NULL AND NEW.payment_status::text = 'authorized' AND NEW.metadata->>'type' = 'listing_offer_checkout')
 EXECUTE FUNCTION public.note_item_hold();
REVOKE ALL ON FUNCTION public.note_item_hold() FROM PUBLIC, anon, authenticated;
COMMIT;
