-- Backwards compatible: yes. New bodies for six existing functions with the same names, arguments and privileges
-- (credit_loyalty_card, reverse_loyalty_credit, restore_loyalty_reward, apply_gift_card_txn, and the trigger functions
-- business_gift_card_ledger_guard and user_phone_change_clears_proof), one new trigger and its function on
-- "BusinessGiftCard", one new partial index on "BusinessOrder", and TRUNCATE taken from service_role on
-- "BusinessGiftCardLedger". No table, column, row or policy changes. A backend from before this change keeps working:
-- every answer it reads keeps its keys (reverse_loyalty_credit gains rewards_expired), and the one new refusal
-- (apply_gift_card_txn 'hold' answers ORDER_CLOSED for an order that already ended) is treated by that backend as any
-- other refused hold: the checkout fails and nothing is held. No server code truncates the ledger or deletes a gift card.
--
-- Repairs to 20261219080114_phase_c1_schema_and_rpcs.sql and 20261219093817_phase_c1_gift_ledger_delete_guard.sql
-- found in review (those files are applied and are not edited):
--
--   1. reverse_loyalty_credit turned a reward that had run out back into progress. Rewards run out lazily
--      (rewards_available stays above 0 after last_earned_at + reward_expires_days); crediting and redeeming check for
--      that, a refund did not. A refund after the expiry left the card one small sale short of a new reward. It now
--      removes run-out rewards first, as credit_loyalty_card does, and says how many (rewards_expired).
--   2. An order that ended before its reward was taken or its gift card's money was set aside could still have both
--      taken afterwards, with nothing left to give them back (the server settles an ended order once it ended, and a
--      slow checkout could reach the two steps after that). restore_loyalty_reward now remembers an order that holds
--      no reward as given back, so consume_loyalty_reward refuses it afterwards (REWARD_ALREADY_RESTORED), and
--      apply_gift_card_txn refuses a hold for an order that is declined, cancelled, expired, completed or a no-show
--      (ORDER_CLOSED).
--   3. business_gift_card_ledger_guard let a ledger row's order, payment or person be pointed somewhere else. They
--      may only empty, as its comment said (what they pointed to was deleted).
--   4. A partial index the pickup-slot counts can use: they count orders still at the card (pending_payment) too,
--      which idx_business_order_scheduled_upcoming leaves out.
--   5. Smaller ones. A reward turned back into progress by a refund is worth the target it was earned against, not
--      the program's target now (credits remember their target from here on; one raised from 5 to 20 no longer leaves
--      19 of 20 after a one-stamp refund). apply_gift_card_txn refuses an order id on issue and void, which belong to
--      no order. Clearing phone_number always clears its proof. service_role can no longer TRUNCATE the ledger, which
--      the delete guard's row trigger does not see. A gift card that was issued is not deleted on its own: its ledger
--      would go with it, and with that the record of what it paid for.
--
-- The new index reads "BusinessOrder" once under its lock; the table is small and lock_timeout bounds the wait.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Loyalty ──────────────────────────────────────────────────────────────

/* As 20261219080114, and each credit now remembers the target it was counted against ('target'), so a refund knows
   what a reward earned then is worth (reverse_loyalty_credit). Answers as before. The program's row is read
   FOR SHARE, held until the credit is done: a change to the program waits for a credit under way, and a later
   migration that guards the program's kind against a credit at the same moment keeps that when this file runs after
   it. */
