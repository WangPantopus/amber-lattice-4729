-- Backwards compatible: yes. Adds three nullable columns, two checks and two indexes to public."SavedSearch"; no row changes.
--
-- A saved search for items was a set of words and filters with no place, so an alert for it could come from anywhere in the
-- country. It now keeps the point it was saved around and how far to look, as a saved task search does ("GigSavedSearch").
-- No app could save an item search before this. A row without a point is one the API was asked for directly: it still lists
-- in Saved and sends no alerts (services/marketplace/savedSearchService.js).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."SavedSearch"
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS radius_miles numeric;

ALTER TABLE public."SavedSearch"
  DROP CONSTRAINT IF EXISTS saved_search_place_whole,
  ADD CONSTRAINT saved_search_place_whole CHECK (num_nonnulls(latitude, longitude, radius_miles) IN (0, 3)),
  DROP CONSTRAINT IF EXISTS saved_search_place_range,
  ADD CONSTRAINT saved_search_place_range CHECK (
    latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND radius_miles > 0 AND radius_miles <= 100
  );

-- The same words and filters are one saved search: saving them again changes its distance and its alerts.
CREATE UNIQUE INDEX IF NOT EXISTS saved_search_same_once_idx
  ON public."SavedSearch" (user_id, lower(coalesce(query, '')), filters) WHERE latitude IS NOT NULL;

-- A new item is matched against the searches saved around it.
CREATE INDEX IF NOT EXISTS saved_search_around_idx
  ON public."SavedSearch" (latitude, longitude) WHERE notify_new_matches AND latitude IS NOT NULL;

COMMENT ON COLUMN public."SavedSearch".radius_miles IS 'How far from (latitude, longitude) an item may be for this search to tell of it.';

COMMIT;
