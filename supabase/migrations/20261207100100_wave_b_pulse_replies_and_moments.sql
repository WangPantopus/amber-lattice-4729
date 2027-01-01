-- Backwards compatible: yes. Adds nullable columns, partial indexes, two server-only SECURITY DEFINER helpers,
-- role defaults for the three new permissions, and two FeatureFlag rows (enabled globally per December 3 founder
-- direction, retaining instant per-flag kill switches). Deployed backends never read or write the new columns.
--
-- Wave B — Verified Business Pulse Replies & Action-Linked Business Moments:
--   PostComment.actor_user_id   staff member who wrote a business reply (internal audit/retry only; never sent to viewers)
--   PostComment.reply_basis     why the business was eligible ('mention' | 'place_tag' | 'organic_match' | 'thread_followup')
--   PostComment.attachment      optional validated single action chip reference (hydrated server-side on read)
--   Post.place_ref              canonical venue key (osm:node/123) linking posts & Moments to BusinessLocation.place_ref
--   insert_business_post_comment         atomic advisory-locked business reply insert (1 top-level, ≤4 total, ≤5/7d unsolicited);
--                                        it writes the reply's `pulse.reply` audit line, and the 7-day count is of those
--                                        lines, so a reply taken down afterwards still counts
--   enforce_business_moment_daily_cap    atomic advisory-locked 2/location/24h cap for business-authored Moments only
--
-- Deploy this migration before the backend that reads or writes these columns.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Role defaults for Wave B business permissions ─────────────────────────
-- Owners receive all permissions in code. Existing rows win (ON CONFLICT DO NOTHING).
INSERT INTO public."BusinessRolePermission" (role_base, permission, allowed)
VALUES
  ('admin',  'pulse.reply',  true),
  ('admin',  'moments.post', true),
  ('admin',  'inbox.reply',  true),
  ('editor', 'pulse.reply',  true),
  ('editor', 'moments.post', true),
  ('editor', 'inbox.reply',  true),
  ('staff',  'pulse.reply',  false),
  ('staff',  'moments.post', false),
  ('staff',  'inbox.reply',  true),
  ('viewer', 'pulse.reply',  false),
  ('viewer', 'moments.post', false),
  ('viewer', 'inbox.reply',  false)
ON CONFLICT DO NOTHING;

-- ── 2. PostComment business reply columns & indexes ──────────────────────────
ALTER TABLE public."PostComment"
  ADD COLUMN IF NOT EXISTS actor_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reply_basis text,
  ADD COLUMN IF NOT EXISTS attachment jsonb;

ALTER TABLE public."PostComment"
  DROP CONSTRAINT IF EXISTS post_comment_reply_basis_check;
ALTER TABLE public."PostComment"
  ADD CONSTRAINT post_comment_reply_basis_check
  CHECK (reply_basis IS NULL OR reply_basis IN ('mention', 'place_tag', 'organic_match', 'thread_followup'));

CREATE INDEX IF NOT EXISTS idx_post_comment_business_post
  ON public."PostComment" (post_id, user_id)
  WHERE identity_context_type = 'business'
    AND is_deleted = false;

-- A business's inbox finds the replies that mention it (mentioned_business_ids, written since Wave B).
CREATE INDEX IF NOT EXISTS idx_post_comment_mentioned_businesses
  ON public."PostComment" USING gin (mentioned_business_ids)
  WHERE is_deleted = false;

COMMENT ON COLUMN public."PostComment".actor_user_id IS 'Wave B: acting staff member for a business reply. Internal audit/retry only; never returned to viewers.';
COMMENT ON COLUMN public."PostComment".reply_basis IS 'Wave B: eligibility basis for a business Pulse reply (mention | place_tag | organic_match | thread_followup).';
COMMENT ON COLUMN public."PostComment".attachment IS 'Wave B: optional single action attachment reference on a business reply, hydrated server-side on read.';

-- ── 3. Post.place_ref & business Moment cap index ────────────────────────────
ALTER TABLE public."Post"
  ADD COLUMN IF NOT EXISTS place_ref text;

ALTER TABLE public."Post"
  DROP CONSTRAINT IF EXISTS post_place_ref_form;
ALTER TABLE public."Post"
  ADD CONSTRAINT post_place_ref_form
  CHECK (place_ref IS NULL OR place_ref ~ '^osm:(node|way|relation)/[0-9]{1,19}$');

