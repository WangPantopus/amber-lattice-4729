-- Backwards compatible: yes. Additive only: one CHECK on "Payment" that accepts one more value; two nullable
-- columns and two partial indexes on "BusinessGiftCard"; three columns on "BusinessOrder" (one boolean with a
-- default, one nullable link, one integer with a default) and one CHECK over them. No existing column, row,
-- function, policy or client privilege changes. A backend from before this change never reads or writes the new
-- columns: every existing row passes both CHECKs (no payment is a gift card's yet; every order's new columns take
-- their defaults), and an insert that omits the new columns still succeeds.
--
-- Phase C1, loyalty punch cards and closed-loop gift cards (Track B spec sections 4.4 and 4.5; the tables and
-- their functions are in 20261219080114_phase_c1_schema_and_rpcs.sql). What the backend needs beside them:
--
--   1. "Payment".sold_type also accepts 'gift_card': the card payment a gift card is bought with. It is priced as
--      any sale without a table of its own (the business's standard rate; the buyer pays nothing on top).
--   2. "BusinessGiftCard".client_request_id: the buyer's own id for the purchase, so the same request sent twice
--      is one card and one payment. code_sealed: the card's code, encrypted with a key only the server holds, kept
--      from the purchase until the code's email is handed off and erased then. Never the code itself.
--   3. "BusinessOrder".loyalty_reward_applied: the order's discount_cents is a punch-card reward (so it is given
--      back when the order ends unaccepted). gift_card_id and gift_card_applied_cents: the gift card that pays part
--      or all of the order, and how much. Tender is not a discount: it never changes total_cents. What the buyer's
--      own card pays is total_cents - gift_card_applied_cents. An order has one discount source: a mail coupon or a
--      reward, never both (invariant PC-INV-6).
--
-- The new CHECKs each read their table once under its lock; both tables are small and lock_timeout bounds the wait.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Payment: a gift card's purchase ──────────────────────────────────────

ALTER TABLE public."Payment" DROP CONSTRAINT IF EXISTS payment_sold_type_check;
ALTER TABLE public."Payment" ADD CONSTRAINT payment_sold_type_check CHECK (sold_type IS NULL OR sold_type IN
  ('task', 'tip', 'invoice', 'plan_spot', 'booking', 'package', 'cancellation_fee', 'plan_bill', 'plan_tip',
   'pay_link', 'invoice_tip', 'booking_tip', 'booking_deposit', 'marketplace_order', 'catalog_order', 'gift_card'));

-- ── 2. BusinessGiftCard: one purchase a request, and the code until its email ─

ALTER TABLE public."BusinessGiftCard"
  ADD COLUMN IF NOT EXISTS client_request_id uuid,
  ADD COLUMN IF NOT EXISTS code_sealed       text;

COMMENT ON COLUMN public."BusinessGiftCard".client_request_id IS
  'Phase C1: the buyer''s own id for this purchase. The same request again is the same card.';
COMMENT ON COLUMN public."BusinessGiftCard".code_sealed IS
  'Phase C1: the card''s code, encrypted with a server key, from the purchase until its email is handed off; null after. Never the code itself.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_card_request_once
  ON public."BusinessGiftCard" (business_user_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
-- Paid cards whose code email has not gone yet (the hourly job sends them).
CREATE INDEX IF NOT EXISTS idx_gift_card_code_unsent
  ON public."BusinessGiftCard" (created_at)
  WHERE code_sealed IS NOT NULL;

-- ── 3. BusinessOrder: a reward and a gift card on an order ──────────────────

ALTER TABLE public."BusinessOrder"
  ADD COLUMN IF NOT EXISTS loyalty_reward_applied  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gift_card_id            uuid REFERENCES public."BusinessGiftCard"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS gift_card_applied_cents integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public."BusinessOrder".loyalty_reward_applied IS
  'Phase C1: discount_cents is a punch-card reward, taken from the buyer''s card when the order was placed.';
COMMENT ON COLUMN public."BusinessOrder".gift_card_id IS
  'Phase C1: the gift card that pays part or all of this order.';
COMMENT ON COLUMN public."BusinessOrder".gift_card_applied_cents IS
  'Phase C1: what that gift card pays. Tender, not a discount: total_cents is unchanged, and the buyer''s own card pays the rest.';

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_reward_and_tender;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_reward_and_tender CHECK (
  gift_card_applied_cents >= 0 AND gift_card_applied_cents <= total_cents
  AND NOT (loyalty_reward_applied AND coupon_redemption_id IS NOT NULL)
  AND (payment_mode = 'prepaid' OR (NOT loyalty_reward_applied AND gift_card_applied_cents = 0))
);

CREATE INDEX IF NOT EXISTS idx_business_order_gift_card
  ON public."BusinessOrder" (gift_card_id)
  WHERE gift_card_id IS NOT NULL;

COMMIT;
