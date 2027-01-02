-- Backwards compatible: yes. One nullable column and one index on it; nothing reads or requires it until a payment is opened from an order.
--
-- Which shop order a counter payment or a payment link pays (services/businessMoney/orderPayment.js). Until now only the payer's note said
-- so, and the monthly statement had to go by it (services/businessStatement.js paidThroughPantopus). One payment at a time for an order:
-- one that was closed unpaid, or given back in full (both are void), leaves room for the next.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN business_order_id uuid REFERENCES public."BusinessOrder"(id) ON DELETE SET NULL;
COMMENT ON COLUMN public."BusinessInvoice".business_order_id IS 'The pay-at-pickup order this counter payment or payment link pays. Null for every other payment.';

CREATE UNIQUE INDEX business_invoice_order_once ON public."BusinessInvoice" (business_order_id)
  WHERE business_order_id IS NOT NULL AND status <> 'void';

COMMIT;
