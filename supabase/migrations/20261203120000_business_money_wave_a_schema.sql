-- Backwards compatible: yes. Added nullable or defaulted columns, one dropped NOT NULL (no deployed code writes a
-- null there; it reads rows by recipient), widened checks that every existing row already meets, one partial unique
-- index, one partial index and three switch rows (off). Deployed backends never read or write the new columns.
--
-- Wave A, unified business money (docs: wave-a-unified-business-money-spec, section 7, migration A1). One table, three
-- ways to ask a customer for money, all on "BusinessInvoice":
--
--   a named invoice   recipient_user_id set (as today), way_in 'invoice' (or null on older rows)
--   a pay-link        pay_link_token set, recipient_user_id null until a signed-in payer pays it, way_in 'pay_link'
--   the counter QR    a fresh row a customer starts for themselves: recipient_user_id = the customer,
--                     started_by 'customer', way_in 'counter_qr'
--
--   BusinessInvoice.tips_on              the payer is offered a tip (0% Pantopus fee on it)
--   BusinessInvoice.tax_cents            pass-through sales tax the business entered as seller (0% Pantopus fee on it)
--   BusinessInvoice.refunded_cents       what the business has refunded of the payment (mirrors Payment)
--   BusinessInvoice.pay_link_token       the single-use link's secret (https://pantopus.com/pay/<token>)
--   BusinessInvoice.recipient_email      where the link was emailed, if it was; never shown to the payer or public
--   BusinessInvoice.customer_label       the staff's own note of who it is for; never shown publicly
--   BusinessInvoice.checkout_payer_id    who holds the 10-minute checkout of a pay-link
--   BusinessInvoice.checkout_hold_until  until when they hold it
--   BusinessInvoice.way_in               invoice | pay_link | counter_qr
--   BusinessInvoice.fee_basis            pantopus | own, fixed when the payment is made
--   BusinessInvoice.offer_redemption_id  forward link for mail coupons (Wave E); nothing writes it yet
--
--   Payment.sold_type                    also 'pay_link', 'invoice_tip', 'booking_tip', 'booking_deposit',
--                                        'marketplace_order', 'catalog_order'
--   BusinessCustomer first/last_feature  also 'package', 'marketplace', 'quote', 'mail_coupon'
--   BusinessProfile.counter_qr_tips_on   the counter QR offers a tip
--   FeatureFlag business_pay_links, business_invoice_tips, business_invoice_refunds: off until the founder turns them
--   on (gates G1 to G5: the accountant's answer on Washington sales tax, store rules, terms).
--
-- Deploy this migration before the backend that writes and reads these columns.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── BusinessInvoice ─────────────────────────────────────────

ALTER TABLE public."BusinessInvoice" ALTER COLUMN recipient_user_id DROP NOT NULL;

ALTER TABLE public."BusinessInvoice"
  ADD COLUMN IF NOT EXISTS tips_on boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pay_link_token text,
  ADD COLUMN IF NOT EXISTS recipient_email text,
  ADD COLUMN IF NOT EXISTS customer_label text,
  ADD COLUMN IF NOT EXISTS checkout_payer_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS checkout_hold_until timestamptz,
  ADD COLUMN IF NOT EXISTS way_in text,
  ADD COLUMN IF NOT EXISTS fee_basis text,
  ADD COLUMN IF NOT EXISTS offer_redemption_id uuid REFERENCES public."OfferRedemption"(id) ON DELETE SET NULL;

-- A check at a plan keeps its own rules (B5). An ordinary invoice may now carry a tip, a pass-through tax and a
-- refunded amount, and be started by the business or, at the counter, by the customer; it still has no plan request,
-- no deal and no "not covered by the deal" part.
ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_check_fields;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_check_fields CHECK (
  no_deal_cents >= 0 AND discount_cents >= 0 AND tip_cents >= 0 AND tax_cents >= 0
  AND refunded_cents >= 0 AND refunded_cents <= total_cents
  AND (started_by IS NULL OR started_by IN ('business', 'guest', 'customer'))
  AND (plan_post_id IS NOT NULL OR (plan_request_id IS NULL AND no_deal_cents = 0 AND discount_cents = 0
    AND (started_by IS NULL OR started_by IN ('business', 'customer'))))
);

ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_pay_fields;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_pay_fields CHECK (
  (way_in IS NULL OR way_in IN ('invoice', 'pay_link', 'counter_qr'))
  AND (fee_basis IS NULL OR fee_basis IN ('pantopus', 'own'))
  AND (pay_link_token IS NULL OR (length(pay_link_token) BETWEEN 32 AND 128 AND plan_post_id IS NULL))
  AND (customer_label IS NULL OR length(customer_label) <= 120)
  AND (recipient_email IS NULL OR length(recipient_email) <= 320)
);

-- Someone can always be asked to pay it: a named person, or the holder of its link.
ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_has_payer;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_has_payer CHECK (
  recipient_user_id IS NOT NULL OR pay_link_token IS NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS business_invoice_pay_link_token_uidx
  ON public."BusinessInvoice" (pay_link_token) WHERE pay_link_token IS NOT NULL;

COMMENT ON COLUMN public."BusinessInvoice".tips_on IS 'Wave A: the payer is offered a tip; Pantopus takes 0% of it.';
COMMENT ON COLUMN public."BusinessInvoice".tax_cents IS 'Wave A: pass-through sales tax entered by the business as seller; 0% Pantopus fee.';
COMMENT ON COLUMN public."BusinessInvoice".refunded_cents IS 'Wave A: what the business refunded of the payment (mirrors Payment.refunded_amount).';
COMMENT ON COLUMN public."BusinessInvoice".pay_link_token IS 'Wave A: the single-use pay-link secret. Server-only; never returned to anyone but the business''s finance staff.';
COMMENT ON COLUMN public."BusinessInvoice".recipient_email IS 'Wave A: where the pay-link was emailed. Never shown to the payer or publicly.';
COMMENT ON COLUMN public."BusinessInvoice".customer_label IS 'Wave A: the staff''s own note of who a pay-link is for. Never shown publicly.';
COMMENT ON COLUMN public."BusinessInvoice".checkout_payer_id IS 'Wave A: who holds the pay-link''s 10-minute checkout (claim_pay_link_invoice).';
COMMENT ON COLUMN public."BusinessInvoice".checkout_hold_until IS 'Wave A: until when checkout_payer_id holds the checkout.';
COMMENT ON COLUMN public."BusinessInvoice".way_in IS 'Wave A: invoice | pay_link | counter_qr.';
COMMENT ON COLUMN public."BusinessInvoice".fee_basis IS 'Wave A: pantopus | own, fixed when the payment is made.';
COMMENT ON COLUMN public."BusinessInvoice".offer_redemption_id IS 'Wave A: forward link for mail coupons (Wave E). Nothing writes it yet.';

-- ── Payment ─────────────────────────────────────────────────

ALTER TABLE public."Payment" DROP CONSTRAINT IF EXISTS payment_sold_type_check;
ALTER TABLE public."Payment" ADD CONSTRAINT payment_sold_type_check CHECK (sold_type IS NULL OR sold_type IN
  ('task', 'tip', 'invoice', 'plan_spot', 'booking', 'package', 'cancellation_fee', 'plan_bill', 'plan_tip',
   'pay_link', 'invoice_tip', 'booking_tip', 'booking_deposit', 'marketplace_order', 'catalog_order'));

-- The statement's second read: payments made for a business (to its owner's wallet before it had a payout account).
CREATE INDEX IF NOT EXISTS idx_payment_business_meta_captured
  ON public."Payment" ((metadata->>'business_user_id'), captured_at) WHERE metadata->>'business_user_id' IS NOT NULL;

-- ── BusinessCustomer ────────────────────────────────────────

ALTER TABLE public."BusinessCustomer" DROP CONSTRAINT IF EXISTS "BusinessCustomer_first_feature_check";
ALTER TABLE public."BusinessCustomer" ADD CONSTRAINT "BusinessCustomer_first_feature_check" CHECK (first_feature IN
  ('invoice', 'plan', 'booking', 'task', 'package', 'marketplace', 'quote', 'mail_coupon'));
ALTER TABLE public."BusinessCustomer" DROP CONSTRAINT IF EXISTS "BusinessCustomer_last_feature_check";
ALTER TABLE public."BusinessCustomer" ADD CONSTRAINT "BusinessCustomer_last_feature_check" CHECK (last_feature IN
  ('invoice', 'plan', 'booking', 'task', 'package', 'marketplace', 'quote', 'mail_coupon'));

-- ── BusinessProfile ─────────────────────────────────────────

ALTER TABLE public."BusinessProfile"
  ADD COLUMN IF NOT EXISTS counter_qr_tips_on boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public."BusinessProfile".counter_qr_tips_on IS 'Wave A: the counter QR (/pay/b/<username>) offers a tip. Changed by finance.manage.';

-- ── Switches (off) ──────────────────────────────────────────

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_pay_links', false, false, ARRAY[]::uuid[],
   'Wave A: single-use pay-links (email, text or link) and the standing counter QR for a business. Read for the business. Off until the founder turns it on, after the accountant''s answer on Washington sales tax for food and retail (G1) and the terms update (G5).'),
  ('business_invoice_tips', false, false, ARRAY[]::uuid[],
   'Wave A: a business may turn on tips (0% Pantopus fee) and a pass-through sales tax line on its invoices and pay-links. Read for the business.'),
  ('business_invoice_refunds', false, false, ARRAY[]::uuid[],
   'Wave A: a business''s finance staff refund its invoices, pay-links, bookings and packages, in full or in part, until the payout. Read for the business.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
