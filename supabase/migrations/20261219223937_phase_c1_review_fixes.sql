-- Backwards compatible: yes. Additive only: one CHECK on "BusinessOrder" that no row the deployed server writes can
-- break (it never names a gift card that pays nothing), two columns on "BusinessGiftCard" the deployed server never
-- reads (one nullable, one defaulted), and a trigger that refuses only a change the deployed server already refuses.
-- No new table.
--
-- Phase C1 review fixes (PRs #6170, #6179, #6185).
--
--  1. BusinessOrder: an order that names a gift card has the card pay something. (A paid amount with no card named
--     stays legal: the card's link empties when the card is deleted.)
--  2. BusinessGiftCard: who is sending a card's code email right now, so two callers at the same moment send one
--     email; and a mark for a card whose buyer deleted their account before its email went, so its words and address
--     are erased as soon as it has.
--  3. Punch cards: a program's kind (stamps or spend) can't change while a card has progress or a reward on it, also
--     when a credit lands at the same moment. Both count in the same column. (credit_loyalty_card already reads the
--     program FOR SHARE as of 20261219221500_phase_c1_loyalty_and_gift_card_repairs.sql.)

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
   runs, and credit_loyalty_card holds a share lock on it until it is done
   (20261219221500_phase_c1_loyalty_and_gift_card_repairs.sql), so a credit under way is seen here. */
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

COMMIT;
