-- Backwards compatible: yes. Reapplies and hardens the 6 server-only Autopilot
-- foundation tables after 20261224040100_autopilot_v2_foundation_undo.sql
-- (RLS enabled, no client policies, service_role only), adds additive columns
-- and wider check lists on existing AI/notification tables, 3 service-only
-- financial RPCs (reserve_mandate_spend, claim_attempt_dispatch,
-- release_mandate_spend), 3 guard triggers (merchant_inquiry_guard,
-- agent_attempt_prevent_unsettled_delete, agent_attempt_freeze_reserved_terms),
-- and 4 off-by-default FeatureFlag rows.
--
-- Compatibility notes:
--   - All 4 FeatureFlag rows default off.
--   - week_plan_enabled and week_plan_email_enabled default false (explicit opt-in).
--   - morning_brief_push_mode defaults 'push' (preserves existing briefings).
--   - GET /api/hub/preferences (backend/routes/hub.js) spreads UserNotificationPreferences;
--     verify deployed iOS/Android decoding and gate unflagged fields before rollout.
-- See docs/product/autopilot-v2/02-technical-contract.md.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. ADDITIVE EXTENSIONS TO EXISTING TABLES
-- ═══════════════════════════════════════════════════════════════════════════

-- 1a. UserNotificationPreferences: explicit opt-in weekly schedule and email
--     (both default false; a migration default is never consent), morning brief
--     delivery mode (defaults 'push' to preserve existing briefings), optional
--     time-value preference, priority weights, and global pause clock.
ALTER TABLE public."UserNotificationPreferences"
  ADD COLUMN IF NOT EXISTS week_plan_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS week_plan_day smallint NOT NULL DEFAULT 7
    CHECK (week_plan_day BETWEEN 1 AND 7),
  ADD COLUMN IF NOT EXISTS week_plan_time text NOT NULL DEFAULT '17:00'
    CHECK (week_plan_time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  ADD COLUMN IF NOT EXISTS week_plan_kinds jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(week_plan_kinds) = 'object'),
  ADD COLUMN IF NOT EXISTS week_plan_email_enabled boolean NOT NULL DEFAULT false,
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
--     suggested fact can't be sensitive, and no fact conveys spending or sharing authority.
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

-- 2b. AgentSpendMandate — Independent Initiative x Authority + Hard Spending Caps.
CREATE TABLE IF NOT EXISTS public."AgentSpendMandate" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  identity_context text NOT NULL DEFAULT 'personal' CHECK (identity_context IN ('personal', 'work')),
  category text NOT NULL CHECK (category IN (
    'home_service', 'dining', 'golf_rec', 'shopping', 'cards', 'travel', 'coffee', 'household'
  )),
  currency char(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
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
  'Autopilot v2: server-enforced spending mandates separating Initiative from Authority, with currency, per-tx/daily/7d/monthly caps, fail-closed allowlists, and Personal vs. Work billing walls. Server-only (service_role).';

-- 2c. AgentWatch — Answer #1: Ongoing wish, routine, goal, protected window, or multi-day watch.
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
    'golf_wish', 'trip_home_end', 'quiet_afternoon', 'credit_followup',
    'shopping_errand', 'everyday_routine', 'nearby_discovery'
  )),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  -- Scoped place context (home / regular / here / en_route / destination); no raw GPS trails
  place_context jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(place_context) = 'object'),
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
  'Autopilot v2: long-lived wishes, daily routines, outcome goals, place context, quiet windows, and multi-day watches independent of individual booking attempts. Server-only (service_role).';

