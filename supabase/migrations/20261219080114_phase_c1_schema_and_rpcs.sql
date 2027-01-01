-- Backwards compatible: yes. Additive only: two nullable columns, one partial unique index and one trigger on "User";
-- three nullable columns, one CHECK and one partial index on "BusinessOrder"; four new tables only the server reads;
-- one flag row, off; and new service_role-only functions. No existing column, row, function, policy or client
-- privilege changes. A backend from before this change never reads or writes the new columns or tables: every
-- existing row passes the new CHECK (both scheduled columns are null), an insert that omits the new columns still
-- succeeds, and the "User" trigger only ever clears two columns that such a backend leaves null.
--
-- Phase C1 (account phone verification, scheduled pickup, loyalty punch cards, closed-loop gift cards; Track B spec
-- sections 3.1 to 3.5, founder approvals A1 to A3 of 2026-12-18):
--
--   1. "User".phone_verified_at and phone_e164_hash: when a person proved their phone number, and a keyed hash of
--      it. At most one account holds a verified number. Changing or clearing phone_number without proving the new
--      number in the same write clears both, on every path that can write the column.
--   2. "BusinessOrder".scheduled_for_at, pickup_window_end_at and schedule_prep_alerted_at: a pickup on a later
--      day. Both ends of the window are set or neither is.
--   3. "BusinessLoyaltyProgram" and "CustomerLoyaltyCard": a business's one punch card (stamps or spend) and a
--      customer's progress on it. credit_loyalty_card, reverse_loyalty_credit, consume_loyalty_reward and
--      restore_loyalty_reward each change one card under its row lock and answer a repeat of the same source or
--      order without changing anything.
--   4. "BusinessGiftCard" and "BusinessGiftCardLedger": a gift card good only at the business that issued it, and
--      every change of its balance. apply_gift_card_txn is the one way a balance changes: under the card's row
--      lock it writes one ledger row and moves the balance by that row's amount_cents, so balance_cents is always
--      the sum of the card's ledger rows. Two triggers hold that if anything else ever writes these tables.
--   5. Flag row business_gift_cards, off: gift cards stay dark until counsel approves their terms (founder,
--      2026-12-18). Nothing else here has a switch.
--
-- The new CHECK on "BusinessOrder" and the new index on "User" each read their table once under its lock; both
-- tables are small and lock_timeout bounds the wait for the lock.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. User: a proven phone number ──────────────────────────────────────────

ALTER TABLE public."User"
  ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS phone_e164_hash   text;

COMMENT ON COLUMN public."User".phone_verified_at IS
  'Phase C1: when this account proved phone_number by a code sent to it. Null when it never did, or when phone_number changed since.';
COMMENT ON COLUMN public."User".phone_e164_hash IS
  'Phase C1: keyed HMAC of the proven E.164 number (the server holds the key). Never a plain hash, never the number.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_phone_e164_hash_unique
  ON public."User" (phone_e164_hash)
  WHERE phone_e164_hash IS NOT NULL AND phone_verified_at IS NOT NULL;

/* A number that was not proven never keeps the proof of the one before it: when phone_number changes and the same
   write does not set a new phone_verified_at, the proof and its hash are cleared. The write that records a
   successful check sets phone_number, phone_verified_at and phone_e164_hash together and passes untouched. */
CREATE OR REPLACE FUNCTION public.user_phone_change_clears_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.phone_number IS DISTINCT FROM OLD.phone_number
     AND NEW.phone_verified_at IS NOT DISTINCT FROM OLD.phone_verified_at THEN
    NEW.phone_verified_at := NULL;
    NEW.phone_e164_hash := NULL;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.user_phone_change_clears_proof() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS user_phone_change_clears_proof ON public."User";
CREATE TRIGGER user_phone_change_clears_proof
  BEFORE UPDATE OF phone_number ON public."User"
  FOR EACH ROW EXECUTE FUNCTION public.user_phone_change_clears_proof();

-- ── 2. BusinessOrder: a pickup on a later day ───────────────────────────────

