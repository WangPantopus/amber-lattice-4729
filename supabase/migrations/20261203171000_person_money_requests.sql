-- Backwards compatible: yes. Widens one check and adds one nullable column; no new table, nothing existing changes.
--
-- Pay a person (money loop, founder December 3): a person asks a person for money, or pays a person at once, always
-- for a named thing and by card, on the business invoice engine. A person's request is a BusinessInvoice row:
--
--   business_user_id   the person who is paid (a person's account, not only a business's)
--   recipient_user_id  the person who pays
--   way_in             'person_request' (they asked) or 'person_pay' (the payer paid at once), besides
--                      invoice | pay_link | counter_qr
--   closed_reason      why an unpaid one was closed: 'declined' (the payer said no) or 'cancelled' (the asker took it
--                      back); null otherwise
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN IF NOT EXISTS closed_reason text;

ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_closed_reason;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_closed_reason CHECK (
  closed_reason IS NULL OR closed_reason IN ('declined', 'cancelled')
);

ALTER TABLE public."BusinessInvoice" DROP CONSTRAINT IF EXISTS business_invoice_pay_fields;
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_pay_fields CHECK (
  (way_in IS NULL OR way_in IN ('invoice', 'pay_link', 'counter_qr', 'person_request', 'person_pay'))
  AND (fee_basis IS NULL OR fee_basis IN ('pantopus', 'own'))
  AND (pay_link_token IS NULL OR (length(pay_link_token) BETWEEN 32 AND 128 AND plan_post_id IS NULL))
  AND (customer_label IS NULL OR length(customer_label) <= 120)
  AND (recipient_email IS NULL OR length(recipient_email) <= 320)
);

-- A person's requests by who asked and by who pays (limits, To pay).
CREATE INDEX IF NOT EXISTS business_invoice_person_way_idx
  ON public."BusinessInvoice" (way_in, business_user_id, created_at) WHERE way_in IN ('person_request', 'person_pay');

COMMENT ON COLUMN public."BusinessInvoice".way_in IS 'invoice | pay_link | counter_qr (Wave A) | person_request | person_pay (money loop: business_user_id is the person paid).';
COMMENT ON COLUMN public."BusinessInvoice".closed_reason IS 'Money loop: why an unpaid person''s request was closed: declined (payer) or cancelled (asker).';

COMMIT;
