-- Backwards compatible: yes. One added nullable column (a reference to its own table) and one partial index, both empty
-- on every existing row; no table, function, policy or grant changes. Deployed backends never read or write it.
--
-- BusinessInvoice.crew_day_link_id: the payment link of a Crew Day arranged by hand that a house paid on
-- (backend/services/businessMoney/crewDayLinks.js). One link is good for every house on the street, and each house pays
-- a row of its own, as each customer does at the counter (way_in 'counter_qr'). This says which link the row came from,
-- and so what the crew pays on it: the rate of an invoice to a household Pantopus brought.
--
-- The link is a row as well: way_in 'counter_qr' with a pay_link_token, 'draft' while it is open and 'void' once it is
-- stopped. Nothing pays, lists, bills or sweeps such a row, so no reader takes the link for an invoice.
--
-- Deploy this migration before the backend that writes and reads the column.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice"
  ADD COLUMN IF NOT EXISTS crew_day_link_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS business_invoice_crew_day_link_idx
  ON public."BusinessInvoice" (crew_day_link_id) WHERE crew_day_link_id IS NOT NULL;

COMMENT ON COLUMN public."BusinessInvoice".crew_day_link_id IS 'A house''s payment on a Crew Day''s payment link: the row of that link (crewDayLinks). Null on any other row.';

COMMIT;
