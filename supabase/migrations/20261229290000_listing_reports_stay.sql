BEGIN;

-- Backwards compatible: yes. A report about an item for sale stays when its seller deletes the item: until now it went with it, so whoever was
-- reported could empty the admin's list. The report keeps whose item it was, its title and the beginning of its words, as they were when it was
-- reported. When the seller's account goes, its reports go with it, as before. The database fills this in, so the server that runs now does too.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."ListingReport" ADD COLUMN IF NOT EXISTS seller_id uuid REFERENCES public."User"(id) ON DELETE CASCADE,
 ADD COLUMN IF NOT EXISTS item_title text, ADD COLUMN IF NOT EXISTS item_words text;
COMMENT ON COLUMN public."ListingReport".seller_id IS 'Whose item was reported; it says so after the item was deleted.';
COMMENT ON COLUMN public."ListingReport".item_title IS 'The item''s title when it was reported.';
COMMENT ON COLUMN public."ListingReport".item_words IS 'The beginning of the item''s description when it was reported.';
CREATE INDEX IF NOT EXISTS listing_report_seller ON public."ListingReport" (seller_id);
CREATE INDEX IF NOT EXISTS listing_report_listing ON public."ListingReport" (listing_id);

UPDATE public."ListingReport" r SET seller_id = l.user_id, item_title = l.title, item_words = left(l.description, 500)
FROM public."Listing" l WHERE l.id = r.listing_id AND r.seller_id IS NULL;

ALTER TABLE public."ListingReport" ALTER COLUMN listing_id DROP NOT NULL;
ALTER TABLE public."ListingReport" DROP CONSTRAINT IF EXISTS "ListingReport_listing_fk";
ALTER TABLE public."ListingReport" ADD CONSTRAINT "ListingReport_listing_fk" FOREIGN KEY (listing_id) REFERENCES public."Listing"(id) ON DELETE SET NULL;

-- A report is made about an item that is there, and says itself which.
CREATE OR REPLACE FUNCTION public.listing_report_names_its_item() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 SELECT l.user_id, l.title, left(l.description, 500) INTO NEW.seller_id, NEW.item_title, NEW.item_words FROM "Listing" l WHERE l.id = NEW.listing_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'A report needs an item that exists.' USING ERRCODE = '23503'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.listing_report_names_its_item() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS listing_report_names_its_item ON public."ListingReport";
CREATE TRIGGER listing_report_names_its_item BEFORE INSERT ON public."ListingReport" FOR EACH ROW EXECUTE FUNCTION public.listing_report_names_its_item();

NOTIFY pgrst, 'reload schema';
COMMIT;
