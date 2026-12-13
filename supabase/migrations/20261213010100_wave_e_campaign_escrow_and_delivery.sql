-- Backwards compatible: yes. Additive only: nullable or defaulted columns on "AdCampaign" and "MailReadSession", a
-- status CHECK that only accepts more values, three new tables, new indexes, and one trigger on a new table.
-- "MailReadSession".mail_id loses NOT NULL (a session may now belong to a campaign delivery instead); deployed code
-- always supplies it, and the new CHECK accepts every existing row. No existing column, row, function, policy or
-- privilege changes, and a backend from before this change never reads or writes anything added here.
--
-- Wave E, migration E2 (spec section 6): the campaign's money and delivery model.
--
--   "AdCampaign"           one row per campaign, with its creative stored once; money in integer cents
--   "CampaignDelivery"     one compact row per (campaign, home) or (campaign, own customer), so a 50,000-home send
--                          adds no rows to "Mail"
--   "CampaignBudgetShard"  the prepaid budget as read slots, split over up to 16 rows so a morning's reads do not
--                          queue on one row
--   "CampaignLedgerEntry"  the append-only record of every cent of that budget
--
-- Where the real schema differs from the spec:
--   * The two unique rules on "CampaignDelivery" are plain unique indexes, not partial ones. NULLs never collide, so
--     the rule is the same, and INSERT ... ON CONFLICT (campaign_id, home_id) DO NOTHING can name them.
--   * "AdCampaign" keeps its numeric dollar columns (budget_total, budget_remaining, price_per_view) untouched; Wave E
--     reads and writes only the new *_cents columns.
--   * Extra indexes the spec's own reads need: dirty campaigns for the metrics rollup, a campaign by its
--     PaymentIntent, an own-customer's deliveries, a read session by delivery, and the ledger by campaign and delivery.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. "AdCampaign" ─────────────────────────────────────────────────────────

ALTER TABLE public."AdCampaign"
  ADD COLUMN IF NOT EXISTS business_location_id      uuid REFERENCES public."BusinessLocation"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS offer_id                  uuid REFERENCES public."EarnOffer"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS format                    text NOT NULL DEFAULT 'coupon',
  ADD COLUMN IF NOT EXISTS audience_mode             text NOT NULL DEFAULT 'radius',
  ADD COLUMN IF NOT EXISTS audience_segment          text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS creative_payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS creative_version          integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS budget_total_cents        bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price_per_read_cents      integer NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS resident_reward_cents     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS earn_enabled              boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS k_anon_reach_estimate     integer,
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id  text,
  ADD COLUMN IF NOT EXISTS stripe_charge_id          text,
  ADD COLUMN IF NOT EXISTS stripe_unspent_refund_id  text,
  ADD COLUMN IF NOT EXISTS funded_at                 timestamptz,
  ADD COLUMN IF NOT EXISTS dispatch_cursor_home_id   uuid,
  ADD COLUMN IF NOT EXISTS dispatch_completed_at     timestamptz,
  ADD COLUMN IF NOT EXISTS settled_at                timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_count           integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS verified_read_count       integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clipped_count             integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS redeemed_online_count     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS redeemed_instore_count    integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attributed_sales_cents    bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opt_out_count             integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS metrics_dirty             boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by_user_id        uuid REFERENCES public."User"(id) ON DELETE SET NULL;

ALTER TABLE public."AdCampaign"
  DROP CONSTRAINT IF EXISTS "AdCampaign_format_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_audience_mode_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_audience_segment_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_budget_total_cents_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_price_per_read_cents_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_resident_reward_cents_check",
  DROP CONSTRAINT IF EXISTS "AdCampaign_status_check";
ALTER TABLE public."AdCampaign"
  ADD CONSTRAINT "AdCampaign_format_check" CHECK (format IN ('coupon', 'postcard', 'customer_note')),
  ADD CONSTRAINT "AdCampaign_audience_mode_check" CHECK (audience_mode IN ('radius', 'zipcodes', 'own_customers')),
  ADD CONSTRAINT "AdCampaign_audience_segment_check"
    CHECK (audience_segment IN ('all', 'new_movers_90d', 'non_customers', 'returning_customers')),
  ADD CONSTRAINT "AdCampaign_budget_total_cents_check" CHECK (budget_total_cents >= 0),
  ADD CONSTRAINT "AdCampaign_price_per_read_cents_check" CHECK (price_per_read_cents >= 0),
  ADD CONSTRAINT "AdCampaign_resident_reward_cents_check"
    CHECK (resident_reward_cents >= 0 AND resident_reward_cents <= price_per_read_cents),
  ADD CONSTRAINT "AdCampaign_status_check" CHECK (status::text = ANY (ARRAY[
    'draft', 'funding_pending', 'funded', 'scheduled', 'dispatching', 'active', 'paused', 'budget_exhausted',
    'settling', 'completed', 'cancelled', 'disputed']::text[]));

CREATE INDEX IF NOT EXISTS idx_ad_campaign_metrics_dirty ON public."AdCampaign" (id) WHERE metrics_dirty;
CREATE INDEX IF NOT EXISTS idx_ad_campaign_stripe_pi ON public."AdCampaign" (stripe_payment_intent_id)
  WHERE stripe_payment_intent_id IS NOT NULL;

