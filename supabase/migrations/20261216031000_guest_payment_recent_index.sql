-- Backwards compatible: yes. Additive only: one partial index on "Payment". No table, column, function, policy or row
-- changes, and a backend from before this change reads and writes "Payment" exactly as it did.
--
-- Phase A: every payment started without an account is first counted against the hourly limits per email and per business
-- (backend/services/guestCheckout.js checkLimits): is_guest, created_at in the last hour, then a metadata value. Nothing
-- led with is_guest or served that window, so each start read the whole table as payments grew.
--
-- Only guest payments are indexed, so the index stays small.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_payment_guest_recent
  ON public."Payment" (created_at)
  WHERE is_guest;

COMMIT;
