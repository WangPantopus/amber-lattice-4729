-- Backwards compatible: yes. Three lists of accepted values grow and the check on "Listing" lets four more listing types
-- through; every value and row accepted today still is, and no column, function, grant or policy changes. The deployed
-- backend, web and apps keep working unchanged. Deploy order does not matter.
--
-- The server and the apps offer 18 listing categories and the database knew 13, so saving a listing as Food & Baked
-- Goods, Plants & Garden, Pet Supplies, Arts & Crafts or Tickets & Events answered 500 "Failed to create listing"
-- (invalid input value for enum listing_category), and so did filtering by one of them. The same comparison with
-- backend/constants/marketplace.js found two more lists the server accepts and the database refused:
--   * listing types pre_order, recurring, trade_swap and flash_sale. All four are goods, as
--     frontend/packages/ui-utils/src/marketplace-constants.ts has them; listing_layer_type_check refused them as well.
--   * listing statuses reserved and traded.
-- Conditions, layers, location precision, reveal policy and visibility scope already match.
--
-- The functions that search listings compare these columns as text and keep no list of their own, so none changes.
-- The check compares the type as text too: a value added to an enum can't be used in the transaction that adds it.
SET LOCAL lock_timeout = '5s';

ALTER TYPE public.listing_category ADD VALUE IF NOT EXISTS 'food_baked_goods' BEFORE 'other';
ALTER TYPE public.listing_category ADD VALUE IF NOT EXISTS 'plants_garden' BEFORE 'other';
ALTER TYPE public.listing_category ADD VALUE IF NOT EXISTS 'pet_supplies' BEFORE 'other';
ALTER TYPE public.listing_category ADD VALUE IF NOT EXISTS 'arts_crafts' BEFORE 'other';
ALTER TYPE public.listing_category ADD VALUE IF NOT EXISTS 'tickets_events' BEFORE 'other';

ALTER TYPE public.listing_type ADD VALUE IF NOT EXISTS 'pre_order';
ALTER TYPE public.listing_type ADD VALUE IF NOT EXISTS 'recurring';
ALTER TYPE public.listing_type ADD VALUE IF NOT EXISTS 'trade_swap';
ALTER TYPE public.listing_type ADD VALUE IF NOT EXISTS 'flash_sale';

ALTER TYPE public.listing_status ADD VALUE IF NOT EXISTS 'reserved';
ALTER TYPE public.listing_status ADD VALUE IF NOT EXISTS 'traded';

ALTER TABLE public."Listing"
  DROP CONSTRAINT IF EXISTS listing_layer_type_check,
  ADD CONSTRAINT listing_layer_type_check CHECK (
    (layer = 'goods' AND listing_type::text = ANY (ARRAY['sell_item', 'free_item', 'wanted_request',
      'pre_order', 'recurring', 'trade_swap', 'flash_sale']))
    OR (layer = 'gigs' AND listing_type::text = 'service_gig')
    OR (layer = 'rentals' AND listing_type::text = 'rent_sublet')
    OR (layer = 'vehicles' AND listing_type::text = ANY (ARRAY['vehicle_sale', 'vehicle_rent'])));