CREATE OR REPLACE FUNCTION public.credit_loyalty_card(p_business_user_id uuid, p_user_id uuid, p_source_ref text, p_order_subtotal_cents integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_ref text := btrim(p_source_ref);
  v_now timestamptz := now();
  p "BusinessLoyaltyProgram"; c "CustomerLoyaltyCard";
  v_card_id uuid; v_amount integer; v_total bigint; v_earned integer; v_expired integer := 0;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'credit_loyalty_card: p_business_user_id and p_user_id are required'; END IF;
  IF v_ref IS NULL OR char_length(v_ref) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'credit_loyalty_card: p_source_ref must be 1 to 120 characters'; END IF;
  IF p_order_subtotal_cents IS NULL OR p_order_subtotal_cents < 0 THEN
    RAISE EXCEPTION 'credit_loyalty_card: p_order_subtotal_cents must be 0 or more'; END IF;
  IF p_user_id = p_business_user_id THEN
    RETURN jsonb_build_object('ok', true, 'credited', false, 'reason', 'OWN_BUSINESS', 'rewards_earned', 0, 'rewards_expired', 0, 'card', NULL);
  END IF;

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id FOR SHARE;
  IF NOT FOUND OR NOT p.is_active THEN
    RETURN jsonb_build_object('ok', true, 'credited', false, 'reason', 'NO_ACTIVE_PROGRAM', 'rewards_earned', 0, 'rewards_expired', 0, 'card', NULL);
  END IF;

  SELECT k.id INTO v_card_id FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id;
  IF p_order_subtotal_cents < p.min_order_cents THEN
    RETURN jsonb_build_object('ok', true, 'credited', false, 'reason', 'BELOW_MINIMUM', 'rewards_earned', 0, 'rewards_expired', 0,
      'card', public.loyalty_card_json(v_card_id));
  END IF;

  -- The card, made if this is the first credit, then locked: two credits of one card wait here in turn.
  INSERT INTO "CustomerLoyaltyCard" (program_id, business_user_id, user_id) VALUES (p.id, p_business_user_id, p_user_id)
    ON CONFLICT (business_user_id, user_id) DO NOTHING;
  SELECT * INTO c FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id FOR UPDATE;

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(c.recent_events) AS t(e) WHERE t.e->>'kind' = 'credit' AND t.e->>'ref' = v_ref) THEN
    RETURN jsonb_build_object('ok', true, 'credited', false, 'reason', 'ALREADY_CREDITED', 'rewards_earned', 0, 'rewards_expired', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;

  -- Rewards that ran out stay gone: this credit moves last_earned_at, which would otherwise bring them back.
  IF p.reward_expires_days IS NOT NULL AND c.rewards_available > 0 AND c.last_earned_at IS NOT NULL
     AND c.last_earned_at + make_interval(days => p.reward_expires_days) <= v_now THEN
    v_expired := c.rewards_available;
  END IF;

  v_amount := CASE WHEN p.program_kind = 'stamps' THEN 1 ELSE p_order_subtotal_cents END;
  v_total := c.progress_value::bigint + v_amount;
  v_earned := (v_total / p.target_value)::integer;

  UPDATE "CustomerLoyaltyCard" k SET
    progress_value = (v_total % p.target_value)::integer,
    rewards_available = k.rewards_available - v_expired + v_earned,
    lifetime_earned = k.lifetime_earned + v_earned,
    recent_events = public.loyalty_events_append(k.recent_events, jsonb_build_object('ref', v_ref, 'kind', 'credit',
      'unit', p.program_kind, 'amount', v_amount, 'rewards', v_earned, 'target', p.target_value, 'at', v_now)),
    last_earned_at = v_now, updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'credited', true, 'reason', NULL, 'rewards_earned', v_earned, 'rewards_expired', v_expired,
    'card', public.loyalty_card_json(c.id));
END $function$;

/* Takes back the credit one source gave (a full refund), once. The amount that credit added comes off the card's
   progress; when that goes below 0, a reward that is still unused is turned back into progress, and when there is
   none left to turn back the progress stops at 0: a reward already redeemed is never taken away and nothing goes
   negative. A reward that has run out (reward_expires_days after the card last earned) is not an unused reward: those
   are removed first, as a credit removes them, and are never turned back. A reward turned back is worth the target
   the card's newest reward was earned against. Works whether or not the program is still on.
   Answers { ok: true, reversed, reason, rewards_removed, rewards_expired, card }:
     reversed true   reason null (or PROGRAM_CHANGED: the program counts differently now, so the credit is only
                     marked reversed and the card's numbers stay as they are)
     reversed false  reason ALREADY_REVERSED (a repeat), NOT_CREDITED (this ref never credited this card: the ref
                     is remembered as reversed, so a credit that arrives late for it is refused as ALREADY_CREDITED)
                     or NO_PROGRAM (the business has no program; nothing is remembered; card null)
   rewards_removed: rewards turned back into progress. rewards_expired: rewards that had run out and were removed
   (never counted against lifetime_earned: they were earned). Bad arguments raise. */
