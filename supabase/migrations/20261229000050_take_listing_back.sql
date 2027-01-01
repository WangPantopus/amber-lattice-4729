-- Backwards compatible: yes. One new function, called only by the new backend; no table, column or row changes. The deployed backend goes
-- on changing an item's status by itself. Apply before the backend that uses it.
--
-- A seller who put an item back on sale, or away, left its accepted offer accepted: the first buyer could still pay while a second one
-- was accepted. Here the two go together.
SET LOCAL lock_timeout = '5s';

-- The seller's item from p_from to 'active', 'archived' or 'draft', and its accepted offers let go, in one step. Answers { listing, title,
-- ended: [{ id, buyer_id }] }, or { error }: NOT_FOUND, or CHANGED when it isn't p_from any more.
CREATE FUNCTION public.take_listing_back(p_listing_id uuid, p_seller_id uuid, p_from text, p_to text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; ended jsonb;
BEGIN
 IF p_to NOT IN ('active', 'archived', 'draft') THEN RAISE EXCEPTION 'take_listing_back: %', p_to USING ERRCODE = '22023'; END IF;
 SELECT * INTO l FROM public."Listing" WHERE id = p_listing_id AND user_id = p_seller_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF l.status::text IS DISTINCT FROM p_from THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 WITH gone AS (
  UPDATE public."ListingOffer" SET status = 'declined', responded_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE listing_id = l.id AND status = 'accepted' RETURNING id, buyer_id)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'buyer_id', buyer_id) ORDER BY id), '[]'::jsonb) INTO ended FROM gone;
 UPDATE public."Listing" SET status = p_to::public.listing_status, archived_at = CASE WHEN p_to = 'archived' THEN clock_timestamp() ELSE archived_at END,
   updated_at = clock_timestamp() WHERE id = l.id RETURNING * INTO l;
 RETURN jsonb_build_object('listing', jsonb_build_object('id', l.id, 'status', l.status, 'sold_at', l.sold_at, 'archived_at', l.archived_at), 'title', l.title, 'ended', ended);
END $$;
REVOKE ALL ON FUNCTION public.take_listing_back(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_listing_back(uuid, uuid, text, text) TO service_role;
