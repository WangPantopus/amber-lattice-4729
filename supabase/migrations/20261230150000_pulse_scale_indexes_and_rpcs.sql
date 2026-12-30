-- Backwards compatible: yes. Adds additive partial/composite indexes and two service-only read RPCs
-- (moment_guess_counts and explore_recent_mark_counts) for Pulse and Moments hot paths.
-- No existing table, column, constraint, index, function, or grant is altered or removed.
SET LOCAL lock_timeout = '5s';

-- Live Moments in map bounding box (momentStore.shownInBox, mapRings, unseenPeople, stripFor)
CREATE INDEX IF NOT EXISTS idx_post_live_moments_box
  ON public."Post" (latitude, longitude, created_at DESC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND moderation_state = 'live'
    AND (post_metadata->'moment'->>'state') = 'live'
    AND latitude IS NOT NULL
    AND longitude IS NOT NULL;

-- Kept-as-post Moments ("Keep this?", momentStore.shownKept)
CREATE INDEX IF NOT EXISTS idx_post_kept_moments_created
  ON public."Post" (created_at DESC, id DESC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND moderation_state = 'live'
    AND (post_metadata->'moment'->>'kept_post_at') IS NOT NULL;

-- My Atlas (GET /api/reinvented/atlas)
CREATE INDEX IF NOT EXISTS idx_post_atlas_user_created
  ON public."Post" (user_id, created_at DESC, id DESC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND (post_metadata->'moment'->>'kept') = 'true';

-- Explore live Moment candidates (services/pulse/explore.js)
CREATE INDEX IF NOT EXISTS idx_post_explore_moments_created
  ON public."Post" (created_at DESC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND moderation_state = 'live'
    AND (post_metadata->'moment'->>'state') = 'live'
    AND (post_metadata->'moment'->'explore') IS NOT NULL;

-- Guess-the-spot live Moments (services/moments/momentGuess.js)
CREATE INDEX IF NOT EXISTS idx_post_guess_moments_created
  ON public."Post" (created_at DESC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND moderation_state = 'live'
    AND (post_metadata->'moment'->>'state') = 'live'
    AND (post_metadata->'moment'->'guess') IS NOT NULL;

-- Eyes-on Ask answer Moments (services/pulse/eyesOn.js)
CREATE INDEX IF NOT EXISTS idx_post_eyes_on_answers
  ON public."Post" ((post_metadata->'moment'->>'eyes_on_for'), created_at ASC, id ASC)
  WHERE is_story = true
    AND archived_at IS NULL
    AND moderation_state = 'live'
    AND (post_metadata->'moment'->>'eyes_on_for') IS NOT NULL;

-- Scheduled "Share later" Moments per user (momentStore.ownScheduledMoments)
CREATE INDEX IF NOT EXISTS idx_post_scheduled_moments_user
  ON public."Post" (user_id, story_expires_at)
  WHERE is_story = true
    AND archived_at IS NULL
    AND (post_metadata->'moment'->>'share_at') IS NOT NULL;

-- Playable item answers sorted newest first (services/pulse/play.js)
CREATE INDEX IF NOT EXISTS idx_post_answer_post_updated
  ON public."PostAnswer" (post_id, updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_post_answer_post_item_updated
  ON public."PostAnswer" (post_id, item, updated_at DESC, id DESC);

-- Connection reposts by user sorted newest first (feedService.readShares)
CREATE INDEX IF NOT EXISTS idx_post_share_user_repost_created
  ON public."PostShare" (user_id, created_at DESC, id DESC)
  WHERE share_type = 'repost';

-- Recent reports per viewer (momentStore.reportedIds)
CREATE INDEX IF NOT EXISTS idx_post_report_reporter_created
  ON public."PostReport" (reported_by, created_at DESC);

-- Recent likes/marks per post (services/pulse/explore.js peopleWhoMarked & GET /posts/:id/likes)
CREATE INDEX IF NOT EXISTS idx_post_like_post_created
  ON public."PostLike" (post_id, created_at DESC);

-- Moment viewers newest first (momentStore.viewersOf)
CREATE INDEX IF NOT EXISTS idx_post_view_post_created
  ON public."PostView" (post_id, created_at DESC);

-- Aggregate guess counts per Moment in SQL instead of streaming up to 20,000 raw MomentGuess rows into Node.
CREATE OR REPLACE FUNCTION public.moment_guess_counts(p_post_ids uuid[])
RETURNS TABLE (post_id uuid, guess_count integer)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT mg.post_id, count(*)::integer AS guess_count
  FROM public."MomentGuess" mg
  WHERE mg.post_id = ANY (p_post_ids)
  GROUP BY mg.post_id
$$;

-- Count distinct non-author markers per post/Moment in a recent window for Explore ("Today, elsewhere").
CREATE OR REPLACE FUNCTION public.explore_recent_mark_counts(p_post_ids uuid[], p_since timestamptz)
RETURNS TABLE (post_id uuid, marker_count integer)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT pl.post_id, count(DISTINCT pl.user_id)::integer AS marker_count
  FROM public."PostLike" pl
  INNER JOIN public."Post" p ON p.id = pl.post_id
  WHERE pl.post_id = ANY (p_post_ids)
    AND pl.created_at >= p_since
    AND pl.user_id IS DISTINCT FROM p.user_id
  GROUP BY pl.post_id
$$;

REVOKE ALL ON FUNCTION public.moment_guess_counts(uuid[]), public.explore_recent_mark_counts(uuid[], timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moment_guess_counts(uuid[]), public.explore_recent_mark_counts(uuid[], timestamptz)
  TO service_role;
