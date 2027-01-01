-- Backwards compatible: yes. Additive only: one new table ("HomeMailPreferences"), nullable or defaulted columns on
-- "Mail", "OfferRedemption", "EarnTransaction", "EarnRiskSession" and "FeatureFlag", three CHECK constraints that only
-- accept more values than before, new indexes, two FeatureFlag rows that are off, and one more income type counted by
-- the wallet's credit function. No column, row, policy or privilege that deployed code uses changes. A backend from
-- before this change never writes the new values, and every existing row passes the widened CHECKs.
--
-- Wave E, migration E1 (Digital Mailbox for businesses; spec section 6): consent, mail types, the wallet income type,
-- and repairs to existing Earn tables. Everything in Wave E is behind two flags added here, both off:
-- business_mail_campaigns (verified-home mailers and coupons) and mailbox_earn_rewards (paid reads).
--
-- Where the real schema differs from the spec this migration fits the spec's intent:
--   * "FeatureFlag" had no config column; it gains config jsonb (default '{}') to hold the Earn saturation gate.
--   * The wallet's lifetime_received arithmetic lives in wallet_credit_before_gig_stop, the innermost function that
--     wallet_credit delegates to, so that is the function replaced. wallet_credit itself, its signature and every
--     privilege are unchanged.
--   * The two (campaign_id, home_id) unique indexes are not partial. NULLs never collide in a unique index, so they
--     enforce exactly the same rule (one per home per campaign), and a plain ON CONFLICT (campaign_id, home_id) can
--     name them, which a partial index does not allow.
--   * "OfferRedemption" also gains reserved_payment_intent_id: the checkout hold is bound to a PaymentIntent and the
--     spec named no column to keep it in.
--   * "EarnTransaction".offer_id stays NOT NULL and amount (dollars) stays NOT NULL: a paid read needs its campaign's
--     "EarnOffer", and the read function writes both amount and the new amount_cents.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. "Mail": coupon and receipt types, and where a filed coupon came from ──

ALTER TABLE public."Mail"
  ADD COLUMN IF NOT EXISTS campaign_id          uuid REFERENCES public."AdCampaign"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS campaign_delivery_id uuid;

ALTER TABLE public."Mail" DROP CONSTRAINT IF EXISTS "Mail_type_check";
ALTER TABLE public."Mail" ADD CONSTRAINT "Mail_type_check" CHECK (type::text = ANY (ARRAY[
  'ad', 'letter', 'bill', 'statement', 'notice', 'package', 'newsletter', 'promotion', 'document', 'other',
  'coupon', 'receipt']::text[])) NOT VALID;
ALTER TABLE public."Mail" VALIDATE CONSTRAINT "Mail_type_check";

CREATE INDEX IF NOT EXISTS idx_mail_campaign_delivery ON public."Mail" (campaign_delivery_id)
  WHERE campaign_delivery_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_mail_campaign ON public."Mail" (campaign_id) WHERE campaign_id IS NOT NULL;

-- ── 2. Wallet: earn_ad_income ───────────────────────────────────────────────

ALTER TABLE public."WalletTransaction" DROP CONSTRAINT IF EXISTS "WalletTransaction_type_check";
ALTER TABLE public."WalletTransaction" ADD CONSTRAINT "WalletTransaction_type_check" CHECK (type::text = ANY (ARRAY[
  'deposit', 'withdrawal', 'gig_income', 'gig_payment', 'tip_income', 'tip_sent', 'refund', 'adjustment',
  'transfer_in', 'transfer_out', 'cancellation_fee', 'withdrawal_reversal', 'booking_income', 'package_income',
  'earn_ad_income']::text[])) NOT VALID;
ALTER TABLE public."WalletTransaction" VALIDATE CONSTRAINT "WalletTransaction_type_check";

