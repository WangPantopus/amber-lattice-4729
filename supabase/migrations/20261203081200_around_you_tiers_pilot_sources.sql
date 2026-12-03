-- Backwards compatible: yes. Data rows only (new seeder_sources rows, each only where its region exists; an existing
-- row with the same source id is left as it is). Deployed backends and the seeder Lambda read the rss rows on their
-- next run like any other source; nothing else changes.
--
-- Around you, nationwide four-tier coverage (Around you Magazine build, December 2, 2026; spec section 3.5): the pilot's
-- additions that publish a feed on their own site. Each feed was read on 2026-12-02 through the fetch guard
-- (backend/services/aroundYou/guardedFetch.js) after its robots.txt allowed us, with stories from the last weeks:
--   clark_county   (county:53011)  C-TRAN                    https://www.c-tran.com/?format=feed&type=rss (public transit agency: public record)
--   portland_metro (metro:38900)   Portland Mercury          https://www.portlandmercury.com/feed/
--                                  BikePortland              https://bikeportland.org/feed
--                                  Bridgetown Bites          https://bridgetownbites.com/feed/
--                                  Eater Portland            https://pdx.eater.com/rss/index.xml
--                                  Oregon ArtsWatch          https://www.orartswatch.org/feed/
--                                  TriMet                    https://news.trimet.org/feed/ (public transit agency: public record)
-- InvestigateWest (https://www.investigatewest.org/latest/rss/, read the same day) is Washington's: the state regions are
-- made by the worker after deploys, so it is added with them (backend/services/aroundYou/stateOutlets.js STATE_EXTRAS).
-- The cities' and the county's own sites (Ridgefield, Battle Ground, Washougal, La Center calendars and news) are found
-- by the hourly civic discovery (backend/services/aroundYou/feeds/civicPlus.js), not listed here. Not added, and why:
-- Clark County's and Camas's sites ask automated readers to stay out (robots.txt); The Reflector and Bozeman's site
-- answer 403; Clark Public Utilities' feed last posted in 2015; Fort Vancouver Regional Libraries' news feed last posted
-- 2026-10-19; the Port of Vancouver, the Interstate Bridge program, the school districts and PDX name no feed on their
-- home pages; Cascade PBS's feed last posted in 2025; KUOW's and KNKX's feeds are empty; PDXtoday (6AM City) is not
-- read because 6AM City's terms forbid reuse of its content without written consent.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.seeder_sources
  (source_id, source_type, url, category, display_name, region, active, priority, access, rights_tier, auto_approved,
   review_state, check_note)
SELECT v.source_id, 'rss', v.url, v.category, v.display_name, c.region, true, 3, 'free', v.rights_tier, true,
       'approved',
       json_build_object('v', 1, 'status', 'proposed', 'checked_at', '2026-12-02T23:55:00Z', 'tier', 'A',
         'gates', json_build_object('rule', 'pilot_list'), 'why', 'Around you spec section 3.5 (pilot additions)')::text
  FROM (VALUES
    ('rss:ctran', 'https://www.c-tran.com/?format=feed&type=rss', 'community_resource', 'C-TRAN', 'county:53011', 'civic_full'),
    ('rss:portland_mercury', 'https://www.portlandmercury.com/feed/', 'local_news', 'Portland Mercury', 'metro:38900', 'commercial_brief'),
    ('rss:bikeportland', 'https://bikeportland.org/feed', 'local_news', 'BikePortland', 'metro:38900', 'commercial_brief'),
    ('rss:bridgetown_bites', 'https://bridgetownbites.com/feed/', 'local_news', 'Bridgetown Bites', 'metro:38900', 'commercial_brief'),
    ('rss:eater_portland', 'https://pdx.eater.com/rss/index.xml', 'local_news', 'Eater Portland', 'metro:38900', 'commercial_brief'),
    ('rss:or_artswatch', 'https://www.orartswatch.org/feed/', 'local_news', 'Oregon ArtsWatch', 'metro:38900', 'commercial_brief'),
    ('rss:trimet', 'https://news.trimet.org/feed/', 'community_resource', 'TriMet', 'metro:38900', 'civic_full')
  ) AS v (source_id, url, category, display_name, geo_key, rights_tier)
  JOIN public.seeder_config c ON c.geo_key = v.geo_key
ON CONFLICT (source_id, region) DO NOTHING;
COMMIT;
