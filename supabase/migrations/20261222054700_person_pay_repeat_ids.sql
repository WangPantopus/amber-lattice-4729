-- Backwards compatible: yes. One added nullable column, empty on every existing row; no table, index, policy or grant
-- changes. Deployed backends never read or write it.
--
-- BusinessInvoice.repeat_ids: later requests for a person's unfinished Pay (way_in 'person_pay') that went on with its
-- row. A Pay's row id comes from the payer's request id, so a retry finds its row. When the card was accepted but
-- nobody could confirm it yet, the website or a restarted app asks again under a new request id. The server then goes
-- on with the unfinished row instead of making a second payment (backend/services/moneyRequests.js repeatedPay), and
-- notes the new id here: a retry of that request finds the same payment also once it has gone through.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessInvoice" ADD COLUMN IF NOT EXISTS repeat_ids uuid[];

COMMENT ON COLUMN public."BusinessInvoice".repeat_ids IS 'A person''s Pay: the ids of later requests for the same unfinished payment that went on with this row (moneyRequests.repeatedPay). Null on any other row.';

COMMIT;
