-- Backwards compatible: yes. Additive only: seven new functions that only the server (service_role) may execute. No
-- table, column, row or existing function changes, and nothing deployed calls them.
--
-- Wave E, migration E3 (spec section 6): the atomic steps of a campaign's money and of a coupon's single use. Every
-- function is SECURITY DEFINER with a pinned search_path, bounds its own lock waits, returns jsonb, and answers a
-- refusal as {"success": false, "error": "<CODE>"} instead of raising, so a caller can branch on it.
--
--   initialize_campaign_budget_shards   funding: the ledger's 'funded' entry and the read slots, exact to the cent
--   complete_campaign_read_session      a read: server-clamped dwell, then one slot, then (tier E3) one pending reward
--   release_campaign_read_slot          a read that failed review: the slot and its cents go back to the budget
--   reserve_offer_redemption            checkout starts: hold a clipped coupon for one PaymentIntent
--   release_offer_redemption            checkout abandoned: the coupon is clipped again
--   burn_offer_redemption               payment captured, or staff scanned the QR: the coupon is spent, once
--   settle_campaign_unspent_budget      the campaign closes: what is left becomes the refund
--
-- The ledger entries these functions write keep one identity at all times:
--   sum(shard remaining_cents) = funded - read_reserved + read_released_fraud - unspent_refund_pending
-- ('funded' and 'read_released_fraud' are credits to the campaign's budget; the other two are debits.) The remainder
-- of funded cents that does not make a whole read sits in shard 0's remaining_cents, so it is refunded with the rest.
--
-- Locks are always taken in one order, so these functions cannot deadlock one another:
--   OfferRedemption -> MailReadSession -> CampaignDelivery -> EarnTransaction -> AdCampaign -> CampaignBudgetShard
--
-- Additions to the spec, each reported in the pull request:
--   * release_campaign_read_slot and release_offer_redemption (the spec describes both steps and named no function).
--   * complete_campaign_read_session takes a seventh, defaulted argument, p_earn_eligible. The database cannot know a
--     resident's opt-in or whether mailbox_earn_rewards is on for their area; the server says so, and the default
--     (false) creates no reward.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Funding ──────────────────────────────────────────────────────────────
-- Leaves the campaign 'funded' with funded_at, the PaymentIntent, budget_total_cents and price_per_read_cents set.
-- Moving it on to 'scheduled' (after the creative check) is the server's step.
CREATE OR REPLACE FUNCTION public.initialize_campaign_budget_shards(
  p_campaign_id uuid, p_funded_cents bigint, p_price_per_read_cents integer, p_stripe_pi_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  c public."AdCampaign";
  l public."CampaignLedgerEntry";
  v_slots bigint; v_remainder bigint; v_shards integer; v_base bigint; v_extra integer;
BEGIN
  SELECT * INTO c FROM public."AdCampaign" WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_NOT_FOUND'); END IF;

  SELECT * INTO l FROM public."CampaignLedgerEntry" WHERE idempotency_key = 'fund:' || p_campaign_id;
  IF FOUND THEN
    IF l.amount_cents IS DISTINCT FROM p_funded_cents
      OR (l.metadata->>'price_per_read_cents')::integer IS DISTINCT FROM p_price_per_read_cents
      OR l.stripe_ref IS DISTINCT FROM p_stripe_pi_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'FUNDING_MISMATCH');
    END IF;
    RETURN jsonb_build_object('success', true, 'changed', false, 'campaign_id', p_campaign_id,
      'funded_cents', l.amount_cents, 'price_per_read_cents', p_price_per_read_cents,
      'total_slots', (l.metadata->>'total_slots')::bigint, 'shard_count', (l.metadata->>'shard_count')::integer,
      'remainder_cents', (l.metadata->>'remainder_cents')::bigint, 'status', c.status);
  END IF;

  IF p_funded_cents IS NULL OR p_funded_cents <= 0 OR p_price_per_read_cents IS NULL OR p_price_per_read_cents <= 0
    OR p_stripe_pi_id IS NULL OR p_stripe_pi_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_FUNDING');
  END IF;
  IF c.status NOT IN ('draft', 'funding_pending', 'funded') THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_STATUS', 'status', c.status);
  END IF;
  IF c.resident_reward_cents > p_price_per_read_cents THEN
    RETURN jsonb_build_object('success', false, 'error', 'REWARD_EXCEEDS_PRICE');
  END IF;
  IF EXISTS (SELECT FROM public."CampaignBudgetShard" WHERE campaign_id = p_campaign_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'SHARDS_EXIST');
  END IF;

  v_slots := p_funded_cents / p_price_per_read_cents;
  IF v_slots > 2000000000 THEN RETURN jsonb_build_object('success', false, 'error', 'INVALID_FUNDING'); END IF;
  v_remainder := p_funded_cents - v_slots * p_price_per_read_cents;
  v_shards := CASE WHEN v_slots < 32 THEN 1 ELSE 16 END;
  v_base := v_slots / v_shards;
  v_extra := (v_slots % v_shards)::integer;

  -- Shard i holds floor(slots / n) slots, plus one for the first (slots mod n) shards; shard 0 also holds the cents
  -- that do not make a whole read.
  INSERT INTO public."CampaignBudgetShard" (campaign_id, shard_idx, remaining_slots, remaining_cents)
  SELECT p_campaign_id, i,
    v_base + CASE WHEN i < v_extra THEN 1 ELSE 0 END,
    (v_base + CASE WHEN i < v_extra THEN 1 ELSE 0 END) * p_price_per_read_cents + CASE WHEN i = 0 THEN v_remainder ELSE 0 END
  FROM generate_series(0, v_shards - 1) AS i;

  INSERT INTO public."CampaignLedgerEntry" (campaign_id, entry_type, amount_cents, direction, stripe_ref,
    idempotency_key, metadata)
  VALUES (p_campaign_id, 'funded', p_funded_cents, 'credit', p_stripe_pi_id, 'fund:' || p_campaign_id,
    jsonb_build_object('price_per_read_cents', p_price_per_read_cents, 'total_slots', v_slots,
      'shard_count', v_shards, 'remainder_cents', v_remainder));

  UPDATE public."AdCampaign"
  SET status = 'funded', funded_at = coalesce(funded_at, now()), stripe_payment_intent_id = p_stripe_pi_id,
      budget_total_cents = p_funded_cents, price_per_read_cents = p_price_per_read_cents, updated_at = now()
  WHERE id = p_campaign_id;

  RETURN jsonb_build_object('success', true, 'changed', true, 'campaign_id', p_campaign_id,
    'funded_cents', p_funded_cents, 'price_per_read_cents', p_price_per_read_cents, 'total_slots', v_slots,
    'shard_count', v_shards, 'remainder_cents', v_remainder, 'status', 'funded');
END $$;

-- ── 2. A read ───────────────────────────────────────────────────────────────
-- Closes the session with the dwell the server can vouch for: LEAST(time since the session started, the client's
-- active time). A read is verified, and billed, only when all of these hold: dwell of at least 8 seconds, at least
-- one heartbeat, a home delivery not yet verified or billed and still live, a campaign that is 'active' (or still
-- 'dispatching'), a reader who is not suspended from Earn, and a slot left in the budget. `verified_read` says whether
-- it was; `reason` says why not. A campaign to the business's own customers has no budget: its reads are verified and
-- never billed.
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
  SELECT * INTO c FROM public."AdCampaign" WHERE id = d.campaign_id;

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
    -- Mark the campaign for the metrics rollup before any shard is locked (the lock order above). The row is
    -- written only when the mark is not already set, so a morning of reads touches it about once a minute.
    UPDATE public."AdCampaign" SET metrics_dirty = true WHERE id = c.id AND metrics_dirty = false;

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

-- ── 3. A read that failed review ────────────────────────────────────────────
-- Puts a billed read's slot and cents back in the shard they came from, writes 'read_released_fraud', rejects the
-- read's pending reward if it has one, and takes the read out of the delivery's funnel. The same delivery can never
-- be billed again. Refused once the reward is paid, or once the campaign's budget is settled (the cents have left
-- for the refund by then).
CREATE OR REPLACE FUNCTION public.release_campaign_read_slot(p_delivery_id uuid, p_reason text DEFAULT 'fraud')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  d public."CampaignDelivery";
  c public."AdCampaign";
  r public."CampaignLedgerEntry";
  e public."EarnTransaction";
  v_shard smallint;
