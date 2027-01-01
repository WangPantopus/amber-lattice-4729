-- Backwards compatible: yes. One added nullable column, filled for invoices already paid, and one small partial
-- index. Deployed backends never read or write the column.
--
-- BusinessInvoice.after_paid_at: when what follows a paid invoice was finished (its card in the chat, the receipt in
-- Mail, the customer record that sets the next sale's fee, the notices). Until now those steps ran once, in the
-- request that marked the invoice paid, and nothing recorded whether they finished: a request that died after 'paid'
-- was saved lost them for good, and a person's Pay (whose chat card is its only record) could not be found by either
-- person. The server now sets this when the steps are done, and the hourly payout job finishes any paid invoice of
-- the last three days still without it.
--
-- Invoices paid before this migration are marked done as of when they were paid, so the job never goes back over them.
-- A check at a plan (plan_post_id set) has its own steps and is never looked at.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN IF NOT EXISTS after_paid_at timestamptz;

UPDATE public."BusinessInvoice" SET after_paid_at = coalesce(paid_at, now())
 WHERE status = 'paid' AND after_paid_at IS NULL;

CREATE INDEX IF NOT EXISTS business_invoice_after_paid_pending_idx
  ON public."BusinessInvoice" (paid_at) WHERE status = 'paid' AND after_paid_at IS NULL;

COMMENT ON COLUMN public."BusinessInvoice".after_paid_at IS 'When what follows a paid invoice was finished (chat card, receipt, customer record, notices). Null on a paid invoice: the hourly payout job finishes it.';

COMMIT;