CREATE OR REPLACE FUNCTION public.reverse_loyalty_credit(p_business_user_id uuid, p_user_id uuid, p_source_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_ref text := btrim(p_source_ref);
  v_now timestamptz := now();
  p "BusinessLoyaltyProgram"; c "CustomerLoyaltyCard";
  v_idx integer; v_event jsonb; v_total bigint; v_removed integer := 0; v_expired integer := 0; v_unit integer;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'reverse_loyalty_credit: p_business_user_id and p_user_id are required'; END IF;
  IF v_ref IS NULL OR char_length(v_ref) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'reverse_loyalty_credit: p_source_ref must be 1 to 120 characters'; END IF;

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id;
  IF NOT FOUND OR p_user_id = p_business_user_id THEN
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'NO_PROGRAM', 'rewards_removed', 0, 'rewards_expired', 0, 'card', NULL);
  END IF;

  INSERT INTO "CustomerLoyaltyCard" (program_id, business_user_id, user_id) VALUES (p.id, p_business_user_id, p_user_id)
    ON CONFLICT (business_user_id, user_id) DO NOTHING;
  SELECT * INTO c FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id FOR UPDATE;

  SELECT (t.ord - 1)::integer, t.e INTO v_idx, v_event
    FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'credit' AND t.e->>'ref' = v_ref
   ORDER BY t.ord DESC LIMIT 1;

  IF v_event IS NULL THEN
    -- A refund that got here before the credit: remember the ref, so the credit cannot land afterwards.
    UPDATE "CustomerLoyaltyCard" k SET
      recent_events = public.loyalty_events_append(k.recent_events, jsonb_build_object('ref', v_ref, 'kind', 'credit',
        'unit', p.program_kind, 'amount', 0, 'rewards', 0, 'at', v_now, 'reversed_at', v_now)),
      updated_at = v_now
    WHERE k.id = c.id;
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'NOT_CREDITED', 'rewards_removed', 0, 'rewards_expired', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;
  IF v_event ? 'reversed_at' THEN
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'ALREADY_REVERSED', 'rewards_removed', 0, 'rewards_expired', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;

  IF v_event->>'unit' IS DISTINCT FROM p.program_kind THEN
    UPDATE "CustomerLoyaltyCard" k SET
      recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text], v_event || jsonb_build_object('reversed_at', v_now)),
      updated_at = v_now
    WHERE k.id = c.id;
    RETURN jsonb_build_object('ok', true, 'reversed', true, 'reason', 'PROGRAM_CHANGED', 'rewards_removed', 0, 'rewards_expired', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;

  -- Rewards that ran out stay gone, as when the card is credited: one of them is never turned back into progress,
  -- which the next small sale would make a new reward of.
  IF p.reward_expires_days IS NOT NULL AND c.rewards_available > 0 AND c.last_earned_at IS NOT NULL
     AND c.last_earned_at + make_interval(days => p.reward_expires_days) <= v_now THEN
    v_expired := c.rewards_available;
  END IF;

  -- What one reward is worth as progress: the target the card's newest reward was earned against, when its credit
  -- says (credits from before this migration do not), else the program's target now.
  SELECT (t.e->>'target')::integer INTO v_unit
    FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'credit' AND NOT (t.e ? 'reversed_at') AND t.e->>'unit' = p.program_kind
     AND t.e->>'rewards' ~ '^[1-9][0-9]{0,8}$' AND t.e->>'target' ~ '^[1-9][0-9]{0,8}$'
   ORDER BY t.ord DESC LIMIT 1;
  v_unit := coalesce(v_unit, p.target_value);

  v_total := c.progress_value::bigint - coalesce((v_event->>'amount')::integer, 0);
  WHILE v_total < 0 AND c.rewards_available - v_expired - v_removed > 0 LOOP
    v_removed := v_removed + 1;
    v_total := v_total + v_unit;
  END LOOP;

  UPDATE "CustomerLoyaltyCard" k SET
    -- Under the target always: a target the owner lowered since never leaves more progress than one reward needs.
    progress_value = least(greatest(v_total, 0), p.target_value - 1)::integer,
    rewards_available = k.rewards_available - v_expired - v_removed,
    lifetime_earned = greatest(k.lifetime_earned - v_removed, 0),
    recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text], v_event || jsonb_build_object('reversed_at', v_now)),
    updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'reversed', true, 'reason', NULL, 'rewards_removed', v_removed, 'rewards_expired', v_expired,
    'card', public.loyalty_card_json(c.id));
