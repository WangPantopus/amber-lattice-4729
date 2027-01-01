-- Backwards compatible: yes. Additive only: one partial index on "Payment". No table, column, function, policy or row
-- changes, and a backend from before this change reads and writes "Payment" exactly as it did.
--
-- Wave F: Insights revenue (public.business_insights_payments, migration 20261212100000) reads the payments made for a
-- business to someone else (an invoice paid to its owner's wallet before it had a payout account of its own):
--   WHERE (metadata->>'business_user_id') = <business>::text AND payee_id <> <business> AND captured_at in the window.
-- idx_payment_payee_captured leads with payee_id, so it can't serve that read, and nothing else indexes the metadata
-- key: every Insights read that isn't answered from the server's cache scanned the whole table, inside the revenue
-- section's 1.5 second limit. The monthly statement (services/businessStatement.js monthPayments) and
-- recount_business_customer filter on the same key.
--
-- Only the payments that carry the key are indexed, so the index stays small.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_payment_for_business_captured
  ON public."Payment" ((metadata->>'business_user_id'), captured_at)
  WHERE (metadata->>'business_user_id') IS NOT NULL;

COMMIT;