CREATE INDEX IF NOT EXISTS idx_post_place_ref
  ON public."Post" (place_ref, created_at DESC)
  WHERE place_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_post_business_moment_cap
  ON public."Post" (business_author_id, created_at DESC)
  WHERE is_story = true AND post_as = 'business'::public.post_as_type;

COMMENT ON COLUMN public."Post".place_ref IS 'Wave B: canonical OSM venue key (osm:node/123) linking posts and Moments to BusinessLocation.place_ref.';

-- ── 4. Atomic business reply insert RPC (advisory-locked caps) ───────────────
CREATE OR REPLACE FUNCTION public.insert_business_post_comment(
  p_comment_id uuid,
  p_post_id uuid,
  p_business_id uuid,
  p_actor_user_id uuid,
  p_comment text,
  p_parent_comment_id uuid,
  p_reply_basis text,
  p_attachment jsonb DEFAULT NULL,
  p_weekly_limit integer DEFAULT 5
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
SET lock_timeout = '5s'
AS $$
DECLARE
  v_post_count integer := 0;
  v_weekly_used integer := 0;
  v_oldest timestamptz := NULL;
  v_row public."PostComment"%ROWTYPE;
  v_limit integer := GREATEST(COALESCE(p_weekly_limit, 5), 0);
BEGIN
  IF p_post_id IS NULL OR p_business_id IS NULL OR p_actor_user_id IS NULL OR p_reply_basis IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_ARGUMENTS');
  END IF;

  -- Serialize concurrent managers acting for this business on this post and on its weekly cap.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'business_post_reply:' || p_post_id::text || ':' || p_business_id::text, 0));
  IF p_reply_basis = 'organic_match' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'business_reply_cap:' || p_business_id::text, 0));
  END IF;

  -- Idempotent retry check: let the route verify payload equality on the existing row.
  IF p_comment_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public."PostComment" WHERE id = p_comment_id;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'idempotent', true, 'comment_id', v_row.id, 'comment', to_jsonb(v_row));
    END IF;
  END IF;

  -- Per-post caps: max 1 top-level reply, max 4 total comments (1 top-level + 3 follow-ups).
  IF p_parent_comment_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public."PostComment"
      WHERE post_id = p_post_id
        AND user_id = p_business_id
        AND identity_context_type = 'business'
        AND parent_comment_id IS NULL
        AND is_deleted = false
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'BUSINESS_ALREADY_REPLIED');
    END IF;
  END IF;

  SELECT count(*)::integer INTO v_post_count
  FROM public."PostComment"
  WHERE post_id = p_post_id
    AND user_id = p_business_id
    AND identity_context_type = 'business'
    AND is_deleted = false;

  IF v_post_count >= 4 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BUSINESS_THREAD_CAP', 'used', v_post_count, 'limit', 4);
  END IF;

  -- Rolling 7-day unsolicited category-match cap (mentions, place tags & follow-ups are uncapped). Counted from the
  -- audit lines written below, one per reply sent: taking a reply down gives none back (its neighbor was already told).
  IF p_reply_basis = 'organic_match' THEN
    SELECT count(*)::integer, min(created_at)
    INTO v_weekly_used, v_oldest
    FROM public."BusinessAuditLog"
    WHERE business_user_id = p_business_id
      AND action = 'pulse.reply'
      AND metadata->>'reply_basis' = 'organic_match'
      AND created_at >= clock_timestamp() - interval '7 days';

    IF v_weekly_used >= v_limit THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'BUSINESS_WEEKLY_REPLY_CAP',
        'used', v_weekly_used,
        'limit', v_limit,
        'resets_at', COALESCE(v_oldest + interval '7 days', clock_timestamp() + interval '7 days')
      );
    END IF;
  END IF;

  INSERT INTO public."PostComment" (
    id, post_id, user_id, comment, parent_comment_id,
    identity_context_type, identity_context_id, actor_user_id, reply_basis, attachment
  ) VALUES (
    COALESCE(p_comment_id, gen_random_uuid()),
    p_post_id, p_business_id, p_comment, p_parent_comment_id,
    'business', p_business_id, p_actor_user_id, p_reply_basis, p_attachment
  )
  RETURNING * INTO v_row;

  -- The audit line, in the same transaction as the reply it counts.
  INSERT INTO public."BusinessAuditLog" (business_user_id, actor_user_id, action, target_type, target_id, metadata)
  VALUES (p_business_id, p_actor_user_id, 'pulse.reply', 'PostComment', v_row.id, jsonb_build_object(
    'post_id', p_post_id,
    'reply_basis', p_reply_basis,
    'parent_comment_id', p_parent_comment_id,
    'attachment_type', p_attachment->>'type'
  ));

  RETURN jsonb_build_object('ok', true, 'idempotent', false, 'comment_id', v_row.id, 'comment', to_jsonb(v_row));
