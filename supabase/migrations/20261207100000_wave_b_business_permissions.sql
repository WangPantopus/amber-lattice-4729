-- Backwards compatible: yes. Adds three values to the business_permission enum. Nothing grants or checks them until
-- the next migration (their role defaults) and the backend that follows, and deployed apps list only the
-- permissions they know.
--
-- Wave B (Verified Business Pulse Replies & Action-Linked Business Moments):
--   pulse.reply    reply in Pulse as the business on eligible neighbor posts
--   moments.post   publish and manage Business Moments at the business's verified public storefront
--   inbox.reply    reply to customers in the business inbox
--
-- A value added to an enum cannot be used in the transaction that adds it, so the role defaults that grant these
-- live in the next migration (same split as 20261113060000_business_permission_plans.sql).
SET LOCAL lock_timeout = '5s';

ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'pulse.reply';
ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'moments.post';
ALTER TYPE public.business_permission ADD VALUE IF NOT EXISTS 'inbox.reply';
