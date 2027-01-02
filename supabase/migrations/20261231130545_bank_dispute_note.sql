-- Backwards compatible: yes. Two nullable columns that the backend before this one neither reads nor writes.
--
-- What the bank last said about a disputed charge: its deadline, reason, amount and state, and what staff did about it
-- (backend/services/disputeDesk.js, the only writer). It isn't in "Payment".metadata, which many steps write back whole from an
-- earlier read, and "AdCampaign" (a mail campaign's charge has no Payment row) has no such field at all.
-- Both tables keep the access they have: a "Payment" is read by the backend alone, and no client has a grant on "AdCampaign".

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public."Payment" ADD COLUMN IF NOT EXISTS dispute jsonb;
ALTER TABLE public."AdCampaign" ADD COLUMN IF NOT EXISTS dispute jsonb;

COMMENT ON COLUMN public."Payment".dispute IS
  'The bank''s dispute of this charge as Stripe last told it, and what staff did: {rev, id, status, reason, amount_cents, currency, due_by, event_at, told_at, reminded_at, sent, ...}. Written by services/disputeDesk.js alone. For staff: never sent to the payer or the payee.';
COMMENT ON COLUMN public."AdCampaign".dispute IS
  'The same note for the charge that funded this campaign (services/disputeDesk.js).';

COMMIT;
