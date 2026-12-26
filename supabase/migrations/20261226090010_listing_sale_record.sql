-- Backwards compatible: yes. Seven empty columns, an index, and a trigger that finds no row for a payment that isn't a Marketplace sale's. The deployed
-- backend writes none of it. Apply after 20261226090000_deal_agent_pilot.sql. No new table. Rules: docs/product/deal-agent/02-pilot-contract.md.
BEGIN;
SET LOCAL lock_timeout = '5s';
-- The payment first, then the offer: the order in which a payment that changes takes the two, so that this step and a payment never wait for each other.
LOCK TABLE public."Payment" IN SHARE ROW EXCLUSIVE MODE;

-- What a completed Marketplace sale came to, on the offer itself. Nothing reads these yet; they are the price record later
-- comparisons need, so they must say how sure each one is.
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_item_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_delivery_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS final_fee_cents integer;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS payment_evidence text;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS sale_payment_id uuid REFERENCES public."Payment"(id) ON DELETE SET NULL;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS reversed_at timestamptz;
ALTER TABLE public."ListingOffer" ADD COLUMN IF NOT EXISTS reversal text;
ALTER TABLE public."ListingOffer" ADD CONSTRAINT listing_offer_sale_record CHECK (
  coalesce(final_item_cents, 0) >= 0 AND coalesce(final_delivery_cents, 0) >= 0 AND coalesce(final_fee_cents, 0) >= 0
  AND (payment_evidence IS NULL OR payment_evidence IN ('confirmed', 'self_reported', 'unknown'))
  AND (reversal IS NULL OR reversal IN ('refunded', 'part_refunded', 'disputed', 'cancelled'))) NOT VALID;
CREATE INDEX IF NOT EXISTS listing_offer_sale_payment_idx ON public."ListingOffer" (sale_payment_id) WHERE sale_payment_id IS NOT NULL;

-- Money that went back changes what a sale is worth as evidence, whichever way it went back (an admin, Stripe, the bank), so the
-- database notes it. A dispute that was won stands as the sale it was. A note that fails never stops the payment.
CREATE FUNCTION public.note_listing_sale_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE kind text := CASE NEW.payment_status::text
  WHEN 'refunded_full' THEN 'refunded' WHEN 'refund_pending' THEN 'refunded' WHEN 'refunded_partial' THEN 'part_refunded'
  WHEN 'disputed' THEN 'disputed' WHEN 'canceled' THEN 'cancelled' END;
BEGIN
 UPDATE public."ListingOffer" SET reversal = kind, reversed_at = CASE WHEN kind IS NULL THEN NULL ELSE coalesce(reversed_at, clock_timestamp()) END
  WHERE sale_payment_id = NEW.id AND reversal IS DISTINCT FROM kind;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'What became of a payment was not noted on its sale: %', SQLERRM;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.note_listing_sale_reversal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_listing_sale_reversal() TO service_role;
CREATE TRIGGER note_listing_sale_reversal AFTER UPDATE OF payment_status ON public."Payment"
  FOR EACH ROW WHEN (NEW.payment_status IS DISTINCT FROM OLD.payment_status) EXECUTE FUNCTION public.note_listing_sale_reversal();

COMMIT;
-- The check above is for new rows at once; 20261226090550_deal_checks_read_once.sql reads the old ones.
