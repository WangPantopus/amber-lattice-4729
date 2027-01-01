-- Backwards compatible: yes. Only the new saved Task alert path calls this
-- function. Older readers and senders keep the same rows and throttle.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The server checks eligibility and matches the shown area. Under lock, require
-- those same criteria and the same published revision. A missing response can
-- lose a push, but cannot consume a cooldown without storing the in-app alert.
CREATE FUNCTION public.store_gig_search_alert(
  p_user_id uuid, p_gig_id uuid, p_scope_version integer, p_updated_at timestamptz,
  p_undo_expires_at timestamptz, p_matches jsonb
) RETURNS SETOF public."Notification"
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
  matched uuid[];
  sent_at timestamptz;
  notice public."Notification"%ROWTYPE;
BEGIN
  -- Do not put private search terms or coordinates in a notice. A changed,
  -- removed or paused choice may not be replaced by an unrelated active one.
  matched := ARRAY(
    SELECT s.id
    FROM public."GigSavedSearch" s
    WHERE s.user_id = p_user_id AND s.notify
      AND (s.last_notified_at IS NULL OR s.last_notified_at < clock_timestamp() - interval '30 minutes')
      AND EXISTS (
        SELECT 1 FROM jsonb_populate_recordset(NULL::public."GigSavedSearch", p_matches) m
        WHERE m.id = s.id AND
          (m.latitude, m.longitude, m.radius_miles, m.category, m.search, m.min_price, m.max_price, m.schedule_type, m.pay_type)
          IS NOT DISTINCT FROM
          (s.latitude, s.longitude, s.radius_miles, s.category, s.search, s.min_price, s.max_price, s.schedule_type, s.pay_type)
      )
    ORDER BY s.id FOR UPDATE
  );
  IF cardinality(matched) = 0 THEN RETURN; END IF;

  PERFORM 1 FROM public."Gig" WHERE id = p_gig_id FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  sent_at := clock_timestamp();
  IF NOT EXISTS (
    SELECT 1 FROM public."Gig" g WHERE g.id = p_gig_id
      AND g.status = 'open' AND g.accepted_by IS NULL AND g.cancelled_at IS NULL
      AND g.scope_version = p_scope_version AND g.updated_at = p_updated_at
      AND g.undo_expires_at IS NOT DISTINCT FROM p_undo_expires_at
      AND ((p_undo_expires_at IS NULL AND g.source_flow = 'classic') OR p_undo_expires_at <= sent_at)
      AND least(g.deadline, g.scheduled_start, g.schedule_end_at,
          coalesce(g.time_window_end, g.time_window_start),
          (g.event_details->>'shiftStart')::timestamptz, (g.event_details->>'shiftEnd')::timestamptz,
          'infinity'::timestamptz) > sent_at
      AND g.user_id <> p_user_id AND g.created_by <> p_user_id
      AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b WHERE
        (b.blocker_user_id = p_user_id AND b.blocked_user_id IN (g.user_id, g.created_by))
        OR (b.blocked_user_id = p_user_id AND b.blocker_user_id IN (g.user_id, g.created_by)))
      AND NOT EXISTS (SELECT 1 FROM public.dismissed_gigs d WHERE d.user_id = p_user_id AND d.gig_id = g.id)
  ) THEN RETURN; END IF;

  INSERT INTO public."Notification" (user_id, type, title, body, icon, link, metadata, created_at, idempotency_key)
    VALUES (p_user_id, 'gig_saved_search_match', 'New task matches your saved search',
      'Open the task to see the details.', 'search', '/gigs/' || p_gig_id,
      jsonb_build_object('gig_id', p_gig_id, 'saved_search_id', matched[1]), sent_at,
      'gig-search:' || p_gig_id || ':' || p_scope_version || ':' || p_user_id)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    RETURNING * INTO notice;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public."GigSavedSearch" SET last_notified_at = sent_at
    WHERE user_id = p_user_id AND id = ANY(matched);
  RETURN NEXT notice;
END;
$$;
REVOKE ALL ON FUNCTION public.store_gig_search_alert(uuid, uuid, integer, timestamptz, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_gig_search_alert(uuid, uuid, integer, timestamptz, timestamptz, jsonb) TO service_role;
COMMIT;
