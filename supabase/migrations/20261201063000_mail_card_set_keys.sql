-- Backwards compatible: yes. Adds one function that only the server's own role may run. No table, column, index,
-- policy, trigger, row or existing function changes. A backend from before it never calls it; the backend that does
-- falls back to its earlier write while the function isn't there (services/holidayCards.js setCardKeys).
--
-- Writes to one card at the same moment must not lose each other. A card's own fields live in
-- "Mail".mail_extracted.card, and two writers (the sender making the card public, PUT /api/mailbox/cards/:id/public;
-- the first tap on a covered photo, services/holidayCardMedia.js noteUncovered) read the row and wrote the whole value
-- back. A change made between the two (the card's email marked sent, a journey's postmark, a reply's mark) was undone:
-- an email marked 'sending' again is sent again by the email job's retry. This function writes only the keys it is
-- given, in one statement, against the row as it is when it runs.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A card: remove the keys in `p_unset` from mail_extracted.card, then merge `p_set` into it. Answers whether a row
-- that holds a card was written. Every other key, and everything outside `card`, stays as it is.
CREATE OR REPLACE FUNCTION public.mail_card_set_keys(
  p_mail_id uuid,
  p_set jsonb DEFAULT '{}'::jsonb,
  p_unset text[] DEFAULT '{}'::text[]
)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH written AS (
    UPDATE public."Mail" m
    SET mail_extracted = jsonb_set(
      m.mail_extracted, '{card}',
      ((m.mail_extracted->'card') - COALESCE(p_unset, '{}'::text[])) || COALESCE(p_set, '{}'::jsonb))
    WHERE m.id = p_mail_id AND jsonb_typeof(m.mail_extracted->'card') = 'object'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM written);
$$;

COMMENT ON FUNCTION public.mail_card_set_keys(uuid, jsonb, text[]) IS
  'Writes only the given keys of a card''s stored fields (Mail.mail_extracted.card) in one statement, so writes at the same moment keep each other. Server role only.';

REVOKE ALL ON FUNCTION public.mail_card_set_keys(uuid, jsonb, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_card_set_keys(uuid, jsonb, text[]) TO service_role;

COMMIT;