BEGIN
  SELECT * INTO d FROM public."CampaignDelivery" WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'DELIVERY_NOT_FOUND'); END IF;
  SELECT * INTO r FROM public."CampaignLedgerEntry" WHERE idempotency_key = 'read_reserved:' || d.id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'READ_NOT_RESERVED'); END IF;

  SELECT * INTO e FROM public."EarnTransaction" WHERE delivery_id = d.id AND campaign_id = d.campaign_id FOR UPDATE;

  IF EXISTS (SELECT FROM public."CampaignLedgerEntry" WHERE idempotency_key = 'read_released:' || d.id) THEN
    RETURN jsonb_build_object('success', true, 'changed', false, 'delivery_id', d.id, 'campaign_id', d.campaign_id,
      'released_cents', r.amount_cents, 'earn_transaction_id', e.id);
  END IF;
  IF e.id IS NOT NULL AND e.status = 'paid' THEN
    RETURN jsonb_build_object('success', false, 'error', 'REWARD_ALREADY_PAID', 'earn_transaction_id', e.id);
  END IF;
  IF EXISTS (SELECT FROM public."CampaignLedgerEntry" WHERE campaign_id = d.campaign_id AND delivery_id = d.id
      AND entry_type = 'read_settled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'READ_ALREADY_SETTLED');
  END IF;

  SELECT * INTO c FROM public."AdCampaign" WHERE id = d.campaign_id FOR NO KEY UPDATE;
  IF c.settled_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_SETTLED');
  END IF;
  UPDATE public."AdCampaign" SET metrics_dirty = true WHERE id = c.id AND metrics_dirty = false;

  v_shard := coalesce((r.metadata->>'shard_idx')::smallint, 0);
  UPDATE public."CampaignBudgetShard"
  SET remaining_slots = remaining_slots + 1, remaining_cents = remaining_cents + r.amount_cents, updated_at = now()
  WHERE campaign_id = d.campaign_id AND shard_idx = v_shard;
  IF NOT FOUND THEN
    INSERT INTO public."CampaignBudgetShard" (campaign_id, shard_idx, remaining_slots, remaining_cents)
    VALUES (d.campaign_id, v_shard, 1, r.amount_cents);
  END IF;

  INSERT INTO public."CampaignLedgerEntry" (campaign_id, entry_type, amount_cents, direction, delivery_id,
    earn_transaction_id, idempotency_key, metadata)
  VALUES (d.campaign_id, 'read_released_fraud', r.amount_cents, 'credit', d.id, e.id, 'read_released:' || d.id,
    jsonb_build_object('shard_idx', v_shard, 'reason', p_reason));

  IF e.id IS NOT NULL THEN
    UPDATE public."EarnTransaction"
    SET status = 'rejected', review_reason = coalesce(p_reason, review_reason), reviewed_at = now()
    WHERE id = e.id;
  END IF;

  UPDATE public."CampaignDelivery"
  SET verified_read_at = NULL, status = CASE WHEN status = 'verified_read' THEN 'opened' ELSE status END
  WHERE id = d.id;

  RETURN jsonb_build_object('success', true, 'changed', true, 'delivery_id', d.id, 'campaign_id', d.campaign_id,
    'released_cents', r.amount_cents, 'shard_idx', v_shard, 'earn_transaction_id', e.id);
END $$;

-- ── 4. Coupon: hold for a checkout ──────────────────────────────────────────
-- A clipped (or legacy 'pending') coupon, or one whose earlier hold ran out, is held for p_hold_minutes (1 to 60) and
-- bound to the PaymentIntent. p_user_id is whoever clipped it or a verified member of the coupon's home. The same PaymentIntent asking again keeps its hold and its deadline.
CREATE OR REPLACE FUNCTION public.reserve_offer_redemption(
  p_redemption_id uuid, p_user_id uuid, p_payment_intent_id text, p_hold_minutes integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  r public."OfferRedemption";
  v_offer_expires timestamptz;
  v_now timestamptz := clock_timestamp();
  v_until timestamptz := clock_timestamp() + make_interval(mins => LEAST(GREATEST(coalesce(p_hold_minutes, 10), 1), 60));
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;
  -- A home has one coupon per campaign, so whoever clipped it and every verified member of that home may use it.
  IF r.user_id IS DISTINCT FROM p_user_id AND NOT (r.home_id IS NOT NULL AND EXISTS (
      SELECT FROM public."HomeOccupancy" ho WHERE ho.home_id = r.home_id AND ho.user_id = p_user_id
        AND ho.is_active = true AND ho.verification_status = 'verified')) THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_YOURS');
  END IF;

  IF r.status = 'redeemed' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REDEEMED', 'redeemed_at', r.redeemed_at);
  END IF;
  IF r.status = 'reserved' AND r.reserved_until > v_now THEN
    IF p_payment_intent_id IS NOT NULL AND r.reserved_payment_intent_id = p_payment_intent_id THEN
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_RESERVED', 'reserved_until', r.reserved_until);
  END IF;
  IF r.status NOT IN ('clipped', 'pending', 'reserved') THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_REDEEMABLE', 'status', r.status);
  END IF;

  SELECT o.expires_at INTO v_offer_expires FROM public."EarnOffer" o WHERE o.id = r.offer_id;
  IF v_offer_expires IS NOT NULL AND v_offer_expires <= v_now THEN
    UPDATE public."OfferRedemption" SET status = 'expired', reserved_until = NULL, reserved_payment_intent_id = NULL
    WHERE id = r.id;
    RETURN jsonb_build_object('success', false, 'error', 'EXPIRED', 'expires_at', v_offer_expires);
  END IF;

  UPDATE public."OfferRedemption"
  SET status = 'reserved', reserved_until = v_until, reserved_payment_intent_id = p_payment_intent_id
  WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('success', true, 'changed', true, 'redemption', to_jsonb(r));
END $$;

-- ── 5. Coupon: checkout abandoned ───────────────────────────────────────────
-- Back to 'clipped'. With a PaymentIntent given, only that checkout's hold is released, so a late cancel cannot drop
-- a hold a newer checkout took.
CREATE OR REPLACE FUNCTION public.release_offer_redemption(p_redemption_id uuid, p_payment_intent_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."OfferRedemption";
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;
  IF r.status <> 'reserved' THEN
    RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
  END IF;
  IF p_payment_intent_id IS NOT NULL AND r.reserved_payment_intent_id IS DISTINCT FROM p_payment_intent_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'HELD_BY_ANOTHER_CHECKOUT',
      'reserved_until', r.reserved_until);
  END IF;
  UPDATE public."OfferRedemption"
  SET status = 'clipped', reserved_until = NULL, reserved_payment_intent_id = NULL
  WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('success', true, 'changed', true, 'redemption', to_jsonb(r));
END $$;

-- ── 6. Coupon: spent ────────────────────────────────────────────────────────
-- Online (p_verified_by_user_id NULL): the coupon must be 'reserved'; the payment is already captured, so a hold that
-- ran out meanwhile still burns. In store (p_verified_by_user_id set): the coupon must be 'clipped' or 'pending', or
-- 'reserved' with a hold that has run out, and its offer must not have expired. Of two calls at once exactly one
-- answers changed = true; the other answers ALREADY_REDEEMED with the time (or, for the same payment, the same
-- success again).
CREATE OR REPLACE FUNCTION public.burn_offer_redemption(
  p_redemption_id uuid, p_payment_id uuid, p_order_total_cents integer, p_discount_cents integer,
  p_verified_by_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  r public."OfferRedemption";
  v_offer_expires timestamptz;
  v_now timestamptz := clock_timestamp();
  v_in_store boolean := p_verified_by_user_id IS NOT NULL;
BEGIN
  SELECT * INTO r FROM public."OfferRedemption" WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'REDEMPTION_NOT_FOUND'); END IF;

  IF r.status = 'redeemed' THEN
    IF p_payment_id IS NOT NULL AND r.payment_id = p_payment_id THEN
      RETURN jsonb_build_object('success', true, 'changed', false, 'redemption', to_jsonb(r));
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REDEEMED', 'redeemed_at', r.redeemed_at);
  END IF;
  IF coalesce(p_order_total_cents, 0) < 0 OR coalesce(p_discount_cents, 0) < 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT');
  END IF;

  IF v_in_store THEN
    IF r.status = 'reserved' AND r.reserved_until > v_now THEN
      RETURN jsonb_build_object('success', false, 'error', 'RESERVED_FOR_CHECKOUT', 'reserved_until', r.reserved_until);
    END IF;
    IF r.status NOT IN ('clipped', 'pending', 'reserved') THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_REDEEMABLE', 'status', r.status);
    END IF;
    SELECT o.expires_at INTO v_offer_expires FROM public."EarnOffer" o WHERE o.id = r.offer_id;
    IF v_offer_expires IS NOT NULL AND v_offer_expires <= v_now THEN
      UPDATE public."OfferRedemption" SET status = 'expired', reserved_until = NULL, reserved_payment_intent_id = NULL
      WHERE id = r.id;
      RETURN jsonb_build_object('success', false, 'error', 'EXPIRED', 'expires_at', v_offer_expires);
    END IF;
  ELSIF r.status <> 'reserved' THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_RESERVED', 'status', r.status);
  END IF;

  UPDATE public."OfferRedemption"
  SET status = 'redeemed', redeemed_at = v_now, payment_id = p_payment_id,
      order_total_cents = p_order_total_cents, discount_applied_cents = p_discount_cents,
      order_total = p_order_total_cents / 100.0, discount_applied = p_discount_cents / 100.0,
      verified_by_user_id = p_verified_by_user_id,
      redemption_type = CASE WHEN v_in_store THEN 'in_store_qr' ELSE 'in_app_order' END,
      reserved_until = NULL
  WHERE id = r.id RETURNING * INTO r;

  IF r.delivery_id IS NOT NULL THEN
    UPDATE public."CampaignDelivery"
    SET redeemed_at = coalesce(redeemed_at, v_now),
        status = CASE WHEN status IN ('dismissed', 'suppressed') THEN status ELSE 'redeemed' END
    WHERE id = r.delivery_id;
  END IF;
  IF r.campaign_id IS NOT NULL THEN
    UPDATE public."AdCampaign" SET metrics_dirty = true WHERE id = r.campaign_id AND metrics_dirty = false;
  END IF;

  RETURN jsonb_build_object('success', true, 'changed', true, 'in_store', v_in_store, 'redemption', to_jsonb(r));
END $$;

-- ── 7. The campaign closes ──────────────────────────────────────────────────
-- Refused while any of the campaign's rewards is still unresolved ('pending', 'verified' or 'under_review'): each of
-- those is either paid or released first. Then every shard is emptied in one transaction, what they held becomes the
-- refund ('unspent_refund_pending', keyed once per campaign), settled_at is set and the campaign is 'settling'.
-- refund_cents is what the refund worker sends back to the card; calling again returns the same number.
CREATE OR REPLACE FUNCTION public.settle_campaign_unspent_budget(p_campaign_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  c public."AdCampaign";
  v_refund bigint; v_slots bigint; v_pending integer; v_clears timestamptz;
  v_funded bigint; v_reserved bigint; v_released bigint;
BEGIN
  SELECT * INTO c FROM public."AdCampaign" WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_NOT_FOUND'); END IF;

  SELECT coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'funded'), 0),
         coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_reserved'), 0),
         coalesce(sum(amount_cents) FILTER (WHERE entry_type = 'read_released_fraud'), 0)
  INTO v_funded, v_reserved, v_released
  FROM public."CampaignLedgerEntry" WHERE campaign_id = p_campaign_id;

  IF c.settled_at IS NOT NULL THEN
    SELECT coalesce(sum(amount_cents), 0) INTO v_refund FROM public."CampaignLedgerEntry"
    WHERE idempotency_key = 'unspent_refund:' || p_campaign_id;
    RETURN jsonb_build_object('success', true, 'changed', false, 'campaign_id', p_campaign_id,
      'refund_cents', v_refund, 'funded_cents', v_funded, 'spent_cents', v_reserved - v_released,
      'stripe_payment_intent_id', c.stripe_payment_intent_id, 'stripe_charge_id', c.stripe_charge_id,
      'status', c.status, 'settled_at', c.settled_at);
  END IF;
  IF v_funded = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'NOT_FUNDED', 'status', c.status); END IF;
  IF c.status = 'disputed' THEN RETURN jsonb_build_object('success', false, 'error', 'CAMPAIGN_DISPUTED'); END IF;

  SELECT count(*), max(clearing_ends_at) INTO v_pending, v_clears FROM public."EarnTransaction"
  WHERE campaign_id = p_campaign_id AND status IN ('pending', 'verified', 'under_review');
  IF v_pending > 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'REWARDS_PENDING', 'pending_rewards', v_pending,
      'clearing_ends_at', v_clears);
  END IF;

  PERFORM 1 FROM public."CampaignBudgetShard" WHERE campaign_id = p_campaign_id ORDER BY shard_idx FOR UPDATE;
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

-- ── Privileges: the server only ─────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.initialize_campaign_budget_shards(uuid, bigint, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_campaign_read_session(uuid, uuid, integer, text, integer, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_campaign_read_slot(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_offer_redemption(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_campaign_unspent_budget(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.initialize_campaign_budget_shards(uuid, bigint, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_campaign_read_session(uuid, uuid, integer, text, integer, jsonb, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_campaign_read_slot(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_offer_redemption(uuid, uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_offer_redemption(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.burn_offer_redemption(uuid, uuid, integer, integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_campaign_unspent_budget(uuid) TO service_role;

COMMIT;