-- 2d. AgentAttempt — Answers #2, #4, #5, #7: Individual occurrence/order, hold,
--     frozen approved terms, dispatch claim fence, 3-way payment verification
--     (user_reported != merchant_ack != processor_verified), and real-world outcome.
CREATE TABLE IF NOT EXISTS public."AgentAttempt" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  watch_id uuid NOT NULL REFERENCES public."AgentWatch"(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  attempt_seq integer NOT NULL CHECK (attempt_seq >= 1),
  occurrence_version integer NOT NULL DEFAULT 1 CHECK (occurrence_version >= 1),
  -- Unique per action/order (never conflated with recurring watch/rule id)
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 8 AND 120),
  identity_context text NOT NULL DEFAULT 'personal' CHECK (identity_context IN ('personal', 'work')),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 240),
  occurrence_start_at timestamptz,
  occurrence_end_at timestamptz,
  local_timezone text NOT NULL DEFAULT 'America/Los_Angeles',
  -- Bound target & currency frozen once a mandate reservation is recorded
  business_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  spend_category text CHECK (spend_category IS NULL OR spend_category IN (
    'home_service', 'dining', 'golf_rec', 'shopping', 'cards', 'travel', 'coffee', 'household'
  )),
  currency char(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  terms_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(terms_snapshot) = 'object'),
  -- SHA-256 over exact terms shown (same pattern as dispatch/quoteLink.js)
  terms_digest text,
  -- Explicit human-readable default if untouched ("Offer expires at noon; $0 charged")
  silence_default text NOT NULL CHECK (char_length(silence_default) BETWEEN 1 AND 240),
  -- Earliest applicable supplier/prep/travel/permission deadline
  decision_deadline_at timestamptz,
  -- Pre-submit veto deadline (populated ONLY when a pre-authorized veto window is open)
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
  -- Durable single-dispatch fence preventing duplicate submission & cancel/submit races
  dispatch_state text NOT NULL DEFAULT 'not_sent'
    CHECK (dispatch_state IN ('not_sent', 'claiming', 'sent', 'cancelled_before_send')),
  dispatch_idempotency_key text UNIQUE
    CHECK (dispatch_idempotency_key IS NULL OR char_length(dispatch_idempotency_key) BETWEEN 8 AND 120),
  -- Answer #5: 3-Way Financial Verification (user_reported != merchant_ack != processor_verified)
  liability_mode text NOT NULL DEFAULT 'none'
    CHECK (liability_mode IN ('none', 'individual_share', 'single_guarantor')),
  liability_cents integer NOT NULL DEFAULT 0 CHECK (liability_cents >= 0),
  -- Distinguishes pre-existing booking from new Autopilot spend
  existing_obligation boolean NOT NULL DEFAULT false,
  -- Money set aside under a mandate, written only by reserve_mandate_spend and
  -- release_mandate_spend. Counts across every active window while unresolved.
  -- A mandate that has attempts cannot be deleted (it is revoked instead).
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
  processor_resolution_ref text,
  verified_return_cents integer NOT NULL DEFAULT 0 CHECK (verified_return_cents >= 0),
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
  WHERE veto_executes_at IS NOT NULL AND dispatch_state = 'not_sent' AND provider_state IN ('offered', 'held');
CREATE INDEX IF NOT EXISTS agent_attempt_ack_timeout_idx
  ON public."AgentAttempt" (merchant_ack_deadline_at)
  WHERE merchant_ack_state = 'awaiting_ack';
CREATE INDEX IF NOT EXISTS agent_attempt_mandate_idx
  ON public."AgentAttempt" (mandate_id, reserved_at DESC) WHERE mandate_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_attempt_hold_drop_idx
  ON public."AgentAttempt" (hold_auto_drop_at)
  WHERE processor_payment_state = 'pending_verification' AND hold_auto_drop_at IS NOT NULL;

-- Protect unsettled financial exposure from cascade deletion via watch or account removal.
CREATE OR REPLACE FUNCTION public.agent_attempt_prevent_unsettled_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.reservation_state = 'reserved'
     OR OLD.processor_payment_state IN ('pending_verification', 'authorized') THEN
    RAISE EXCEPTION 'AGENT_ATTEMPT_UNSETTLED' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.agent_attempt_prevent_unsettled_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agent_attempt_prevent_unsettled_delete ON public."AgentAttempt";
