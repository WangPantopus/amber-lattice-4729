-- Backwards compatible: yes. Adds additive columns and wider check lists on
-- existing AI/notification tables, 6 new server-only Autopilot foundation
-- tables (RLS enabled, no client policies, service_role only), 2 service-only
-- spending RPCs (reserve_mandate_spend, release_mandate_spend), 1 guard trigger
-- on MerchantInquiry, and 4 off-by-default FeatureFlag rows. The founder chose on
-- 2026-12-23 to keep the full six-table scope; merging the PR is the approval.
--
-- Deployed iPhone/Android/Web clients never query these tables and ignore the
-- new nullable/defaulted columns; every previously valid enum/check value
-- remains valid. See docs/product/autopilot-v2/02-technical-contract.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. ADDITIVE EXTENSIONS TO EXISTING TABLES
-- ═══════════════════════════════════════════════════════════════════════════

-- 1a. UserNotificationPreferences: weekly review schedule and its email, how the
--     morning brief arrives, optional time-value preference, priority weights, and
--     global pause clock. The brief keeps arriving as it does today ('push'; founder,
--     October 17: briefings start on); 'pull' is a choice the person makes.
ALTER TABLE public."UserNotificationPreferences"
  ADD COLUMN IF NOT EXISTS week_plan_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS week_plan_day smallint NOT NULL DEFAULT 7
    CHECK (week_plan_day BETWEEN 1 AND 7),
  ADD COLUMN IF NOT EXISTS week_plan_time text NOT NULL DEFAULT '17:00'
    CHECK (week_plan_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  ADD COLUMN IF NOT EXISTS week_plan_kinds jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(week_plan_kinds) = 'object'),
  ADD COLUMN IF NOT EXISTS week_plan_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS morning_brief_push_mode text NOT NULL DEFAULT 'push'
    CHECK (morning_brief_push_mode IN ('pull', 'push')),
  ADD COLUMN IF NOT EXISTS time_value_cents_per_hour integer
    CHECK (time_value_cents_per_hour IS NULL OR time_value_cents_per_hour BETWEEN 0 AND 50000),
  ADD COLUMN IF NOT EXISTS priority_weights jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(priority_weights) = 'object'),
  ADD COLUMN IF NOT EXISTS autopilot_paused_at timestamptz;

-- 1b. AgentMemoryItem: 5-pillar personal knowledge, and who first said it: the person
--     ('confirmed') or Pantopus ('suggested'). Either is saved only after the person taps
--     Remember, as the privacy page says; a guess nobody confirmed is never stored. A
--     suggested fact can't be a sensitive one, and no fact conveys spending or sharing
--     authority.
ALTER TABLE public."AgentMemoryItem"
  ADD COLUMN IF NOT EXISTS pillar text NOT NULL DEFAULT 'other'
    CHECK (pillar IN ('like', 'live', 'people', 'have', 'want', 'other')),
  ADD COLUMN IF NOT EXISTS provenance text NOT NULL DEFAULT 'confirmed'
    CHECK (provenance IN ('confirmed', 'suggested'));

ALTER TABLE public."AgentMemoryItem"
  DROP CONSTRAINT IF EXISTS agent_memory_suggested_not_sensitive;
