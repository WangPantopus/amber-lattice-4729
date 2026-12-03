-- Backwards compatible: yes. Two new tables (founder-approved, decision 11 of the Around you redesign, 2026-12-02),
-- two nullable columns on seeder_content_queue and a wider topic check on seeder_sources. Deployed backends and the
-- seeder Lambda never name the new tables or columns (they select and insert by column), so they keep working.
--
-- Around you Magazine + Story Reader (AYM, 2026-12-02):
--   around_you_stories          one row per local story: the outlets' items about the same event, clustered by the
--                               backend (services/aroundYou/clusterer.js), with its Pantopus Brief, its living
--                               timeline, its hero, its topics and its public slug. Each story keeps one anchor Post
--                               (the curator post of its earliest item), which holds its reactions, replies and saves.
--   around_you_story_sources    the outlets' items behind a story, kept after the fetcher's queue forgets them;
--                               citation_index is the [n] a brief cites.
--   seeder_content_queue.published_at  the outlet's own publish time (the fetcher kept only when it saw an item).
--   seeder_content_queue.story_id      the story an item was clustered into.
--   seeder_sources.topic        also 'politics' and 'crime' (the calm editorial policy's two new topics).
-- Both tables are read and written only by the backend's service role: RLS on, no policies.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.around_you_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid UNIQUE REFERENCES public."Post"(id) ON DELETE SET NULL,
  cluster_key text NOT NULL,
  geo_tier text NOT NULL CHECK (geo_tier IN ('place', 'county', 'metro', 'state')),
  geo_key text NOT NULL,
  region text,
  state_code text,
  city_slug text,
  place_label text,
  slug text UNIQUE,
  rights_tier text NOT NULL DEFAULT 'commercial_brief'
    CHECK (rights_tier IN ('civic_full', 'open_license', 'commercial_brief', 'partner_full')),
  headline text NOT NULL,
  dek text,
  brief_status text NOT NULL DEFAULT 'pending' CHECK (brief_status IN ('pending', 'generating', 'ready', 'failed')),
  brief_json jsonb,
  timeline_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  hero_kind text NOT NULL DEFAULT 'typography' CHECK (hero_kind IN ('map', 'stat', 'licensed_media', 'typography')),
  hero_json jsonb,
  topics text[] NOT NULL DEFAULT '{}'::text[],
  is_sensitive boolean NOT NULL DEFAULT false,
  source_count smallint NOT NULL DEFAULT 1,
  importance_score real NOT NULL DEFAULT 0,
  published_at timestamptz NOT NULL DEFAULT now(),
  brief_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_around_stories_geo_pub ON public.around_you_stories (geo_key, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_around_stories_region_pub ON public.around_you_stories (region, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_around_stories_state_city ON public.around_you_stories (state_code, city_slug, published_at DESC)
  WHERE brief_status = 'ready';
CREATE INDEX IF NOT EXISTS idx_around_stories_topics ON public.around_you_stories USING gin (topics);
CREATE UNIQUE INDEX IF NOT EXISTS idx_around_stories_cluster_key ON public.around_you_stories (geo_key, cluster_key);

CREATE TABLE IF NOT EXISTS public.around_you_story_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL REFERENCES public.around_you_stories(id) ON DELETE CASCADE,
  citation_index smallint NOT NULL DEFAULT 1,
  queue_row_id uuid,
  source_id text NOT NULL,
  outlet_name text NOT NULL,
  outlet_domain text,
  access text NOT NULL DEFAULT 'free' CHECK (access IN ('official', 'free', 'subscription')),
  original_title text NOT NULL,
  original_url text NOT NULL,
  thumbnail_url text,
  published_at timestamptz,
  added_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (story_id, original_url)
);

CREATE INDEX IF NOT EXISTS idx_around_story_sources_story ON public.around_you_story_sources (story_id, citation_index);
CREATE INDEX IF NOT EXISTS idx_around_story_sources_url ON public.around_you_story_sources (original_url);

ALTER TABLE public.around_you_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.around_you_story_sources ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.seeder_content_queue ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE public.seeder_content_queue ADD COLUMN IF NOT EXISTS story_id uuid
  REFERENCES public.around_you_stories(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_seeder_queue_story ON public.seeder_content_queue (story_id) WHERE story_id IS NOT NULL;

ALTER TABLE public.seeder_sources DROP CONSTRAINT IF EXISTS seeder_sources_topic_check;
ALTER TABLE public.seeder_sources ADD CONSTRAINT seeder_sources_topic_check
  CHECK (topic IS NULL OR topic IN ('events', 'kids', 'sports', 'government', 'business', 'safety', 'politics', 'crime'));

COMMIT;