END $function$;

/* Gives back the reward an order used (the order was declined, cancelled, expired or never paid for), once.
   Works whether or not the program is still on. Answers { ok: true, restored, reason, card }:
     restored true   reason null
     restored false  reason ALREADY_RESTORED (a repeat) or NOT_CONSUMED (this order holds no reward; card may be null)
   Only an order that has ended is given its reward back, so one that holds none is remembered as given back: a
   reward asked for it afterwards (a checkout that was slower than the order's end) is refused by
   consume_loyalty_reward as REWARD_ALREADY_RESTORED, instead of being taken with nothing left to return it. A repeat
   after that answers ALREADY_RESTORED. With no card at all there is no reward to take and nothing is remembered.
   Bad arguments raise. */
CREATE OR REPLACE FUNCTION public.restore_loyalty_reward(p_business_user_id uuid, p_user_id uuid, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_ref text := 'reward:' || p_order_id::text;
  v_now timestamptz := now();
  c "CustomerLoyaltyCard"; v_idx integer; v_event jsonb;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'restore_loyalty_reward: p_business_user_id, p_user_id and p_order_id are required'; END IF;

  SELECT * INTO c FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'restored', false, 'reason', 'NOT_CONSUMED', 'card', NULL); END IF;

  SELECT (t.ord - 1)::integer, t.e INTO v_idx, v_event
    FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'redeem' AND t.e->>'ref' = v_ref
   ORDER BY t.ord DESC LIMIT 1;
  IF v_event IS NULL THEN
    -- The order ended before its reward was taken: remember it as given back, so a reward cannot be taken for it
    -- afterwards (consume_loyalty_reward answers REWARD_ALREADY_RESTORED). A repeat finds this and writes nothing.
    UPDATE "CustomerLoyaltyCard" k SET
      recent_events = public.loyalty_events_append(k.recent_events, jsonb_build_object('ref', v_ref, 'kind', 'redeem',
        'at', v_now, 'restored_at', v_now)),
      updated_at = v_now
    WHERE k.id = c.id;
    RETURN jsonb_build_object('ok', true, 'restored', false, 'reason', 'NOT_CONSUMED', 'card', public.loyalty_card_json(c.id));
  END IF;
  IF v_event ? 'restored_at' THEN
    RETURN jsonb_build_object('ok', true, 'restored', false, 'reason', 'ALREADY_RESTORED', 'card', public.loyalty_card_json(c.id)); END IF;

  UPDATE "CustomerLoyaltyCard" k SET
    rewards_available = k.rewards_available + 1,
    lifetime_redeemed = greatest(k.lifetime_redeemed - 1, 0),
    recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text], v_event || jsonb_build_object('restored_at', v_now)),
    updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'restored', true, 'reason', NULL, 'card', public.loyalty_card_json(c.id));
END $function$;

-- ── 2. Gift cards ───────────────────────────────────────────────────────────

/* A ledger row is written once, by apply_gift_card_txn, and never rewritten. Only the links to an order, a payment
   or a person may empty when what they pointed to is deleted; none of them may be pointed anywhere else (an order's
   rows are what it held, kept and got back, and what makes it a paid order for a review). */
