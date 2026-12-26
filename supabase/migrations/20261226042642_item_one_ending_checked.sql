-- Backwards compatible: yes. Reads each row once and changes none. Apply after 20261226042632_item_one_ending.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public."ListingOffer" VALIDATE CONSTRAINT listing_offer_ending;
COMMIT;