END;
$$;

REVOKE ALL ON FUNCTION public.insert_business_post_comment(uuid, uuid, uuid, uuid, text, uuid, text, jsonb, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_business_post_comment(uuid, uuid, uuid, uuid, text, uuid, text, jsonb, integer)
  TO service_role;

COMMENT ON FUNCTION public.insert_business_post_comment(uuid, uuid, uuid, uuid, text, uuid, text, jsonb, integer) IS
  'Wave B: atomically enforces business Pulse reply per-post and rolling 7-day organic_match caps under advisory locks, and writes the reply''s audit line.';

-- ── 5. Atomic 2/location/24h cap trigger for business-authored Moments only ──
-- Regular users pinning their own Moments to a business location never hit this trigger (post_as != 'business').
CREATE OR REPLACE FUNCTION public.enforce_business_moment_daily_cap()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_loc_id text;
  v_series_id text;
  v_count integer := 0;
BEGIN
  IF NEW.is_story IS NOT TRUE OR NEW.post_as IS DISTINCT FROM 'business'::public.post_as_type THEN
    RETURN NEW;
  END IF;

  v_loc_id := NEW.post_metadata->'moment'->'business'->>'location_id';
  v_series_id := NEW.post_metadata->'moment'->'series'->>'id';

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'business_moment_cap:' || COALESCE(v_loc_id, NEW.business_author_id::text, NEW.user_id::text), 0));

  -- Retry of the same idempotent Moment insert passes through.
  IF NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM public."Post" WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  IF v_loc_id IS NOT NULL THEN
    SELECT count(DISTINCT COALESCE(post_metadata->'moment'->'series'->>'id', id::text))::integer
    INTO v_count
    FROM public."Post"
    WHERE is_story = true
      AND post_as = 'business'::public.post_as_type
      -- A location is one business's: naming it lets idx_post_business_moment_cap find its last day.
      AND business_author_id = NEW.business_author_id
      -- One its team deleted doesn't count; one that ended does (the 6-hour ones are archived within the day).
      AND archive_reason IS DISTINCT FROM 'manual'::public.archive_reason
      AND (post_metadata->'moment'->'business'->>'location_id') = v_loc_id
      AND created_at >= clock_timestamp() - interval '24 hours'
      AND (v_series_id IS NULL OR (post_metadata->'moment'->'series'->>'id') IS DISTINCT FROM v_series_id);

    IF v_count >= 2 THEN
      RAISE EXCEPTION 'BUSINESS_MOMENT_DAILY_CAP' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_business_moment_daily_cap() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_business_moment_daily_cap() TO service_role;

DROP TRIGGER IF EXISTS trg_enforce_business_moment_daily_cap ON public."Post";
CREATE TRIGGER trg_enforce_business_moment_daily_cap
  BEFORE INSERT ON public."Post"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_business_moment_daily_cap();

-- ── 6. FeatureFlag rows (enabled globally; kill-switchable in 1 minute) ──────
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_pulse_replies', true, false, ARRAY[]::uuid[],
   'Wave B: allow Pantopus-verified businesses to reply as themselves on relevant Pulse posts (with 5/7d unsolicited cap). On for everyone per December 3 founder direction; flippable as a kill switch.'),
  ('business_moments', true, false, ARRAY[]::uuid[],
   'Wave B: allow Pantopus-verified public storefronts to post Action-Linked Business Moments (max 2/location/24h, zero push in v1). On for everyone per December 3 founder direction; flippable as a kill switch.')
ON CONFLICT (flag_name) DO UPDATE
SET enabled_globally = true,
    updated_at = now(),
    description = EXCLUDED.description;

COMMIT;