CREATE OR REPLACE FUNCTION public.business_gift_card_ledger_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(current_setting('pantopus.gift_card_txn', true), '') <> 'on' THEN
      RAISE EXCEPTION 'Gift card ledger rows are written only by apply_gift_card_txn' USING ERRCODE = 'PT409';
    END IF;
  ELSIF NEW.gift_card_id IS DISTINCT FROM OLD.gift_card_id OR NEW.business_user_id IS DISTINCT FROM OLD.business_user_id
     OR NEW.entry_kind IS DISTINCT FROM OLD.entry_kind OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.balance_after_cents IS DISTINCT FROM OLD.balance_after_cents
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NEW.order_id IS DISTINCT FROM OLD.order_id AND NEW.order_id IS NOT NULL)
     OR (NEW.payment_id IS DISTINCT FROM OLD.payment_id AND NEW.payment_id IS NOT NULL)
     OR (NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id AND NEW.actor_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Gift card ledger rows are never rewritten' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.business_gift_card_ledger_guard() FROM PUBLIC, anon, authenticated;

/* The ledger is never emptied either: the delete guard (business_gift_card_ledger_keep) is a row trigger, which a
   TRUNCATE does not fire. Rows that go with their card or business are removed by the tables' owner, not by
   service_role, so nothing the server does needs this. */
REVOKE TRUNCATE ON public."BusinessGiftCardLedger" FROM service_role;

/* A gift card that was issued is not deleted on its own: its ledger rows would go with it (they are kept only while
   their card is), and with them what the card paid for. One nobody paid for has no ledger and may go; and every card
   still goes with its business, whose own row is already gone by the time the cascade reaches its cards. */
CREATE OR REPLACE FUNCTION public.business_gift_card_keep()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF OLD.status <> 'pending_payment' AND EXISTS (SELECT 1 FROM "User" u WHERE u.id = OLD.business_user_id) THEN
    RAISE EXCEPTION 'A gift card that was issued is never deleted' USING ERRCODE = 'PT409';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public.business_gift_card_keep() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS business_gift_card_keep ON public."BusinessGiftCard";
CREATE TRIGGER business_gift_card_keep
  BEFORE DELETE ON public."BusinessGiftCard"
  FOR EACH ROW EXECUTE FUNCTION public.business_gift_card_keep();

/* The one way a gift card's balance changes: 20261219080114's function and its comment, with two refusals added.

   hold answers { ok: false, error: 'ORDER_CLOSED', status, balance_cents, order_status } and writes nothing for an
   order that is declined, cancelled, expired, completed or a no-show: money is set aside when an order is placed,
   and an ended order has already been asked to give back what it held (NOTHING_HELD, when this hold had not been
   written yet), so a hold written after that would stay on the card for good. A repeat of a hold that was written
   while the order was open still answers that row.

   issue and void belong to no order: p_order_id must be null for them, or the call raises as for any bad argument
   (an order id on such a row would count it among that order's rows). */
CREATE OR REPLACE FUNCTION public.apply_gift_card_txn(p_gift_card_id uuid, p_business_user_id uuid, p_entry_kind text,
  p_amount_cents integer, p_order_id uuid, p_payment_id uuid, p_actor_user_id uuid, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_key text := btrim(p_idempotency_key);
  v_now timestamptz := now();
  g "BusinessGiftCard"; e "BusinessGiftCardLedger";
  v_order_business uuid; v_order_status text; v_held integer := 0; v_captured boolean := false; v_refunded integer := 0;
  v_amount integer := p_amount_cents; v_delta integer; v_balance integer; v_status text;
BEGIN
  IF p_gift_card_id IS NULL OR p_business_user_id IS NULL THEN
    RAISE EXCEPTION 'apply_gift_card_txn: p_gift_card_id and p_business_user_id are required'; END IF;
  IF p_entry_kind IS NULL OR p_entry_kind NOT IN ('issue', 'hold', 'capture', 'release', 'refund_credit', 'void') THEN
    RAISE EXCEPTION 'apply_gift_card_txn: % is not an entry kind', coalesce(p_entry_kind, 'null'); END IF;
  IF v_key IS NULL OR char_length(v_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'apply_gift_card_txn: p_idempotency_key must be 1 to 200 characters'; END IF;
  IF p_amount_cents IS NOT NULL AND p_amount_cents <= 0 AND NOT (p_entry_kind = 'void' AND p_amount_cents = 0) THEN
    RAISE EXCEPTION 'apply_gift_card_txn: p_amount_cents must be positive'; END IF;
  IF p_amount_cents IS NULL AND p_entry_kind IN ('hold', 'refund_credit') THEN
    RAISE EXCEPTION 'apply_gift_card_txn: % needs p_amount_cents', p_entry_kind; END IF;
  IF p_order_id IS NULL AND p_entry_kind IN ('hold', 'capture', 'release', 'refund_credit') THEN
    RAISE EXCEPTION 'apply_gift_card_txn: % needs p_order_id', p_entry_kind; END IF;
  IF p_order_id IS NOT NULL AND p_entry_kind IN ('issue', 'void') THEN
    RAISE EXCEPTION 'apply_gift_card_txn: % takes no p_order_id', p_entry_kind; END IF;

  -- Everything that touches a card waits here in turn.
  SELECT * INTO g FROM "BusinessGiftCard" c WHERE c.id = p_gift_card_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'GIFT_CARD_NOT_FOUND'); END IF;
  -- Closed loop: a card is good only at the business that issued it.
  IF g.business_user_id <> p_business_user_id THEN RETURN jsonb_build_object('ok', false, 'error', 'WRONG_BUSINESS'); END IF;

  SELECT * INTO e FROM "BusinessGiftCardLedger" l WHERE l.gift_card_id = g.id AND l.idempotency_key = v_key;
  IF FOUND THEN
    IF e.entry_kind <> p_entry_kind
       OR (p_order_id IS NOT NULL AND e.order_id IS NOT NULL AND e.order_id <> p_order_id)
       OR (p_amount_cents IS NOT NULL AND p_entry_kind <> 'capture' AND abs(e.amount_cents) <> p_amount_cents) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_KEY_REUSED', 'status', g.status,
        'balance_cents', g.balance_cents, 'entry', to_jsonb(e));
    END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'entry', to_jsonb(e), 'card', public.business_gift_card_json(g.id));
  END IF;

  IF p_order_id IS NOT NULL THEN
    -- Read after the card's lock: whatever ended this order and then asked for its money back either waited
    -- here behind this call, or finished first, and then the order reads as ended below.
    SELECT o.business_user_id, o.status INTO v_order_business, v_order_status FROM "BusinessOrder" o WHERE o.id = p_order_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_order_business <> g.business_user_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'WRONG_BUSINESS', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    -- What this order holds on this card (holds less releases; after a capture, what it captured), whether it was
    -- captured, and what it has got back since.
    SELECT coalesce(-sum(l.amount_cents) FILTER (WHERE l.entry_kind IN ('hold', 'release')), 0)::integer,
           coalesce(bool_or(l.entry_kind = 'capture'), false),
           coalesce(sum(l.amount_cents) FILTER (WHERE l.entry_kind = 'refund_credit'), 0)::integer
      INTO v_held, v_captured, v_refunded
      FROM "BusinessGiftCardLedger" l WHERE l.gift_card_id = g.id AND l.order_id = p_order_id;
  END IF;

  IF p_entry_kind = 'issue' THEN
    IF g.status <> 'pending_payment' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CARD_NOT_PENDING', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_amount IS NOT NULL AND v_amount <> g.initial_cents THEN
      RETURN jsonb_build_object('ok', false, 'error', 'AMOUNT_MISMATCH', 'status', g.status, 'balance_cents', g.balance_cents,
        'expected_cents', g.initial_cents); END IF;
    v_delta := g.initial_cents;

  ELSIF p_entry_kind = 'hold' THEN
    IF v_order_status IN ('declined', 'cancelled', 'expired', 'completed', 'no_show') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_CLOSED', 'status', g.status, 'balance_cents', g.balance_cents,
        'order_status', v_order_status); END IF;
    IF g.status IN ('pending_payment', 'voided') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CARD_NOT_ACTIVE', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_captured THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CAPTURED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF g.balance_cents < v_amount THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INSUFFICIENT_BALANCE', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    v_delta := -v_amount;

  ELSIF p_entry_kind = 'capture' THEN
    IF v_captured THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CAPTURED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_held <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOTHING_HELD', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_amount IS NOT NULL AND v_amount <> v_held THEN
      RETURN jsonb_build_object('ok', false, 'error', 'AMOUNT_MISMATCH', 'status', g.status, 'balance_cents', g.balance_cents,
        'expected_cents', v_held); END IF;
    v_delta := 0;

  ELSIF p_entry_kind = 'release' THEN
    IF g.status = 'voided' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CARD_VOIDED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_captured THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_ALREADY_CAPTURED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_held <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOTHING_HELD', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    v_amount := coalesce(v_amount, v_held);
    IF v_amount > v_held THEN
      RETURN jsonb_build_object('ok', false, 'error', 'AMOUNT_EXCEEDS_HOLD', 'status', g.status, 'balance_cents', g.balance_cents,
        'held_cents', v_held); END IF;
    v_delta := v_amount;

  ELSIF p_entry_kind = 'refund_credit' THEN
    IF g.status = 'voided' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CARD_VOIDED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF NOT v_captured THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NOT_CAPTURED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_amount > v_held - v_refunded THEN
      RETURN jsonb_build_object('ok', false, 'error', 'AMOUNT_EXCEEDS_CAPTURED', 'status', g.status, 'balance_cents', g.balance_cents,
        'refundable_cents', v_held - v_refunded); END IF;
    v_delta := v_amount;

  ELSE -- void
    IF g.status = 'voided' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CARD_VOIDED', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF EXISTS (SELECT 1 FROM "BusinessGiftCardLedger" l WHERE l.gift_card_id = g.id AND l.order_id IS NOT NULL
                GROUP BY l.order_id
               HAVING NOT bool_or(l.entry_kind = 'capture')
                  AND coalesce(-sum(l.amount_cents) FILTER (WHERE l.entry_kind IN ('hold', 'release')), 0) > 0) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'HAS_OPEN_HOLDS', 'status', g.status, 'balance_cents', g.balance_cents); END IF;
    IF v_amount IS NOT NULL AND v_amount <> g.balance_cents THEN
      RETURN jsonb_build_object('ok', false, 'error', 'AMOUNT_MISMATCH', 'status', g.status, 'balance_cents', g.balance_cents,
        'expected_cents', g.balance_cents); END IF;
    v_delta := -g.balance_cents;
  END IF;

  v_balance := g.balance_cents + v_delta;
  v_status := CASE WHEN p_entry_kind = 'void' THEN 'voided'
                   WHEN p_entry_kind = 'capture' THEN g.status
                   WHEN v_balance = 0 THEN 'depleted' ELSE 'active' END;

  PERFORM set_config('pantopus.gift_card_txn', 'on', true);
  INSERT INTO "BusinessGiftCardLedger" (gift_card_id, business_user_id, entry_kind, amount_cents, balance_after_cents,
    order_id, payment_id, actor_user_id, idempotency_key, created_at)
  VALUES (g.id, g.business_user_id, p_entry_kind, v_delta, v_balance, p_order_id, p_payment_id, p_actor_user_id, v_key, v_now)
  RETURNING * INTO e;
  UPDATE "BusinessGiftCard" c SET balance_cents = v_balance, status = v_status, updated_at = v_now WHERE c.id = g.id;
  PERFORM set_config('pantopus.gift_card_txn', 'off', true);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'entry', to_jsonb(e), 'card', public.business_gift_card_json(g.id));
