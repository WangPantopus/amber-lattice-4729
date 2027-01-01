-- Backwards compatible: yes. Additive only: one index. No column, row, policy or privilege changes, and the currently
-- deployed app works the same with or without it.
--
-- "CampaignDelivery".vault_mail_id, the saved coupon a deleted "Mail" row points back to (its foreign key), had no index,
-- so deleting mail read the whole table as it grows. The table is new in this release and empty where
-- business_mail_campaigns has never been on.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_campaign_delivery_vault_mail
  ON public."CampaignDelivery" (vault_mail_id) WHERE vault_mail_id IS NOT NULL;

COMMIT;
