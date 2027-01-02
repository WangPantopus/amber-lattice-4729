-- Backwards compatible: yes. One new empty column, one rule widened for rows that have it, and two triggers that only touch such rows.
-- A server from before this keeps working: it never sets the column, and a bill that has it has no recipient and no link to open.
--
-- Somebody deletes their account with a bill unpaid. Until now the bill went with them, and the business lost its own record of it.
-- Now it stays with whoever sent it, as not paid, without the person: in the transaction that removes the account, so a deletion that
-- fails changes nothing. "recipient_left_at" says so; a bill without it always has somebody who can pay it: a recipient, whoever
-- holds its link, or a guest.
SET LOCAL lock_timeout='5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN IF NOT EXISTS recipient_left_at timestamptz;
COMMENT ON COLUMN public."BusinessInvoice".recipient_left_at IS
  'Whom it was for deleted their account before paying. It has no recipient and no link, and can''t be paid through Pantopus. Never shown.';

ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_has_payer;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_has_payer CHECK (
  CASE WHEN recipient_left_at IS NULL THEN recipient_user_id IS NOT NULL OR pay_link_token IS NOT NULL OR guest_token_hash IS NOT NULL
       ELSE recipient_user_id IS NULL AND pay_link_token IS NULL AND guest_token_hash IS NULL END);

-- Which bills stay is one rule in two places: here, and `stays` in backend/services/businessMoney/leavingBills.js, which tells the
-- sender of each. Change both.
--   Unpaid (sent, viewed, overdue), and
--   sent by a business (an invoice, a payment link, a check it sent for a plan) or asked for by a person;
--   never a quote's deposit, a street day's card hold, a counter payment or a Pay the person started themselves.
-- A failure here fails the deletion: nothing is caught.
CREATE OR REPLACE FUNCTION public.keep_unpaid_bills_of_deleted_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
BEGIN
 UPDATE public."BusinessInvoice" SET
  recipient_left_at = now(), recipient_user_id = NULL, pay_link_token = NULL, recipient_email = NULL, customer_label = NULL,
  guest_email = NULL, guest_name = NULL, guest_token_hash = NULL, claimed_by_user_id = NULL, checkout_payer_id = NULL,
  checkout_hold_until = NULL, quote_id = NULL, quote_part = NULL,
  -- The note to them goes, unless nothing else says what the bill was for.
  memo = CASE WHEN btrim(coalesce(line_items->0->>'description', '')) = '' THEN memo END
 WHERE recipient_user_id = OLD.id AND business_user_id <> OLD.id
  AND status IN ('sent', 'viewed', 'overdue') AND crew_day_booking_id IS NULL AND quote_part IS DISTINCT FROM 'deposit'
  AND CASE WHEN plan_post_id IS NOT NULL THEN started_by IS NOT DISTINCT FROM 'business'
           ELSE coalesce(way_in, 'invoice') IN ('invoice', 'pay_link', 'person_request') END;
 RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION public.keep_unpaid_bills_of_deleted_user() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS keep_unpaid_bills_of_deleted_user ON public."User";
CREATE TRIGGER keep_unpaid_bills_of_deleted_user BEFORE DELETE ON public."User"
  FOR EACH ROW EXECUTE FUNCTION public.keep_unpaid_bills_of_deleted_user();

-- Nobody can start to pay such a bill, and it never gets somebody again. A payment that had begun before may still end: it is
-- recorded on the bill.
CREATE OR REPLACE FUNCTION public.guard_bill_without_recipient()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF NEW.recipient_left_at IS NULL OR (NEW.payment_id IS NOT NULL AND NEW.payment_id IS DISTINCT FROM OLD.payment_id) THEN
  RAISE EXCEPTION 'This bill can''t be paid any more' USING ERRCODE = '23514', CONSTRAINT = 'business_invoice_has_payer', TABLE = 'BusinessInvoice';
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_bill_without_recipient() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS guard_bill_without_recipient ON public."BusinessInvoice";
CREATE TRIGGER guard_bill_without_recipient BEFORE UPDATE ON public."BusinessInvoice"
  FOR EACH ROW WHEN (OLD.recipient_left_at IS NOT NULL) EXECUTE FUNCTION public.guard_bill_without_recipient();
