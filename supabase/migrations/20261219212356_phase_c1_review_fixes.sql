-- Backwards compatible: yes. Additive only: one CHECK on "BusinessOrder" that no row the deployed server writes can
-- break (it never names a gift card that pays nothing), two columns on "BusinessGiftCard" the deployed server never
-- reads (one nullable, one defaulted), a trigger that refuses only a change the deployed server already refuses, and
-- credit_loyalty_card with the same arguments and answers. No new table.
--
-- Phase C1 review fixes (PRs #6170, #6179, #6185).
--
--  1. BusinessOrder: an order that names a gift card has the card pay something. (A paid amount with no card named
--     stays legal: the card's link empties when the card is deleted.)
--  2. BusinessGiftCard: who is sending a card's code email right now, so two callers at the same moment send one
--     email; and a mark for a card whose buyer deleted their account before its email went, so its words and address
--     are erased as soon as it has.
--  3. Punch cards: a program's kind (stamps or spend) can't change while a card has progress or a reward on it, also
--     when a credit lands at the same moment. Both count in the same column.

BEGIN;

SET LOCAL lock_timeout = '10s';

-- ── 1. An order's gift card pays something ──────────────────────────────────

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_gift_card_pays;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_gift_card_pays CHECK (
  gift_card_id IS NULL OR gift_card_applied_cents > 0
);

-- ── 2. A gift card's code email ─────────────────────────────────────────────

ALTER TABLE public."BusinessGiftCard"
  ADD COLUMN IF NOT EXISTS code_send_started_at   timestamptz,
  ADD COLUMN IF NOT EXISTS erase_words_after_send boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public."BusinessGiftCard".code_send_started_at IS
  'Phase C1: when a server took this card''s code email to send. Another caller leaves it alone for a few minutes; emptied when the email went or failed.';
COMMENT ON COLUMN public."BusinessGiftCard".erase_words_after_send IS
  'Phase C1: its buyer or holder deleted their account before the code email went: the note, name and address are erased once it has.';

-- ── 3. A punch card's kind and a credit at the same moment ──────────────────

/* A program's kind stays while any of its cards has progress or a reward. The program's row is locked before this
   runs, and a credit holds a share lock on it until it is done (credit_loyalty_card below), so a credit under way
   is seen here. */
CREATE OR REPLACE FUNCTION public.business_loyalty_program_kind_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.program_kind IS DISTINCT FROM OLD.program_kind AND EXISTS (
       SELECT 1 FROM "CustomerLoyaltyCard" k
        WHERE k.business_user_id = OLD.business_user_id AND (k.progress_value > 0 OR k.rewards_available > 0)) THEN
    RAISE EXCEPTION 'Customers already have progress on this punch card, so its kind can''t change' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.business_loyalty_program_kind_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS business_loyalty_program_kind_guard ON public."BusinessLoyaltyProgram";
CREATE TRIGGER business_loyalty_program_kind_guard
  BEFORE UPDATE OF program_kind ON public."BusinessLoyaltyProgram"
  FOR EACH ROW EXECUTE FUNCTION public.business_loyalty_program_kind_guard();

/* credit_loyalty_card as it was (20261219080114), with one change: it reads the program FOR SHARE, so the program
   can't change under a credit that is being written. */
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
      'unit', p.program_kind, 'amount', v_amount, 'rewards', v_earned, 'at', v_now)),
    last_earned_at = v_now, updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'credited', true, 'reason', NULL, 'rewards_earned', v_earned, 'rewards_expired', v_expired,
    'card', public.loyalty_card_json(c.id));
END $function$;


REVOKE ALL ON FUNCTION public.credit_loyalty_card(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_loyalty_card(uuid, uuid, text, integer) TO service_role;

COMMIT;
