-- Backwards compatible: yes. Adds one nullable column to "BusinessQuote" and one partial index; no other table, column,
-- function or grant changes. A deployed backend never reads or writes the column, and business_quote_cards returns it
-- inside the quote's jsonb, where older backends ignore it.
--
-- Quotes in chat (Wave C follow-up, decision 1, the founder's answer of December 9). When a business unschedules an
-- accepted job's visit and a deposit is held, the job gets a 14-day clock: both sides are told, reminded on days 7 and
-- 12, and on day 14, if no new visit was booked, Pantopus cancels the job and refunds the deposit in full.
--
-- visit_dropped_at: when that clock started (the visit was unscheduled with a deposit held). Null while the job has a
-- visit, has no deposit held, or is closed; booking a new visit sets it back to null.
--
-- A job already unscheduled when this runs (its visit cancelled, the quote still accepted, its deposit paid) starts its
-- clock now, so it is told on the next sweep and gets the whole 14 days.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessQuote" ADD COLUMN visit_dropped_at timestamptz;

CREATE INDEX "BusinessQuote_visit_dropped_idx" ON public."BusinessQuote" (visit_dropped_at)
  WHERE visit_dropped_at IS NOT NULL AND status = 'accepted';

UPDATE public."BusinessQuote" q SET visit_dropped_at = now()
 WHERE q.status = 'accepted' AND q.visit_dropped_at IS NULL
   AND EXISTS (SELECT 1 FROM public."Booking" b WHERE b.id = q.booking_id AND b.status IN ('cancelled', 'declined'))
   AND EXISTS (SELECT 1 FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'deposit' AND i.status = 'paid');

COMMIT;
