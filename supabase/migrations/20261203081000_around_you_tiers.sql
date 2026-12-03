-- Backwards compatible: yes. Nullable or defaulted columns on seeder_config and seeder_sources, wider checks (every
-- existing row passes), and a backfill of the new geo columns for the two pilot regions and for any other region that
-- is the only one placed in its county. Deployed backends and the seeder Lambda select and insert by column and never
-- name the new ones; the Lambda's registry skips a source type it does not know with a log line.
--
-- Around you, nationwide four-tier coverage (Around you Magazine build, December 2, 2026). Every US point resolves to
-- up to four regions, read in order (backend/services/aroundYou/geoResolver.js): its place, its county, its metro and
-- its state. The metro tier is the Census Core-Based Statistical Area (metropolitan or micropolitan, July 2023
-- delineation), keyed by its 5-digit CBSA code; a county outside every CBSA has no metro and its state covers it.
--
--   seeder_config.geo_tier        place / county / metro / state (a region made before this reads as a county)
--   seeder_config.geo_key         'place:<7-digit place GEOID>', 'county:<5-digit county FIPS>', 'metro:<CBSA code>'
--                                 or 'state:<XX>'; one region per key. Null: a region matched by its circle only.
--   seeder_config.metro_code      the CBSA code of a county region's metro (or of a metro region itself)
--   seeder_config.last_opened_at  when someone last opened the region's Around you (written at most once an hour),
--                                 so eager brief work goes to regions people read
--   seeder_sources.auto_approved          true when a rule (not a reviewer) turned the source on
--   seeder_sources.rights_tier            civic_full / open_license / commercial_brief / partner_full: how much of a
--                                         source's reporting a Pantopus Brief may carry (public record in full, open
--                                         licence in full with credit, a commercial outlet only as a short cited
--                                         brief)
--   seeder_sources.health_score           0-100, lowered by failed reads and staleness
--   seeder_sources.consecutive_failures   failed reads in a row (5 pauses the source)
--   seeder_sources.last_item_at           when the source last gave a new item (30 days without one pauses it)
--   seeder_sources.user_flag_count        "Not local" / "Low quality" / "Broken link" reports from readers
--   seeder_sources.review_state           gains 'paused' (the health monitor turned it off) and 'quarantined'
--                                         (readers' reports turned it off); both wait for a reviewer
--   seeder_sources.source_type            gains 'ical' (kept), 'civic_plus', 'legistar', 'federal_recalls' and 'gdelt'
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.seeder_config ADD COLUMN IF NOT EXISTS geo_tier text NOT NULL DEFAULT 'county';
ALTER TABLE public.seeder_config ADD COLUMN IF NOT EXISTS geo_key text;
ALTER TABLE public.seeder_config ADD COLUMN IF NOT EXISTS metro_code text;
ALTER TABLE public.seeder_config ADD COLUMN IF NOT EXISTS last_opened_at timestamp with time zone;

ALTER TABLE public.seeder_config DROP CONSTRAINT IF EXISTS seeder_config_geo_tier_check;
ALTER TABLE public.seeder_config ADD CONSTRAINT seeder_config_geo_tier_check
  CHECK (geo_tier IN ('place', 'county', 'metro', 'state'));
ALTER TABLE public.seeder_config DROP CONSTRAINT IF EXISTS seeder_config_geo_key_check;
ALTER TABLE public.seeder_config ADD CONSTRAINT seeder_config_geo_key_check
  CHECK (geo_key IS NULL OR geo_key ~ '^(place:[0-9]{7}|county:[0-9]{5}|metro:[0-9]{5}|state:[A-Z]{2})$');
ALTER TABLE public.seeder_config DROP CONSTRAINT IF EXISTS seeder_config_metro_code_check;
ALTER TABLE public.seeder_config ADD CONSTRAINT seeder_config_metro_code_check
  CHECK (metro_code IS NULL OR metro_code ~ '^[0-9]{5}$');
CREATE UNIQUE INDEX IF NOT EXISTS seeder_config_geo_key_key
  ON public.seeder_config (geo_key) WHERE geo_key IS NOT NULL;

ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS auto_approved boolean NOT NULL DEFAULT false;
ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS rights_tier text NOT NULL DEFAULT 'commercial_brief';
ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS health_score smallint NOT NULL DEFAULT 100;
ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS consecutive_failures smallint NOT NULL DEFAULT 0;
ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS last_item_at timestamp with time zone;
ALTER TABLE public.seeder_sources ADD COLUMN IF NOT EXISTS user_flag_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_rights_tier_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_rights_tier_check
  CHECK (rights_tier IN ('civic_full', 'open_license', 'commercial_brief', 'partner_full'));
ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_health_score_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_health_score_check
  CHECK (health_score BETWEEN 0 AND 100);
ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_consecutive_failures_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_consecutive_failures_check
  CHECK (consecutive_failures >= 0);
ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_user_flag_count_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_user_flag_count_check
  CHECK (user_flag_count >= 0);

ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_review_state_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_review_state_check
  CHECK (review_state IS NULL OR review_state IN ('proposed', 'approved', 'rejected', 'paused', 'quarantined'));

ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_source_type_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_source_type_check CHECK (
  source_type = ANY (ARRAY[
    'rss'::text, 'seasonal'::text, 'google_news'::text, 'nws_alerts'::text, 'air_quality'::text,
    'usgs_earthquakes'::text, 'on_this_day'::text, 'ical'::text,
    'civic_plus'::text, 'legistar'::text, 'federal_recalls'::text, 'gdelt'::text
  ])
);

CREATE INDEX IF NOT EXISTS idx_seeder_config_geo_tier ON public.seeder_config (geo_tier) WHERE active;

-- The two pilot regions: Clark County, WA is its county; "Portland Metro" is the Portland-Vancouver-Hillsboro metro
-- (CBSA 38900), whose sources are Portland's outlets.
UPDATE public.seeder_config
   SET geo_tier = 'county', geo_key = 'county:53011', metro_code = '38900'
 WHERE region = 'clark_county' AND geo_key IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.seeder_config k WHERE k.geo_key = 'county:53011');
UPDATE public.seeder_config
   SET geo_tier = 'metro', geo_key = 'metro:38900', metro_code = '38900'
 WHERE region = 'portland_metro' AND geo_key IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.seeder_config k WHERE k.geo_key = 'metro:38900');

-- Any other region the feeds job has already placed in a county becomes that county's region when it is the only one
-- there; where two circles share a county, both stay matched by their circles and the county's next region is made
-- under its key (backend/services/seederProvisioningService.js).
WITH placed AS (
  SELECT region, county_fips, count(*) OVER (PARTITION BY county_fips) AS sharing
    FROM public.seeder_config
   WHERE geo_key IS NULL AND county_fips ~ '^[0-9]{5}$' AND region NOT IN ('clark_county', 'portland_metro')
)
UPDATE public.seeder_config c
   SET geo_key = 'county:' || p.county_fips
  FROM placed p
 WHERE c.region = p.region AND p.sharing = 1
   AND NOT EXISTS (SELECT 1 FROM public.seeder_config k WHERE k.geo_key = 'county:' || p.county_fips);

-- Every source that reads a government's own site is public record.
UPDATE public.seeder_sources
   SET rights_tier = 'civic_full'
 WHERE rights_tier = 'commercial_brief'
   AND url ~* '^https?://([a-z0-9-]+\.)*([a-z0-9-]+\.gov|[a-z0-9-]+\.[a-z]{2}\.us|k12\.[a-z]{2}\.us)(/|$)';
COMMIT;