-- ── 2. "CampaignDelivery" ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."CampaignDelivery" (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id        uuid NOT NULL REFERENCES public."AdCampaign"(id) ON DELETE CASCADE,
  business_user_id   uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  home_id            uuid REFERENCES public."Home"(id) ON DELETE CASCADE,
  target_user_id     uuid REFERENCES public."User"(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'delivered', 'opened',
                       'verified_read', 'clipped', 'redeemed', 'dismissed', 'expired', 'suppressed')),
  deliver_at         timestamptz NOT NULL,
  expires_at         timestamptz NOT NULL,
  opened_at          timestamptz,
  opened_by_user_id  uuid,
  verified_read_at   timestamptz,
  clipped_at         timestamptz,
  redeemed_at        timestamptz,
  dismissed_at       timestamptz,
  vault_mail_id      uuid REFERENCES public."Mail"(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CampaignDelivery_target_check" CHECK (home_id IS NOT NULL OR target_user_id IS NOT NULL)
);
ALTER TABLE public."CampaignDelivery" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CampaignDelivery" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CampaignDelivery" TO service_role;

-- One delivery per home, and one per own customer, per campaign. This is what makes a retried delivery chunk exact.
CREATE UNIQUE INDEX IF NOT EXISTS campaign_delivery_campaign_home_uidx
  ON public."CampaignDelivery" (campaign_id, home_id);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_delivery_campaign_user_uidx
  ON public."CampaignDelivery" (campaign_id, target_user_id);
-- The Local Offers shelf: everything it shows comes from this index alone.
CREATE INDEX IF NOT EXISTS idx_campaign_delivery_home_shelf ON public."CampaignDelivery" (home_id, deliver_at DESC)
  INCLUDE (campaign_id, status, expires_at, opened_at, verified_read_at, clipped_at, redeemed_at)
  WHERE home_id IS NOT NULL AND dismissed_at IS NULL
    AND status IN ('scheduled', 'delivered', 'opened', 'verified_read', 'clipped');
-- The household's weekly cap and a business's 14-day cooldown.
CREATE INDEX IF NOT EXISTS idx_campaign_delivery_home_week ON public."CampaignDelivery" (home_id, deliver_at DESC)
  WHERE home_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_delivery_user ON public."CampaignDelivery" (target_user_id, deliver_at DESC)
  WHERE target_user_id IS NOT NULL;

-- ── 3. "CampaignBudgetShard" ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."CampaignBudgetShard" (
  campaign_id     uuid NOT NULL REFERENCES public."AdCampaign"(id) ON DELETE CASCADE,
  shard_idx       smallint NOT NULL CHECK (shard_idx BETWEEN 0 AND 15),
  remaining_slots integer NOT NULL CHECK (remaining_slots >= 0),
  remaining_cents bigint NOT NULL CHECK (remaining_cents >= 0),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, shard_idx)
);
ALTER TABLE public."CampaignBudgetShard" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CampaignBudgetShard" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CampaignBudgetShard" TO service_role;

-- ── 4. "CampaignLedgerEntry" ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."CampaignLedgerEntry" (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         uuid NOT NULL REFERENCES public."AdCampaign"(id) ON DELETE CASCADE,
  entry_type          text NOT NULL CHECK (entry_type IN ('funded', 'read_reserved', 'read_settled',
                        'read_released_fraud', 'unspent_refund_pending', 'unspent_refunded', 'dispute_hold',
                        'dispute_reversed')),
  amount_cents        bigint NOT NULL CHECK (amount_cents > 0),
  direction           text NOT NULL CHECK (direction IN ('credit', 'debit')),
  delivery_id         uuid,
  earn_transaction_id uuid,
  stripe_ref          text,
  idempotency_key     text NOT NULL UNIQUE,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public."CampaignLedgerEntry" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CampaignLedgerEntry" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CampaignLedgerEntry" TO service_role;

CREATE INDEX IF NOT EXISTS idx_campaign_ledger_campaign
  ON public."CampaignLedgerEntry" (campaign_id, entry_type, created_at);
CREATE INDEX IF NOT EXISTS idx_campaign_ledger_delivery ON public."CampaignLedgerEntry" (delivery_id)
  WHERE delivery_id IS NOT NULL;

-- Append-only: an entry is never rewritten. (Deleting a campaign still removes its entries with it.)
CREATE OR REPLACE FUNCTION public.campaign_ledger_entry_is_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'CampaignLedgerEntry is append-only' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION public.campaign_ledger_entry_is_append_only() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS campaign_ledger_entry_append_only ON public."CampaignLedgerEntry";
CREATE TRIGGER campaign_ledger_entry_append_only BEFORE UPDATE ON public."CampaignLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION public.campaign_ledger_entry_is_append_only();

-- ── 5. "MailReadSession": a session may time a campaign delivery ────────────

ALTER TABLE public."MailReadSession"
  ADD COLUMN IF NOT EXISTS campaign_delivery_id uuid REFERENCES public."CampaignDelivery"(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS heartbeat_count      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at    timestamptz,
  ADD COLUMN IF NOT EXISTS session_nonce_hash   text,
  ADD COLUMN IF NOT EXISTS verified_dwell_ms    integer;

ALTER TABLE public."MailReadSession" ALTER COLUMN mail_id DROP NOT NULL;
ALTER TABLE public."MailReadSession" DROP CONSTRAINT IF EXISTS "MailReadSession_subject_check";
ALTER TABLE public."MailReadSession" ADD CONSTRAINT "MailReadSession_subject_check"
  CHECK (mail_id IS NOT NULL OR campaign_delivery_id IS NOT NULL) NOT VALID;
ALTER TABLE public."MailReadSession" VALIDATE CONSTRAINT "MailReadSession_subject_check";

CREATE INDEX IF NOT EXISTS idx_mail_read_session_delivery
  ON public."MailReadSession" (campaign_delivery_id, user_id, session_started_at DESC)
  WHERE campaign_delivery_id IS NOT NULL;

COMMIT;
