-- Changing the key that seals addresses and access notes (P35): what is stored is sealed again, one by one, and nothing is lost.
-- The server opens a text with the old key and seals it with the new one (scripts/reseal-addresses.js, run by hand); this database only
-- puts the new text where the old one still stands. It never sees a key or a readable address.
--
--  * reseal_private_text: one text, and only over the very one that was read. Somebody who changed or removed it in between is first.
--  * order_proof_guard is that of 20261229401050 with one exception: the sealed place of a delivery photo may be sealed again after the
--    order is over. Everything else of the photo stays as it was, and a place that is gone never comes back.
--
-- Backwards compatible: yes. One function that only this script calls, for service_role alone, and a guard that refuses less of one
-- thing no deployed code does. No row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.order_proof_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- The address is gone: so is the place, at once, and the photo is due to be deleted.
  IF NEW.address_cleared_at IS NOT NULL THEN
    IF OLD.delivery_proof IS NULL THEN RAISE EXCEPTION 'order_proof: this order takes no photo any more' USING ERRCODE = 'PT409'; END IF;
    IF NEW.delivery_proof ? 'path' THEN
      NEW.delivery_photos_due := coalesce(NEW.delivery_photos_due, '{}'::jsonb) || jsonb_build_object(NEW.delivery_proof->>'path', to_jsonb('epoch'::timestamptz)); END IF;
    NEW.delivery_proof := NEW.delivery_proof - 'place' - 'path' - 'request' - 'past';
    RETURN NEW;
  END IF;
  -- The same photo with its place sealed by another key.
  IF OLD.delivery_proof ? 'place' AND NEW.delivery_proof ? 'place' AND (NEW.delivery_proof - 'place') = (OLD.delivery_proof - 'place') THEN RETURN NEW; END IF;
  IF NEW.delivery_proof IS DISTINCT FROM OLD.delivery_proof AND (OLD.status NOT IN ('accepted', 'preparing', 'ready') OR OLD.delivery->>'state' IS DISTINCT FROM 'out') THEN
    RAISE EXCEPTION 'order_proof: a photo belongs to an order that is on its way' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $function$;

-- Answers whether it was put there. False: what was read isn't there any more, and nothing is changed.
CREATE OR REPLACE FUNCTION public.reseal_private_text(p_kind text, p_id uuid, p_before text, p_after text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
BEGIN
  IF p_id IS NULL OR p_before IS NULL OR coalesce(p_after, '') !~ '^v1:[0-9a-f]{8}:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$' THEN
    RAISE EXCEPTION 'reseal_private_text: a record and both sealed texts are required'; END IF;
  IF p_kind = 'order_address' THEN
    UPDATE "BusinessOrder" SET address_sealed = p_after WHERE id = p_id AND address_sealed = p_before;
  ELSIF p_kind = 'delivery_place' THEN
    UPDATE "BusinessOrder" SET delivery_proof = delivery_proof || jsonb_build_object('place', p_after)
     WHERE id = p_id AND delivery_proof->>'place' = p_before AND address_cleared_at IS NULL;
  ELSIF p_kind = 'access_note' THEN
    UPDATE "Dispatch" SET access_grant_encrypted = p_after WHERE id = p_id AND access_grant_encrypted = p_before;
  ELSE RAISE EXCEPTION 'reseal_private_text: % is not kept here', p_kind; END IF;
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION public.order_proof_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reseal_private_text(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reseal_private_text(text, uuid, text, text) TO service_role;

COMMIT;
