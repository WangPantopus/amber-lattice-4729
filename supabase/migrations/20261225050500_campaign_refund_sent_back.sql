-- Backwards compatible: yes. "CampaignLedgerEntry" takes two more kinds of entry. No row, column, function or grant changes; the
-- deployed backend asks for entries by their kind and never writes or reads the new ones.
--
-- A business's bank can send back the refund of a campaign's unspent budget weeks after Stripe confirmed it
-- (backend/services/campaignMoney/settlement.js):
--   refund_returned  the refund came back: the money is with Pantopus again, and owed to the business
--   refund_repaid    a refund of the same payment that went through after that, in its place
-- They stand beside the campaign's own sum (funded = shards + reads + refunded), which they don't change.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."CampaignLedgerEntry" DROP CONSTRAINT IF EXISTS "CampaignLedgerEntry_entry_type_check";
ALTER TABLE public."CampaignLedgerEntry" ADD CONSTRAINT "CampaignLedgerEntry_entry_type_check"
  CHECK (entry_type IN ('funded', 'read_reserved', 'read_settled', 'read_released_fraud', 'unspent_refund_pending',
    'unspent_refunded', 'dispute_hold', 'dispute_reversed', 'refund_returned', 'refund_repaid')) NOT VALID;
ALTER TABLE public."CampaignLedgerEntry" VALIDATE CONSTRAINT "CampaignLedgerEntry_entry_type_check";

COMMIT;
