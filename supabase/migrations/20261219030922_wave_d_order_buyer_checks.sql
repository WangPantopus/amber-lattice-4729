-- Backwards compatible: yes. One CHECK on "BusinessOrder" is replaced by a wider one (every row the old one accepted
-- passes the new one) and one CHECK is added that every order written so far passes: place_business_order is the only
-- writer, the storefront backend that calls it is not released yet, and it never prices a discount above the subtotal.
-- No column, function, policy or privilege changes.
--
-- Wave D (storefront orders), two repairs to 20261219022800_wave_d_catalog_commerce_schema.sql found in review:
--
--   1. bo_customer_or_guest asked every order to name an account or a guest's email. "BusinessOrder".customer_user_id is
--      ON DELETE SET NULL, so deleting the account of anyone who had ever ordered left a row with neither: the delete
--      failed on the CHECK (23514) and the person could not close their account. The rule now says only what must
--      always hold: a guest's email is on an order no account holds, paid online. An order whose buyer's account is
--      gone names nobody and stays in the business's records. That a new order names exactly one of the two is
--      place_business_order's check, as before.
--   2. bo_discount_le_subtotal: a discount is never more than the goods it is taken from, so it cannot eat into tax or
--      a tip even if the total stays above zero.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_customer_or_guest;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_customer_or_guest CHECK (
  guest_email IS NULL OR (customer_user_id IS NULL AND payment_mode = 'prepaid')
);

ALTER TABLE public."BusinessOrder" DROP CONSTRAINT IF EXISTS bo_discount_le_subtotal;
ALTER TABLE public."BusinessOrder" ADD CONSTRAINT bo_discount_le_subtotal CHECK (discount_cents <= subtotal_cents);

COMMIT;