ALTER TABLE public."BusinessOrder"
  ADD COLUMN IF NOT EXISTS scheduled_for_at         timestamptz,
  ADD COLUMN IF NOT EXISTS pickup_window_end_at     timestamptz,
  ADD COLUMN IF NOT EXISTS schedule_prep_alerted_at timestamptz;

ALTER TABLE public."BusinessOrder"
  DROP CONSTRAINT IF EXISTS bo_scheduled_window_order,
  ADD  CONSTRAINT bo_scheduled_window_order CHECK (
    (scheduled_for_at IS NULL AND pickup_window_end_at IS NULL)
    OR (scheduled_for_at IS NOT NULL AND pickup_window_end_at IS NOT NULL AND pickup_window_end_at >= scheduled_for_at)
  );

CREATE INDEX IF NOT EXISTS idx_business_order_scheduled_upcoming
  ON public."BusinessOrder" (business_user_id, scheduled_for_at)
  WHERE scheduled_for_at IS NOT NULL AND status IN ('placed', 'accepted', 'preparing');

COMMENT ON COLUMN public."BusinessOrder".scheduled_for_at IS
  'Phase C1: start of the pickup window the buyer chose for a later time. Null for an order wanted as soon as it is ready.';
COMMENT ON COLUMN public."BusinessOrder".schedule_prep_alerted_at IS
  'Phase C1: when the team was reminded to start preparing a scheduled order (sent once).';

-- ── 3. Loyalty: the program and the cards ───────────────────────────────────

