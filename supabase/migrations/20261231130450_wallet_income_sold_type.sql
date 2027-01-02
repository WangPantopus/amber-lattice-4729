-- Every income in a wallet is typed 'gig_income', whatever was sold. From now on it also keeps what was sold, as metadata.sold_type: what its payment says
-- (Payment.sold_type), 'task' for the payment of a task, which never says it, or 'unknown'. Kept here because the payment goes when the other person deletes
-- their account. backend/services/walletOrigins.js reads it. A trigger, because six functions and the release job write such entries.
-- Backwards compatible: yes. Types, descriptions and amounts stay as they are, installed apps and the backend before this one read none of it, and no stored
-- entry changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.wallet_income_says_what_was_sold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
 NEW.metadata := coalesce(NEW.metadata, '{}'::jsonb)
  || jsonb_build_object('sold_type', coalesce((
    SELECT CASE
     -- The fee of a canceled task, or of somebody who wasn't there, comes out of the task's own payment.
     WHEN p.metadata->'gig_fee'->>'state' = 'captured' THEN 'cancellation_fee'
     WHEN p.sold_type IS NOT NULL THEN p.sold_type
     WHEN p.payment_type IN ('tip', 'cancellation_fee') THEN p.payment_type
     WHEN p.payment_type = 'gig_payment' AND p.gig_id IS NOT NULL THEN 'task' END
    FROM public."Payment" p WHERE p.id = NEW.payment_id), 'unknown'));
 RETURN NEW;
END
$$;
CREATE TRIGGER wallet_income_says_what_was_sold BEFORE INSERT ON public."WalletTransaction" FOR EACH ROW
 WHEN (NEW.direction = 'credit' AND NEW.type IN ('gig_income', 'tip_income') AND NEW.payment_id IS NOT NULL)
 EXECUTE FUNCTION public.wallet_income_says_what_was_sold();

REVOKE ALL ON FUNCTION public.wallet_income_says_what_was_sold() FROM PUBLIC, anon, authenticated;

COMMIT;
