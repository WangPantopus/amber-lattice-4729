-- The access instructions of a Crew Day visit (a gate code, where the key lies) get a sealed copy beside the readable one.
--
--  * access_note_sealed: the same words, sealed by the server with the key of the other private texts. NULL for every visit there is, and for one without
--    instructions. In this step the server writes and clears both, and reads the readable one; nothing readable is removed here.
--  * reseal_private_text is that of 20261231130662 with one more kind, crew_day_access: changing the key reaches this text too. Without it the change would
--    stop at it.
--
-- The database never sees a key. Backwards compatible: yes. One new column, empty for every visit, and a function that refuses one kind less. An older
-- server writes and clears the readable one alone: the server goes by that one, so a sealed copy left behind is never shown, and the clean-up empties it.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."CrewDayBooking" ADD COLUMN IF NOT EXISTS access_note_sealed text;
ALTER TABLE public."CrewDayBooking" DROP CONSTRAINT IF EXISTS crew_day_booking_access_sealed;
ALTER TABLE public."CrewDayBooking" ADD CONSTRAINT crew_day_booking_access_sealed CHECK (
  access_note_sealed IS NULL OR (access_note_sealed ~ '^v[0-9]{1,2}:[A-Za-z0-9_:-]+$' AND char_length(access_note_sealed) BETWEEN 40 AND 8000)) NOT VALID;
COMMENT ON COLUMN public."CrewDayBooking".access_note_sealed IS 'The access instructions, sealed (crew_day_access). Written and cleared with access_note, which is the one that is read until the second step.';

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
  ELSIF p_kind = 'crew_day_access' THEN
    UPDATE "CrewDayBooking" SET access_note_sealed = p_after WHERE id = p_id AND access_note_sealed = p_before;
  ELSE RAISE EXCEPTION 'reseal_private_text: % is not kept here', p_kind; END IF;
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION public.reseal_private_text(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reseal_private_text(text, uuid, text, text) TO service_role;

COMMIT;

-- Every row is empty there, so this only looks.
ALTER TABLE public."CrewDayBooking" VALIDATE CONSTRAINT crew_day_booking_access_sealed;