CREATE TABLE IF NOT EXISTS public."BusinessLoyaltyProgram" (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id       uuid NOT NULL UNIQUE REFERENCES public."User"(id) ON DELETE CASCADE,
  is_active              boolean NOT NULL DEFAULT false,
  program_kind           text NOT NULL CHECK (program_kind IN ('stamps', 'spend')),
  title                  text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 80),
  -- 'stamps': orders of at least min_order_cents needed (e.g. 9); 'spend': cents needed (e.g. 10000 = $100)
  target_value           integer NOT NULL CHECK (
                           (program_kind = 'stamps' AND target_value BETWEEN 2 AND 30)
                           OR (program_kind = 'spend' AND target_value BETWEEN 1000 AND 1000000)
                         ),
  min_order_cents        integer NOT NULL DEFAULT 500 CHECK (min_order_cents BETWEEN 100 AND 50000),
  reward_kind            text NOT NULL CHECK (reward_kind IN ('fixed_cents', 'percent_off')),
  reward_value           integer NOT NULL CHECK (
                           (reward_kind = 'fixed_cents' AND reward_value BETWEEN 100 AND 50000)
                           OR (reward_kind = 'percent_off' AND reward_value BETWEEN 5 AND 100)
                         ),
  reward_max_cents       integer CHECK (reward_max_cents IS NULL OR reward_max_cents BETWEEN 100 AND 50000),
  reward_expires_days    integer CHECK (reward_expires_days IS NULL OR reward_expires_days BETWEEN 7 AND 365),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."CustomerLoyaltyCard" (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id             uuid NOT NULL REFERENCES public."BusinessLoyaltyProgram"(id) ON DELETE CASCADE,
  business_user_id       uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  user_id                uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  progress_value         integer NOT NULL DEFAULT 0 CHECK (progress_value >= 0),
  rewards_available      integer NOT NULL DEFAULT 0 CHECK (rewards_available >= 0),
  lifetime_earned        integer NOT NULL DEFAULT 0 CHECK (lifetime_earned >= 0),
  lifetime_redeemed      integer NOT NULL DEFAULT 0 CHECK (lifetime_redeemed >= 0),
  -- What was credited, reversed, redeemed and restored lately, newest last (the newest 200 are kept):
  --   { ref, kind: 'credit', unit: 'stamps' | 'spend', amount, rewards, at, reversed_at? }
  --   { ref: 'reward:<order id>', kind: 'redeem', at, restored_at? }
  recent_events          jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_earned_at         timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_user_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_loyalty_user
  ON public."CustomerLoyaltyCard" (user_id, updated_at DESC);

COMMENT ON COLUMN public."CustomerLoyaltyCard".recent_events IS
  'Phase C1: the card''s newest 200 credits and redemptions by source, so a repeat changes nothing and a refund can undo exactly one credit. Never sent to a client.';

-- ── 4. Gift cards: the card and its ledger ──────────────────────────────────

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('business_gift_cards', false, false, ARRAY[]::uuid[],
  'Phase C1.5 closed-loop single-merchant gift cards (off until counsel approves terms)')
ON CONFLICT (flag_name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public."BusinessGiftCard" (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id       uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  code_hash              text NOT NULL UNIQUE, -- HMAC-SHA256 of the normalized 16-character code
  code_last4             text NOT NULL CHECK (char_length(code_last4) = 4),
  currency               text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  initial_cents          integer NOT NULL CHECK (initial_cents BETWEEN 500 AND 50000),
  -- 0 until the card is paid for; from then on the sum of the card's ledger rows.
  balance_cents          integer NOT NULL DEFAULT 0 CHECK (balance_cents >= 0 AND balance_cents <= initial_cents),
  status                 text NOT NULL DEFAULT 'pending_payment'
                         CHECK (status IN ('pending_payment', 'active', 'depleted', 'voided')),
  purchaser_user_id      uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  recipient_user_id      uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  recipient_email        text,
  recipient_name         text CHECK (recipient_name IS NULL OR char_length(recipient_name) <= 100),
  personal_note          text CHECK (personal_note IS NULL OR char_length(personal_note) <= 300),
  purchase_payment_id    uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  claimed_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."BusinessGiftCardLedger" (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_card_id           uuid NOT NULL REFERENCES public."BusinessGiftCard"(id) ON DELETE CASCADE,
  business_user_id       uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  entry_kind             text NOT NULL CHECK (entry_kind IN ('issue', 'hold', 'capture', 'release', 'refund_credit', 'void')),
  -- What the row did to the balance: positive for issue, release and refund_credit, negative for hold and void,
  -- 0 for capture (the money left the balance when it was held).
  amount_cents           integer NOT NULL,
  balance_after_cents    integer NOT NULL CHECK (balance_after_cents >= 0),
  order_id               uuid REFERENCES public."BusinessOrder"(id) ON DELETE SET NULL,
  payment_id             uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  actor_user_id          uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  idempotency_key        text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gift_card_id, idempotency_key),
  CONSTRAINT bgcl_amount_sign CHECK (
    (entry_kind IN ('issue', 'release', 'refund_credit') AND amount_cents > 0)
    OR (entry_kind = 'hold' AND amount_cents < 0)
    OR (entry_kind = 'void' AND amount_cents <= 0)
    OR (entry_kind = 'capture' AND amount_cents = 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_gift_card_recipient
  ON public."BusinessGiftCard" (recipient_user_id, status)
  WHERE recipient_user_id IS NOT NULL;
-- A business's cards, newest first; and what one order held, kept and got back on a card.
CREATE INDEX IF NOT EXISTS idx_gift_card_business_created
  ON public."BusinessGiftCard" (business_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gift_card_ledger_order
  ON public."BusinessGiftCardLedger" (order_id)
  WHERE order_id IS NOT NULL;

-- Only the server reads and writes these: row-level security on with no policy, and no client privileges.
ALTER TABLE public."BusinessLoyaltyProgram" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CustomerLoyaltyCard" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BusinessGiftCard" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BusinessGiftCardLedger" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessLoyaltyProgram", public."CustomerLoyaltyCard", public."BusinessGiftCard",
  public."BusinessGiftCardLedger" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessLoyaltyProgram", public."CustomerLoyaltyCard", public."BusinessGiftCard",
  public."BusinessGiftCardLedger" TO service_role;

/* A gift card's money moves only through apply_gift_card_txn, which says so for the length of its own write
   (pantopus.gift_card_txn). Anything else may insert a card that is not paid for yet (balance 0, pending_payment)
   and may change who holds it, never its balance, status, amount, code or business. */
CREATE OR REPLACE FUNCTION public.business_gift_card_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(current_setting('pantopus.gift_card_txn', true), '') = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.balance_cents <> 0 OR NEW.status <> 'pending_payment' THEN
      RAISE EXCEPTION 'A gift card starts unpaid with no balance; apply_gift_card_txn issues it' USING ERRCODE = 'PT409';
    END IF;
  ELSIF NEW.balance_cents IS DISTINCT FROM OLD.balance_cents OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.initial_cents IS DISTINCT FROM OLD.initial_cents OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.business_user_id IS DISTINCT FROM OLD.business_user_id OR NEW.code_hash IS DISTINCT FROM OLD.code_hash THEN
    RAISE EXCEPTION 'A gift card''s balance, status, amount, code and business change only through apply_gift_card_txn'
      USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;

/* A ledger row is written once, by apply_gift_card_txn, and never rewritten. Only the links to an order, a payment
   or a person may empty when what they pointed to is deleted. */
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
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Gift card ledger rows are never rewritten' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.business_gift_card_guard(), public.business_gift_card_ledger_guard()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS business_gift_card_guard ON public."BusinessGiftCard";
CREATE TRIGGER business_gift_card_guard
  BEFORE INSERT OR UPDATE ON public."BusinessGiftCard"
  FOR EACH ROW EXECUTE FUNCTION public.business_gift_card_guard();
DROP TRIGGER IF EXISTS business_gift_card_ledger_guard ON public."BusinessGiftCardLedger";
CREATE TRIGGER business_gift_card_ledger_guard
  BEFORE INSERT OR UPDATE ON public."BusinessGiftCardLedger"
  FOR EACH ROW EXECUTE FUNCTION public.business_gift_card_ledger_guard();

-- ── 5. Loyalty functions ────────────────────────────────────────────────────

/* A card as the server hands it on: never recent_events. rewards_expire_at is when its rewards stop being usable
   (reward_expires_days after the card last earned), null when they never do; rewards_usable is rewards_available
   until then and 0 after. */
CREATE OR REPLACE FUNCTION public.loyalty_card_json(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', c.id, 'program_id', c.program_id, 'business_user_id', c.business_user_id,
      'user_id', c.user_id, 'progress_value', c.progress_value, 'rewards_available', c.rewards_available,
      'rewards_usable', CASE WHEN x.expires_at IS NOT NULL AND x.expires_at <= now() THEN 0 ELSE c.rewards_available END,
      'rewards_expire_at', CASE WHEN c.rewards_available > 0 THEN x.expires_at END,
      'lifetime_earned', c.lifetime_earned, 'lifetime_redeemed', c.lifetime_redeemed,
      'last_earned_at', c.last_earned_at, 'created_at', c.created_at, 'updated_at', c.updated_at)
    FROM "CustomerLoyaltyCard" c
    JOIN "BusinessLoyaltyProgram" p ON p.id = c.program_id
    CROSS JOIN LATERAL (SELECT c.last_earned_at + make_interval(days => p.reward_expires_days) AS expires_at) x
   WHERE c.id = p_card_id
$function$;

/* p_events with p_event added at the end, keeping the newest 200. */
CREATE OR REPLACE FUNCTION public.loyalty_events_append(p_events jsonb, p_event jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT coalesce(jsonb_agg(k.e ORDER BY k.ord), '[]'::jsonb)
    FROM (SELECT t.e, t.ord
            FROM jsonb_array_elements(coalesce(p_events, '[]'::jsonb) || jsonb_build_array(p_event)) WITH ORDINALITY AS t(e, ord)
           ORDER BY t.ord DESC LIMIT 200) k
$function$;

/* Credits one paid order or payment to the customer's card at a business, once. p_source_ref names what is being
   credited ('order:<id>' or 'payment:<id>'); the same ref never credits twice, even after it was reversed.
   A stamps program adds 1, a spend program adds p_order_subtotal_cents; every full target_value becomes one reward
   and the rest stays as progress. The card is made on its first credit.
   Answers { ok: true, credited, reason, rewards_earned, rewards_expired, card }:
     credited true   reason null; card is the card after the credit
     credited false  reason NO_ACTIVE_PROGRAM (no program, or it is off; card null), OWN_BUSINESS (card null),
                     BELOW_MINIMUM (under the program's min_order_cents) or ALREADY_CREDITED (this ref was credited,
                     or reversed, before); card is the card as it stands, or null when there is none
   rewards_expired: rewards that had run out (reward_expires_days after the card last earned) and were removed
   before this credit, so a new visit never brings them back. Bad arguments raise. Nothing here is an error to show
   anyone: the caller runs it after the sale and may run it again. */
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

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id;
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

/* Takes back the credit one source gave (a full refund), once. The amount that credit added comes off the card's
   progress; when that goes below 0, a reward that is still unused is turned back into progress, and when there is
   none left to turn back the progress stops at 0: a reward already redeemed is never taken away and nothing goes
   negative. Works whether or not the program is still on.
   Answers { ok: true, reversed, reason, rewards_removed, card }:
     reversed true   reason null (or PROGRAM_CHANGED: the program counts differently now, so the credit is only
                     marked reversed and the card's numbers stay as they are)
     reversed false  reason ALREADY_REVERSED (a repeat), NOT_CREDITED (this ref never credited this card: the ref
                     is remembered as reversed, so a credit that arrives late for it is refused as ALREADY_CREDITED)
                     or NO_PROGRAM (the business has no program; nothing is remembered; card null)
   Bad arguments raise. */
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
  v_idx integer; v_event jsonb; v_total bigint; v_removed integer := 0;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'reverse_loyalty_credit: p_business_user_id and p_user_id are required'; END IF;
  IF v_ref IS NULL OR char_length(v_ref) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'reverse_loyalty_credit: p_source_ref must be 1 to 120 characters'; END IF;

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id;
  IF NOT FOUND OR p_user_id = p_business_user_id THEN
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'NO_PROGRAM', 'rewards_removed', 0, 'card', NULL);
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
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'NOT_CREDITED', 'rewards_removed', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;
  IF v_event ? 'reversed_at' THEN
    RETURN jsonb_build_object('ok', true, 'reversed', false, 'reason', 'ALREADY_REVERSED', 'rewards_removed', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;

  IF v_event->>'unit' IS DISTINCT FROM p.program_kind THEN
    UPDATE "CustomerLoyaltyCard" k SET
      recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text], v_event || jsonb_build_object('reversed_at', v_now)),
      updated_at = v_now
    WHERE k.id = c.id;
    RETURN jsonb_build_object('ok', true, 'reversed', true, 'reason', 'PROGRAM_CHANGED', 'rewards_removed', 0,
      'card', public.loyalty_card_json(c.id));
  END IF;

  v_total := c.progress_value::bigint - coalesce((v_event->>'amount')::integer, 0);
  WHILE v_total < 0 AND c.rewards_available - v_removed > 0 LOOP
    v_removed := v_removed + 1;
    v_total := v_total + p.target_value;
  END LOOP;

  UPDATE "CustomerLoyaltyCard" k SET
    -- Under the target always: a target the owner lowered since never leaves more progress than one reward needs.
    progress_value = least(greatest(v_total, 0), p.target_value - 1)::integer,
    rewards_available = k.rewards_available - v_removed,
    lifetime_earned = greatest(k.lifetime_earned - v_removed, 0),
    recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text], v_event || jsonb_build_object('reversed_at', v_now)),
    updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'reversed', true, 'reason', NULL, 'rewards_removed', v_removed,
    'card', public.loyalty_card_json(c.id));
END $function$;

/* Uses one of the customer's rewards for an order, once per order (p_order_id is the order's id; it need not be
   stored yet). Answers { ok: true, consumed: true, replayed, card } (replayed true: this order already holds its
   reward and nothing changed), or { ok: false, error, card } and writes nothing:
     NO_ACTIVE_PROGRAM         the business has no program, or it is off
     NO_REWARD_AVAILABLE       no card, or no reward on it
     REWARD_EXPIRED            the card's rewards ran out (reward_expires_days after it last earned)
     REWARD_ALREADY_RESTORED   this order used a reward and gave it back; an order uses a reward once
   Bad arguments raise. */
CREATE OR REPLACE FUNCTION public.consume_loyalty_reward(p_business_user_id uuid, p_user_id uuid, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_ref text := 'reward:' || p_order_id::text;
  v_now timestamptz := now();
  p "BusinessLoyaltyProgram"; c "CustomerLoyaltyCard"; v_event jsonb;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'consume_loyalty_reward: p_business_user_id, p_user_id and p_order_id are required'; END IF;

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id;
  IF NOT FOUND OR NOT p.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NO_ACTIVE_PROGRAM', 'card', NULL); END IF;
  SELECT * INTO c FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'NO_REWARD_AVAILABLE', 'card', NULL); END IF;

  SELECT t.e INTO v_event FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'redeem' AND t.e->>'ref' = v_ref ORDER BY t.ord DESC LIMIT 1;
  IF v_event IS NOT NULL THEN
    IF v_event ? 'restored_at' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'REWARD_ALREADY_RESTORED', 'card', public.loyalty_card_json(c.id)); END IF;
    RETURN jsonb_build_object('ok', true, 'consumed', true, 'replayed', true, 'card', public.loyalty_card_json(c.id));
  END IF;

  IF c.rewards_available < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NO_REWARD_AVAILABLE', 'card', public.loyalty_card_json(c.id)); END IF;
  IF p.reward_expires_days IS NOT NULL AND c.last_earned_at IS NOT NULL
     AND c.last_earned_at + make_interval(days => p.reward_expires_days) <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'error', 'REWARD_EXPIRED', 'card', public.loyalty_card_json(c.id)); END IF;

  UPDATE "CustomerLoyaltyCard" k SET
    rewards_available = k.rewards_available - 1,
    lifetime_redeemed = k.lifetime_redeemed + 1,
    recent_events = public.loyalty_events_append(k.recent_events, jsonb_build_object('ref', v_ref, 'kind', 'redeem', 'at', v_now)),
    updated_at = v_now
  WHERE k.id = c.id;

  RETURN jsonb_build_object('ok', true, 'consumed', true, 'replayed', false, 'card', public.loyalty_card_json(c.id));