-- The same function as before with one change: earn_ad_income counts toward lifetime_received, as the other income
-- types do. wallet_credit reaches it through wallet_credit_before_refund_fence; neither of those changes.
CREATE OR REPLACE FUNCTION public.wallet_credit_before_gig_stop(p_user_id uuid, p_amount bigint, p_type character varying,
  p_description text DEFAULT NULL::text, p_payment_id uuid DEFAULT NULL::uuid, p_gig_id uuid DEFAULT NULL::uuid,
  p_counterparty_id uuid DEFAULT NULL::uuid, p_stripe_pi_id character varying DEFAULT NULL::character varying,
  p_idempotency_key character varying DEFAULT NULL::character varying, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS public."WalletTransaction"
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_wallet "public"."Wallet";
  v_tx     "public"."WalletTransaction";
  v_balance_before bigint;
  v_balance_after  bigint;
BEGIN
  SELECT * INTO v_wallet FROM get_or_create_wallet(p_user_id);

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx FROM "WalletTransaction"
    WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_tx;
    END IF;
  END IF;

  SELECT * INTO v_wallet FROM "Wallet"
  WHERE id = v_wallet.id
  FOR UPDATE;

  IF v_wallet.frozen THEN
    RAISE EXCEPTION 'Wallet is frozen';
  END IF;

  v_balance_before := v_wallet.balance;
  v_balance_after  := v_wallet.balance + p_amount;

  UPDATE "Wallet"
  SET balance = v_balance_after,
      lifetime_received = CASE
        WHEN p_type IN ('gig_income', 'tip_income', 'booking_income', 'package_income', 'earn_ad_income')
          THEN lifetime_received + p_amount
        ELSE lifetime_received
      END,
      lifetime_deposits = CASE
        WHEN p_type = 'deposit' THEN lifetime_deposits + p_amount
        ELSE lifetime_deposits
      END,
      lifetime_withdrawals = CASE
        WHEN p_type = 'withdrawal_reversal' THEN GREATEST(lifetime_withdrawals - p_amount, 0)
        ELSE lifetime_withdrawals
      END,
      updated_at = now()
  WHERE id = v_wallet.id;

  INSERT INTO "WalletTransaction" (
    wallet_id, user_id, type, amount, direction,
    balance_before, balance_after, description,
    payment_id, gig_id, counterparty_id,
    stripe_payment_intent_id, idempotency_key, metadata
  ) VALUES (
    v_wallet.id, p_user_id, p_type, p_amount, 'credit',
    v_balance_before, v_balance_after, p_description,
    p_payment_id, p_gig_id, p_counterparty_id,
    p_stripe_pi_id, p_idempotency_key, p_metadata
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$function$;

-- Privileges are unchanged: the inner function stays owner-only and wallet_credit stays server-only. Restated here, as
-- every migration that defines such a function does.
REVOKE ALL ON FUNCTION public.wallet_credit_before_gig_stop(uuid, bigint, character varying, text, uuid, uuid, uuid,
  character varying, character varying, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wallet_credit(uuid, bigint, character varying, text, uuid, uuid, uuid,
  character varying, character varying, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_credit(uuid, bigint, character varying, text, uuid, uuid, uuid,
  character varying, character varying, jsonb) TO service_role;

-- ── 3. "HomeMailPreferences": the household's say over local offers ─────────

CREATE TABLE IF NOT EXISTS public."HomeMailPreferences" (
  home_id              uuid PRIMARY KEY REFERENCES public."Home"(id) ON DELETE CASCADE,
  allow_local_offers   boolean NOT NULL DEFAULT true,
  max_offers_per_week  integer NOT NULL DEFAULT 5 CHECK (max_offers_per_week BETWEEN 0 AND 20),
  preferred_categories text[] NOT NULL DEFAULT '{}'::text[],
  blocked_business_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  updated_by           uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
-- Clients hold no table privileges and read and write through the API, which checks the home's admins; with row-level
-- security on and no policy, only the server reaches this table.
ALTER TABLE public."HomeMailPreferences" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."HomeMailPreferences" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."HomeMailPreferences" TO service_role;

-- ── 4. Repairs to existing Earn tables ──────────────────────────────────────

-- The risk review job has always read this column; it never existed.
ALTER TABLE public."EarnRiskSession"
  ADD COLUMN IF NOT EXISTS risk_flags jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public."OfferRedemption"
  ADD COLUMN IF NOT EXISTS campaign_id                uuid REFERENCES public."AdCampaign"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_id                uuid,
  ADD COLUMN IF NOT EXISTS home_id                    uuid REFERENCES public."Home"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reserved_until             timestamptz,
  ADD COLUMN IF NOT EXISTS reserved_payment_intent_id text,
  ADD COLUMN IF NOT EXISTS payment_id                 uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS business_invoice_id        uuid,
  ADD COLUMN IF NOT EXISTS booking_id                 uuid,
  ADD COLUMN IF NOT EXISTS listing_order_id           uuid,
  ADD COLUMN IF NOT EXISTS order_total_cents          integer,
  ADD COLUMN IF NOT EXISTS discount_applied_cents     integer,
  ADD COLUMN IF NOT EXISTS verified_by_user_id        uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS code_hash                  text;

ALTER TABLE public."OfferRedemption" DROP CONSTRAINT IF EXISTS "OfferRedemption_status_check";
ALTER TABLE public."OfferRedemption" ADD CONSTRAINT "OfferRedemption_status_check"
  CHECK (status = ANY (ARRAY['clipped', 'pending', 'reserved', 'redeemed', 'expired', 'cancelled']::text[]));

-- POST /coupon/save has always upserted on (offer_id, user_id); without this index that statement could not run.
CREATE UNIQUE INDEX IF NOT EXISTS offer_redemption_offer_user_uidx ON public."OfferRedemption" (offer_id, user_id);
-- One single-use coupon per verified home per campaign.
CREATE UNIQUE INDEX IF NOT EXISTS offer_redemption_campaign_home_uidx
  ON public."OfferRedemption" (campaign_id, home_id);
CREATE INDEX IF NOT EXISTS idx_offer_redemption_delivery ON public."OfferRedemption" (delivery_id)
  WHERE delivery_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_offer_redemption_code_hash ON public."OfferRedemption" (code_hash)
  WHERE code_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_offer_redemption_payment ON public."OfferRedemption" (payment_id)
  WHERE payment_id IS NOT NULL;

ALTER TABLE public."EarnTransaction"
  ADD COLUMN IF NOT EXISTS campaign_id      uuid REFERENCES public."AdCampaign"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_id      uuid,
  ADD COLUMN IF NOT EXISTS home_id          uuid REFERENCES public."Home"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS amount_cents     integer,
  ADD COLUMN IF NOT EXISTS read_session_id  uuid,
  ADD COLUMN IF NOT EXISTS wallet_tx_id     uuid REFERENCES public."WalletTransaction"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS clearing_ends_at timestamptz;

-- One payout per verified home per campaign, whoever in the household reads first.
CREATE UNIQUE INDEX IF NOT EXISTS earn_tx_campaign_home_uidx ON public."EarnTransaction" (campaign_id, home_id);
-- The hourly clearing job reads the rewards whose hold has ended.
CREATE INDEX IF NOT EXISTS idx_earn_tx_clearing ON public."EarnTransaction" (clearing_ends_at)
  WHERE campaign_id IS NOT NULL AND status IN ('verified', 'under_review');

-- ── 5. Flags, both off ──────────────────────────────────────────────────────

ALTER TABLE public."FeatureFlag"
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, description, config) VALUES
  ('business_mail_campaigns', false, false,
   'Wave E tiers E1 and E2: verified-home mail campaigns from businesses, the Local Offers shelf, interactive coupons, staff QR redemption and prepaid campaign budgets.',
   '{}'::jsonb),
  ('mailbox_earn_rewards', false, false,
   'Wave E tier E3: residents earn from verified reads. Stays off until an area passes the saturation gate in config.',
   '{"allowed_zipcodes": [], "allowed_cities": [], "min_verified_homes": 500, "min_funded_campaigns": 10}'::jsonb)
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