ALTER TABLE public."AgentMemoryItem"
  ADD CONSTRAINT agent_memory_suggested_not_sensitive
  CHECK (provenance <> 'suggested' OR sensitive = false);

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
  -- The businesses this may pay. Empty means none: nothing is ever paid by default.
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
  -- Money set aside under a mandate, written only by reserve_mandate_spend and
  -- release_mandate_spend. It counts against the caps from the moment it is set aside
  -- until it is released, whatever the watch points at later. A mandate that has
  -- attempts can't be deleted (it is revoked instead), so its caps can't be reset.
  mandate_id uuid REFERENCES public."AgentSpendMandate"(id),
  reservation_state text NOT NULL DEFAULT 'none'
    CHECK (reservation_state IN ('none', 'reserved', 'released')),
  reserved_cents integer NOT NULL DEFAULT 0 CHECK (reserved_cents >= 0),
  reserved_at timestamptz,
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
  UNIQUE (watch_id, attempt_seq),
  CONSTRAINT agent_attempt_reservation CHECK (
    reservation_state = 'none'
    OR (mandate_id IS NOT NULL AND reserved_at IS NOT NULL AND reserved_cents > 0)
  )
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
CREATE INDEX IF NOT EXISTS agent_attempt_mandate_idx
  ON public."AgentAttempt" (mandate_id, reserved_at DESC) WHERE mandate_id IS NOT NULL;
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
  -- 'shared_link': the sender passed it on themselves (their own text or message), so
  -- Pantopus wrote to nobody who hadn't agreed to hear from it.
  channel text NOT NULL CHECK (channel IN ('pantopus_chat', 'push', 'sms', 'email', 'shared_link')),
  message_hash text NOT NULL,
  delivery_state text NOT NULL DEFAULT 'queued'
    CHECK (delivery_state IN ('queued', 'sent', 'delivered', 'failed')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  -- Tracked strictly separately from Pantopus delivery_state
  user_reached_directly boolean NOT NULL DEFAULT false,
  user_reached_directly_at timestamptz,
  -- "Who's got it?": one yes or no, given from the message with no account. Only the
  -- token's HMAC is kept. No answer is never a yes.
  reply_token_hash text UNIQUE,
  reply_expires_at timestamptz,
  reply_state text NOT NULL DEFAULT 'not_asked'
    CHECK (reply_state IN ('not_asked', 'waiting', 'yes', 'no', 'withdrawn')),
  replied_at timestamptz,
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
  -- Both are required when a request is made (merchant_inquiry_guard). They empty when the
  -- customer deletes their account: the business's wish for quiet outlives the customer.
  attempt_id uuid REFERENCES public."AgentAttempt"(id) ON DELETE SET NULL,
  requester_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- Nullable when querying an unclaimed Business Catalog v2 listing
  business_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  catalog_place_id text NOT NULL,
  -- How the business was reached. Pantopus sends a text or an email only to a business that
  -- agreed first, and keeps when and how (Twilio asks for proof of consent). 'by_hand': a
  -- person called or walked in and gave them the link.
  contact_channel text NOT NULL CHECK (contact_channel IN ('in_app', 'by_hand', 'sms', 'email')),
  contact_consent_basis text
    CHECK (contact_consent_basis IS NULL OR contact_consent_basis IN ('claimed_business', 'opted_in', 'wrote_to_us_first')),
  contact_consent_at timestamptz,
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
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT merchant_inquiry_contact_consent CHECK (
    contact_channel NOT IN ('sms', 'email')
    OR (contact_consent_basis IS NOT NULL AND contact_consent_at IS NOT NULL)
  )
);

-- One open request per customer, venue and time. What protects the business, whoever asks,
-- is merchant_inquiry_guard below.
CREATE UNIQUE INDEX IF NOT EXISTS merchant_inquiry_one_open_idx
  ON public."MerchantInquiry" (requester_user_id, catalog_place_id, requested_start_at)
  WHERE status IN ('sent', 'offered', 'awaiting_recheck');
CREATE INDEX IF NOT EXISTS merchant_inquiry_attempt_idx
  ON public."MerchantInquiry" (attempt_id);
CREATE INDEX IF NOT EXISTS merchant_inquiry_place_idx
  ON public."MerchantInquiry" (catalog_place_id, created_at DESC);

-- The business's side of the limits, across every customer: nobody asks a business that asked
-- for quiet, and a business with no account has at most one open request at a time. The lock
-- makes two customers asking at once take turns.
CREATE OR REPLACE FUNCTION public.merchant_inquiry_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.attempt_id IS NULL OR NEW.requester_user_id IS NULL THEN
    RAISE EXCEPTION 'MERCHANT_INQUIRY_INCOMPLETE' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('merchant_inquiry:' || NEW.catalog_place_id, 0));
  IF EXISTS (
    SELECT 1 FROM public."MerchantInquiry" m
    WHERE m.catalog_place_id = NEW.catalog_place_id AND m.merchant_quiet_until > now()
  ) THEN
    RAISE EXCEPTION 'MERCHANT_QUIET' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.business_user_id IS NULL AND EXISTS (
    SELECT 1 FROM public."MerchantInquiry" m
    WHERE m.catalog_place_id = NEW.catalog_place_id
      AND m.status IN ('sent', 'offered', 'awaiting_recheck')
      AND COALESCE(m.offer_expires_at, m.inquiry_expires_at) > now()
  ) THEN
    RAISE EXCEPTION 'MERCHANT_BUSY' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.merchant_inquiry_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS merchant_inquiry_guard ON public."MerchantInquiry";
CREATE TRIGGER merchant_inquiry_guard
  BEFORE INSERT ON public."MerchantInquiry"
  FOR EACH ROW EXECUTE FUNCTION public.merchant_inquiry_guard();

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
-- 4. ATOMIC SPEND-CAP RPCS (SERVICE-ROLE ONLY) & FEATURE FLAGS
-- ═══════════════════════════════════════════════════════════════════════════

