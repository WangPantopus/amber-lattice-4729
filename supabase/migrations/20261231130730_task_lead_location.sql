-- Local requests: the line that says a task was shown to a business also keeps which of its locations was meant, and how far
-- the task was from it.
--
-- Backwards compatible: yes. Both functions of 20261231130621 keep their names and take what they took before. The first
-- answers one column more. The second takes two lists more, which may be left out: without them it writes the line as it
-- did. Nothing else changes, and no row does. The switch business_task_leads is off.
--
-- Each is dropped and made again in this one transaction, because a function can't get a new answer or a new argument in
-- place, and two of one name could not be told apart by a call that leaves the new lists out.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── Who could be shown a task ────────────────────────────────
-- As before, with the location it measured from: the business's nearest open one. Two equally near: its main one first.
DROP FUNCTION public.task_lead_candidates(uuid, text, double precision, double precision, integer);
CREATE FUNCTION public.task_lead_candidates(p_gig_id uuid, p_kind text, p_lat double precision, p_lon double precision, p_limit integer DEFAULT 60)
RETURNS TABLE (business_user_id uuid, rev integer, on_by uuid, distance_m double precision, location_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH wanting AS (
    SELECT p.business_user_id AS id, p.commerce_settings->'local_requests' AS s
      FROM public."BusinessProfile" p
     WHERE p.is_published IS TRUE AND p.commerce_settings->'local_requests'->>'on' = 'true'
       AND p.commerce_settings->'local_requests'->'kinds' ? p_kind
  ), near AS (
    SELECT DISTINCT ON (w.id) w.id, w.s, l.id AS place,
           ST_Distance(l.location, ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography) AS metres
      FROM wanting w JOIN public."BusinessLocation" l ON l.business_user_id = w.id AND l.is_active AND l.location IS NOT NULL
     ORDER BY w.id, metres, l.is_primary DESC NULLS LAST, l.id
  )
  SELECT n.id, (n.s->>'rev')::integer, (n.s->>'on_by')::uuid, n.metres, n.place
    FROM near n
   WHERE n.metres <= (n.s->>'radius_miles')::numeric * 1609.344
     AND NOT (n.s->>'paused' = 'true' AND coalesce((n.s->>'paused_until')::timestamptz > now(), true))
     AND NOT EXISTS (SELECT 1 FROM public."BusinessAuditLog" a
                      WHERE a.action = 'task.matched' AND a.target_id = p_gig_id AND a.business_user_id = n.id)
   ORDER BY floor(n.metres / 804.672),
     (SELECT count(*) FROM public."BusinessAuditLog" a
       WHERE a.business_user_id = n.id AND a.action = 'task.matched' AND a.created_at > now() - interval '7 days'),
     md5(p_gig_id::text || n.id::text)
   LIMIT least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

-- ── Showing it ───────────────────────────────────────────────
-- As before, with each business's location and the miles to it, as its list says them (to the half mile, never closer:
-- some locations keep their address to themselves). The two are written together or not at all. A location that closed
-- since it was measured writes no line for that business.
DROP FUNCTION public.reserve_task_leads(uuid, integer, timestamptz, uuid[], integer[]);
CREATE FUNCTION public.reserve_task_leads(p_gig_id uuid, p_scope_version integer, p_updated_at timestamptz, p_businesses uuid[], p_revs integer[],
  p_locations uuid[] DEFAULT NULL, p_miles numeric[] DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  g public."Gig";
  s jsonb;
  v_id uuid;
  v_shown integer;
  v_most integer;
  i integer;
BEGIN
  IF p_gig_id IS NULL OR coalesce(cardinality(p_businesses), 0) = 0 THEN RETURN; END IF;
  IF cardinality(p_businesses) IS DISTINCT FROM cardinality(p_revs) OR cardinality(p_businesses) > 200 THEN
    RAISE EXCEPTION 'reserve_task_leads: a business without its choices' USING ERRCODE = '22023';
  END IF;
  IF (p_locations IS NOT NULL OR p_miles IS NOT NULL) AND (cardinality(p_locations) IS DISTINCT FROM cardinality(p_businesses)
     OR cardinality(p_miles) IS DISTINCT FROM cardinality(p_businesses) OR array_position(p_miles, NULL) IS NOT NULL) THEN
    RAISE EXCEPTION 'reserve_task_leads: a location without its distance' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id FOR NO KEY UPDATE;
  IF NOT FOUND OR g.status <> 'open' OR g.accepted_by IS NOT NULL OR g.cancelled_at IS NOT NULL
     OR g.scope_version IS DISTINCT FROM p_scope_version OR g.updated_at IS DISTINCT FROM p_updated_at
     OR g.undo_expires_at > clock_timestamp() OR g.deadline <= clock_timestamp() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public."GigBid" b WHERE b.gig_id = g.id AND b.status IN ('pending', 'countered', 'pending_payment', 'accepted'))
     OR EXISTS (SELECT 1 FROM public."GigPaymentAcceptance" a WHERE a.gig_id = g.id AND a.state IN ('initializing', 'pending', 'canceling'))
     OR EXISTS (SELECT 1 FROM public."HomeTaskGigReceipt" h WHERE h.gig_id = g.id) THEN RETURN; END IF;

  -- Every caller locks the businesses in one order, whatever order it ranks them in.
  PERFORM 1 FROM public."BusinessProfile" p WHERE p.business_user_id = ANY (p_businesses)
    ORDER BY p.business_user_id FOR NO KEY UPDATE;
  SELECT count(*) INTO v_shown FROM public."BusinessAuditLog" a WHERE a.action = 'task.matched' AND a.target_id = g.id;

  FOR i IN 1 .. cardinality(p_businesses) LOOP
    EXIT WHEN v_shown >= 12;
    v_id := p_businesses[i];
    SELECT p.commerce_settings->'local_requests' INTO s FROM public."BusinessProfile" p
     WHERE p.business_user_id = v_id AND p.is_published IS TRUE;
    CONTINUE WHEN NOT FOUND OR s IS NULL OR s->>'on' IS DISTINCT FROM 'true' OR (s->>'rev')::integer IS DISTINCT FROM p_revs[i];
    CONTINUE WHEN s->>'paused' = 'true' AND coalesce((s->>'paused_until')::timestamptz > clock_timestamp(), true);
    CONTINUE WHEN p_locations IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public."BusinessLocation" l
       WHERE l.id = p_locations[i] AND l.business_user_id = v_id AND l.is_active);
    CONTINUE WHEN public.business_insider(v_id, g.user_id) OR public.business_insider(v_id, g.created_by);
    CONTINUE WHEN EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = v_id AND b.blocked_user_id IN (g.user_id, g.created_by))
          OR (b.blocked_user_id = v_id AND b.blocker_user_id IN (g.user_id, g.created_by)));
    CONTINUE WHEN EXISTS (SELECT 1 FROM public."BusinessCustomer" c
       WHERE c.business_user_id = v_id AND c.user_id IN (g.user_id, g.created_by) AND c.hidden_at IS NOT NULL);
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.dismissed_gigs d WHERE d.user_id = v_id AND d.gig_id = g.id);
    v_most := least(3, greatest(1, coalesce((s->>'per_day')::integer, 3)));
    CONTINUE WHEN (SELECT count(*) FROM public."BusinessAuditLog" a WHERE a.business_user_id = v_id AND a.action = 'task.matched'
       AND a.created_at > clock_timestamp() - interval '24 hours') >= v_most;

    INSERT INTO public."BusinessAuditLog" (business_user_id, actor_user_id, action, target_type, target_id, metadata, created_at)
    VALUES (v_id, NULL, 'task.matched', 'Gig', g.id, jsonb_build_object('scope_version', g.scope_version)
      || CASE WHEN p_locations IS NULL THEN '{}'::jsonb
              ELSE jsonb_build_object('location_id', p_locations[i], 'distance_miles', round(p_miles[i] * 2) / 2) END, clock_timestamp())
    ON CONFLICT (target_id, business_user_id) WHERE action = 'task.matched' DO NOTHING;
    IF FOUND THEN
      v_shown := v_shown + 1;
      RETURN NEXT v_id;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.task_lead_candidates(uuid, text, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_task_leads(uuid, integer, timestamptz, uuid[], integer[], uuid[], numeric[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_lead_candidates(uuid, text, double precision, double precision, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_task_leads(uuid, integer, timestamptz, uuid[], integer[], uuid[], numeric[]) TO service_role;

COMMIT;
