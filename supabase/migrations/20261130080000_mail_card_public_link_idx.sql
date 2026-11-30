-- Backwards compatible: yes. One index only: no table, column, function, trigger, policy or grant changes.
--
-- A public Christmas card (founder, 2026-11-29: Christmas cards can be public as well, private by default). A card its
-- sender made public keeps its link's id in Mail.mail_extracted.card.public.id, written by the server only
-- (PUT /api/mailbox/cards/:id/public); no new table. This index finds the card a public link names without a scan
-- (GET /api/mailbox/cards/public/:publicId). It is partial, so it holds only public cards and costs nothing for any
-- other mail. Built like mail_card_travel_journey_idx (20261121150000): in a transaction with a bounded lock wait.
BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS mail_card_public_link_idx
  ON public."Mail" ((mail_extracted->'card'->'public'->>'id'))
  WHERE mail_extracted->'card'->'public' IS NOT NULL;

COMMIT;