-- 4a. Set money aside under a mandate, or say why not. The check and the record are one
--     step: the mandate row is locked, what is already set aside is added up, and this
--     attempt's amount is written before the lock is let go, so two at once can't both fit
--     under a cap with room for one. Only spending the person allowed ahead of time comes
--     here; a purchase they tap for themselves needs no mandate. Asking again for the same
--     attempt and amount answers the same and sets nothing more aside.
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
  v_a public."AgentAttempt"%ROWTYPE;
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
  -- 'off' and 'watch' never act, and 'ask_always' means the person taps each time.
  IF v_m.initiative_mode <> 'prepare' OR v_m.authority_mode = 'ask_always' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NEEDS_APPROVAL');
  END IF;
  IF v_m.daily_cap_cents IS NULL AND v_m.rolling_7d_cap_cents IS NULL AND v_m.calendar_month_cap_cents IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_PERIOD_CAP');
  END IF;

  SELECT * INTO v_a
  FROM public."AgentAttempt"
  WHERE id = p_attempt_id
  FOR UPDATE;
  IF NOT FOUND OR v_a.user_id <> v_m.user_id OR v_a.identity_context <> v_m.identity_context
     OR v_a.existing_obligation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ATTEMPT_NOT_ELIGIBLE');
  END IF;
  IF v_a.reservation_state = 'reserved' THEN
    IF v_a.mandate_id = p_mandate_id AND v_a.reserved_cents = p_amount_cents THEN
      RETURN jsonb_build_object('ok', true, 'reserved_cents', p_amount_cents, 'replayed', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_RESERVED');
  ELSIF v_a.reservation_state = 'released' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ATTEMPT_CLOSED');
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

  IF (v_m.require_free_cancellation OR v_m.authority_mode = 'veto_reversible')
     AND NOT COALESCE(p_is_free_cancel, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NON_CANCELLABLE_BLOCKED');
  END IF;

  -- An empty list allows nobody.
  IF p_business_id IS NULL OR NOT (p_business_id = ANY(v_m.allowed_business_ids)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MERCHANT_NOT_ALLOWLISTED');
  END IF;

  IF p_amount_cents > v_m.per_tx_cap_cents THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_PER_TX_CAP', 'cap_cents', v_m.per_tx_cap_cents);
  END IF;

  v_now_local := now() AT TIME ZONE v_m.cap_timezone;

  -- What this mandate has set aside and not released, in each window.
  SELECT
    COALESCE(SUM(a.reserved_cents) FILTER (WHERE (a.reserved_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('day', v_now_local)), 0::bigint),
    COALESCE(SUM(a.reserved_cents) FILTER (WHERE a.reserved_at >= now() - interval '7 days'), 0::bigint),
    COALESCE(SUM(a.reserved_cents) FILTER (WHERE (a.reserved_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('month', v_now_local)), 0::bigint)
  INTO v_day_sum, v_week_sum, v_month_sum
  FROM public."AgentAttempt" a
  WHERE a.mandate_id = p_mandate_id
    AND a.reservation_state = 'reserved';

  IF v_m.daily_cap_cents IS NOT NULL AND (v_day_sum + p_amount_cents::bigint) > v_m.daily_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_DAILY_CAP');
  END IF;
  IF v_m.rolling_7d_cap_cents IS NOT NULL AND (v_week_sum + p_amount_cents::bigint) > v_m.rolling_7d_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_WEEKLY_CAP');
  END IF;
  IF v_m.calendar_month_cap_cents IS NOT NULL AND (v_month_sum + p_amount_cents::bigint) > v_m.calendar_month_cap_cents::bigint THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_MONTHLY_CAP');
  END IF;

  UPDATE public."AgentAttempt"
  SET mandate_id = p_mandate_id, reservation_state = 'reserved', reserved_cents = p_amount_cents,
      reserved_at = now(), updated_at = now()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object('ok', true, 'reserved_cents', p_amount_cents, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, boolean) TO service_role;

-- 4b. Give the money back to the caps once nothing can still be charged: the order never
--     went out, or the payment company says it was released, refunded or lapsed. While a
--     payment is open or settled it stays counted, whatever anyone reports.
CREATE OR REPLACE FUNCTION public.release_mandate_spend(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mandate_id uuid;
  v_a public."AgentAttempt"%ROWTYPE;
BEGIN
  SELECT mandate_id INTO v_mandate_id FROM public."AgentAttempt" WHERE id = p_attempt_id;
  IF v_mandate_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_RESERVED');
  END IF;
  -- The same order of locks as reserving: the mandate, then the attempt.
  PERFORM 1 FROM public."AgentSpendMandate" WHERE id = v_mandate_id FOR UPDATE;
  SELECT * INTO v_a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
  IF v_a.reservation_state = 'released' THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true);
  END IF;
  IF v_a.reservation_state <> 'reserved' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_RESERVED');
  END IF;
  IF v_a.processor_payment_state IN ('pending_verification', 'authorized', 'settled') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STILL_COUNTS');
  END IF;
  UPDATE public."AgentAttempt" SET reservation_state = 'released', updated_at = now() WHERE id = p_attempt_id;
  RETURN jsonb_build_object('ok', true, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.release_mandate_spend(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_mandate_spend(uuid) TO service_role;

-- 4c. Feature Flags (Off by default until the founder enables per wave)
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
