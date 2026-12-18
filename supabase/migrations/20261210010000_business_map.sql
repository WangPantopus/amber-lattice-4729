-- Backwards compatible: yes. One additive table that only the server reads and writes, and one off-by-default flag.
--
-- The business map (founder-approved December 9, 2026; docs/product/business-discovery-map/CONTRACT.md §2, §8). The
-- founder approved this one new table, "BusinessListingReport": a signed-in person's report that a catalog listing
-- is closed, in the wrong place, not a business, a duplicate, or (from its owner) to be removed. Reports live here so
-- they outlive the monthly catalog rebuild; a listing's id is stable across builds and folded ids follow the catalog's
-- aliases.
--
--   - Row security on, no policies and no grant to anon or authenticated: only the server (service_role) reads and
--     writes it. A report's note and who wrote it never leave the server.
--   - One open report per person, listing and kind (a partial unique index).
--   - An admin accepts or rejects a report through the server's admin routes; an accepted report of kind closed,
--     not_a_business, duplicate or remove_my_listing hides the listing on the map, in search and on its card.
--   - FeatureFlag business_map, off: the map's listings, the listing card, its reports and the search's listings.
--     Off, every answer is today's and the new routes answer 404. Deployed apps and backends never read the table
--     or the flag, so nothing changes until the founder turns it on.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."BusinessListingReport" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pantopus_id       text NOT NULL CHECK (pantopus_id ~ '^biz_[a-z0-9]{1,40}$'),
  reporter_user_id  uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN (
                      'closed', 'wrong_place', 'not_a_business', 'duplicate', 'remove_my_listing', 'other'
                    )),
  note              text CHECK (note IS NULL OR char_length(note) <= 1000),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  reviewed_at       timestamptz,
  reviewed_by       uuid REFERENCES public."User"(id) ON DELETE SET NULL
);

ALTER TABLE public."BusinessListingReport" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessListingReport" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessListingReport" TO service_role;

-- One open report per person, listing and kind.
CREATE UNIQUE INDEX business_listing_report_open_once_idx
  ON public."BusinessListingReport" (pantopus_id, reporter_user_id, kind) WHERE status = 'open';
-- The admin queue, oldest first.
CREATE INDEX business_listing_report_status_idx
  ON public."BusinessListingReport" (status, created_at);
-- The listings an accepted report hides (read whole by the server every few minutes).
CREATE INDEX business_listing_report_hidden_idx
  ON public."BusinessListingReport" (pantopus_id)
  WHERE status = 'accepted' AND kind IN ('closed', 'not_a_business', 'duplicate', 'remove_my_listing');

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_map', false, false, ARRAY[]::uuid[],
   'The business map: every business the catalog can place on the business discovery map, its listing card, claim and report. Off, every screen and answer is today''s. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
