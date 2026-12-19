-- Backwards compatible: yes. Adds one value to the business_permission enum. Nothing grants or checks it until the next
-- migration (its role defaults) and the backend that follows, and deployed apps list only the permissions they know.
--
-- Wave D (storefront orders):
--   orders.manage  see the business's order queue and accept, prepare, ready, complete and decline its orders
--
-- A value added to an enum cannot be used in the transaction that adds it, so the role defaults that grant it live in
-- the next migration (as 20261209100000_wave_c_business_permissions.sql).
SET LOCAL lock_timeout = '5s';

ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'orders.manage';
