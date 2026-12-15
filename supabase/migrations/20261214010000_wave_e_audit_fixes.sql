-- Backwards compatible: yes. Additive only: one nullable text column on "AdCampaign", four partial indexes for
-- Wave E read-session risk scoring, updated bodies for two service_role-only Wave E money RPCs (locking order and
-- status fence), and three small service_role-only helper RPCs (distinct verified-home count for the Earn gate and
-- atomic block-list appends). No existing column, row, policy, or client-visible RPC signature changes.
--
-- Fixes from the pre-promotion audit of dev:
--   * AdCampaign.close_reason records non-owner closure causes ('moderation_rejected', 'below_floor') durably so
--     settlement retries never apply the untouched-campaign refund fee or close them as 'completed'.
--   * complete_campaign_read_session locks AdCampaign FOR KEY SHARE (compatible with concurrent reads and with
--     metrics_dirty updates, conflicting with settle_campaign_unspent_budget's FOR UPDATE) so settlement cannot race
--     with committing reads.
--   * settle_campaign_unspent_budget enforces status IN ('settling', 'cancelled', 'completed') and locks
--     CampaignBudgetShard rows FOR UPDATE before summing CampaignLedgerEntry.
--   * Partial indexes on MailReadSession and CampaignDelivery eliminate sequential JSONB/table scans on every
--     verified read close (riskFor).
--   * count_earn_gate_verified_homes counts distinct active homes with at least one mail-proven resident instead of
--     joined HomeOccupancy rows.
--   * block_home_mail_business and block_personal_mail_sender append blocked business IDs atomically.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Durable close reason on "AdCampaign" ─────────────────────────────────

ALTER TABLE public."AdCampaign"
  ADD COLUMN IF NOT EXISTS close_reason text;

-- ── 2. Indexes for verified read-close risk scoring (readSessions.riskFor) ──

CREATE INDEX IF NOT EXISTS idx_mail_read_session_campaign_device_hash
  ON public."MailReadSession" ((client_meta->>'device_hash'), session_started_at DESC)
  WHERE campaign_delivery_id IS NOT NULL AND client_meta->>'device_hash' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mail_read_session_campaign_ip_hash
  ON public."MailReadSession" ((client_meta->>'ip_hash'), session_started_at DESC)
  WHERE campaign_delivery_id IS NOT NULL AND client_meta->>'ip_hash' IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mail_read_session_campaign_user_started
  ON public."MailReadSession" (user_id, session_started_at DESC)
  WHERE campaign_delivery_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_campaign_delivery_opener_verified
  ON public."CampaignDelivery" (opened_by_user_id, verified_read_at DESC)
  WHERE verified_read_at IS NOT NULL AND opened_by_user_id IS NOT NULL;

-- ── 3. Read session RPC: serialize with settlement via FOR KEY SHARE ────────

CREATE OR REPLACE FUNCTION public.complete_campaign_read_session(
  p_session_id uuid, p_user_id uuid, p_active_time_ms integer, p_nonce_hash text, p_risk_score integer,
  p_risk_flags jsonb, p_earn_eligible boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  s public."MailReadSession";
  d public."CampaignDelivery";
  c public."AdCampaign";
  v_now timestamptz := clock_timestamp();
  v_elapsed bigint; v_dwell integer;
  v_reason text; v_shard smallint; v_price integer;
  v_verified boolean := false; v_billed boolean := false;
  v_risk integer := GREATEST(coalesce(p_risk_score, 0), 0);
  v_flags jsonb := CASE WHEN jsonb_typeof(p_risk_flags) = 'array' THEN p_risk_flags ELSE '[]'::jsonb END;
  v_earn_id uuid; v_earn_status text;
BEGIN
  SELECT * INTO s FROM public."MailReadSession" WHERE id = p_session_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'SESSION_NOT_FOUND'); END IF;
  IF s.campaign_delivery_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_A_CAMPAIGN_SESSION');
  END IF;
  IF s.session_nonce_hash IS NULL OR p_nonce_hash IS NULL OR s.session_nonce_hash <> p_nonce_hash THEN
    RETURN jsonb_build_object('success', false, 'error', 'NONCE_MISMATCH');
  END IF;
  IF s.session_ended_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'already_closed', true, 'session_id', s.id,
      'delivery_id', s.campaign_delivery_id, 'verified_dwell_ms', s.verified_dwell_ms, 'verified_read', false,
      'billed', false, 'reason', 'SESSION_ALREADY_CLOSED');
  END IF;

  v_elapsed := GREATEST(floor(extract(epoch FROM (v_now - s.session_started_at)) * 1000)::bigint, 0);
  v_dwell := LEAST(v_elapsed, GREATEST(coalesce(p_active_time_ms, 0), 0)::bigint, 2147483647)::integer;

  UPDATE public."MailReadSession"
  SET active_time_ms = v_dwell, verified_dwell_ms = v_dwell, session_last_seen_at = v_now,
      session_ended_at = v_now, updated_at = v_now
  WHERE id = s.id;

  SELECT * INTO d FROM public."CampaignDelivery" WHERE id = s.campaign_delivery_id FOR UPDATE;
  -- FOR KEY SHARE permits concurrent reads and non-key metrics_dirty updates while serializing against
  -- settle_campaign_unspent_budget (which holds FOR UPDATE on AdCampaign).
  SELECT * INTO c FROM public."AdCampaign" WHERE id = d.campaign_id FOR KEY SHARE;

  IF v_dwell < 8000 THEN v_reason := 'DWELL_TOO_SHORT';
  ELSIF s.heartbeat_count < 1 THEN v_reason := 'NO_HEARTBEAT';
  ELSIF d.verified_read_at IS NOT NULL
    OR EXISTS (SELECT FROM public."CampaignLedgerEntry" WHERE idempotency_key = 'read_reserved:' || d.id) THEN
    v_reason := 'ALREADY_VERIFIED';
  ELSIF d.status IN ('dismissed', 'expired', 'suppressed') OR d.expires_at <= v_now OR d.deliver_at > v_now THEN
    v_reason := 'DELIVERY_NOT_LIVE';
  ELSIF d.home_id IS NULL THEN
    v_verified := true;                       -- an own-customer note: verified, free
  ELSIF c.status NOT IN ('active', 'dispatching') THEN v_reason := 'CAMPAIGN_NOT_BILLABLE';
  ELSIF EXISTS (SELECT FROM public."EarnSuspension" es WHERE es.user_id = p_user_id AND es.resolved = false
      AND (es.expires_at IS NULL OR es.expires_at > v_now))
    OR EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id AND u.earn_suspended_until > v_now) THEN
    v_reason := 'USER_SUSPENDED';
  ELSE
    -- Mark the campaign for the metrics rollup before any shard is locked (the lock order above). SKIP LOCKED avoids
    -- a 3-way deadlock when two readers hold FOR KEY SHARE while settlement waits for FOR UPDATE on AdCampaign.
    -- Another read holding the row sets the mark itself, but the rollup's own write, a dispatch checkpoint and a
    -- sweep's touch do not: each is one statement, so a skipped mark is tried again twice, 5 ms apart, and this read
    -- is not left out of the counts. The mark is read afresh each time (the rollup may have just taken it off).
    FOR v_try IN 1..3 LOOP
      EXIT WHEN EXISTS (SELECT FROM public."AdCampaign" WHERE id = c.id AND metrics_dirty);
      UPDATE public."AdCampaign" SET metrics_dirty = true
      WHERE id = (
        SELECT id FROM public."AdCampaign"
        WHERE id = c.id AND metrics_dirty = false
        FOR NO KEY UPDATE SKIP LOCKED
      );
      EXIT WHEN FOUND OR v_try = 3;
      PERFORM pg_sleep(0.005);
    END LOOP;

    -- The home's own shard first.
    UPDATE public."CampaignBudgetShard" b
    SET remaining_slots = b.remaining_slots - 1, remaining_cents = b.remaining_cents - c.price_per_read_cents,
        updated_at = v_now
    WHERE b.campaign_id = c.id AND b.shard_idx = (hashtext(d.home_id::text) & 15) AND b.remaining_slots > 0
      AND b.remaining_cents >= c.price_per_read_cents
    RETURNING b.shard_idx INTO v_shard;
    -- Then the fullest shard nobody is holding.
    IF v_shard IS NULL THEN
      UPDATE public."CampaignBudgetShard" b
      SET remaining_slots = b.remaining_slots - 1, remaining_cents = b.remaining_cents - c.price_per_read_cents,
          updated_at = v_now
      WHERE b.campaign_id = c.id AND b.remaining_slots > 0 AND b.remaining_cents >= c.price_per_read_cents
        AND b.shard_idx = (SELECT x.shard_idx FROM public."CampaignBudgetShard" x
          WHERE x.campaign_id = c.id AND x.remaining_slots > 0
          ORDER BY x.remaining_slots DESC, x.shard_idx LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING b.shard_idx INTO v_shard;
    END IF;
    -- Then every shard in turn, waiting for each: a shard another read is holding may still have a slot, and the
    -- budget is exhausted only when none does.
    IF v_shard IS NULL THEN
      FOR v_shard IN SELECT x.shard_idx FROM public."CampaignBudgetShard" x
        WHERE x.campaign_id = c.id ORDER BY x.shard_idx LOOP
        UPDATE public."CampaignBudgetShard" b
        SET remaining_slots = b.remaining_slots - 1, remaining_cents = b.remaining_cents - c.price_per_read_cents,
            updated_at = v_now
        WHERE b.campaign_id = c.id AND b.shard_idx = v_shard AND b.remaining_slots > 0
          AND b.remaining_cents >= c.price_per_read_cents;
        EXIT WHEN FOUND;
        v_shard := NULL;
      END LOOP;
    END IF;

    IF v_shard IS NULL THEN
      v_reason := 'BUDGET_EXHAUSTED';
    ELSE
      v_verified := true; v_billed := true; v_price := c.price_per_read_cents;
      -- Tier E3: one pending reward per home per campaign, held 48 hours. ON CONFLICT covers both unique rules (the
      -- home's, and the legacy one per user and offer): whoever loses that race still read a billed, verified read.
      IF p_earn_eligible IS TRUE AND c.earn_enabled AND c.resident_reward_cents > 0 AND c.offer_id IS NOT NULL THEN
        v_earn_status := CASE WHEN v_risk >= 60 THEN 'under_review' ELSE 'verified' END;
        INSERT INTO public."EarnTransaction" (user_id, offer_id, amount, amount_cents, status, dwell_ms, opened_at,
          verified_at, risk_score, risk_flags, campaign_id, delivery_id, home_id, read_session_id, clearing_ends_at)
        VALUES (p_user_id, c.offer_id, c.resident_reward_cents / 100.0, c.resident_reward_cents, v_earn_status,
          v_dwell, s.session_started_at, v_now, v_risk, v_flags, c.id, d.id, d.home_id, s.id,
          v_now + interval '48 hours')
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_earn_id;
        IF v_earn_id IS NULL THEN v_earn_status := NULL; END IF;
      END IF;

      INSERT INTO public."CampaignLedgerEntry" (campaign_id, entry_type, amount_cents, direction, delivery_id,
        earn_transaction_id, idempotency_key, metadata)
      VALUES (c.id, 'read_reserved', v_price, 'debit', d.id, v_earn_id, 'read_reserved:' || d.id,
        jsonb_build_object('shard_idx', v_shard, 'session_id', s.id, 'user_id', p_user_id, 'home_id', d.home_id,
          'verified_dwell_ms', v_dwell, 'risk_score', v_risk));
    END IF;
  END IF;

  IF v_verified THEN
    UPDATE public."CampaignDelivery"
    SET verified_read_at = v_now, opened_at = coalesce(opened_at, s.session_started_at),
        opened_by_user_id = coalesce(opened_by_user_id, p_user_id),
        status = CASE WHEN status IN ('scheduled', 'delivered', 'opened') THEN 'verified_read' ELSE status END
    WHERE id = d.id;
  END IF;

  RETURN jsonb_build_object('success', true, 'already_closed', false, 'session_id', s.id, 'delivery_id', d.id,
    'campaign_id', d.campaign_id, 'home_id', d.home_id, 'server_elapsed_ms', v_elapsed, 'verified_dwell_ms', v_dwell,
    'verified_read', v_verified, 'billed', v_billed, 'reason', v_reason, 'price_per_read_cents', v_price,
    'shard_idx', v_shard, 'budget_exhausted', coalesce(v_reason = 'BUDGET_EXHAUSTED', false),
    'earn_transaction_id', v_earn_id, 'earn_status', v_earn_status,
    'reward_cents', CASE WHEN v_earn_id IS NOT NULL THEN c.resident_reward_cents END);
END $$;

-- ── 4. Settlement RPC: status fence & lock shards before reading ledger ─────

CREATE OR REPLACE FUNCTION public.settle_campaign_unspent_budget(p_campaign_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  c public."AdCampaign";
  v_refund bigint; v_slots bigint; v_pending integer; v_clears timestamptz;
  v_funded bigint; v_reserved bigint; v_released bigint;
BEGIN
  SELECT * INTO c FROM public."AdCampaign" WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_NOT_FOUND'); END IF;

  IF c.settled_at IS NOT NULL THEN
    SELECT coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'funded'), 0),
           coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_reserved'), 0),
           coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_released_fraud'), 0)
    INTO v_funded, v_reserved, v_released
    FROM public."CampaignLedgerEntry" WHERE campaign_id = p_campaign_id;

    SELECT coalesce(sum(amount_cents), 0) INTO v_refund FROM public."CampaignLedgerEntry"
    WHERE idempotency_key = 'unspent_refund:' || p_campaign_id;
    RETURN jsonb_build_object('success', true, 'changed', false, 'campaign_id', p_campaign_id,
      'refund_cents', v_refund, 'funded_cents', v_funded, 'spent_cents', v_reserved - v_released,
      'stripe_payment_intent_id', c.stripe_payment_intent_id, 'stripe_charge_id', c.stripe_charge_id,
      'status', c.status, 'settled_at', c.settled_at);
  END IF;

  IF c.status = 'disputed' THEN RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_DISPUTED'); END IF;
  IF c.status NOT IN ('settling', 'cancelled', 'completed') THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_STATUS', 'status', c.status);
  END IF;

  SELECT count(*), max(clearing_ends_at) INTO v_pending, v_clears FROM public."EarnTransaction"
  WHERE campaign_id = p_campaign_id AND status IN ('pending', 'verified', 'under_review');
  IF v_pending > 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'REWARDS_PENDING', 'pending_rewards', v_pending,
      'clearing_ends_at', v_clears);
  END IF;

  -- Lock every shard in shard_idx order BEFORE reading CampaignLedgerEntry so the shard total and ledger sum
  -- observe the exact same post-commit state.
  PERFORM 1 FROM public."CampaignBudgetShard" WHERE campaign_id = p_campaign_id ORDER BY shard_idx FOR UPDATE;

  SELECT coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'funded'), 0),
         coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_reserved'), 0),
         coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_released_fraud'), 0)
  INTO v_funded, v_reserved, v_released
  FROM public."CampaignLedgerEntry" WHERE campaign_id = p_campaign_id;

  IF v_funded = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'NOT_FUNDED', 'status', c.status); END IF;

  SELECT coalesce(sum(remaining_cents), 0), coalesce(sum(remaining_slots), 0) INTO v_refund, v_slots
  FROM public."CampaignBudgetShard" WHERE campaign_id = p_campaign_id;
  -- Every cent is accounted for before any of it leaves.
  IF v_refund <> v_funded - v_reserved + v_released THEN
    RAISE EXCEPTION 'Campaign % budget does not reconcile: shards hold %, ledger says %', p_campaign_id, v_refund,
      v_funded - v_reserved + v_released USING ERRCODE = '23514';
  END IF;

  UPDATE public."CampaignBudgetShard" SET remaining_slots = 0, remaining_cents = 0, updated_at = now()
  WHERE campaign_id = p_campaign_id;
  IF v_refund > 0 THEN
    INSERT INTO public."CampaignLedgerEntry" (campaign_id, entry_type, amount_cents, direction, stripe_ref,
      idempotency_key, metadata)
    VALUES (p_campaign_id, 'unspent_refund_pending', v_refund, 'debit', c.stripe_charge_id,
      'unspent_refund:' || p_campaign_id, jsonb_build_object('unspent_slots', v_slots));
  END IF;
  UPDATE public."AdCampaign"
  SET settled_at = now(), status = CASE WHEN status IN ('cancelled', 'completed') THEN status ELSE 'settling' END,
      metrics_dirty = true, updated_at = now()
  WHERE id = p_campaign_id RETURNING * INTO c;

  RETURN jsonb_build_object('success', true, 'changed', true, 'campaign_id', p_campaign_id, 'refund_cents', v_refund,
    'unspent_slots', v_slots, 'funded_cents', v_funded, 'spent_cents', v_reserved - v_released,
    'stripe_payment_intent_id', c.stripe_payment_intent_id, 'stripe_charge_id', c.stripe_charge_id,
    'status', c.status, 'settled_at', c.settled_at);
