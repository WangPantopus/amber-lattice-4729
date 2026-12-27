BEGIN;

-- Backwards compatible: yes. "Price is negotiable", which the website asks a seller, is kept with the listing: until now the answer went
-- nowhere. False for every listing there is; the released apps neither send nor show it.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Listing" ADD COLUMN IF NOT EXISTS is_negotiable boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public."Listing".is_negotiable IS 'Its seller said that the price can be talked about.';

NOTIFY pgrst, 'reload schema';
COMMIT;
