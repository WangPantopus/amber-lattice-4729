BEGIN;

-- Backwards compatible: yes. Pantopus takes an item off sale after a report (Admin > Reports): since when. It is put away then (status
-- archived, unless it was sold), its page opens only for its seller and whoever bought it, and its seller can't put it back on sale.
-- Nothing is taken down by this step, and the released apps read a listing that is put away as they do now.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS taken_down_at timestamptz;
COMMENT ON COLUMN public."Listing".taken_down_at IS 'When a Pantopus admin took it off sale after a report; it can''t go back on sale.';

-- A listing goes back on sale in several ways (20261229053221): by its seller, as its sale falls through, as a paid sale is given back, as an
-- accepted offer goes with its buyer, or as a swap can't finish. For all of them alike: one that was taken down is put away instead. The rest
-- is as it was.
CREATE OR REPLACE FUNCTION public.listing_comes_back() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
 IF NEW.taken_down_at IS NOT NULL THEN
  NEW.status := 'archived';
  NEW.archived_at := coalesce(OLD.archived_at, clock_timestamp());
  RETURN NEW;
 END IF;
 NEW.archived_at := NULL;
 -- Said once more of one that is on sale already, it is no way around the wait between two refreshes: only once it has ended.
 IF NEW.expires_at <= clock_timestamp() + (CASE WHEN OLD.status = 'active' THEN interval '0' ELSE interval '1 day' END) THEN
  NEW.expires_at := clock_timestamp() + make_interval(hours => CASE NEW.listing_type::text
   WHEN 'free_item' THEN 48 WHEN 'wanted_request' THEN 168 WHEN 'pre_order' THEN 168 WHEN 'recurring' THEN 2160 WHEN 'flash_sale' THEN 4 ELSE 720 END);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.listing_comes_back() FROM PUBLIC, anon, authenticated;

-- What older edits left behind, put right once (the server keeps both right since #7580). Run again it finds nothing.
-- Small pictures: only those of photos that the listing has, in the photos' order. The name is the one imageResizeService gives them.
WITH fresh AS (
 SELECT l.id, coalesce(array_agg(small.url ORDER BY photo.n) FILTER (WHERE small.url = ANY (l.media_thumbnails)), '{}') AS thumbnails
 FROM public."Listing" l
 LEFT JOIN LATERAL unnest(l.media_urls) WITH ORDINALITY AS photo(url, n) ON true
 LEFT JOIN LATERAL (SELECT regexp_replace(photo.url, '\.[^./]+$', '_thumb.jpg') AS url) AS small ON photo.url ~ '\.[^./]+$'
 WHERE cardinality(l.media_thumbnails) > 0
 GROUP BY l.id
)
UPDATE public."Listing" l SET media_thumbnails = fresh.thumbnails FROM fresh WHERE fresh.id = l.id AND l.media_thumbnails IS DISTINCT FROM fresh.thumbnails;

-- A thing that was given away and got a price: it is for sale, for as long as a new listing of its kind.
UPDATE public."Listing" SET
 listing_type = (CASE layer::text WHEN 'gigs' THEN 'service_gig' WHEN 'rentals' THEN 'rent_sublet' WHEN 'vehicles' THEN 'vehicle_sale' ELSE 'sell_item' END)::public.listing_type,
 expires_at = CASE WHEN status = 'active' THEN greatest(expires_at, now() + interval '30 days') ELSE expires_at END
WHERE listing_type = 'free_item' AND is_free IS FALSE AND is_wanted IS NOT TRUE AND price > 0;

NOTIFY pgrst, 'reload schema';
COMMIT;