END $$;

-- ── 5. Earn saturation gate: distinct verified homes count ──────────────────

CREATE OR REPLACE FUNCTION public.count_earn_gate_verified_homes(
  p_zip text, p_city text, p_state text, p_sources text[])
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
  SELECT count(*)::integer
  FROM public."Home" h
  WHERE h.home_status = 'active'
    AND (
      (p_zip IS NOT NULL AND h.zipcode LIKE p_zip || '%')
      OR (p_zip IS NULL AND p_city IS NOT NULL AND lower(h.city) = lower(p_city)
          AND (p_state IS NULL OR lower(h.state) = lower(p_state)))
    )
    AND EXISTS (
      SELECT 1 FROM public."HomeOccupancy" ho
      WHERE ho.home_id = h.id
        AND ho.is_active = true
        AND ho.verification_status = 'verified'
        AND ho.verification_source = ANY(p_sources)
    );
$$;

-- ── 6. Atomic block-list appends for household and personal mail prefs ──────

CREATE OR REPLACE FUNCTION public.block_home_mail_business(
  p_home_id uuid, p_actor_user_id uuid, p_business_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
  IF p_home_id IS NULL OR p_business_user_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public."HomeMailPreferences" (home_id, blocked_business_ids, updated_by, updated_at)
  VALUES (p_home_id, ARRAY[p_business_user_id], p_actor_user_id, now())
  ON CONFLICT (home_id) DO UPDATE
    SET blocked_business_ids = CASE
          WHEN p_business_user_id = ANY(COALESCE(public."HomeMailPreferences".blocked_business_ids, '{}'::uuid[]))
          THEN public."HomeMailPreferences".blocked_business_ids
          ELSE array_append(COALESCE(public."HomeMailPreferences".blocked_business_ids, '{}'::uuid[]), p_business_user_id)
        END,
        updated_by = p_actor_user_id,
        updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.block_personal_mail_sender(
  p_user_id uuid, p_sender_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
  IF p_user_id IS NULL OR p_sender_id IS NULL OR p_sender_id = '' THEN
    RETURN;
  END IF;
  INSERT INTO public."MailPreferences" (user_id, blocked_senders, updated_at)
  VALUES (p_user_id, ARRAY[p_sender_id], now())
  ON CONFLICT (user_id) DO UPDATE
    SET blocked_senders = CASE
          WHEN p_sender_id = ANY(COALESCE(public."MailPreferences".blocked_senders, '{}'::text[]))
          THEN public."MailPreferences".blocked_senders
          ELSE array_append(COALESCE(public."MailPreferences".blocked_senders, '{}'::text[]), p_sender_id)
        END,
        updated_at = now();
END $$;

-- ── Privileges: service_role only ───────────────────────────────────────────

REVOKE ALL ON FUNCTION public.complete_campaign_read_session(uuid, uuid, integer, text, integer, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_campaign_unspent_budget(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.count_earn_gate_verified_homes(text, text, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.block_home_mail_business(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.block_personal_mail_sender(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.complete_campaign_read_session(uuid, uuid, integer, text, integer, jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_campaign_unspent_budget(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.count_earn_gate_verified_homes(text, text, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.block_home_mail_business(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.block_personal_mail_sender(uuid, text) TO service_role;

COMMIT;
