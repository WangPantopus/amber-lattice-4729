-- Backwards compatible: yes. Adds four values to the business_permission enum. Nothing grants or checks them until the
-- next migration (their role defaults) and the backend that follows, and deployed apps list only the permissions they
-- know.
--
-- Wave C (business services):
--   quotes.manage    send, change and withdraw quotes in the business's chats
--   bookings.manage  change the business's bookings, booking pages and booking links
--   gigs.bid         bid on tasks as the business and choose who does them
--   gigs.work        do the work of a task the business took
--
-- A value added to an enum cannot be used in the transaction that adds it, so the role defaults that grant these live
-- in the next migration (as 20261207100000_wave_b_business_permissions.sql).
SET LOCAL lock_timeout = '5s';

ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'quotes.manage';
ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'bookings.manage';
ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'gigs.bid';
ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'gigs.work';