CREATE TRIGGER agent_attempt_prevent_unsettled_delete
  BEFORE DELETE ON public."AgentAttempt"
  FOR EACH ROW EXECUTE FUNCTION public.agent_attempt_prevent_unsettled_delete();

-- Freeze approved terms and reservation binding while a mandate reservation is open.
CREATE OR REPLACE FUNCTION public.agent_attempt_freeze_reserved_terms()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.reservation_state = 'reserved' AND (
    NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.spend_category IS DISTINCT FROM OLD.spend_category
    OR NEW.liability_mode IS DISTINCT FROM OLD.liability_mode
    OR NEW.liability_cents IS DISTINCT FROM OLD.liability_cents
    OR NEW.terms_digest IS DISTINCT FROM OLD.terms_digest
    OR NEW.terms_snapshot IS DISTINCT FROM OLD.terms_snapshot
    OR NEW.mandate_id IS DISTINCT FROM OLD.mandate_id
    OR NEW.reserved_cents IS DISTINCT FROM OLD.reserved_cents
    OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at
  ) THEN
    RAISE EXCEPTION 'AGENT_ATTEMPT_TERMS_FROZEN' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.agent_attempt_freeze_reserved_terms() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agent_attempt_freeze_reserved_terms ON public."AgentAttempt";
CREATE TRIGGER agent_attempt_freeze_reserved_terms
  BEFORE UPDATE ON public."AgentAttempt"
  FOR EACH ROW EXECUTE FUNCTION public.agent_attempt_freeze_reserved_terms();

ALTER TABLE public."AgentAttempt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."AgentAttempt" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."AgentAttempt" TO service_role;

COMMENT ON TABLE public."AgentAttempt" IS
  'Autopilot v2: individual attempt/order/occurrence under an AgentWatch with frozen approved terms, pre-submit dispatch fencing, 3-way payment verification, unsettled-delete protection, and non-inferred outcome tracking. Server-only (service_role).';

-- 2e. DeliveryOutcome — Answer #6: Per-recipient delivery receipts & zero-account handoffs.
CREATE TABLE IF NOT EXISTS public."DeliveryOutcome" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public."AgentAttempt"(id) ON DELETE CASCADE,
  occurrence_version integer NOT NULL DEFAULT 1 CHECK (occurrence_version >= 1),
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
  -- "Who's got it?": one yes or no from a shared link, exchanged for a narrow session
  -- on reply so a forwarded link cannot hijack follow-up actions. No answer is never a yes.
  reply_token_hash text UNIQUE,
  reply_expires_at timestamptz,
  reply_state text NOT NULL DEFAULT 'not_asked'
    CHECK (reply_state IN ('not_asked', 'waiting', 'yes', 'no', 'withdrawn')),
  replied_at timestamptz,
  reply_session_hash text UNIQUE,
  reply_session_expires_at timestamptz,
  guest_reminder_channel text CHECK (guest_reminder_channel IS NULL OR guest_reminder_channel IN ('none', 'email', 'push')),
  guest_reminder_verified_at timestamptz,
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
  'Autopilot v2: per-recipient delivery receipts and single-responder guest handoff state (separating responsibility, reminder channel verification, and direct organizer outreach). Server-only (service_role).';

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
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  currency char(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  -- How the business was reached. SMS/email requires explicit merchant opt-in evidence
  -- (a claimed listing alone is never permission to text). 'by_hand': customer handed link directly.
  contact_channel text NOT NULL CHECK (contact_channel IN ('in_app', 'by_hand', 'sms', 'email')),
  contact_consent_basis text
    CHECK (contact_consent_basis IS NULL OR contact_consent_basis IN ('explicit_merchant_opt_in', 'wrote_to_us_first')),
  contact_consent_scope text,
  contact_consent_evidence text,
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
    OR (
      contact_consent_basis IS NOT NULL
      AND contact_consent_at IS NOT NULL
      AND NULLIF(trim(contact_consent_scope), '') IS NOT NULL
      AND NULLIF(trim(contact_consent_evidence), '') IS NOT NULL
    )
  )
);

