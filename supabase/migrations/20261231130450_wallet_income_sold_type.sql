-- Every income in a wallet is typed 'gig_income', whatever was sold. From now on it also keeps what its payment says was sold (Payment.sold_type, or
-- 'unknown' where the payment doesn't say), as metadata.sold_type; backend/services/walletOrigins.js reads it. A trigger, because six functions and the
-- release job write such entries.
-- Backwards compatible: yes. Types, descriptions and amounts stay as they are, installed apps and the backend before this one read none of it, and no stored
-- entry changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.wallet_income_says_what_was_sold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
 NEW.metadata := coalesce(NEW.metadata, '{}'::jsonb)
  || jsonb_build_object('sold_type', coalesce((SELECT p.sold_type FROM public."Payment" p WHERE p.id = NEW.payment_id), 'unknown'));
 RETURN NEW;
END
$$;
CREATE TRIGGER wallet_income_says_what_was_sold BEFORE INSERT ON public."WalletTransaction" FOR EACH ROW
 WHEN (NEW.direction = 'credit' AND NEW.type IN ('gig_income', 'tip_income') AND NEW.payment_id IS NOT NULL)
 EXECUTE FUNCTION public.wallet_income_says_what_was_sold();

REVOKE ALL ON FUNCTION public.wallet_income_says_what_was_sold() FROM PUBLIC, anon, authenticated;

COMMIT;
