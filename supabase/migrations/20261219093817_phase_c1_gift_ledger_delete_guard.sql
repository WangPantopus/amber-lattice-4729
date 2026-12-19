-- Backwards compatible: yes. Additive only: one trigger and its function on "BusinessGiftCardLedger". No table, column,
-- index, policy, privilege or existing function changes, and no server code deletes a ledger row, so nothing that runs
-- today behaves differently.
--
-- Phase C1, gift cards (Track B spec, PC-INV-5: a card's balance is always the sum of its ledger rows). The guards of
-- 20261219080114_phase_c1_schema_and_rpcs.sql refuse a ledger row written or rewritten outside apply_gift_card_txn, but
-- not one that is deleted, which would leave a balance its ledger no longer explains. This refuses that too.
--
-- A row still goes with the card or the business it belongs to: when either is deleted, its own row is already gone by
-- the time the cascade reaches the ledger, in whichever order the two cascades run.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_gift_card_ledger_keep()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM "BusinessGiftCard" c WHERE c.id = OLD.gift_card_id)
     AND EXISTS (SELECT 1 FROM "User" u WHERE u.id = OLD.business_user_id) THEN
    RAISE EXCEPTION 'Gift card ledger rows are never deleted' USING ERRCODE = 'PT409';
  END IF;
  RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public.business_gift_card_ledger_keep() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS business_gift_card_ledger_keep ON public."BusinessGiftCardLedger";
CREATE TRIGGER business_gift_card_ledger_keep
  BEFORE DELETE ON public."BusinessGiftCardLedger"
  FOR EACH ROW EXECUTE FUNCTION public.business_gift_card_ledger_keep();

COMMIT;
