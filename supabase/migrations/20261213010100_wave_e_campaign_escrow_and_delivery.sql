-- Backwards compatible: yes. Additive only: nullable or defaulted columns on "AdCampaign" and "MailReadSession", a
-- status CHECK that only accepts more values, three new tables, new indexes, one trigger on a new table, and four
-- more fences in home_delete_eligibility that no existing home meets (they read tables and columns added by Wave E).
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

-- ── 6. Home deletion: the four new Home dependencies, reviewed ──────────────
-- home_delete_eligibility names every table that references "Home" (the home-delete-transaction contract holds it to
-- that). The function is the one from 20260914020000 with four lines added to the private-setup fence, marked
-- "Wave E" below; nothing else in it changes. For an established home's primary owner the new rows do not block
-- deletion: its deliveries and offer settings go with the home (ON DELETE CASCADE), and a coupon or reward keeps its
-- row and loses only the home reference (ON DELETE SET NULL). The campaign's ledger is untouched either way.
CREATE OR REPLACE FUNCTION public.home_delete_eligibility(p_home_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_home public."Home"%ROWTYPE; v_occ public."HomeOccupancy"%ROWTYPE;
  v_access jsonb; v_role public.home_role_base; v_primary boolean; v_private boolean := false;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_home_id IS NULL OR p_user_id IS NULL THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
  END IF;
  SELECT * INTO v_home FROM public."Home" WHERE id = p_home_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_NOT_FOUND','deleted',false);
  END IF;
  -- Destructive authority must not revive through an older Home.owner_id when
  -- the caller's ownership is disputed or revoked without a current verified
  -- record. Historical revoked rows may coexist with a legitimate reverified
  -- owner because the canonical uniqueness constraint excludes revoked rows.
  IF EXISTS (SELECT FROM public."HomeOwner" o WHERE o.home_id = p_home_id
    AND o.subject_type = 'user' AND o.subject_id = p_user_id
    AND (o.owner_status = 'disputed' OR (o.owner_status = 'revoked' AND NOT EXISTS (
      SELECT FROM public."HomeOwner" current_owner WHERE current_owner.home_id = p_home_id
        AND current_owner.subject_type = 'user' AND current_owner.subject_id = p_user_id
        AND current_owner.owner_status = 'verified')))) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
  END IF;
  SELECT * INTO v_occ FROM public."HomeOccupancy" WHERE home_id = p_home_id AND user_id = p_user_id;
  -- This read-only RPC is VOLATILE deliberately: current time after lock waits
  -- fences an access window that ended while the transaction was waiting.
  -- Eligibility is advisory; the deletion RPC locks/rechecks before mutation.
  -- NULL age retains the existing adult compatibility.
  IF v_home.security_state IN ('frozen','frozen_silent') OR
    (v_occ.id IS NOT NULL AND (v_occ.is_active IS DISTINCT FROM true
      OR v_occ.age_band IN ('child','teen')
      OR v_occ.start_at > v_now OR v_occ.end_at <= v_now
      OR v_occ.access_start_at > v_now OR v_occ.access_end_at <= v_now)) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
  END IF;
  v_primary := coalesce(v_home.owner_id = p_user_id, false) OR EXISTS (
    SELECT FROM public."HomeOwner" WHERE home_id = p_home_id AND subject_type = 'user'
      AND subject_id = p_user_id AND owner_status = 'verified' AND is_primary_owner);
  v_access := public.home_effective_access(p_home_id,p_user_id);
  IF v_primary AND coalesce((v_access->>'has_access')::boolean,false)
    AND coalesce((v_access->>'is_owner')::boolean,false) THEN
    IF NOT (v_access->'permissions' ?& ARRAY['home.edit','security.manage']) THEN
      RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
    END IF;
  ELSE
    -- This is removal of an exact creator's unfinished private setup. It is
    -- never generic provisional membership or authority over a household.
    v_role := coalesce(v_occ.role_base, CASE v_occ.role
      WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin'
      WHEN 'manager' THEN 'manager' WHEN 'property_manager' THEN 'manager'
      WHEN 'tenant' THEN 'lease_resident' WHEN 'renter' THEN 'lease_resident'
      WHEN 'lease_resident' THEN 'lease_resident' WHEN 'member' THEN 'member'
      WHEN 'roommate' THEN 'member' WHEN 'family' THEN 'member'
      WHEN 'restricted_member' THEN 'restricted_member' WHEN 'caregiver' THEN 'restricted_member'
      WHEN 'guest' THEN 'guest' WHEN 'service_provider' THEN 'service_provider'
      ELSE NULL END::public.home_role_base);
    IF v_home.created_by_user_id IS DISTINCT FROM p_user_id
      OR (v_home.owner_id IS NOT NULL AND v_home.owner_id <> p_user_id)
      OR v_occ.id IS NULL OR v_role IS NULL
      OR v_occ.verified_at IS NOT NULL
      OR v_occ.verification_status IS NULL
      OR v_occ.verification_status NOT IN ('provisional_bootstrap','pending_doc')
      OR EXISTS (SELECT FROM public."HomeOccupancy" WHERE home_id = p_home_id AND user_id <> p_user_id)
      OR EXISTS (SELECT FROM public."HomeOwner" WHERE home_id = p_home_id
        AND (subject_type <> 'user' OR subject_id <> p_user_id OR owner_status <> 'pending')) THEN
      RETURN jsonb_build_object('allowed',false,'code','DELETE_HOME_NOT_PRIMARY','deleted',false);
    END IF;
    IF EXISTS (SELECT FROM public."HomePermissionOverride" WHERE home_id = p_home_id
      AND user_id = p_user_id AND permission IN ('home.edit','security.manage') AND NOT allowed)
      OR EXISTS (SELECT FROM public."HomeRolePermission" r WHERE r.role_base = v_role
        AND r.permission IN ('home.edit','security.manage') AND NOT r.allowed
        AND NOT EXISTS (SELECT FROM public."HomePermissionOverride" o WHERE o.home_id = p_home_id
          AND o.user_id = p_user_id AND o.permission = r.permission AND o.allowed)) THEN
      RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
    END IF;
    v_private := true;
  END IF;

  -- Task uploads retain their existing explicit cleanup journey. Private lease
  -- Files are retired/detached by the Home deletion trigger in this same
  -- transaction, so an applicant's abandoned draft cannot trap its Home owner.
  -- Documents, claim evidence and every legacy File remain independent blockers.
  IF EXISTS (SELECT FROM public."File" f WHERE home_id = p_home_id
    AND NOT (public.home_task_media_file_bound(f)
      OR coalesce(f.metadata->>'storage_contract','')='home_lease_evidence_v1'))
    OR EXISTS (SELECT FROM public."HomeDocument" WHERE home_id = p_home_id)
    OR EXISTS (SELECT FROM public."HomeTaskMedia" m WHERE (home_id=p_home_id
      OR EXISTS(SELECT FROM public."HomeTask" t WHERE t.id=m.task_id AND t.home_id=p_home_id))
      AND NOT EXISTS(SELECT FROM public."HomeTaskMediaIntent" i WHERE i.id=m.id AND i.id=m.private_upload_id
        AND i.home_id=p_home_id AND i.task_id=m.task_id AND i.state='ready'))
    OR EXISTS(SELECT FROM public."HomeClaimEvidenceIntent" i WHERE i.original_home_id=p_home_id)
    OR EXISTS (SELECT FROM public."HomeVerificationEvidence" e JOIN public."HomeOwnershipClaim" c
      ON c.id = e.claim_id WHERE c.home_id = p_home_id) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_STORAGE_CLEANUP_REQUIRED','deleted',false);
  END IF;
  IF EXISTS (SELECT FROM public."CommunityMailItem" WHERE home_id = p_home_id)
    OR EXISTS (SELECT FROM public."HomeMapPin" WHERE home_id = p_home_id)
    OR EXISTS (SELECT FROM public."VacationHold" WHERE home_id = p_home_id)
    OR EXISTS (SELECT FROM public."MailDeliveryIntent" WHERE intended_home_id = p_home_id)
    OR EXISTS (SELECT FROM public."NeighborEndorsement" WHERE endorser_home_id = p_home_id) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_LINKED_DATA','deleted',false);
  END IF;

  IF v_private THEN
    -- Explicit setup allowlist matches POST /homes: the caller's occupancy,
    -- pending owner + unreviewed claim, its audit, preferences and own WiFi.
    -- Own Unlisted progress and pickup rules are also private first-use data.
    -- Any other relation is conservatively a household/established-data fence,
    -- even if its creator happens to be this caller. No dynamic table scan.
    IF EXISTS (SELECT FROM public."HomeOwnershipClaim" c WHERE home_id = p_home_id
        AND (claimant_user_id <> p_user_id OR (state NOT IN ('draft','submitted')
          AND NOT public.home_claim_own_private_withdrawal(c,p_user_id)) OR reviewed_by IS NOT NULL
          OR reviewed_at IS NOT NULL OR merged_into_claim_id IS NOT NULL))
      OR EXISTS (SELECT FROM public."HomeOwnershipClaim" foreign_claim JOIN public."HomeOwnershipClaim" own_claim
        ON foreign_claim.merged_into_claim_id = own_claim.id WHERE own_claim.home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeClaimRelationshipReceipt" WHERE home_id=p_home_id)
      OR EXISTS (SELECT FROM public."HomeResidencyReviewReceipt" WHERE home_id=p_home_id)
      OR EXISTS (SELECT FROM public."HomeClaimReviewReceipt" receipt WHERE receipt.home_id=p_home_id
        AND NOT (receipt.actor_user_id=p_user_id AND receipt.action='withdraw' AND receipt.private_setup
          AND NOT receipt.platform_admin AND EXISTS(SELECT FROM public."HomeOwnershipClaim" c
            WHERE c.id=receipt.claim_id AND c.home_id=p_home_id
              AND public.home_claim_own_private_withdrawal(c,p_user_id))))
      OR EXISTS (SELECT FROM public."HomeTaskRecurrence" s WHERE s.home_id=p_home_id
        AND NOT (s.actor_user_id=p_user_id AND s.private_setup))
      OR EXISTS (SELECT FROM public."HomeTaskRecurrenceCommand" s WHERE s.home_id=p_home_id
        AND NOT (s.actor_user_id=p_user_id AND s.private_setup))
      OR EXISTS (SELECT FROM public."HomeTaskCreateReceipt" receipt WHERE receipt.home_id=p_home_id
        AND NOT (receipt.actor_user_id=p_user_id AND receipt.private_setup))
      OR EXISTS (SELECT FROM public."HomeTaskAssignmentDelivery" d WHERE d.home_id=p_home_id)
      OR EXISTS (SELECT FROM public."HomeAuditLog" a WHERE a.home_id = p_home_id AND (
        a.actor_user_id IS DISTINCT FROM p_user_id OR NOT coalesce(
          (a.action = 'OCCUPANCY_TEMPLATE_APPLIED' AND a.target_type = 'HomeOccupancy'
            AND a.target_id = v_occ.id
            AND a.metadata->>'verification_status' IN ('provisional_bootstrap','pending_doc'))
          OR public.home_secret_own_setup_audit(a,p_user_id)
          OR public.home_record_own_setup_audit(a,p_user_id)
          OR (a.action='OWNERSHIP_CLAIM_WITHDRAWN' AND a.target_type='HomeOwnershipClaim'
            AND EXISTS(SELECT FROM public."HomeOwnershipClaim" c WHERE c.id=a.target_id
              AND c.home_id=p_home_id AND public.home_claim_own_private_withdrawal(c,p_user_id)))
          OR (a.action = 'OWNERSHIP_CLAIM_SUBMITTED' AND a.target_type = 'HomeOwnershipClaim'
            AND EXISTS (SELECT FROM public."HomeOwnershipClaim" c WHERE c.id = a.target_id
              AND c.home_id = p_home_id AND c.claimant_user_id = p_user_id)),false)))
      OR EXISTS (SELECT FROM public."HomeAccessSecret" WHERE home_id = p_home_id AND created_by IS DISTINCT FROM p_user_id)
      OR EXISTS (SELECT FROM public."HomePermissionOverride" WHERE home_id = p_home_id
        AND (user_id <> p_user_id OR created_by IS DISTINCT FROM p_user_id))
      OR EXISTS (SELECT FROM public."UnlistedRemoval" WHERE home_id = p_home_id AND user_id <> p_user_id)
      OR EXISTS (SELECT FROM public."AddressCalendarRule" WHERE scope_type = 'home'
        AND public.home_calendar_scope_id(scope_key) = p_home_id AND created_by IS DISTINCT FROM p_user_id)
      OR EXISTS (SELECT FROM public."Activity" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."AddressReviewCase" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."AttomPropertyCache" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."BlockFounder" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."BlockInvite" WHERE sender_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."BookingPackage" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."BookingPage" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Booking" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."BusinessProfileView" WHERE viewer_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."ChatRoom" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."EventType" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."FridgeCard" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeAsset" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeAuthority" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeBill" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeBusinessLink" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeCalendarEvent" e WHERE home_id = p_home_id
        AND (NOT public.home_event_private_setup(e,p_user_id)
          OR EXISTS (SELECT FROM public."HomeCalendarEventAttendee" a WHERE a.event_id=e.id AND a.user_id<>p_user_id)))
      OR EXISTS (SELECT FROM public."HomeDevice" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeDispute" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeEmergency" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeEstateFields" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeGuestPass" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeHouseholdAccessRequest" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeInvite" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeIssue" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeLeaseInvite" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeLease" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeMaintenanceLog" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeMaintenanceTemplate" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeMedia" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePackage" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePet" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePoll" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePostcardCode" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePrivacy" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePrivateData" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomePublicData" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeQuorumAction" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeRecordWatch" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeRentReport" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeReputation" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeResidencyClaim" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeResource" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeRvStatus" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeScopedGrant" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeShareReadReceipt" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeSeasonalChecklistItem" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeSubscription" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeSystem" WHERE home_id = p_home_id)
      OR EXISTS(SELECT FROM public."HomeTaskMediaIntent" i WHERE i.original_home_id=p_home_id
        AND NOT public.home_task_media_own_setup(i,p_user_id))
      OR EXISTS (SELECT FROM public."HomeTask" t WHERE home_id = p_home_id
        AND NOT public.home_task_private_setup(t,p_user_id))
      OR EXISTS (SELECT FROM public."HomeVendor" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeVerification" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Home" WHERE parent_home_id = p_home_id OR canonical_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."ListingInventorySlot" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Listing" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."MailAlias" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."MailDayItem" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."MailPartySession" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."MailRoutingQueue" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Mail" WHERE address_home_id = p_home_id OR address_id = p_home_id OR recipient_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."MessageTemplate" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."NeighborMessage" WHERE sender_home_id = p_home_id OR recipient_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Post" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."PropertyIntelligenceCache" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."ResidencyClaim" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."ResidencyLetter" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."SavedTaskTemplate" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."SchedulingPoll" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."SchedulingWorkflow" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."SupportTrain" WHERE recipient_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."VaultFolder" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Gig" WHERE origin_home_id = p_home_id)
      OR EXISTS (SELECT FROM public."Payment" WHERE home_id = p_home_id)
      -- Wave E. Only a verified home is sent business mail, clips a coupon or earns from a read, so any of these
      -- rows means an established household. The household's offer settings are private first-use data when the
      -- caller wrote them.
      OR EXISTS (SELECT FROM public."CampaignDelivery" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."OfferRedemption" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."EarnTransaction" WHERE home_id = p_home_id)
      OR EXISTS (SELECT FROM public."HomeMailPreferences" WHERE home_id = p_home_id
        AND updated_by IS DISTINCT FROM p_user_id) THEN
      RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ESTABLISHED_HOUSEHOLD','deleted',false);
    END IF;
  END IF;
  -- Deleting the Home cannot bypass a current task/source/sensitive deny.
  IF EXISTS(SELECT FROM public."HomeTask" t WHERE t.home_id=p_home_id
    AND EXISTS(SELECT FROM public."HomeTaskMediaIntent" i WHERE i.original_home_id=p_home_id AND i.original_task_id=t.id)
    AND (public.home_task_readable(t,p_user_id) IS DISTINCT FROM true
      OR NOT coalesce((public.home_record_context(p_home_id,p_user_id)->'permissions' ? 'tasks.manage')
        OR (t.created_by=p_user_id AND public.home_record_context(p_home_id,p_user_id)->'permissions' ? 'tasks.edit'),false))) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ACCESS_DENIED','deleted',false);
  END IF;
  IF EXISTS(SELECT FROM public."HomeTaskGigReceipt" WHERE home_id=p_home_id) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_ESTABLISHED_HOUSEHOLD','deleted',false);
  END IF;
  RETURN jsonb_build_object('allowed',true,'code','HOME_DELETE_ALLOWED','deleted',false);
END;
$function$;

REVOKE ALL ON FUNCTION public.home_delete_eligibility(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_delete_eligibility(uuid, uuid) TO service_role;

COMMIT;
