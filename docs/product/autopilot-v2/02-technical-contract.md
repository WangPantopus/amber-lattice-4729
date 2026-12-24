# Pantopus Autopilot v2.1.4 — Frozen SQL DDL, Quietness Arbitrator & API Wire Contract

> **Date:** December 23, 2026 · **Base Branch:** `origin/dev` (`609fed6dc7`) · **Status:** PR-1 foundation DDL & API contract  
> **Companion Specs:** [01-behavior-and-quietness-spec.md](./01-behavior-and-quietness-spec.md) · [03-unit-economics-and-pricing.md](./03-unit-economics-and-pricing.md) · [04-prototype-v2.1.4.html](./04-prototype-v2.1.4.html)  
> **Ground Rules:** Strictly additive & backward-compatible with deployed iPhone 2.2/2.3 and Android 2.2/2.3 apps; zero bottom-tab changes; all new tables RLS-locked to `service_role`; all financial rail traffic reuses existing `public."Payment"` & Stripe ([`stripeService.js`](../../../backend/stripe/stripeService.js)).

---

## 1. Launch Scope, Feature Flags & Cost Guardrails

### Wave 1 Ship Order (Aligned on Trust + Unit Economics)
1. **Household Service Recovery** (storm moves, gate access vs. private busy block, Crew Days / Dispatch)
2. **Save Saturday** (rain pivot, zero-pitch café reply with Guaranteed Hold or Availability-Only re-check, named guest retry `Retry Jordan` / `Contact Jordan`, `I handled this`, zero inferred attendance)
3. **Household Delegation & Undo** (version-safe per-item Undo preserving partner's completed work; minimal-disclosure bins ask + sticky 6:00 PM fallback)
4. **Quiet Afternoon (`I have some time`) + Your Week, Handled** (home-independent; `Keep it open` silence lock; explicit `Nothing booked or charged`)
5. **Deferred until Wallet pre-funding + core trust are proven:** Automated daily $6.25 coffee orders & Phase 4 `ReverseDemandOffer` matching.

### Feature Flags (All Default `false`)
Inserted via standard `public."FeatureFlag"` rows (matching [`20261127073000_pulse_reinvented_flag.sql`](../../../supabase/migrations/20261127073000_pulse_reinvented_flag.sql)):
- `autopilot_week_plan` — `"Your Week, Handled"`, `"On it"` watches on Today, Quietness Arbitrator
- `autopilot_keys` — 7 granular Opt-In Life Keys, Forwarding Inbox, 5-pillar personal knowledge
- `autopilot_merchant_inquiry` — zero-pitch `/m/reply/:token` 3-button merchant reply loop
- `autopilot_spend_mandate` — bounded spending mandates, Practice Mode & dynamic Veto Windows (later wave)

### Production Cost-Safety Defaults (Locked From Unit Economics; Ship in PR-2 Runtime)
- **Model routing ([`anthropic.js`](../../../backend/config/anthropic.js)):** Set `ANTHROPIC_DRAFT_MODEL=claude-haiku-5-5` for all background briefs, `Your Week`, email extraction, and watch formatting; enable prompt caching (`cache_control`) on system prompts; reserve `claude-sonnet-5-5` for interactive chat turns.
- **Small-ticket floor (`<$25`):** Storefront orders under $25 must use Wallet/gift-card tender ([`orderTender.js`](../../../backend/services/businessCommerce/orderTender.js)) or business-borne card fees (`cardFeeBorneBy = 'business'`).
- **8-day forecast fix:** Update daily fetch length from `7` → `8` days in [`weatherkit.js`](../../../backend/services/context/providers/weatherkit.js) and [`openMeteo.js`](../../../backend/services/context/providers/openMeteo.js) (displaying `—` if day 8 is absent, never assuming dry).

---

## 2. Frozen Postgres SQL DDL ([`supabase/migrations/20261224000000_autopilot_v2_foundation.sql`](../../../supabase/migrations/20261224000000_autopilot_v2_foundation.sql))

> **Schema precision note:** Splitting ongoing wishes (`AgentWatch`) from individual attempts (`AgentAttempt`) and per-recipient delivery receipts (`DeliveryOutcome`) directly implements v2.1's **7 Independent Truth Answers** and **3-Way Payment Verification (`user_reported` ≠ `merchant_ack` ≠ `processor_verified`)**. Every new table has explicit literal RLS enabled and zero client grants (`service_role` only), and `public.reserve_mandate_spend` uses `SECURITY DEFINER SET search_path = public, pg_temp` with `REVOKE ALL FROM PUBLIC, anon, authenticated`. `ReverseDemandOffer` stays deferred to Phase 4.

```sql
-- Backwards compatible: yes. Adds additive columns and wider check lists on
-- existing AI/notification tables, 6 new server-only Autopilot foundation
-- tables (approved by the founder on 2026-12-23; RLS enabled, no client
-- policies, service_role only), 1 service-only spend-cap RPC
-- (reserve_mandate_spend), and 4 off-by-default FeatureFlag rows.
--
-- Deployed iPhone/Android/Web clients never query these tables and ignore the
-- new nullable/defaulted columns; every previously valid enum/check value
-- remains valid. See docs/product/autopilot-v2/02-technical-contract.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. ADDITIVE EXTENSIONS TO EXISTING TABLES
-- ═══════════════════════════════════════════════════════════════════════════

-- 1a. UserNotificationPreferences: weekly review schedule, pull-brief default,
--     optional time-value preference, priority weights, and global pause clock.
ALTER TABLE public."UserNotificationPreferences"
  ADD COLUMN IF NOT EXISTS week_plan_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS week_plan_day smallint NOT NULL DEFAULT 7
    CHECK (week_plan_day BETWEEN 1 AND 7),
  ADD COLUMN IF NOT EXISTS week_plan_time text NOT NULL DEFAULT '17:00'
    CHECK (week_plan_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  ADD COLUMN IF NOT EXISTS week_plan_kinds jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(week_plan_kinds) = 'object'),
  ADD COLUMN IF NOT EXISTS morning_brief_push_mode text NOT NULL DEFAULT 'pull'
    CHECK (morning_brief_push_mode IN ('pull', 'push')),
  ADD COLUMN IF NOT EXISTS time_value_cents_per_hour integer
    CHECK (time_value_cents_per_hour IS NULL OR time_value_cents_per_hour BETWEEN 0 AND 50000),
  ADD COLUMN IF NOT EXISTS priority_weights jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(priority_weights) = 'object'),
  ADD COLUMN IF NOT EXISTS autopilot_paused_at timestamptz;

-- 1b. AgentMemoryItem: 5-pillar personal knowledge + Inferred vs. Confirmed firewall.
--     An inferred preference can never be marked sensitive and conveys zero
--     spending or sharing authority.
ALTER TABLE public."AgentMemoryItem"
  ADD COLUMN IF NOT EXISTS pillar text NOT NULL DEFAULT 'other'
    CHECK (pillar IN ('like', 'live', 'people', 'have', 'want', 'other')),
  ADD COLUMN IF NOT EXISTS provenance text NOT NULL DEFAULT 'confirmed'
    CHECK (provenance IN ('confirmed', 'inferred'));

ALTER TABLE public."AgentMemoryItem"
  DROP CONSTRAINT IF EXISTS agent_memory_inferred_not_sensitive;
ALTER TABLE public."AgentMemoryItem"
  ADD CONSTRAINT agent_memory_inferred_not_sensitive
  CHECK (provenance <> 'inferred' OR sensitive = false);

-- 1c. AgentRequest & AgentStep: additive widening of origin/type/status checks.
--     Every value permitted before remains permitted.
ALTER TABLE public."AgentRequest"
  DROP CONSTRAINT IF EXISTS "AgentRequest_origin_check";
ALTER TABLE public."AgentRequest"
  ADD CONSTRAINT "AgentRequest_origin_check"
  CHECK (origin IN ('chat', 'nudge', 'follow_up', 'rule', 'week_plan', 'watch', 'month_plan'));

ALTER TABLE public."AgentStep"
  DROP CONSTRAINT IF EXISTS "AgentStep_type_check";
ALTER TABLE public."AgentStep"
  ADD CONSTRAINT "AgentStep_type_check"
  CHECK (type IN ('tool', 'proposal', 'notify', 'action', 'veto', 'practice_sim', 'delivery'));

ALTER TABLE public."AgentStep"
  DROP CONSTRAINT IF EXISTS "AgentStep_check";
ALTER TABLE public."AgentStep"
  ADD CONSTRAINT "AgentStep_check" CHECK (
    (type = 'tool' AND status IN ('ok', 'error'))
    OR (type = 'proposal' AND status IN ('open', 'done', 'dismissed'))
    OR (type = 'notify' AND status IN ('sent', 'held', 'dropped', 'bundled'))
    OR (type = 'action' AND status IN ('done', 'error'))
    OR (type = 'veto' AND status IN ('open', 'vetoed', 'expired', 'executed', 'aborted'))
    OR (type = 'practice_sim' AND status IN ('simulated', 'skipped'))
    OR (type = 'delivery' AND status IN ('queued', 'sent', 'delivered', 'failed'))
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. SIX NEW SERVER-ONLY TABLES (7 INDEPENDENT TRUTH ANSWERS)
-- ═══════════════════════════════════════════════════════════════════════════

-- 2a. AgentPermissionKey — Nonfinancial Opt-In Life Keys (7 granular keys).
CREATE TABLE IF NOT EXISTS public."AgentPermissionKey" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  key_type text NOT NULL CHECK (key_type IN (
    'calendar', 'contacts', 'photos', 'mail_forwarding', 'wallet', 'location', 'household'
  )),
  enabled boolean NOT NULL DEFAULT false,
  -- Granular user scopes (e.g. coarse_busy_only, selected_birthday_ids, work_receipt_email)
  scope_config jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scope_config) = 'object'),
  -- SHA-256 of opaque local part for u-<token>@in.pantopus.com (raw alias never persisted here)
  inbound_alias_hash text UNIQUE,
  granted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, key_type)
);

CREATE INDEX IF NOT EXISTS agent_perm_key_user_idx
  ON public."AgentPermissionKey" (user_id, enabled);

ALTER TABLE public."AgentPermissionKey" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentPermissionKey" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."AgentPermissionKey" TO service_role;

COMMENT ON TABLE public."AgentPermissionKey" IS
  'Autopilot v2: per-user granular opt-in Life Keys (calendar, contacts, photos, mail_forwarding, wallet, location, household). Server-only (service_role).';

-- 2b. AgentSpendMandate — 2D Initiative x Authority + Hard Spending Caps.
CREATE TABLE IF NOT EXISTS public."AgentSpendMandate" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  identity_context text NOT NULL DEFAULT 'personal' CHECK (identity_context IN ('personal', 'work')),
  category text NOT NULL CHECK (category IN (
    'home_service', 'dining', 'golf_rec', 'shopping', 'cards', 'travel', 'coffee', 'household'
  )),
  -- Independent axes: Initiative (effort) vs. Authority (action/spend)
  initiative_mode text NOT NULL DEFAULT 'prepare' CHECK (initiative_mode IN ('off', 'watch', 'prepare')),
  authority_mode text NOT NULL DEFAULT 'ask_always'
    CHECK (authority_mode IN ('ask_always', 'veto_reversible', 'rule_binding')),
  per_tx_cap_cents integer NOT NULL DEFAULT 0 CHECK (per_tx_cap_cents BETWEEN 0 AND 250000),
  daily_cap_cents integer CHECK (daily_cap_cents IS NULL OR daily_cap_cents >= per_tx_cap_cents),
  rolling_7d_cap_cents integer CHECK (rolling_7d_cap_cents IS NULL OR rolling_7d_cap_cents >= per_tx_cap_cents),
  calendar_month_cap_cents integer CHECK (calendar_month_cap_cents IS NULL OR calendar_month_cap_cents >= per_tx_cap_cents),
  cap_timezone text NOT NULL DEFAULT 'America/Los_Angeles',
  include_tax_tip_in_cap boolean NOT NULL DEFAULT true,
  group_payment_mode text NOT NULL DEFAULT 'my_share_only'
    CHECK (group_payment_mode IN ('my_share_only', 'front_for_group')),
  require_free_cancellation boolean NOT NULL DEFAULT true,
  allowed_business_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  stripe_customer_id text,
  stripe_payment_method_id text,
  receipt_email text,
  paused_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, identity_context, category)
);

CREATE INDEX IF NOT EXISTS agent_spend_mandate_user_idx
  ON public."AgentSpendMandate" (user_id, identity_context) WHERE revoked_at IS NULL;

ALTER TABLE public."AgentSpendMandate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentSpendMandate" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."AgentSpendMandate" TO service_role;

COMMENT ON TABLE public."AgentSpendMandate" IS
  'Autopilot v2: server-enforced spending mandates separating Initiative from Authority, with per-tx/daily/7d/monthly caps and Personal vs. Work billing walls. Server-only (service_role).';

-- 2c. AgentWatch — Answer #1: Ongoing wish, goal, protected window, or multi-day watch.
CREATE TABLE IF NOT EXISTS public."AgentWatch" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- No FK on Home on purpose (matches AgentRequest.home_id / home_delete_eligibility policy)
  home_id uuid,
  -- Links sub-watches of a Whole Occasion (e.g. birthday dinner + card + flowers)
  parent_watch_id uuid REFERENCES public."AgentWatch"(id) ON DELETE SET NULL,
  -- Explicit dependency rules: e.g. {"depends_on": ["sister_arrival_time"], "affects_card": false}
  dependency_spec jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(dependency_spec) = 'object'),
  identity_context text NOT NULL DEFAULT 'personal' CHECK (identity_context IN ('personal', 'work')),
  kind text NOT NULL CHECK (kind IN (
    'plan_rain', 'home_service', 'household_task', 'occasion',
    'golf_wish', 'trip_home_end', 'quiet_afternoon', 'credit_followup', 'shopping_errand'
  )),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  -- "What counts as success?", protected windows, target counts, qualifying history refs
  goal_definition jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(goal_definition) = 'object'),
  constraints jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(constraints) = 'object'),
  mandate_id uuid REFERENCES public."AgentSpendMandate"(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'expired', 'cancelled')),
  -- Protected silence window (e.g. "Keep it open until 4:30 PM")
  quiet_until timestamptz,
  next_check_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_watch_user_status_idx
  ON public."AgentWatch" (user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS agent_watch_next_check_idx
  ON public."AgentWatch" (next_check_at) WHERE status = 'active' AND next_check_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_watch_parent_idx
  ON public."AgentWatch" (parent_watch_id) WHERE parent_watch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_watch_mandate_idx
  ON public."AgentWatch" (mandate_id) WHERE mandate_id IS NOT NULL;

ALTER TABLE public."AgentWatch" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentWatch" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."AgentWatch" TO service_role;

COMMENT ON TABLE public."AgentWatch" IS
  'Autopilot v2: long-lived wishes, outcome goals, quiet windows, and multi-day watches independent of individual booking attempts. Server-only (service_role).';

-- 2d. AgentAttempt — Answers #2, #4, #5, #7: Individual occurrence/order, hold,
--     3-way payment verification (user_reported != merchant_ack != processor_verified),
--     and confirmed real-world outcome.
CREATE TABLE IF NOT EXISTS public."AgentAttempt" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  watch_id uuid NOT NULL REFERENCES public."AgentWatch"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  attempt_seq integer NOT NULL CHECK (attempt_seq >= 1),
  -- Unique per action/order (never conflated with recurring watch/rule id)
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 8 AND 120),
  identity_context text NOT NULL DEFAULT 'personal' CHECK (identity_context IN ('personal', 'work')),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 240),
  occurrence_start_at timestamptz,
  occurrence_end_at timestamptz,
  local_timezone text NOT NULL DEFAULT 'America/Los_Angeles',
  terms_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(terms_snapshot) = 'object'),
  -- SHA-256 over exact terms shown (same pattern as dispatch/quoteLink.js)
  terms_digest text,
  -- Explicit human-readable default if untouched ("Offer expires at noon; $0 charged")
  silence_default text NOT NULL CHECK (char_length(silence_default) BETWEEN 1 AND 240),
  -- Earliest applicable supplier/prep/travel/permission deadline
  decision_deadline_at timestamptz,
  -- Populated ONLY when a pre-authorized reversible veto window is open
  veto_executes_at timestamptz,
  -- Answer #4: Provider commitment & inventory hold model
  provider_kind text NOT NULL DEFAULT 'none'
    CHECK (provider_kind IN ('none', 'pantopus_native', 'dispatch', 'partner_api', 'merchant_inquiry', 'manual_handoff')),
  provider_ref text,
  offer_model text NOT NULL DEFAULT 'no_hold'
    CHECK (offer_model IN ('guaranteed_hold', 'availability_only', 'no_hold')),
  provider_state text NOT NULL DEFAULT 'searching' CHECK (provider_state IN (
    'searching', 'available', 'offered', 'awaiting_recheck',
    'held', 'confirmed', 'rejected', 'expired', 'cancelled', 'unknown'
  )),
  provider_hold_expires_at timestamptz,
  merchant_ack_state text NOT NULL DEFAULT 'not_applicable'
    CHECK (merchant_ack_state IN ('not_applicable', 'awaiting_ack', 'acked', 'timed_out')),
  merchant_ack_deadline_at timestamptz,
  -- Answer #5: 3-Way Financial Verification (user_reported != merchant_ack != processor_verified)
  liability_mode text NOT NULL DEFAULT 'none'
    CHECK (liability_mode IN ('none', 'individual_share', 'single_guarantor')),
  liability_cents integer NOT NULL DEFAULT 0 CHECK (liability_cents >= 0),
  -- Distinguishes pre-existing booking from new Autopilot spend
  existing_obligation boolean NOT NULL DEFAULT false,
  payment_id uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  user_reported_payment text NOT NULL DEFAULT 'none'
    CHECK (user_reported_payment IN ('none', 'staff_made', 'staff_voided')),
  user_reported_payment_at timestamptz,
  processor_payment_state text NOT NULL DEFAULT 'none' CHECK (processor_payment_state IN (
    'none', 'pending_verification', 'authorized', 'released', 'settled', 'refunded', 'expired_window'
  )),
  hold_auto_drop_at timestamptz,
  -- Answer #7: Confirmed attendance / completion (never inferred from messages)
  outcome_state text NOT NULL DEFAULT 'unknown'
    CHECK (outcome_state IN ('unknown', 'confirmed_happened', 'partial', 'did_not_happen', 'user_handled')),
  outcome_source text NOT NULL DEFAULT 'none'
    CHECK (outcome_source IN ('none', 'user_confirmed', 'provider_receipt')),
  outcome_recorded_at timestamptz,
  -- True if user approved once while Autopilot was paused ("One time only; Autopilot stays paused")
  approved_while_paused boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (watch_id, attempt_seq)
);

CREATE INDEX IF NOT EXISTS agent_attempt_watch_idx
  ON public."AgentAttempt" (watch_id, attempt_seq DESC);
CREATE INDEX IF NOT EXISTS agent_attempt_user_deadline_idx
  ON public."AgentAttempt" (user_id, decision_deadline_at)
  WHERE provider_state IN ('offered', 'awaiting_recheck', 'held', 'unknown');
CREATE INDEX IF NOT EXISTS agent_attempt_veto_due_idx
  ON public."AgentAttempt" (veto_executes_at)
  WHERE veto_executes_at IS NOT NULL AND provider_state IN ('offered', 'held');
CREATE INDEX IF NOT EXISTS agent_attempt_ack_timeout_idx
  ON public."AgentAttempt" (merchant_ack_deadline_at)
  WHERE merchant_ack_state = 'awaiting_ack';
CREATE INDEX IF NOT EXISTS agent_attempt_hold_drop_idx
  ON public."AgentAttempt" (hold_auto_drop_at)
  WHERE processor_payment_state = 'pending_verification' AND hold_auto_drop_at IS NOT NULL;

ALTER TABLE public."AgentAttempt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentAttempt" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."AgentAttempt" TO service_role;

COMMENT ON TABLE public."AgentAttempt" IS
  'Autopilot v2: individual attempt/order/occurrence under an AgentWatch with explicit offer_model, silence_default, 3-way payment verification, and non-inferred outcome tracking. Server-only (service_role).';

-- 2e. DeliveryOutcome — Answer #6: Per-recipient delivery receipts (Retry 1 / Contact directly).
CREATE TABLE IF NOT EXISTS public."DeliveryOutcome" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public."AgentAttempt"(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  recipient_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- Plain human display label (e.g. "Jordan") so organizer knows who missed the update
  recipient_label text NOT NULL CHECK (char_length(recipient_label) BETWEEN 1 AND 80),
  channel text NOT NULL CHECK (channel IN ('pantopus_chat', 'push', 'sms', 'email')),
  message_hash text NOT NULL,
  delivery_state text NOT NULL DEFAULT 'queued'
    CHECK (delivery_state IN ('queued', 'sent', 'delivered', 'failed')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  -- Tracked strictly separately from Pantopus delivery_state
  user_reached_directly boolean NOT NULL DEFAULT false,
  user_reached_directly_at timestamptz,
  last_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS delivery_outcome_attempt_idx
  ON public."DeliveryOutcome" (attempt_id, delivery_state);

ALTER TABLE public."DeliveryOutcome" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."DeliveryOutcome" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."DeliveryOutcome" TO service_role;

COMMENT ON TABLE public."DeliveryOutcome" IS
  'Autopilot v2: per-recipient delivery receipts enabling targeted single-recipient retries and separate tracking of direct organizer outreach. Server-only (service_role).';

-- 2f. MerchantInquiry — Zero-Pitch 3-Button Merchant Reply Page (/m/reply/:token).
CREATE TABLE IF NOT EXISTS public."MerchantInquiry" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public."AgentAttempt"(id) ON DELETE CASCADE,
  requester_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- Nullable when querying an unclaimed Business Catalog v2 listing
  business_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  catalog_place_id text NOT NULL,
  -- HMAC-SHA256 of opaque URL token; raw token never persisted
  token_hash text NOT NULL UNIQUE,
  party_size integer NOT NULL CHECK (party_size BETWEEN 1 AND 50),
  requested_start_at timestamptz NOT NULL,
  requested_end_at timestamptz NOT NULL,
  offer_model text NOT NULL DEFAULT 'guaranteed_hold'
    CHECK (offer_model IN ('guaranteed_hold', 'availability_only')),
  status text NOT NULL DEFAULT 'sent' CHECK (status IN (
    'sent', 'offered', 'awaiting_recheck', 'confirmed',
    'declined', 'expired', 'closed_by_customer'
  )),
  merchant_offer jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(merchant_offer) = 'object'),
  terms_digest text,
  inquiry_expires_at timestamptz NOT NULL,
  offer_expires_at timestamptz,
  -- Merchant can quiet future Pantopus inquiries without creating an account
  merchant_quiet_until timestamptz,
  post_confirm_claim_prompted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Sequential exclusive inquiry guard: max 1 open inquiry per requester + venue + slot
CREATE UNIQUE INDEX IF NOT EXISTS merchant_inquiry_one_open_idx
  ON public."MerchantInquiry" (requester_user_id, catalog_place_id, requested_start_at)
  WHERE status IN ('sent', 'offered', 'awaiting_recheck');
CREATE INDEX IF NOT EXISTS merchant_inquiry_attempt_idx
  ON public."MerchantInquiry" (attempt_id);

ALTER TABLE public."MerchantInquiry" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."MerchantInquiry" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."MerchantInquiry" TO service_role;

COMMENT ON TABLE public."MerchantInquiry" IS
  'Autopilot v2: zero-pitch merchant inquiry tokens (/m/reply/:token) with Guaranteed Hold or Availability-Only models, single active clock, and post-confirmation claim invite tracking. Server-only (service_role).';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. ADDITIVE FOREIGN-KEY LINKS ON EXISTING AGENT TABLES
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE public."AgentRequest"
  ADD COLUMN IF NOT EXISTS watch_id uuid REFERENCES public."AgentWatch"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS attempt_id uuid REFERENCES public."AgentAttempt"(id) ON DELETE SET NULL;

ALTER TABLE public."AgentRule"
  ADD COLUMN IF NOT EXISTS mandate_id uuid REFERENCES public."AgentSpendMandate"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS requires_review_before_resume boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS paused_missing_keys text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS practice_summary jsonb;

-- Widen AgentRule.paused_reason additively (preserves all 4 prior values)
ALTER TABLE public."AgentRule"
  DROP CONSTRAINT IF EXISTS "AgentRule_paused_reason_check";
ALTER TABLE public."AgentRule"
  ADD CONSTRAINT "AgentRule_paused_reason_check"
  CHECK (paused_reason IS NULL OR paused_reason IN (
    'nobody_came', 'cannot_post', 'ended', 'member_left',
    'missing_key', 'user_paused', 'mandate_paused'
  ));

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. ATOMIC SPEND-CAP RPC (SERVICE-ROLE ONLY) & FEATURE FLAGS
-- ═══════════════════════════════════════════════════════════════════════════

-- 4a. Atomic Mandate Cap Check & Reservation
CREATE OR REPLACE FUNCTION public.reserve_mandate_spend(
  p_mandate_id uuid,
  p_attempt_id uuid,
  p_amount_cents integer,
  p_business_id uuid,
  p_is_free_cancel boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_m public."AgentSpendMandate"%ROWTYPE;
  v_wallet_on boolean;
  v_user_paused timestamptz;
  v_day_sum bigint;
  v_week_sum bigint;
  v_month_sum bigint;
  v_now_local timestamp;
BEGIN
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_AMOUNT');
  END IF;

  -- Lock mandate row first to prevent concurrent cap-check races
  SELECT * INTO v_m
  FROM public."AgentSpendMandate"
  WHERE id = p_mandate_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_NOT_FOUND');
  END IF;
  IF v_m.revoked_at IS NOT NULL OR v_m.paused_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_PAUSED');
  END IF;

  SELECT autopilot_paused_at INTO v_user_paused
  FROM public."UserNotificationPreferences"
  WHERE user_id = v_m.user_id;
  IF v_user_paused IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'AUTOPILOT_PAUSED');
  END IF;

  SELECT enabled INTO v_wallet_on
  FROM public."AgentPermissionKey"
  WHERE user_id = v_m.user_id AND key_type = 'wallet';
  IF NOT COALESCE(v_wallet_on, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MISSING_WALLET_KEY');
  END IF;

  IF v_m.require_free_cancellation AND NOT COALESCE(p_is_free_cancel, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NON_CANCELLABLE_BLOCKED');
  END IF;

  IF cardinality(v_m.allowed_business_ids) > 0
     AND (p_business_id IS NULL OR NOT (p_business_id = ANY(v_m.allowed_business_ids))) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MERCHANT_NOT_ALLOWLISTED');
  END IF;

  IF p_amount_cents > v_m.per_tx_cap_cents THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_PER_TX_CAP', 'cap_cents', v_m.per_tx_cap_cents);
  END IF;

  v_now_local := now() AT TIME ZONE v_m.cap_timezone;

  -- Sum active/settled Autopilot liability across daily, rolling 7-day, and calendar-month windows
  SELECT
    COALESCE(SUM(CASE WHEN (a.created_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('day', v_now_local) THEN a.liability_cents ELSE 0 END), 0::bigint),
    COALESCE(SUM(CASE WHEN a.created_at >= now() - interval '7 days' THEN a.liability_cents ELSE 0 END), 0::bigint),
    COALESCE(SUM(CASE WHEN (a.created_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('month', v_now_local) THEN a.liability_cents ELSE 0 END), 0::bigint)
  INTO v_day_sum, v_week_sum, v_month_sum
  FROM public."AgentAttempt" a
  JOIN public."AgentWatch" w ON w.id = a.watch_id
  WHERE w.mandate_id = p_mandate_id
    AND (p_attempt_id IS NULL OR a.id <> p_attempt_id)
    AND a.existing_obligation = false
    AND a.processor_payment_state IN ('pending_verification', 'authorized', 'settled');

  IF v_m.daily_cap_cents IS NOT NULL AND (v_day_sum + p_amount_cents::bigint) > v_m.daily_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_DAILY_CAP');
  END IF;
  IF v_m.rolling_7d_cap_cents IS NOT NULL AND (v_week_sum + p_amount_cents::bigint) > v_m.rolling_7d_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_WEEKLY_CAP');
  END IF;
  IF v_m.calendar_month_cap_cents IS NOT NULL AND (v_month_sum + p_amount_cents::bigint) > v_m.calendar_month_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_MONTHLY_CAP');
  END IF;

  RETURN jsonb_build_object('ok', true, 'reserved_cents', p_amount_cents);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, boolean) TO service_role;

-- 4b. Feature Flags (Off by default until the founder enables per wave)
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('autopilot_week_plan', false, false, ARRAY[]::uuid[],
    'Your Week, Handled, On it watches on Today, and the Quietness Arbitrator.'),
  ('autopilot_keys', false, false, ARRAY[]::uuid[],
    'Seven granular Opt-In Life Keys, personal forwarding inbox, and 5-pillar personal knowledge.'),
  ('autopilot_merchant_inquiry', false, false, ARRAY[]::uuid[],
    'Zero-pitch 3-button merchant reply link (/m/reply/:token) with Guaranteed Hold and Availability-Only models.'),
  ('autopilot_spend_mandate', false, false, ARRAY[]::uuid[],
    'Server-enforced spending mandates, honest Practice Mode, and dynamic cancellation Veto Windows.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
```

---

## 3. Unified Quietness Arbitrator Contract (`backend/services/ai/nudges/engine.js`)

All proactive pushes—weekly review, status alerts, unanswered-request fallbacks, and merchant offers—pass through one server function (`arbitratePush({ userId, kind, priority, attemptId, deadlineAt })`):

| Rule | Exact Server Behavior |
|---|---|
| **Global Daily Ceiling** | Hard cap of **`2 proactive pushes / local day`** when `morning_brief_push_mode = 'pull'` (default). If user opts into `'push'` for Morning Brief, the brief consumes 1 slot (preserving a clean ceiling and surfacing the tradeoff in Settings). |
| **Sticky Sent Ledger** | Every actually delivered push writes an immutable `AgentStep (type='notify', status='sent')`. Acting on or dismissing an item later (such as handling bins after the 6:00 PM reminder) **never** erases that sent push from interruption metrics. |
| **Decision Bundling** | Non-urgent decisions queued within a 20-minute window collapse into **1 bundled push** preserving each item's exact deadline. |
| **Zero-Push In-App Lapses** | Untouched offers expiring (e.g., Apex Thursday noon) write status updates directly to `AgentAttempt` → appear calmly on `Today` with **`0 pushes`**. |
| **Protected Window & Quiet Hours** | While `now() < watch.quiet_until` (e.g., *"Keep it open until 4:30 PM"*) or inside a user's protected window (Sundays 12–5 PM), discovery/paid suggestions are hard-suppressed (`0 pushes`, `0 replacement cards`). Deadlines falling inside OS quiet hours are pre-surfaced beforehand or follow the disclosed `silence_default`. |

---

## 4. Frozen Phase 1–2 REST API Wire Contract

All personal endpoints live under `/api/ai/*` (behind existing `verifyToken`, rate limiters, and `FeatureFlag` gates); public merchant endpoints live under `/api/public/merchant-inquiries/*`. **Deployed store apps (2.2 / 2.3) are 100% unaffected.**

### 4.1 Backward-Compatible `Today` Extension
- **`GET /api/ai/needs-you?include=on_it,handled`**
  - **Older apps (no `include`):** Exact current response `{ items, counts, total, partial }` (unchanged).
  - **Newer apps (`include=on_it,handled`):**
    - Deduplicates any item already folded into an open `week_plan` request (resolving either view updates both).
    - Adds `on_it: WatchSummary[]` (each row carries: `watch_id`, `attempt_id`, `title`, `next_actor` (`'you'|'merchant'|'pantopus'|'household'`), `next_check_at`, `decision_deadline_at`, `silence_default`, `provider_state`, `offer_model`, `liability_summary`, `failed_deliveries: [{ id, recipient_label }]`).
    - Adds `handled: ReceiptSummary[]` (collapsed routine receipts + lapsed-without-push notices like Thursday's Apex expiry).

### 4.2 `Your Week, Handled` (Homeowners & Non-Homeowners)
- **`GET /api/ai/week-plan`** — Returns active weekly review (`AgentRequest` `origin='week_plan'`):
  - `days: [{ date, high_f, low_f, condition, precip_prob, has_items }]` (**8 days**; day 8 has `weather: null` rendered as `—` if unavailable).
  - `handled_automatically: []` (collapsed summary).
  - `reversible_batch: []` (**strict invariant:** ONLY unassigned, zero-external-notification items; assignments notifying another person NEVER appear here).
  - `ready_to_act: []` (1-tap verified items: Crew Day / Dispatch quotes, errands, outings — each carries `terms_digest` and explicit `nothing_booked_yet: true`).
  - `yours_to_review: []` (items others see: guest updates, named join requests, Sam's minimal-disclosure bins ask, pre-picked Card Spark).
  - `sources_used: string[]` (dynamically computed from actual inputs used for the truthful footer).
- **`POST /api/ai/week-plan/:requestId/approve`** — Body `{ item_ids: uuid[], client_request_id: uuid }`.
  - Runs strictly against stored `AgentStep` payloads as the authenticated user.
  - Records `expected_updated_at` per created/updated task in `AgentStep.result`.
  - Closes unticked batch rows so `Today` clears cleanly; returns per-item labels (`"Added to your list"` / `"Moved to Sunday"`, **never** `"Done"`).
- **`POST /api/ai/week-plan/:requestId/undo`** — Per-item version-safe Undo:
  - Executes conditional revert `WHERE updated_at = expected_updated_at AND status = 'open'`.
  - Returns `{ results: [{ item_id, outcome: 'reverted' | 'preserved_completed' | 'preserved_modified', label }] }` (e.g., *"Removed your prep reminder. Kept 'Downspout check' — Sam already finished it."*).
- **`PATCH /api/ai/week-plan/:requestId/items/:itemId`** — Edit day/time/assignee, `leave_out_this_week`, or `mute_kind` (specific kind mute leaves `Your Week` intact).

### 4.3 Watches, Attempts, Delivery Recovery & 3-Way Evidence
- **`GET /api/ai/watches/:watchId`** — Returns the exact **7 Independent Truth Answers** (`wish`, `current_attempt`, `permissions`, `provider_commitment`, `liability`, `deliveries`, `outcome`) plus plain-English `audit_log` (`"What happened?"`).
- **`POST /api/ai/attempts/:attemptId/confirm`** — Body `{ terms_digest, client_request_id, one_time_while_paused?: boolean, duplicate_risk_acknowledged?: boolean }`.
  - Refreshes live terms/stock/expiry first → returns **`409 OFFER_EXPIRED`** or **`409 TERMS_CHANGED`** (with fresh `terms_digest`) if anything shifted.
  - If `offer_model === 'availability_only'`, moves to `provider_state = 'awaiting_recheck'` (does NOT message guests or claim confirmed until merchant locks).
  - If an earlier attempt on the same watch is `unknown` / `pending_verification`, returns **`409 UNRESOLVED_ATTEMPT_EXISTS`** unless `duplicate_risk_acknowledged: true`.
  - If Autopilot is paused, requires `one_time_while_paused: true` and keeps Autopilot paused.
- **`POST /api/ai/attempts/:attemptId/user-report`** — Body `{ kind: 'user_handled' | 'attendance' | 'payment_staff_report', value }`.
  - **`payment_staff_report` (`staff_made | staff_voided`) NEVER mutates `processor_payment_state`.** Only Stripe/processor webhooks or reconciliation jobs can move `processor_payment_state` to `released` or `settled` (and the 7-day sweep marks uncaptured expired holds as `expired_window`).
- **`POST /api/ai/attempts/:attemptId/deliveries/:deliveryId/retry`** — Retries **only** that failed `DeliveryOutcome` row (`Retry Jordan`); never resends to already-delivered recipients.
- **`POST /api/ai/attempts/:attemptId/deliveries/:deliveryId/reached-directly`** — Marks `user_reached_directly = true` while preserving `delivery_state = 'failed'` truthfully.
- **`POST /api/ai/watches/:watchId/keep-open`** — Sets `quiet_until` (e.g. `4:30 PM`) so the Quietness Arbitrator suppresses all replacement pitches through the window.

### 4.4 Opt-In Keys, Mandates, Pause & Real Resume Review
- **`GET /api/ai/keys`**, **`PUT /api/ai/keys/:keyType`** — Grant or revoke any of the 7 Keys individually.
  - Revoking `location` or `wallet` immediately sets `enabled = false`, `paused_reason = 'missing_key'`, `requires_review_before_resume = true`, and populates `paused_missing_keys` on every dependent `AgentRule` atomically.
- **`POST /api/ai/autopilot/pause-all`** — Atomically sets `UserNotificationPreferences.autopilot_paused_at = now()`, aborts all open `veto_executes_at` timers, and leaves already-confirmed bookings untouched with their real cancellation links visible.
- **`POST /api/ai/rules/:ruleId/resume`** — Body `{ reviewed_terms_digest }`. Refuses (`409 REVIEW_REQUIRED`) if `requires_review_before_resume = true` and no fresh `reviewed_terms_digest` from the read-only Resume Review sheet is supplied.

### 4.5 Public Zero-Pitch Merchant Reply API (`/api/public/merchant-inquiries/:token`)
- **`GET /api/public/merchant-inquiries/:token`** — Validates HMAC-SHA256 `token_hash`; returns `{ business_name, party_size, requested_window, offer_model, status, active_deadline_at }` (single active clock; zero guest names, zero home address, zero account pitch).
- **`POST /api/public/merchant-inquiries/:token/offer`** — Body `{ offered_start_at, offered_end_at, offer_expires_at, fee_cents, note }`. Refuses `409 ALREADY_CLOSED` if expired, confirmed, or closed by customer.
- **`POST /api/public/merchant-inquiries/:token/confirm-availability`** — Used only for `availability_only` re-check to lock the booking before Maya's guests are messaged.
- **`POST /api/public/merchant-inquiries/:token/decline`** — Sets `status = 'declined'`, notifies Maya cleanly (`"Kafiex answered that it can't take your group"`), leaves original walk intact.
- **`POST /api/public/merchant-inquiries/:token/quiet`** — Sets `merchant_quiet_until` without requiring an account.

---

## 5. Exact Implementation PR Sequence

| PR | Scope | Exact Verification Gate |
|---|---|---|
| **PR-1** *(this PR)* | Product & Quietness Spec, Unit Economics, Participant-Ready Prototype (`docs/product/autopilot-v2/`) + Migration [`20261224000000_autopilot_v2_foundation.sql`](../../../supabase/migrations/20261224000000_autopilot_v2_foundation.sql) (6 server-only tables, `reserve_mandate_spend` RPC, 4 off flags) | `check-migrations.cjs`, fresh-DB replay, `plpgsql_check` function lint, SQL contracts, and PostgREST baseline check pass in CI; zero runtime behavior changes. |
| **PR-2** | 8-day weather ([`weatherkit.js`](../../../backend/services/context/providers/weatherkit.js), [`openMeteo.js`](../../../backend/services/context/providers/openMeteo.js)) + `ANTHROPIC_DRAFT_MODEL=claude-haiku-5-5` + backend `permissionKeys.js`, `watches.js`, `attempts.js`, `deliveries.js`, Quietness Arbitrator in [`engine.js`](../../../backend/services/ai/nudges/engine.js), and `include=on_it,handled` in [`needsYou.js`](../../../backend/services/ai/needsYou.js) | Verify 8-day Sunday forecast (or `—`), byte-identical 2.2/2.3 responses without `include`, sticky sent-push count, `keep-open` silence lock, `Pause all` atomic halt, and `409 REVIEW_REQUIRED` on rule resume. |
| **PR-3** | Backend `nudges/weekPlan.js` + `GET/POST/PATCH /api/ai/week-plan` (homeowner + non-homeowner, reversible-only batch, version-safe Undo, Dispatch/Crew Day chips, Card Spark) + per-wave `/privacy` copy update | Two-person home + no-home account: Sam's completed downspout survives Maya's Undo; zero notifications inside reversible batch; prompt injection neutralized. |
| **PR-4** | Zero-pitch Merchant Inquiry backend + public web page `/m/reply/[token]` (Guaranteed Hold + Availability-Only re-check + expired/closed locks + post-confirm claim invite) | End-to-end Maya ↔ Kafiex flow (offer, alternate time, decline, expiry, `I handled this`, `Retry Jordan`, `Contact Jordan`) with zero guest names leaked. |
| **PR-5** | iOS native surfaces ([`TodayNeedsYou.swift`](../../../frontend/apps/ios/Pantopus/Features/Place/Detail/TodayNeedsYou.swift) + `YourWeek`, `OnIt`, `WatchDetail`, `KeysSettings`, coarse EventKit sync) | Full verification in iOS Simulator across all 4 Green-Light Scenes (including silent/untouched runs & relaunch persistence). |
| **PR-6** | Android native surfaces ([`NeedsYouCard.kt`](../../../frontend/apps/android/app/src/main/java/app/pantopus/android/ui/screens/place/today/NeedsYouCard.kt) + `YourWeek`, `OnIt`, `WatchDetail`, `KeysSettings`, coarse CalendarContract sync) | Full parity verification in Android Emulator across all 4 Green-Light Scenes. |
| **PR-7** | Web surfaces (`/app/week`, `On it`, Keys settings) + Forwarding Inbox (`u-<token>@in.pantopus.com` zero-tool extraction sandbox) + `"Give to Pantopus"` ([`PantopusShare`](../../../frontend/apps/ios/PantopusShare)) | Verify forwarded warranty/flight extraction ignores injected instructions, purges raw MIME, and isolates Work vs. Personal billing. |
| **PR-8** | Bounded Spending Mandates + Dynamic Cancellation Veto Worker (`spendMandate.js` + `reserve_mandate_spend` RPC + 7-day hold expiry sweep + `<$25` Wallet floor) | Verify atomic cap enforcement, 3-way payment verification (`user_reported` never clears `pending_verification`), double re-check at veto expiry, and zero duplicate charges. |