END $function$;

/* Gives back the reward an order used (the order was declined, cancelled, expired or never paid for), once.
   Works whether or not the program is still on. Answers { ok: true, restored, reason, card }:
     restored true   reason null
     restored false  reason ALREADY_RESTORED (a repeat) or NOT_CONSUMED (this order holds no reward; card may be null)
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
    RETURN jsonb_build_object('ok', true, 'restored', false, 'reason', 'NOT_CONSUMED', 'card', public.loyalty_card_json(c.id)); END IF;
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

/* A business's program in three numbers, for its owner. Enrolled: customers whose card has earned at least once
   (a card made only to remember a refund that came before its credit is not a customer of the program). */
CREATE OR REPLACE FUNCTION public.business_loyalty_stats(p_business_user_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('enrolled_count', count(*)::integer,
      'rewards_issued', coalesce(sum(c.lifetime_earned), 0)::integer,
      'rewards_redeemed', coalesce(sum(c.lifetime_redeemed), 0)::integer)
    FROM "CustomerLoyaltyCard" c WHERE c.business_user_id = p_business_user_id AND c.last_earned_at IS NOT NULL
$function$;

-- ── 6. The gift card ledger function ────────────────────────────────────────

/* A gift card as the server hands it on: never code_hash. */
CREATE OR REPLACE FUNCTION public.business_gift_card_json(p_gift_card_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', g.id, 'business_user_id', g.business_user_id, 'code_last4', g.code_last4,
      'currency', g.currency, 'initial_cents', g.initial_cents, 'balance_cents', g.balance_cents, 'status', g.status,
      'purchaser_user_id', g.purchaser_user_id, 'recipient_user_id', g.recipient_user_id,
      'purchase_payment_id', g.purchase_payment_id, 'claimed_at', g.claimed_at,
      'created_at', g.created_at, 'updated_at', g.updated_at)
    FROM "BusinessGiftCard" g WHERE g.id = p_gift_card_id
$function$;

/* The one way a gift card's balance changes. Under the card's row lock it writes one ledger row and moves the
   balance by that row's amount_cents, so balance_cents is always the sum of the card's ledger rows and two spends
   of the same money cannot both succeed. p_amount_cents is always given as a positive number of cents (or null
   where noted); the row stores what it did to the balance.

     kind           needs                      balance            status
     issue          card pending_payment       + initial_cents    active
     hold           card active, an order      - amount           depleted at 0
     capture        an order with money held   unchanged          unchanged
     release        an order with money held   + amount           active
     refund_credit  an order, captured         + amount           active
     void           no money held for orders   - all that is left voided

   issue: the card was paid for. p_amount_cents null or initial_cents.
   hold: an order sets money aside when it is placed. The money leaves the balance now, so nothing else can spend
     it. An order may hold more than once (each with its own key) until it is captured.
   capture: the order was accepted; what it holds is spent for good. Always all of it (p_amount_cents null or the
     amount held): to keep less, release the difference first. Once only for an order on a card.
   release: an order that was not captured gives back what it holds (declined, cancelled, expired, never paid, or
     a smaller total). p_amount_cents null gives back all of it.
   refund_credit: a captured order was refunded; up to what it captured, less what it already got back.
   void: the card is ended and what is left on it is removed (its purchase was refunded or never paid).
     p_amount_cents null or the balance. Refused while an order still holds money that is not captured.

   p_idempotency_key names the step ('hold:<order id>', 'capture:<order id>', 'refund:<refund id>', ...): a repeat
   of the same key with the same kind, order and amount answers the row it wrote the first time and changes
   nothing. p_order_id is required for hold, capture, release and refund_credit and must be an order of the same
   business; p_payment_id and p_actor_user_id are only recorded.

   Answers { ok: true, replayed, entry, card } (entry: the ledger row; card: business_gift_card_json), or
   { ok: false, error, status, balance_cents, ... } and writes nothing:
     GIFT_CARD_NOT_FOUND
     WRONG_BUSINESS              the card, or the order, belongs to another business
     ORDER_NOT_FOUND
     IDEMPOTENCY_KEY_REUSED      the key already wrote a different step { entry }
     CARD_NOT_PENDING            issue of a card that is not pending_payment
     CARD_NOT_ACTIVE             hold on a card that is pending_payment or voided
     CARD_VOIDED                 release, refund_credit or void of a voided card
     INSUFFICIENT_BALANCE        hold of more than the balance (a depleted card included)
     ORDER_ALREADY_CAPTURED      hold, capture or release for an order already captured on this card
     NOTHING_HELD                capture or release for an order that holds nothing on this card
     NOT_CAPTURED                refund_credit for an order not captured on this card
     AMOUNT_MISMATCH             issue, capture or void with an amount that is not the whole { expected_cents }
     AMOUNT_EXCEEDS_HOLD         release of more than the order holds { held_cents }
     AMOUNT_EXCEEDS_CAPTURED     refund_credit of more than is left to give back { refundable_cents }
     HAS_OPEN_HOLDS              void while an order holds money that is not captured
   Bad arguments (a missing id or key, an unknown kind, an amount that is not positive, a missing order) raise. */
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
  v_order_business uuid; v_held integer := 0; v_captured boolean := false; v_refunded integer := 0;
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
    SELECT o.business_user_id INTO v_order_business FROM "BusinessOrder" o WHERE o.id = p_order_id;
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

-- ── 7. Only the server calls these ──────────────────────────────────────────

REVOKE ALL ON FUNCTION public.loyalty_card_json(uuid), public.loyalty_events_append(jsonb, jsonb),
  public.credit_loyalty_card(uuid, uuid, text, integer), public.reverse_loyalty_credit(uuid, uuid, text),
  public.consume_loyalty_reward(uuid, uuid, uuid), public.restore_loyalty_reward(uuid, uuid, uuid),
  public.business_loyalty_stats(uuid), public.business_gift_card_json(uuid),
  public.apply_gift_card_txn(uuid, uuid, text, integer, uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_card_json(uuid), public.loyalty_events_append(jsonb, jsonb),
  public.credit_loyalty_card(uuid, uuid, text, integer), public.reverse_loyalty_credit(uuid, uuid, text),
  public.consume_loyalty_reward(uuid, uuid, uuid), public.restore_loyalty_reward(uuid, uuid, uuid),
  public.business_loyalty_stats(uuid), public.business_gift_card_json(uuid),
  public.apply_gift_card_txn(uuid, uuid, text, integer, uuid, uuid, uuid, text)
  TO service_role;

COMMIT;
