-- The last new time a business suggested for a visit, and what became of it. Until now a "no", or a yes to a time that was
-- taken meanwhile, was only in a notification, and the business's list couldn't show it.
-- { at, from, to, told, again, answer, answered_at }: told is whether the notice went out (null: not known); again, whether
-- another time was suggested before; answer is yes, no or not_free (null: none yet). Read by whoever runs the business's bookings. Null on every booking there is.
-- Backwards compatible: yes. One nullable column without a default; the server before this one never writes it.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Booking" ADD COLUMN IF NOT EXISTS new_time_asked jsonb;
COMMENT ON COLUMN public."Booking".new_time_asked IS 'The last new time the business suggested and its answer: { at, from, to, told, again, answer, answered_at }';

COMMIT;
