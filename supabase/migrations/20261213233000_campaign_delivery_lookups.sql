-- Backwards compatible: yes. Additive only: two indexes. No column, row, policy or privilege changes, and the currently
-- deployed app works the same with or without them.
--
-- Two lookups on "CampaignDelivery" had no index, so they read the whole table as it grows:
--   opened_by_user_id   a reader's last verified reads, at the end of each read (services/coupons/readSessions riskFor)
--   vault_mail_id       the saved coupon a deleted "Mail" row points back to (its foreign key)
-- The table is new in this release and empty where business_mail_campaigns has never been on.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_campaign_delivery_opened_by
  ON public."CampaignDelivery" (opened_by_user_id, verified_read_at DESC) WHERE opened_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_delivery_vault_mail
  ON public."CampaignDelivery" (vault_mail_id) WHERE vault_mail_id IS NOT NULL;

COMMIT;