END $function$;

-- ── 3. Pickup times ─────────────────────────────────────────────────────────

-- What a pickup time's limit counts (place_scheduled_business_order, business_pickup_slot_counts): an order still at
-- the card holds its time too, and idx_business_order_scheduled_upcoming leaves those out, so it could not be used.
-- The location is last: it is compared with IS NOT DISTINCT FROM, which an index reads but cannot seek on.
CREATE INDEX IF NOT EXISTS idx_business_order_slot_counts
  ON public."BusinessOrder" (business_user_id, scheduled_for_at, location_id)
  WHERE scheduled_for_at IS NOT NULL AND status IN ('pending_payment', 'placed', 'accepted', 'preparing');

-- ── 4. A proven phone number ────────────────────────────────────────────────

/* As 20261219080114, and an account with no number never keeps a proof: clearing phone_number clears the proof and
   its hash whatever else the same write sets. */
CREATE OR REPLACE FUNCTION public.user_phone_change_clears_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.phone_number IS NULL
     OR (NEW.phone_number IS DISTINCT FROM OLD.phone_number
         AND NEW.phone_verified_at IS NOT DISTINCT FROM OLD.phone_verified_at) THEN
    NEW.phone_verified_at := NULL;
    NEW.phone_e164_hash := NULL;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.user_phone_change_clears_proof() FROM PUBLIC, anon, authenticated;

-- ── 5. Only the server calls these ──────────────────────────────────────────

REVOKE ALL ON FUNCTION public.credit_loyalty_card(uuid, uuid, text, integer), public.reverse_loyalty_credit(uuid, uuid, text),
  public.restore_loyalty_reward(uuid, uuid, uuid),
  public.apply_gift_card_txn(uuid, uuid, text, integer, uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_loyalty_card(uuid, uuid, text, integer), public.reverse_loyalty_credit(uuid, uuid, text),
  public.restore_loyalty_reward(uuid, uuid, uuid),
  public.apply_gift_card_txn(uuid, uuid, text, integer, uuid, uuid, uuid, text)
  TO service_role;

COMMIT;