-- One open request per customer, venue and time. What protects the business across all
-- customers is merchant_inquiry_guard below.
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
  'Autopilot v2: zero-pitch merchant inquiry tokens (/m/reply/:token) with Guaranteed Hold or Availability-Only models, explicit opt-in consent proof, single active clock, and cross-customer quiet protection. Server-only (service_role).';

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
-- 4. ATOMIC SPEND-CAP & DISPATCH RPCS (SERVICE-ROLE ONLY) & FEATURE FLAGS
-- ═══════════════════════════════════════════════════════════════════════════

-- Global lock order across all financial RPCs (prevents deadlocks):
--   1. AgentSpendMandate (FOR UPDATE)
--   2. UserNotificationPreferences (FOR SHARE)
--   3. AgentPermissionKey (FOR SHARE)
--   4. AgentAttempt (FOR UPDATE)
--   5. AgentWatch (FOR SHARE)

-- 4a. Reserve spend under a mandate atomically. Returns an accounting receipt only
--     (dispatch_claimed = false); provider submission requires claim_attempt_dispatch.
--     Counts every unresolved reservation across all active windows (carrying exposure
--     past midnight/month rollover) plus settled spend in each reservation-time window.
CREATE OR REPLACE FUNCTION public.reserve_mandate_spend(
  p_mandate_id uuid,
  p_attempt_id uuid,
  p_amount_cents integer,
  p_business_id uuid,
  p_terms_digest text,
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
  IF NULLIF(trim(p_terms_digest), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TERMS_MISMATCH');
  END IF;

  -- 1. Lock mandate first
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
  IF v_m.initiative_mode <> 'prepare' OR v_m.authority_mode = 'ask_always' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NEEDS_APPROVAL');
  END IF;
  IF v_m.daily_cap_cents IS NULL AND v_m.rolling_7d_cap_cents IS NULL AND v_m.calendar_month_cap_cents IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_PERIOD_CAP');
  END IF;

  -- 2-3. Recheck global pause and Wallet key BEFORE any replay return (serializes with pause)
  SELECT autopilot_paused_at INTO v_user_paused
  FROM public."UserNotificationPreferences"
  WHERE user_id = v_m.user_id
  FOR SHARE;
  IF v_user_paused IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'AUTOPILOT_PAUSED');
  END IF;

  SELECT enabled INTO v_wallet_on
  FROM public."AgentPermissionKey"
  WHERE user_id = v_m.user_id AND key_type = 'wallet'
  FOR SHARE;
  IF NOT COALESCE(v_wallet_on, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MISSING_WALLET_KEY');
  END IF;

  -- 4-5. Lock watch (if linked) and attempt, then verify frozen terms & active deadlines
  SELECT * INTO v_a
  FROM public."AgentAttempt"
  WHERE id = p_attempt_id
  FOR UPDATE;
  IF NOT FOUND OR v_a.user_id <> v_m.user_id OR v_a.identity_context <> v_m.identity_context
     OR v_a.existing_obligation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ATTEMPT_NOT_ELIGIBLE');
  END IF;

  IF v_a.business_id IS DISTINCT FROM p_business_id
     OR v_a.currency IS DISTINCT FROM v_m.currency
     OR v_a.spend_category IS DISTINCT FROM v_m.category
     OR v_a.liability_cents <> p_amount_cents
     OR v_a.liability_mode = 'none'
     OR v_a.terms_digest IS DISTINCT FROM p_terms_digest
     OR v_a.terms_snapshot = '{}'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TERMS_MISMATCH');
  END IF;

  IF v_a.liability_mode = 'single_guarantor' AND v_m.group_payment_mode <> 'front_for_group' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'GROUP_LIABILITY_BLOCKED');
  END IF;

  PERFORM 1 FROM public."AgentWatch" w
  WHERE w.id = v_a.watch_id
    AND w.user_id = v_m.user_id
    AND w.mandate_id = v_m.id
    AND w.identity_context = v_m.identity_context
    AND w.status = 'active'
    AND w.expires_at > clock_timestamp()
  FOR SHARE;
  IF NOT FOUND
     OR v_a.decision_deadline_at IS NULL
     OR v_a.decision_deadline_at <= clock_timestamp()
     OR (v_a.provider_hold_expires_at IS NOT NULL AND v_a.provider_hold_expires_at <= clock_timestamp()) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INACTIVE_OR_EXPIRED');
  END IF;

  IF (v_m.require_free_cancellation OR v_m.authority_mode = 'veto_reversible')
     AND NOT COALESCE(p_is_free_cancel, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NON_CANCELLABLE_BLOCKED');
  END IF;

  -- Fail-closed allowlist: empty list allows nobody.
  IF p_business_id IS NULL OR NOT (p_business_id = ANY(v_m.allowed_business_ids)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MERCHANT_NOT_ALLOWLISTED');
  END IF;

  IF p_amount_cents > v_m.per_tx_cap_cents THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVER_PER_TX_CAP', 'cap_cents', v_m.per_tx_cap_cents);
  END IF;

  -- Safe replay only after current pause, Wallet, watch, terms, and allowlist pass
  IF v_a.reservation_state = 'reserved' THEN
    IF v_a.mandate_id = p_mandate_id AND v_a.reserved_cents = p_amount_cents THEN
      RETURN jsonb_build_object('ok', true, 'reserved_cents', p_amount_cents, 'replayed', true, 'dispatch_claimed', false);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_RESERVED');
  ELSIF v_a.reservation_state = 'released' OR v_a.dispatch_state <> 'not_sent' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ATTEMPT_CLOSED');
  END IF;

  v_now_local := now() AT TIME ZONE v_m.cap_timezone;

  -- Unresolved reservations count in every active window across midnight/month boundaries;
  -- settled reservations count in their respective reservation-time windows.
  SELECT
    COALESCE(SUM(a.reserved_cents) FILTER (
      WHERE a.processor_payment_state IN ('none', 'pending_verification', 'authorized')
         OR (a.reserved_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('day', v_now_local)
    ), 0::bigint),
    COALESCE(SUM(a.reserved_cents) FILTER (
      WHERE a.processor_payment_state IN ('none', 'pending_verification', 'authorized')
         OR a.reserved_at >= now() - interval '7 days'
    ), 0::bigint),
    COALESCE(SUM(a.reserved_cents) FILTER (
      WHERE a.processor_payment_state IN ('none', 'pending_verification', 'authorized')
         OR (a.reserved_at AT TIME ZONE v_m.cap_timezone) >= date_trunc('month', v_now_local)
    ), 0::bigint)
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
  SET mandate_id = p_mandate_id,
      reservation_state = 'reserved',
      reserved_cents = p_amount_cents,
      reserved_at = now(),
      updated_at = now()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object('ok', true, 'reserved_cents', p_amount_cents, 'replayed', false, 'dispatch_claimed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, text, boolean) TO service_role;

-- 4b. Atomically claim a reserved attempt for single provider dispatch, fencing
--     cancellation and simultaneous pause against outbound submission.
CREATE OR REPLACE FUNCTION public.claim_attempt_dispatch(
  p_attempt_id uuid,
  p_dispatch_idempotency_key text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mandate_id uuid;
  v_m public."AgentSpendMandate"%ROWTYPE;
  v_a public."AgentAttempt"%ROWTYPE;
  v_user_paused timestamptz;
  v_wallet_on boolean;
BEGIN
  IF NULLIF(trim(p_dispatch_idempotency_key), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_DISPATCH_KEY');
  END IF;

  SELECT mandate_id INTO v_mandate_id FROM public."AgentAttempt" WHERE id = p_attempt_id;
  IF v_mandate_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_RESERVED');
  END IF;

  SELECT * INTO v_m FROM public."AgentSpendMandate" WHERE id = v_mandate_id FOR UPDATE;
  IF NOT FOUND OR v_m.revoked_at IS NOT NULL OR v_m.paused_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_PAUSED');
  END IF;

  SELECT autopilot_paused_at INTO v_user_paused
  FROM public."UserNotificationPreferences" WHERE user_id = v_m.user_id FOR SHARE;
  IF v_user_paused IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'AUTOPILOT_PAUSED');
  END IF;

  SELECT enabled INTO v_wallet_on
  FROM public."AgentPermissionKey" WHERE user_id = v_m.user_id AND key_type = 'wallet' FOR SHARE;
  IF NOT COALESCE(v_wallet_on, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MISSING_WALLET_KEY');
  END IF;

  SELECT * INTO v_a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND OR v_a.reservation_state <> 'reserved' OR v_a.mandate_id <> v_mandate_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_RESERVED');
  END IF;
  IF v_a.dispatch_state <> 'not_sent' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_CLAIMED_OR_CANCELLED', 'dispatch_state', v_a.dispatch_state);
  END IF;
  IF v_a.decision_deadline_at IS NULL OR v_a.decision_deadline_at <= clock_timestamp() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INACTIVE_OR_EXPIRED');
  END IF;

  UPDATE public."AgentAttempt"
  SET dispatch_state = 'claiming',
      dispatch_idempotency_key = p_dispatch_idempotency_key,
      updated_at = now()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object('ok', true, 'dispatch_state', 'claiming', 'dispatch_idempotency_key', p_dispatch_idempotency_key);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_attempt_dispatch(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_attempt_dispatch(uuid, text) TO service_role;

-- 4c. Release a mandate reservation ONLY on fenced cancellation before send OR
--     authoritative processor evidence of full release/refund. Elapsed time,
--     missing processor state, partial refunds, or user reports never release caps.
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

  -- Global lock order: mandate first, then attempt.
  PERFORM 1 FROM public."AgentSpendMandate" WHERE id = v_mandate_id FOR UPDATE;
  SELECT * INTO v_a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
  IF v_a.reservation_state = 'released' THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true);
  END IF;
  IF v_a.reservation_state <> 'reserved' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_RESERVED');
  END IF;

  IF NOT (
    (v_a.dispatch_state = 'cancelled_before_send' AND v_a.processor_payment_state = 'none')
    OR (
      v_a.processor_payment_state IN ('released', 'refunded')
      AND NULLIF(trim(v_a.processor_resolution_ref), '') IS NOT NULL
      AND v_a.verified_return_cents >= v_a.reserved_cents
    )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STILL_COUNTS');
  END IF;

  UPDATE public."AgentAttempt"
  SET reservation_state = 'released',
      updated_at = now()
  WHERE id = p_attempt_id;

  RETURN jsonb_build_object('ok', true, 'replayed', false);
END;
$$;

REVOKE ALL ON FUNCTION public.release_mandate_spend(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_mandate_spend(uuid) TO service_role;

-- 4d. Feature Flags (Off by default until the founder enables per wave)
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('autopilot_week_plan', false, false, ARRAY[]::uuid[],
    'Your Week, Handled, On it watches on Today, everyday discovery, and the unified notification arbitrator.'),
  ('autopilot_keys', false, false, ARRAY[]::uuid[],
    'Seven granular Opt-In Life Keys, personal forwarding inbox, and 5-pillar personal knowledge.'),
  ('autopilot_merchant_inquiry', false, false, ARRAY[]::uuid[],
    'Zero-pitch 3-button merchant reply link (/m/reply/:token) with Guaranteed Hold and Availability-Only models.'),
  ('autopilot_spend_mandate', false, false, ARRAY[]::uuid[],
    'Server-enforced spending mandates, honest Practice Mode, and pre-submit Veto Windows.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
