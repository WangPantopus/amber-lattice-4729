-- Backwards compatible: yes. Additive only: nullable columns, one boolean with a constant default, five partial
-- indexes, and three NOT NULL rules and one CHECK relaxed. Nothing the deployed app writes is refused, and it never
-- writes a row without an account, so it reads the same rows as before. No table, policy or privilege changes.
--
-- Someone without an account can pay a business (a pay-link, the counter, a booking, a package, a paid plan), get a
-- receipt, and later save the purchase to an account:
--   * The purchase keeps the guest's email and name and the sha256 of its receipt token, never the token.
--   * Such a row has no account in its user column, and neither does its "Payment" (is_guest). Saving it fills both in
--     and claimed_by_user_id keeps that it was claimed.
--   * receipt_emailed_at: its one email receipt was sent. overdue_notified_at: its one overdue reminder was sent.
--
-- Optional, before this runs on a database where "BusinessInvoice" has grown large (an index made inside a migration
-- blocks writes to its table while it is made; made this way first, the statements below find it and do nothing):
--   CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_business_invoice_overdue_sweep ON public."BusinessInvoice" (due_date)
--     WHERE status IN ('sent', 'viewed') AND due_date IS NOT NULL;
-- The token indexes are on new columns, empty until the new app writes them, and can't be made ahead.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Guest purchases ──────────────────────────────────────────────────────

ALTER TABLE public."BusinessInvoice"
  ADD COLUMN IF NOT EXISTS guest_email text,
  ADD COLUMN IF NOT EXISTS guest_name text,
  ADD COLUMN IF NOT EXISTS guest_token_hash text,
  ADD COLUMN IF NOT EXISTS claimed_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS overdue_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_emailed_at timestamptz;

ALTER TABLE public."Booking"
  ADD COLUMN IF NOT EXISTS guest_checkout_token_hash text,
  ADD COLUMN IF NOT EXISTS claimed_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receipt_emailed_at timestamptz;

ALTER TABLE public."PlanRequest"
  ADD COLUMN IF NOT EXISTS guest_email text,
  ADD COLUMN IF NOT EXISTS guest_name text,
  ADD COLUMN IF NOT EXISTS guest_token_hash text,
  ADD COLUMN IF NOT EXISTS claimed_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receipt_emailed_at timestamptz;

ALTER TABLE public."PackageCredit"
  ADD COLUMN IF NOT EXISTS guest_email text,
  ADD COLUMN IF NOT EXISTS guest_name text,
  ADD COLUMN IF NOT EXISTS guest_token_hash text,
  ADD COLUMN IF NOT EXISTS claimed_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receipt_emailed_at timestamptz;

-- ── 2. A guest's rows have no account, and only a guest's ───────────────────

ALTER TABLE public."Payment" ADD COLUMN IF NOT EXISTS is_guest boolean NOT NULL DEFAULT false;
ALTER TABLE public."Payment" ALTER COLUMN payer_id DROP NOT NULL;
ALTER TABLE public."Payment" DROP CONSTRAINT IF EXISTS payment_has_payer;
ALTER TABLE public."Payment" ADD CONSTRAINT payment_has_payer CHECK (payer_id IS NOT NULL OR is_guest);

ALTER TABLE public."PlanRequest" ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public."PlanRequest" DROP CONSTRAINT IF EXISTS plan_request_has_person;
ALTER TABLE public."PlanRequest" ADD CONSTRAINT plan_request_has_person CHECK (user_id IS NOT NULL OR guest_token_hash IS NOT NULL);

ALTER TABLE public."PackageCredit" ALTER COLUMN buyer_user_id DROP NOT NULL;
ALTER TABLE public."PackageCredit" DROP CONSTRAINT IF EXISTS package_credit_has_buyer;
ALTER TABLE public."PackageCredit" ADD CONSTRAINT package_credit_has_buyer CHECK (buyer_user_id IS NOT NULL OR guest_token_hash IS NOT NULL);

ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_has_payer;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_has_payer
  CHECK (recipient_user_id IS NOT NULL OR pay_link_token IS NOT NULL OR guest_token_hash IS NOT NULL);

-- ── 3. Indexes ──────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_business_invoice_guest_token_hash
  ON public."BusinessInvoice" (guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_booking_guest_checkout_token_hash
  ON public."Booking" (guest_checkout_token_hash) WHERE guest_checkout_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_plan_request_guest_token_hash
  ON public."PlanRequest" (guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_package_credit_guest_token_hash
  ON public."PackageCredit" (guest_token_hash) WHERE guest_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_business_invoice_overdue_sweep
  ON public."BusinessInvoice" (due_date) WHERE status IN ('sent', 'viewed') AND due_date IS NOT NULL;

COMMIT;
