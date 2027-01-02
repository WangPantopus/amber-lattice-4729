-- Backwards compatible: yes. Two nullable columns that the backend before this one neither reads nor writes, one trigger that only ever
-- empties the new one, one new function that only the server calls, and reseal_private_text with one more kind.
--
-- Who a booking is for, when that isn't the person who books: a child, or a pet.
--  * "EventType".asks_for: what a business's service asks (child: ages, photos; pet: kinds, sizes, rabies). Nothing about anybody.
--  * "Booking".for_whom: what the booker answered, sealed by the server as a whole (backend/services/scheduling/bookingForWhom.js). This
--    database never sees a name, an age or a note. No key and no readable word about a child or a pet is stored here.
-- Neither table has a grant to anon or authenticated, or is in a realtime publication, and this adds none.
--
-- It goes at once when the booking is cancelled or declined, or the booker's account is deleted, and 30 days after the visit otherwise,
-- but not while a payment dispute or a report between the two sides is open.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- reseal_private_text is replaced below by the body of 20261231130755 with one kind added. On any other, that one's kinds would be lost.
DO $guard$
DECLARE live text := pg_get_functiondef('public.reseal_private_text(text,uuid,text,text)'::regprocedure);
BEGIN
  IF (length(live) - length(replace(live, 'p_kind = ''', ''))) / length('p_kind = ''') <> 4
    OR position('''delivery_place''' IN live) = 0 OR position('''crew_day_access''' IN live) = 0 THEN
    RAISE EXCEPTION 'reseal_private_text isn''t that of 20261231130755: start from its newest body and add booking_for_whom to it';
  END IF;
END $guard$;

ALTER TABLE public."EventType" ADD COLUMN IF NOT EXISTS asks_for jsonb;
ALTER TABLE public."Booking" ADD COLUMN IF NOT EXISTS for_whom jsonb;

ALTER TABLE public."EventType" ADD CONSTRAINT event_type_asks_for CHECK (asks_for IS NULL OR (
  owner_type = 'business' AND jsonb_typeof(asks_for) = 'object' AND asks_for->>'who' IS NOT NULL AND asks_for->>'who' IN ('child', 'pet')
  AND pg_column_size(asks_for) < 2000)) NOT VALID;
ALTER TABLE public."EventType" VALIDATE CONSTRAINT event_type_asks_for;

-- Nothing but the sealed text, and only on a booking of an account: nobody else could take it back.
ALTER TABLE public."Booking" ADD CONSTRAINT booking_for_whom CHECK (for_whom IS NULL OR (
  jsonb_typeof(for_whom) = 'object' AND for_whom - 'sealed' = '{}'::jsonb AND coalesce(for_whom->>'sealed', '') ~ '^v1:[A-Za-z0-9_:-]+$'
  AND char_length(for_whom->>'sealed') BETWEEN 40 AND 4000
  AND owner_type = 'business' AND invitee_user_id IS NOT NULL AND cohost_of_booking_id IS NULL)) NOT VALID;
ALTER TABLE public."Booking" VALIDATE CONSTRAINT booking_for_whom;

COMMENT ON COLUMN public."EventType".asks_for IS 'Who a booking of it is for, when not the booker: a child or a pet, and what is asked about them.';
COMMENT ON COLUMN public."Booking".for_whom IS 'What the booker said about the child or pet, sealed. Only bookingForWhom.js opens it. Never in an answer, log or export.';

CREATE INDEX IF NOT EXISTS booking_for_whom_end ON public."Booking" (end_at) WHERE for_whom IS NOT NULL;

CREATE OR REPLACE FUNCTION public.booking_for_whom_goes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.for_whom IS NOT NULL AND (NEW.status::text IN ('cancelled', 'declined') OR NEW.invitee_user_id IS NULL) THEN NEW.for_whom := NULL; END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS booking_for_whom_goes_trg ON public."Booking";
CREATE TRIGGER booking_for_whom_goes_trg BEFORE UPDATE ON public."Booking"
  FOR EACH ROW WHEN (NEW.for_whom IS NOT NULL) EXECUTE FUNCTION public.booking_for_whom_goes();

-- At most p_most at a time, the oldest first. Answers how many went.
CREATE OR REPLACE FUNCTION public.clear_bookings_for_whom(p_most integer DEFAULT 500)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE v_gone integer;
BEGIN
  WITH due AS (
    SELECT b.id FROM "Booking" b
     WHERE b.for_whom IS NOT NULL AND b.end_at < clock_timestamp() - interval '30 days'
       AND NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p.id = b.payment_id AND p.dispute_id IS NOT NULL
         AND coalesce(p.dispute_status, '') NOT IN ('won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'))
       AND NOT EXISTS (SELECT 1 FROM "UserReport" r WHERE coalesce(r.status, 'pending') IN ('pending', 'reviewed')
         AND ((r.reported_by = b.invitee_user_id AND r.reported_user_id IN (b.owner_id, b.host_user_id))
           OR (r.reported_user_id = b.invitee_user_id AND r.reported_by IN (b.owner_id, b.host_user_id))))
     ORDER BY b.end_at LIMIT greatest(1, least(coalesce(p_most, 500), 5000)) FOR UPDATE OF b SKIP LOCKED)
  UPDATE "Booking" b SET for_whom = NULL FROM due WHERE b.id = due.id;
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  RETURN v_gone;
END $function$;

-- That of 20261231130755, with booking_for_whom.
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
  ELSIF p_kind = 'booking_for_whom' THEN
    UPDATE "Booking" SET for_whom = jsonb_build_object('sealed', p_after) WHERE id = p_id AND for_whom->>'sealed' = p_before;
  ELSE RAISE EXCEPTION 'reseal_private_text: % is not kept here', p_kind; END IF;
  RETURN FOUND;
END $function$;

REVOKE ALL ON FUNCTION public.reseal_private_text(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reseal_private_text(text, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.booking_for_whom_goes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_bookings_for_whom(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_bookings_for_whom(integer) TO service_role;

COMMIT;
