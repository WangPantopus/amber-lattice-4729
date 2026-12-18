-- Backwards compatible: yes. Additive only: one new server-only function and new bodies for existing server-only functions
-- (same names, arguments and answers). No table, column, index, policy or data changes; every read and write of the deployed
-- apps is answered as before, except where a line below says what is put right.
--
--   * business_location_open_now: special hours that run past midnight no longer count as open in the early hours of their
--     own date, last night's hours still run into a special day, and a time zone the database doesn't know is "unknown" for
--     that business instead of an error for the whole map.
--   * replace_business_weekly_hours: a day is closed or has open times, not both, and no time closes when it opens.
--   * step_down_business_owner: the business's own person moves to an owner who stays, and an owner who holds a seat counts.
--   * The map and nearby lists: a business that goes to its customers shows near the middle of its part of town, and a mailing
--     address has no pin. Only a home-based business shows at its nearby point, as its owner is told.
--   * public_business_directory: a place with no type counts as the place it is marked as, and a page is read much faster.
--   * customer_transactions_page: which rows can be reviewed is read once for the page, not once for each row, and what waits
--     for the person is counted among the kinds asked for (an app without booking screens asks for no bookings).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Open now ────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.business_location_open_now(p_location_id uuid, p_timezone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_local timestamp;
  v_today date;
  v_time time;
  v_weekday integer;
  v_special boolean;
  v_special_today boolean;
BEGIN
  IF p_timezone IS NULL THEN
    RETURN NULL;
  END IF;
  -- A zone this database doesn't know is unknown hours for one business, not a failed read for everyone on the map.
  BEGIN
    v_local := now() AT TIME ZONE p_timezone;
  EXCEPTION WHEN invalid_parameter_value THEN
    RETURN NULL;
  END;
  v_today := v_local::date;
  v_time := v_local::time;
  v_weekday := EXTRACT(DOW FROM v_local)::integer;

  -- Today's special hours replace today's weekly ones. Hours that close before they open run from opening to midnight
  -- today; the rest is tomorrow's morning. A special day with no times filled in only names the day ("Christmas Eve"):
  -- its weekly hours stand, as they do for booking (services/scheduling/businessHours.js).
  SELECT
    CASE WHEN bsh.is_closed THEN FALSE
      WHEN bsh.close_time < bsh.open_time THEN
        v_time >= bsh.open_time
      ELSE
        v_time >= bsh.open_time
        AND v_time <= bsh.close_time
    END
  INTO v_special
  FROM public."BusinessSpecialHours" bsh
  WHERE bsh.location_id = p_location_id
    AND bsh.date = v_today
    AND (bsh.is_closed OR (bsh.open_time IS NOT NULL AND bsh.close_time IS NOT NULL));
  v_special_today := FOUND;
  IF v_special THEN
    RETURN TRUE;
  END IF;

  -- Any interval today covers the time. close_time < open_time is overnight: it
  -- runs from open_time to midnight today, and the rest is tomorrow's morning.
  -- 00:00-23:59 is the whole day; 00:00-24:00 already is.
  IF NOT v_special_today AND EXISTS (
    SELECT 1
    FROM public."BusinessHours" bh
    WHERE bh.location_id = p_location_id
      AND bh.day_of_week = v_weekday
      AND NOT bh.is_closed
      AND v_time >= bh.open_time
      AND (
        v_time < bh.close_time
        OR bh.close_time < bh.open_time
        OR (bh.open_time = '00:00' AND bh.close_time >= '23:59')
      )
  ) THEN
    RETURN TRUE;
  END IF;

  -- Or yesterday's overnight interval is still running, whatever today is. A special row replaces
  -- its date's regular hours here too (unless it only names the day): closed yesterday means no overnight.
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT bsh.open_time, bsh.close_time, bsh.is_closed
      FROM public."BusinessSpecialHours" bsh
      WHERE bsh.location_id = p_location_id
        AND bsh.date = v_today - 1
      UNION ALL
      SELECT bh.open_time, bh.close_time, bh.is_closed
      FROM public."BusinessHours" bh
      WHERE bh.location_id = p_location_id
        AND bh.day_of_week = (v_weekday + 6) % 7
        AND NOT EXISTS (
          SELECT 1
          FROM public."BusinessSpecialHours" bsh
          WHERE bsh.location_id = p_location_id
            AND bsh.date = v_today - 1
            AND (bsh.is_closed OR (bsh.open_time IS NOT NULL AND bsh.close_time IS NOT NULL))
        )
    ) AS yesterday
    WHERE NOT yesterday.is_closed
      AND yesterday.close_time < yesterday.open_time
      AND v_time < yesterday.close_time
  ) THEN
    RETURN TRUE;
  END IF;

  -- Today's hours are set and none covers the time.
  IF v_special_today OR EXISTS (
    SELECT 1
    FROM public."BusinessHours" bh
    WHERE bh.location_id = p_location_id
      AND bh.day_of_week = v_weekday
      AND (bh.is_closed OR (bh.open_time IS NOT NULL AND bh.close_time IS NOT NULL))
  ) THEN
    RETURN FALSE;
  END IF;

  -- No rows today, or only rows with no times, which the editors show as "Not
  -- set". That's unknown, not closed.
  RETURN NULL;
END;
$function$;

-- ── 2. Weekly hours ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.replace_business_weekly_hours(p_business_id uuid, p_location_id uuid, p_hours jsonb)
 RETURNS SETOF "BusinessHours"
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  requested_hours jsonb;
  saved_hours jsonb;
BEGIN
  -- The backend checks hours.edit before calling this service-only function.
  -- Lock the parent so concurrent replacements cannot combine two schedules.
  PERFORM 1 FROM public."BusinessLocation"
  WHERE id = p_location_id AND business_user_id = p_business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Location not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'array' THEN
    RAISE EXCEPTION 'Invalid weekly hours' USING ERRCODE = '22023';
  END IF;
  -- Up to three open times a day (lunch and dinner, say) for seven days.
  IF jsonb_array_length(p_hours) NOT BETWEEN 1 AND 21 THEN
    RAISE EXCEPTION 'Invalid weekly hours' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_hours) AS incoming(day_of_week smallint)
    GROUP BY day_of_week HAVING count(*) > 3
  ) THEN
    RAISE EXCEPTION 'Too many open times in one day' USING ERRCODE = '22023';
  END IF;

  -- Parse times before changing rows. Normalize the same fields as the API,
  -- retaining multiple intervals per day and optional notes.
  SELECT jsonb_agg(to_jsonb(h) ORDER BY day_of_week, open_time, close_time, is_closed, notes)
  INTO requested_hours
  FROM (
    SELECT day_of_week,
      CASE WHEN is_closed THEN NULL ELSE open_time END AS open_time,
      CASE WHEN is_closed THEN NULL ELSE close_time END AS close_time,
      is_closed, nullif(notes, '') AS notes
    FROM jsonb_to_recordset(p_hours) AS incoming(
      day_of_week smallint, open_time time, close_time time, is_closed boolean, notes text
    )
  ) h;

  -- A day is closed or it has open times, never both, and a time that closes when it opens is never open.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(requested_hours) AS incoming(
      day_of_week smallint, open_time time, close_time time, is_closed boolean
    )
    GROUP BY day_of_week
    HAVING (bool_or(is_closed) AND bool_or(NOT is_closed)) OR bool_or(open_time = close_time)
  ) THEN
    RAISE EXCEPTION 'Invalid weekly hours' USING ERRCODE = '22023';
  END IF;

  -- One day's open times can't run into each other. A close before the open is after midnight, so nothing can open
  -- later that day; one that only touches the next (close 14:00, open 14:00) is fine.
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT open_time, close_time,
        lead(open_time) OVER (PARTITION BY day_of_week ORDER BY open_time, close_time) AS next_open
      FROM jsonb_to_recordset(requested_hours) AS incoming(
        day_of_week smallint, open_time time, close_time time, is_closed boolean
      )
      WHERE NOT is_closed AND open_time IS NOT NULL AND close_time IS NOT NULL
    ) AS day_times
    WHERE next_open IS NOT NULL AND (close_time < open_time OR close_time > next_open)
  ) THEN
    RAISE EXCEPTION 'Open times overlap' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(to_jsonb(h) ORDER BY day_of_week, open_time, close_time, is_closed, notes)
  INTO saved_hours
  FROM (
    SELECT day_of_week, open_time, close_time, is_closed, notes
    FROM public."BusinessHours" WHERE location_id = p_location_id
  ) h;

  -- A retry after a lost successful response must not regenerate row IDs or
  -- timestamps. Input order and HH:MM versus HH:MM:SS do not change the week.
  IF requested_hours IS DISTINCT FROM saved_hours THEN
    DELETE FROM public."BusinessHours" WHERE location_id = p_location_id;
    INSERT INTO public."BusinessHours"
      (location_id, day_of_week, open_time, close_time, is_closed, notes)
    SELECT p_location_id, day_of_week, open_time, close_time, is_closed, notes
    FROM jsonb_to_recordset(requested_hours) AS incoming(
      day_of_week smallint, open_time time, close_time time, is_closed boolean, notes text
    );
    -- Any insert failure rolls the deletion back with this transaction.
  END IF;

  RETURN QUERY SELECT h.* FROM public."BusinessHours" h
    WHERE h.location_id = p_location_id ORDER BY h.day_of_week, h.open_time, h.id;
END;
$function$;

-- ── 3. Who owns a business ─────────────────────────────────────────────────────

/* An owner takes a lower role while someone else still owns the business. Answers { ok } or { error }. */
CREATE OR REPLACE FUNCTION public.step_down_business_owner(p_business_user_id uuid, p_user_id uuid, p_role public.business_role_base)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE other_owner uuid;
BEGIN
  PERFORM 1 FROM "BusinessProfile" WHERE business_user_id = p_business_user_id FOR UPDATE;
  PERFORM 1 FROM "BusinessTeam" WHERE business_user_id = p_business_user_id ORDER BY id FOR UPDATE;
  IF p_role IS NULL OR p_role = 'owner' OR public.business_role_of(p_business_user_id, p_user_id) IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object('error', 'NOT_OWNER'); END IF;
  -- Whoever has owned it longest after them, by their team row or by the seat they hold (as business_role_of reads them).
  SELECT o.user_id INTO other_owner FROM (
    SELECT t.user_id, t.joined_at AS since FROM "BusinessTeam" t
     WHERE t.business_user_id = p_business_user_id AND t.role_base = 'owner' AND t.is_active
    UNION ALL
    SELECT b.user_id, b.bound_at FROM "BusinessSeat" s JOIN "SeatBinding" b ON b.seat_id = s.id
     WHERE s.business_user_id = p_business_user_id AND s.role_base = 'owner' AND s.is_active) o
   WHERE o.user_id <> p_user_id ORDER BY o.since NULLS LAST, o.user_id LIMIT 1;
  IF other_owner IS NULL THEN RETURN jsonb_build_object('error', 'LAST_OWNER'); END IF;
  PERFORM public.set_business_role(p_business_user_id, p_user_id, p_role);
  -- A sole proprietor's business is tied to the person who owns it (as transfer_business_ownership moves it).
  UPDATE "BusinessProfile" SET personal_user_id = other_owner, updated_at = now()
   WHERE business_user_id = p_business_user_id AND personal_user_id = p_user_id;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- ── 4. The point a place shows ─────────────────────────────────────────────────

/*
 * The point a location shows to people outside the business.
 *   - A home-based business: its nearby point (display_location), or none when it has none.
 *   - One that goes to its customers, and a mailing address: near the middle of the square of about 3 miles it is in
 *     (a twentieth of a degree). The address behind it may be the owner's home, and nobody was told a point would show,
 *     so it says which part of town and no more. Up to a hundredth of a degree from the middle, always the same and worked
 *     out from the location's id alone: two of them in one square are two pins, and where they are says nothing more.
 *   - Anything else, or any of these once its owner chose to show the exact address: the place itself.
 */
CREATE OR REPLACE FUNCTION public.business_shown_point(p_id uuid, p_type public.business_location_type, p_show_exact boolean, p_location public.geography, p_display public.geography)
 RETURNS public.geography
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT CASE
    WHEN p_show_exact IS TRUE THEN p_location
    WHEN p_type = 'home_based_private' THEN p_display
    WHEN p_type IN ('service_area_only', 'mailing_only') THEN public.ST_Translate(public.ST_SnapToGrid(p_location::public.geometry, 0.05),
      (get_byte(uuid_send(p_id), 0) - 127.5) / 12750, (get_byte(uuid_send(p_id), 1) - 127.5) / 12750)::public.geography
    ELSE p_location END
$function$;

CREATE OR REPLACE FUNCTION public.find_businesses_in_bounds(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_categories text[] DEFAULT NULL::text[], p_open_now_only boolean DEFAULT false, p_limit integer DEFAULT 500)
 RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, latitude double precision, longitude double precision, categories text[], business_type text, average_rating numeric, review_count integer, completed_gigs bigint, is_open_now boolean, is_new_business boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bounds geography;
BEGIN
  -- Build bounding box envelope for spatial query
  v_bounds := ST_SetSRID(
    ST_MakeEnvelope(p_west, p_south, p_east, p_north),
    4326
  )::geography;

  RETURN QUERY
  SELECT
    u.id AS business_user_id,
    u.username,
    u.name,
    u.profile_picture_url,
    ST_Y(pt.shown::geometry) AS latitude,
    ST_X(pt.shown::geometry) AS longitude,
    bp.categories,
    bp.business_type,
    u.average_rating,
    u.review_count,

    -- Completed gigs count (for pin tier: 0=small, 1-9=medium, 10+=large)
    (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') AS completed_gigs,

    -- Open-now check (timezone-aware with special hours override)
    public.business_location_open_now(bl.id, bl.timezone) AS is_open_now,

    -- New business flag (< 3 completed gigs AND profile < 30 days old)
    (
      (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') < 3
      AND bp.created_at > NOW() - INTERVAL '30 days'
    ) AS is_new_business

  FROM "User" u
  JOIN "BusinessProfile" bp ON bp.business_user_id = u.id
  JOIN "BusinessLocation" bl ON bl.business_user_id = u.id
    AND bl.is_primary = true
    AND bl.is_active = true
  -- The point this location shows to people outside the business (business_shown_point).
  CROSS JOIN LATERAL (
    SELECT
      (bl.location_type IN ('home_based_private', 'service_area_only', 'mailing_only') AND bl.show_exact_location IS NOT TRUE) AS address_private,
      public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
  ) pt
  WHERE u.account_type = 'business'
    AND bp.is_published = true
    AND bl.location IS NOT NULL
    -- A mailing address is nowhere to find a business: no pin.
    AND (bl.location_type IS DISTINCT FROM 'mailing_only' OR bl.show_exact_location IS TRUE)
    -- Index-assisted pre-filter (idx_bloc_geo): a shown point is at most 5.6 km from the stored point (half the diagonal
    -- of business_shown_point's square, and how far from its middle it can be). The stored point itself is not returned.
    AND ST_DWithin(bl.location, v_bounds, 6000)
    AND pt.shown IS NOT NULL
    -- Bounding box filter, on the shown point
    AND ST_Intersects(pt.shown, v_bounds)
    -- Category filter (optional): a saved category matches a wanted one however
    -- either is spelled (business_category_key).
    AND (
      p_categories IS NULL
      OR EXISTS (
        SELECT 1
        FROM unnest(bp.categories) AS saved(category)
        JOIN unnest(p_categories) AS wanted(category)
          ON public.business_category_key(saved.category) = public.business_category_key(wanted.category)
      )
    )
    -- Open-now filter (optional, applied in WHERE for perf). A null time zone
    -- or a day whose hours aren't set is unknown, and unknown isn't filtered out.
    AND (
      NOT p_open_now_only
      OR COALESCE(public.business_location_open_now(bl.id, bl.timezone), TRUE)
    )
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_businesses_in_bounds(p_south double precision, p_west double precision, p_north double precision, p_east double precision, p_categories text[], p_open_now_only boolean, p_limit integer, p_verified_only boolean)
 RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, latitude double precision, longitude double precision, categories text[], business_type text, average_rating numeric, review_count integer, completed_gigs bigint, is_open_now boolean, is_new_business boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_bounds geography;
BEGIN
  -- Build bounding box envelope for spatial query
  v_bounds := ST_SetSRID(
    ST_MakeEnvelope(p_west, p_south, p_east, p_north),
    4326
  )::geography;

  RETURN QUERY
  SELECT
    u.id AS business_user_id,
    u.username,
    u.name,
    u.profile_picture_url,
    ST_Y(pt.shown::geometry) AS latitude,
    ST_X(pt.shown::geometry) AS longitude,
    bp.categories,
    bp.business_type,
    u.average_rating,
    u.review_count,

    -- Completed gigs count (for pin tier: 0=small, 1-9=medium, 10+=large)
    (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') AS completed_gigs,

    -- Open-now check (timezone-aware with special hours override)
    public.business_location_open_now(bl.id, bl.timezone) AS is_open_now,

    -- New business flag (< 3 completed gigs AND profile < 30 days old)
    (
      (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') < 3
      AND bp.created_at > NOW() - INTERVAL '30 days'
    ) AS is_new_business

  FROM "User" u
  JOIN "BusinessProfile" bp ON bp.business_user_id = u.id
  JOIN "BusinessLocation" bl ON bl.business_user_id = u.id
    AND bl.is_primary = true
    AND bl.is_active = true
  -- The point this location shows to people outside the business (business_shown_point).
  CROSS JOIN LATERAL (
    SELECT
      (bl.location_type IN ('home_based_private', 'service_area_only', 'mailing_only') AND bl.show_exact_location IS NOT TRUE) AS address_private,
      public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
  ) pt
  WHERE u.account_type = 'business'
    AND bp.is_published = true
    AND bl.location IS NOT NULL
    -- A mailing address is nowhere to find a business: no pin.
    AND (bl.location_type IS DISTINCT FROM 'mailing_only' OR bl.show_exact_location IS TRUE)
    -- Index-assisted pre-filter (idx_bloc_geo): a shown point is at most 5.6 km from the stored point (half the diagonal
    -- of business_shown_point's square, and how far from its middle it can be). The stored point itself is not returned.
    AND ST_DWithin(bl.location, v_bounds, 6000)
    AND pt.shown IS NOT NULL
    -- Bounding box filter, on the shown point
    AND ST_Intersects(pt.shown, v_bounds)
    -- Category filter (optional): a saved category matches a wanted one however
    -- either is spelled (business_category_key).
    AND (
      p_categories IS NULL
      OR EXISTS (
        SELECT 1
        FROM unnest(bp.categories) AS saved(category)
        JOIN unnest(p_categories) AS wanted(category)
          ON public.business_category_key(saved.category) = public.business_category_key(wanted.category)
      )
    )
    -- Open-now filter (optional, applied in WHERE for perf). A null time zone
    -- or a day whose hours aren't set is unknown, and unknown isn't filtered out.
    AND (
      NOT p_open_now_only
      OR COALESCE(public.business_location_open_now(bl.id, bl.timezone), TRUE)
    )
    -- Verified filter (optional): only businesses Pantopus verified (a reviewed document or a registry check;
    -- utils/businessConstants.js PANTOPUS_VERIFIED_STATUSES), decided before the limit.
    AND (
      NOT COALESCE(p_verified_only, FALSE)
      OR bp.verification_status IN ('document_verified', 'government_verified')
    )
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_businesses_nearby(p_center_lat double precision, p_center_lon double precision, p_radius_meters integer DEFAULT 8047, p_viewer_home_id uuid DEFAULT NULL::uuid, p_categories text[] DEFAULT NULL::text[], p_rating_min numeric DEFAULT NULL::numeric, p_limit integer DEFAULT 200, p_entity_types text[] DEFAULT NULL::text[])
 RETURNS TABLE(business_user_id uuid, username character varying, name character varying, profile_picture_url text, average_rating numeric, review_count integer, categories text[], description text, business_type text, logo_file_id uuid, banner_file_id uuid, avg_response_minutes integer, profile_created_at timestamp with time zone, location_id uuid, primary_address text, primary_city text, primary_state text, location_timezone text, distance_meters integer, neighbor_count bigint, completed_gigs bigint, profile_completeness integer, last_activity_at timestamp with time zone, is_open_now boolean, accepts_gigs boolean, verification_status character varying, founding_badge boolean, founding_benefit_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_center geography;
  v_viewer_location geography;
BEGIN
  -- Build center point for distance calculation
  v_center := ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography;

  -- Resolve viewer home location for neighbor trust count
  IF p_viewer_home_id IS NOT NULL THEN
    SELECT h.location INTO v_viewer_location
    FROM "Home" h
    WHERE h.id = p_viewer_home_id;
  END IF;

  RETURN QUERY
  SELECT
    u.id AS business_user_id,
    u.username,
    u.name,
    u.profile_picture_url,
    u.average_rating,
    u.review_count,
    bp.categories,
    bp.description,
    bp.business_type,
    bp.logo_file_id,
    bp.banner_file_id,
    bp.avg_response_minutes,
    bp.created_at AS profile_created_at,
    bl.id AS location_id,
    CASE WHEN pt.address_private THEN NULL ELSE bl.address END AS primary_address,
    bl.city AS primary_city,
    bl.state AS primary_state,
    bl.timezone AS location_timezone,
    -- From the shown point; to the nearest 100 m when the address is private.
    CASE WHEN pt.address_private
      THEN CAST(round(ST_Distance(pt.shown, v_center) / 100.0) * 100 AS INT)
      ELSE CAST(ST_Distance(pt.shown, v_center) AS INT)
    END AS distance_meters,

    -- Neighbor trust count (with gaming protections)
    CASE WHEN v_viewer_location IS NOT NULL THEN
      (
        SELECT COUNT(DISTINCT g.origin_home_id)
        FROM "Gig" g
        JOIN "Home" oh ON oh.id = g.origin_home_id
        JOIN "HomeOccupancy" ho ON ho.home_id = oh.id
          AND ho.is_active = true
          AND (ho.role_base IS NULL OR ho.role_base != 'guest')
        WHERE g.accepted_by = u.id
          AND g.status = 'completed'
          AND g.price >= 10
          AND g.payment_status IN ('captured_hold','transfer_scheduled','transfer_pending','transferred')
          AND g.origin_home_id IS NOT NULL
          AND oh.location IS NOT NULL
          AND ST_DWithin(oh.location, v_viewer_location, p_radius_meters)
          AND (
            EXISTS (SELECT 1 FROM "HomeOwnershipClaim" hoc WHERE hoc.home_id = oh.id AND hoc.state = 'approved')
            OR EXISTS (SELECT 1 FROM "HomeResidencyClaim" hrc WHERE hrc.home_id = oh.id AND hrc.status = 'verified')
          )
          AND NOT EXISTS (
            SELECT 1 FROM "Payment" p
            WHERE p.gig_id = g.id
              AND p.payment_status IN ('disputed','refunded','refunded_full','refunded_partial')
          )
      )
    ELSE 0
    END AS neighbor_count,

    -- Completed gigs (for new-business check)
    (SELECT COUNT(*) FROM "Gig" g WHERE g.accepted_by = u.id AND g.status = 'completed') AS completed_gigs,

    -- Profile completeness: read from stored column instead of computing inline
    bp.profile_completeness,

    -- Last activity: most recent completed gig or post
    GREATEST(
      (SELECT MAX(g2.created_at) FROM "Gig" g2 WHERE g2.accepted_by = u.id AND g2.status = 'completed'),
      (SELECT MAX(po.created_at) FROM "Post" po WHERE po.user_id = u.id)
    ) AS last_activity_at,

    -- Open-now: checks special hours override, then regular hours, handles overnight
    public.business_location_open_now(bl.id, bl.timezone) AS is_open_now,

    -- Accepts gig requests: has active team member with gig-capable role
    EXISTS (
      SELECT 1 FROM "BusinessTeam" bt
      WHERE bt.business_user_id = u.id
        AND bt.is_active = true
        AND bt.role_base IN ('owner', 'admin', 'editor', 'staff')
    ) AS accepts_gigs,

    -- Verification status from stored column
    bp.verification_status,

    -- Founding badge fields
    bp.founding_badge,
    bp.founding_benefit_expires_at

  FROM "User" u
  JOIN "BusinessProfile" bp ON bp.business_user_id = u.id
  JOIN "BusinessLocation" bl ON bl.business_user_id = u.id
    AND bl.is_primary = true
    AND bl.is_active = true
  -- The point this location shows to people outside the business (business_shown_point).
  CROSS JOIN LATERAL (
    SELECT
      (bl.location_type IN ('home_based_private', 'service_area_only', 'mailing_only') AND bl.show_exact_location IS NOT TRUE) AS address_private,
      public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
  ) pt
  WHERE u.account_type = 'business'
    AND bp.is_published = true
    AND bl.location IS NOT NULL
    -- Index-assisted pre-filter (idx_bloc_geo), wider than the radius by the furthest a shown point can be from the
    -- stored one; the radius itself is applied to the shown point.
    AND ST_DWithin(bl.location, v_center, p_radius_meters + 6000)
    AND pt.shown IS NOT NULL
    AND ST_DWithin(pt.shown, v_center, p_radius_meters)
    -- Category filter (optional): a saved category matches a wanted one however
    -- either is spelled (business_category_key).
    AND (
      p_categories IS NULL
      OR EXISTS (
        SELECT 1
        FROM unnest(bp.categories) AS saved(category)
        JOIN unnest(p_categories) AS wanted(category)
          ON public.business_category_key(saved.category) = public.business_category_key(wanted.category)
      )
    )
    -- Rating minimum filter
    AND (p_rating_min IS NULL OR COALESCE(u.average_rating, 0) >= p_rating_min)
    -- Entity type filter
    AND (p_entity_types IS NULL OR bp.business_type = ANY(p_entity_types))
  ORDER BY ST_Distance(pt.shown, v_center) ASC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_nearest_activity_center(p_center_lat double precision, p_center_lon double precision, p_content_type text DEFAULT 'gig'::text)
 RETURNS TABLE(latitude double precision, longitude double precision)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF p_content_type = 'gig' THEN
    RETURN QUERY
      SELECT
        ST_Y(g.approx_location::geometry)::double precision AS latitude,
        ST_X(g.approx_location::geometry)::double precision AS longitude
      FROM "Gig" g
      WHERE g.approx_location IS NOT NULL
        AND g.status = 'open'
      ORDER BY g.approx_location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;

  ELSIF p_content_type = 'business' THEN
    RETURN QUERY
      -- The nearest business the map would show (find_businesses_in_bounds), at the point it shows. The nearest few
      -- by stored point come from the index (idx_bloc_geo); the answer is the nearest of them by shown point.
      SELECT
        ST_Y(c.shown::geometry)::double precision AS latitude,
        ST_X(c.shown::geometry)::double precision AS longitude
      FROM (
        SELECT public.business_shown_point(bl.id, bl.location_type, bl.show_exact_location, bl.location, bl.display_location) AS shown
        FROM "BusinessLocation" bl
        JOIN "User" u ON u.id = bl.business_user_id AND u.account_type = 'business'
        JOIN "BusinessProfile" bp ON bp.business_user_id = bl.business_user_id AND bp.is_published = true
        WHERE bl.location IS NOT NULL
          AND bl.is_primary = true
          AND bl.is_active = true
          AND (bl.location_type IS DISTINCT FROM 'mailing_only' OR bl.show_exact_location IS TRUE)
        ORDER BY bl.location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
        LIMIT 25
      ) c
      WHERE c.shown IS NOT NULL
      ORDER BY c.shown <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;

  ELSIF p_content_type = 'listing' THEN
    RETURN QUERY
      SELECT
        ST_Y(l.location::geometry)::double precision AS latitude,
        ST_X(l.location::geometry)::double precision AS longitude
      FROM "Listing" l
      WHERE l.location IS NOT NULL
        AND l.status = 'active'
      ORDER BY l.location <-> ST_SetSRID(ST_MakePoint(p_center_lon, p_center_lat), 4326)::geography
      LIMIT 1;
  END IF;
END;
$function$;

-- ── 5. The public directory ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.public_business_directory(
  p_category text DEFAULT NULL, p_city text DEFAULT NULL, p_state text DEFAULT NULL, p_query text DEFAULT NULL,
  p_south double precision DEFAULT NULL, p_west double precision DEFAULT NULL, p_north double precision DEFAULT NULL, p_east double precision DEFAULT NULL,
  p_open_now boolean DEFAULT false, p_bookable boolean DEFAULT false, p_storefronts_only boolean DEFAULT false, p_categories boolean DEFAULT true,
  p_limit integer DEFAULT 24, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH cities AS MATERIALIZED (
    -- A city's address part (here) and a category's (named, below) is worked out once for each spelling, not once for each
    -- business: that was most of the time a page took.
    SELECT DISTINCT b.city FROM "BusinessLocation" b WHERE b.is_active AND p_city IS NOT NULL
  ), listed AS (
    SELECT u.id, u.username, coalesce(u.name, u.username) AS name, u.profile_picture_url, u.tagline, u.average_rating, coalesce(u.review_count, 0) AS review_count,
      coalesce(bp.categories, '{}') AS categories, bp.verification_status IN ('document_verified', 'government_verified') AS verified, bp.created_at,
      l.id AS location_id, l.timezone, l.city, l.state, k.kind,
      CASE WHEN k.kind = 'storefront' THEN ST_Y(l.location::geometry) END AS latitude,
      CASE WHEN k.kind = 'storefront' THEN ST_X(l.location::geometry) END AS longitude,
      -- What a box is matched against: the point itself, or for a business with none, its neighborhood-sized square.
      CASE WHEN k.kind = 'storefront' THEN l.location::geometry
        ELSE ST_SnapToGrid(coalesce(l.display_location, l.location)::geometry, 0.1) END AS area
    FROM "User" u
    JOIN "BusinessProfile" bp ON bp.business_user_id = u.id AND bp.is_published
    JOIN LATERAL (
      SELECT b.* FROM "BusinessLocation" b WHERE b.business_user_id = u.id AND b.is_active
      ORDER BY (b.id = bp.primary_location_id) DESC, b.is_primary DESC, b.created_at LIMIT 1) l ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN l.location_type = 'home_based_private' THEN 'home_based'
      WHEN l.location IS NOT NULL AND (l.location_type = 'storefront' OR (l.is_customer_facing AND l.location_type IS DISTINCT FROM 'mailing_only'
        AND (l.location_type IS DISTINCT FROM 'service_area_only' OR l.show_exact_location IS TRUE))) THEN 'storefront'
      ELSE 'service_area' END AS kind) k
    WHERE u.account_type = 'business' AND u.username IS NOT NULL AND btrim(coalesce(l.city, '')) <> ''
      AND (bp.business_type IS DISTINCT FROM 'pop_up_temporary'
        OR (coalesce(bp.active_from, now()) <= now() AND coalesce(bp.active_until, now()) >= now()))
      AND (p_city IS NULL OR l.city IN (SELECT c.city FROM cities c WHERE public.public_slug(c.city) = public.public_slug(p_city)))
      AND (p_state IS NULL OR lower(btrim(l.state)) = lower(btrim(p_state)))
      AND (p_query IS NULL OR position(lower(p_query) IN lower(coalesce(u.name, u.username))) > 0
        OR position(lower(p_query) IN lower(coalesce(u.tagline, ''))) > 0
        OR EXISTS (SELECT 1 FROM unnest(bp.categories) c WHERE position(public.public_slug(p_query) IN public.public_slug(c)) > 0 AND public.public_slug(p_query) <> ''))
      AND (NOT p_bookable OR EXISTS (SELECT 1 FROM "BookingPage" g JOIN "EventType" e ON e.page_id = g.id AND e.is_active AND e.visibility = 'public'
        WHERE g.owner_type = 'business' AND g.owner_id = u.id AND g.is_live AND NOT g.is_paused))
  ), here AS MATERIALIZED (
    SELECT x.* FROM listed x
    WHERE (NOT p_storefronts_only OR x.kind = 'storefront')
      AND (p_south IS NULL OR x.area && ST_MakeEnvelope(
        CASE WHEN x.kind = 'storefront' THEN p_west ELSE floor(p_west * 10) / 10 END, CASE WHEN x.kind = 'storefront' THEN p_south ELSE floor(p_south * 10) / 10 END,
        CASE WHEN x.kind = 'storefront' THEN p_east ELSE ceil(p_east * 10) / 10 END, CASE WHEN x.kind = 'storefront' THEN p_north ELSE ceil(p_north * 10) / 10 END, 4326))
  ), open AS (
    -- Each one's hours are read only when they are asked about; otherwise just those of the page's own businesses, below.
    SELECT * FROM here WHERE CASE WHEN p_open_now THEN public.business_location_open_now(location_id, timezone) ELSE true END
  ), named AS MATERIALIZED (
    SELECT c.category, public.public_slug(c.category) AS key FROM (SELECT DISTINCT unnest(o.categories) AS category FROM open o) c
  ), matched AS (
    SELECT * FROM open WHERE p_category IS NULL
      OR open.categories && ARRAY(SELECT n.category FROM named n WHERE n.key = public.public_slug(p_category))
  ), page AS (
    SELECT *, row_number() OVER (ORDER BY verified DESC, coalesce(average_rating, 0) * least(review_count, 20) DESC, review_count DESC, lower(name), id) AS place
    FROM matched ORDER BY place LIMIT greatest(1, least(p_limit, 301)) OFFSET greatest(0, p_offset)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'businesses', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'username', g.username, 'name', g.name, 'logo_url', g.profile_picture_url,
        'tagline', g.tagline, 'categories', to_jsonb(g.categories), 'city', btrim(g.city), 'state', btrim(g.state), 'kind', g.kind,
        'latitude', g.latitude, 'longitude', g.longitude, 'verified', g.verified, 'average_rating', CASE WHEN g.review_count > 0 THEN g.average_rating END,
        'review_count', g.review_count, 'paid_review_count', (SELECT count(*) FROM "Review" r WHERE r.reviewee_id = g.id AND r.paid_customer),
        'is_open_now', public.business_location_open_now(g.location_id, g.timezone), 'is_new', g.created_at > now() - interval '30 days') ORDER BY g.place) FROM page g), '[]'::jsonb),
    -- What the place has, whatever category was chosen, so another can be.
    'categories', CASE WHEN p_categories THEN coalesce((SELECT jsonb_agg(jsonb_build_object('key', k.key, 'label', k.label, 'count', k.n) ORDER BY k.n DESC, k.key)
      FROM (SELECT n.key, min(initcap(left(public.business_category_key(n.category), 1)) || substr(public.business_category_key(n.category), 2)) AS label, count(DISTINCT o.id) AS n
        FROM open o CROSS JOIN LATERAL unnest(o.categories) c JOIN named n ON n.category = c WHERE n.key <> '' GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 40) k), '[]'::jsonb) END)
$function$;

-- ── 6. A customer's transactions ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.customer_transactions_page(
  p_user_id uuid, p_email text DEFAULT NULL, p_filter text DEFAULT 'all', p_kinds text[] DEFAULT NULL,
  p_after_key timestamptz DEFAULT NULL, p_after_kind text DEFAULT NULL, p_after_id uuid DEFAULT NULL, p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH captured(s) AS (VALUES ('captured_hold'), ('transfer_scheduled'), ('transfer_pending'), ('transferred'), ('refund_pending'),
    ('refunded_partial'), ('refunded_full'), ('disputed')),
  blocked AS (
    SELECT CASE WHEN k.blocker_user_id = p_user_id THEN k.blocked_user_id ELSE k.blocker_user_id END AS id
      FROM "UserBlock" k WHERE k.blocker_user_id = p_user_id OR k.blocked_user_id = p_user_id),
  my_quotes AS (
    SELECT q.*, v.id AS visit_id, v.start_at AS visit_start, v.end_at AS visit_end,
        CASE WHEN q.status <> 'sent' THEN q.status
             WHEN EXISTS (SELECT 1 FROM "BusinessInvoice" d WHERE d.quote_id = q.id AND d.quote_part = 'deposit' AND d.status = 'paid') THEN 'accepted'
             WHEN q.expires_at > now() THEN 'open' ELSE 'expired' END AS state
      FROM "BusinessQuote" q
      LEFT JOIN "Booking" v ON v.id = q.booking_id AND v.status IN ('pending', 'confirmed')
     WHERE q.customer_user_id = p_user_id AND q.status <> 'replaced'),
  my_bookings AS (
    SELECT b.*, p.payment_status, p.captured_at AS paid_at FROM "Booking" b LEFT JOIN "Payment" p ON p.id = b.payment_id
     WHERE b.cohost_of_booking_id IS NULL
       AND b.id IN (SELECT id FROM "Booking" WHERE invitee_user_id = p_user_id
                    UNION SELECT id FROM "Booking" WHERE p_email IS NOT NULL AND invitee_user_id IS NULL AND invitee_email = p_email)
       AND NOT EXISTS (SELECT 1 FROM my_quotes q WHERE q.id::text = b.policy_snapshot->>'quote_id')
       -- A checkout nobody finished holds its time for half an hour; after that it is nothing.
       AND NOT (b.status = 'pending' AND coalesce(p.payment_status, '') IN ('authorize_pending', 'authorization_failed')
         AND now() >= least(b.created_at + interval '30 minutes', b.start_at))),
  rows AS MATERIALIZED (
    SELECT 'invoice'::text AS kind, i.id,
        CASE WHEN i.paid_at IS NULL THEN CASE WHEN i.status = 'overdue' THEN 'overdue' ELSE 'to_pay' END
             WHEN i.status = 'void' OR i.refunded_cents >= i.total_cents THEN 'refunded'
             WHEN i.refunded_cents > 0 THEN 'partly_refunded' ELSE 'paid' END AS status,
        CASE WHEN i.paid_at IS NULL THEN 'open' ELSE 'past' END AS bucket,
        CASE WHEN i.paid_at IS NULL THEN 'pay' END AS action, CASE WHEN i.paid_at IS NULL THEN i.due_date END AS action_by,
        coalesce(i.paid_at, i.created_at) AS listed_at, NULL::timestamptz AS starts_at, i.paid_at AS ended_at,
        CASE WHEN i.way_in IS DISTINCT FROM 'person_request' THEN i.paid_at END AS receipt_at, i.created_at,
        CASE WHEN i.quote_id IS NOT NULL THEN 'quote' WHEN b.id IS NOT NULL THEN 'booking' END AS parent_kind, coalesce(q.id, b.id) AS parent_id
      FROM "BusinessInvoice" i
      LEFT JOIN my_quotes q ON q.id = i.quote_id
      LEFT JOIN my_bookings b ON b.balance_invoice_id = i.id
     WHERE i.recipient_user_id = p_user_id AND (i.status IN ('sent', 'viewed', 'overdue') OR (i.status IN ('paid', 'void') AND i.paid_at IS NOT NULL))
       AND (i.paid_at IS NOT NULL OR (i.plan_post_id IS NULL AND i.quote_part IS DISTINCT FROM 'deposit' AND i.way_in IS DISTINCT FROM 'counter_qr'))
       AND i.way_in IS DISTINCT FROM 'person_pay'
    UNION ALL
    SELECT 'booking', b.id,
        CASE WHEN b.status IN ('pending', 'confirmed') AND b.proposed_start_at IS NOT NULL AND b.proposed_by IS DISTINCT FROM p_user_id AND b.start_at > now() THEN 'new_time'
             WHEN b.status = 'pending' AND b.payment_status IN ('authorize_pending', 'authorization_failed') THEN 'to_pay'
             WHEN b.status = 'pending' THEN 'requested' ELSE b.status::text END,
        CASE WHEN b.status IN ('pending', 'confirmed') AND b.end_at > now() THEN 'upcoming' ELSE 'past' END,
        CASE WHEN b.owner_id IN (SELECT id FROM blocked) OR b.start_at <= now() OR b.status NOT IN ('pending', 'confirmed') THEN NULL
             WHEN b.proposed_start_at IS NOT NULL AND b.proposed_by IS DISTINCT FROM p_user_id THEN 'answer_new_time'
             WHEN b.status = 'pending' AND b.invitee_user_id = p_user_id AND b.owner_type = 'business'
               AND b.payment_status IN ('authorize_pending', 'authorization_failed') THEN 'pay_booking' END,
        CASE WHEN b.status = 'pending' AND b.payment_status IN ('authorize_pending', 'authorization_failed')
             THEN least(b.created_at + interval '30 minutes', b.start_at) ELSE b.start_at END,
        b.created_at, b.start_at, CASE WHEN b.status IN ('cancelled', 'declined') THEN least(b.end_at, b.updated_at) ELSE b.end_at END,
        CASE WHEN b.payment_status IN (SELECT s FROM captured) THEN coalesce(b.paid_at, b.created_at) END, b.created_at, NULL, NULL
      FROM my_bookings b
    UNION ALL
    SELECT 'quote', q.id, q.state,
        CASE WHEN q.state = 'open' THEN 'open' WHEN q.state = 'accepted' OR (q.state = 'done' AND q.visit_end > now()) THEN 'upcoming' ELSE 'past' END,
        CASE WHEN q.state = 'open' AND q.business_user_id NOT IN (SELECT id FROM blocked) THEN 'answer_quote' END, q.expires_at,
        q.created_at, coalesce(q.visit_start, CASE WHEN q.start_at > now() THEN q.start_at END),
        coalesce(CASE WHEN q.state = 'expired' THEN q.expires_at END, q.closed_at, q.declined_at, q.updated_at), NULL, q.created_at, NULL, NULL
      FROM my_quotes q
    UNION ALL
    SELECT 'package', c.id,
        CASE WHEN p.payment_status = 'refunded_full' THEN 'refunded' WHEN c.remaining = 0 THEN 'used_up'
             WHEN c.expires_at <= now() THEN 'expired' ELSE 'active' END,
        CASE WHEN p.payment_status IS DISTINCT FROM 'refunded_full' AND c.remaining > 0 AND (c.expires_at IS NULL OR c.expires_at > now()) THEN 'upcoming' ELSE 'past' END,
        NULL, NULL, c.purchased_at, NULL, CASE WHEN c.remaining > 0 AND c.expires_at <= now() THEN c.expires_at ELSE c.purchased_at END,
        CASE WHEN p.payment_status IN (SELECT s FROM captured) THEN coalesce(p.captured_at, c.purchased_at) END, c.purchased_at, NULL, NULL
      FROM "PackageCredit" c LEFT JOIN "Payment" p ON p.id = c.payment_id
     WHERE c.buyer_user_id = p_user_id
       AND (c.payment_id IS NULL OR p.payment_status IN (SELECT s FROM captured) OR p.payment_status IN ('authorized', 'capture_pending'))
    UNION ALL
    SELECT 'plan', r.id,
        CASE WHEN l.status = 'cancelled' THEN 'cancelled' WHEN r.status <> 'accepted' THEN 'left'
             WHEN coalesce(o.event_end_date, o.event_date) > now() THEN 'going' ELSE 'ended' END,
        CASE WHEN l.status <> 'cancelled' AND r.status = 'accepted' AND coalesce(o.event_end_date, o.event_date) > now() THEN 'upcoming' ELSE 'past' END,
        NULL, NULL, coalesce(p.captured_at, r.created_at), o.event_date, coalesce(CASE WHEN r.status <> 'accepted' THEN r.updated_at END, l.cancelled_at, o.event_end_date, o.event_date),
        coalesce(p.captured_at, r.created_at), r.created_at, NULL, NULL
      FROM "PlanRequest" r JOIN "Plan" l ON l.post_id = r.post_id JOIN "Post" o ON o.id = r.post_id LEFT JOIN "Payment" p ON p.id = r.payment_id
     WHERE r.user_id = p_user_id AND r.payment_id IS NOT NULL AND r.paid_cents > 0
  ),
  sorted AS (
    -- Without a date of its own a row goes after the dated ones, oldest first: its time is moved two centuries on.
    SELECT r.*, coalesce(CASE p_filter WHEN 'receipts' THEN r.receipt_at WHEN 'past' THEN coalesce(r.ended_at, r.listed_at) WHEN 'all' THEN r.listed_at
        WHEN 'upcoming' THEN r.starts_at WHEN 'action_needed' THEN r.action_by END, r.created_at + interval '200 years') AS sort_key
      FROM rows r
     WHERE (p_kinds IS NULL OR r.kind = ANY (p_kinds))
       AND CASE p_filter
         WHEN 'receipts' THEN r.receipt_at IS NOT NULL
         WHEN 'action_needed' THEN r.action IS NOT NULL
         WHEN 'upcoming' THEN r.bucket = 'upcoming'
         WHEN 'past' THEN r.bucket = 'past' AND r.parent_id IS NULL
         ELSE r.parent_id IS NULL OR r.action IS NOT NULL END),
  page AS (
    SELECT s.* FROM sorted s
     WHERE p_after_key IS NULL
        OR CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN (s.sort_key, s.kind, s.id) > (p_after_key, p_after_kind, p_after_id)
                ELSE (s.sort_key, s.kind, s.id) < (p_after_key, p_after_kind, p_after_id) END
     ORDER BY CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.sort_key END ASC NULLS LAST,
              CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.kind END ASC, CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN s.id END ASC,
              s.sort_key DESC, s.kind DESC, s.id DESC
     LIMIT least(greatest(coalesce(p_limit, 20), 1), 50) + 1),
  -- What can_review_job answers, for all of the person's jobs at once instead of one at a time. Read only when a row of
  -- the page could be reviewed.
  jobs AS MATERIALIZED (SELECT j.source, j.source_id, j.business_user_id FROM public.reviewable_jobs(p_user_id) j WHERE j.refusal IS NULL),
  reviewable AS MATERIALIZED (
    SELECT j.source, j.source_id FROM jobs j
      JOIN (SELECT DISTINCT business_user_id AS id FROM jobs) b ON b.id = j.business_user_id
     WHERE public.may_review_business(p_user_id, b.id) AND public.recent_business_review(p_user_id, b.id) IS NULL
       AND NOT EXISTS (SELECT 1 FROM "Review" r WHERE r.reviewer_id = p_user_id
         AND (r.invoice_id = j.source_id OR r.booking_id = j.source_id OR r.quote_id = j.source_id
           OR r.plan_request_id = j.source_id OR r.package_credit_id = j.source_id)))
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', g.kind, 'id', g.id, 'status', g.status, 'action', g.action,
        'action_by', CASE WHEN g.action IS NOT NULL THEN g.action_by END, 'listed_at', g.listed_at, 'sort_key', g.sort_key,
        'parent_kind', CASE WHEN g.parent_id IS NOT NULL THEN g.parent_kind END, 'parent_id', g.parent_id,
        'can_review', g.parent_id IS NULL AND (g.bucket = 'past' OR g.status IN ('accepted', 'done', 'active')) 
          AND (g.kind, g.id) IN (SELECT w.source, w.source_id FROM reviewable w))
      ORDER BY CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.sort_key END ASC NULLS LAST,
              CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.kind END ASC, CASE WHEN p_filter IN ('upcoming', 'action_needed') THEN g.id END ASC,
              g.sort_key DESC, g.kind DESC, g.id DESC) FROM page g), '[]'::jsonb),
    'action_needed_count', CASE WHEN p_after_key IS NULL THEN (SELECT count(*) FROM rows r WHERE r.action IS NOT NULL
      AND (p_kinds IS NULL OR r.kind = ANY (p_kinds))) END)
$$;

-- ── 7. Only the server calls these ─────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.business_location_open_now(uuid, text), public.replace_business_weekly_hours(uuid, uuid, jsonb),
  public.step_down_business_owner(uuid, uuid, public.business_role_base),
  public.business_shown_point(uuid, public.business_location_type, boolean, public.geography, public.geography),
  public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer),
  public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer, boolean),
  public.find_businesses_nearby(double precision, double precision, integer, uuid, text[], numeric, integer, text[]),
  public.find_nearest_activity_center(double precision, double precision, text),
  public.public_business_directory(text, text, text, text, double precision, double precision, double precision, double precision, boolean, boolean, boolean, boolean, integer, integer),
  public.customer_transactions_page(uuid, text, text, text[], timestamptz, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_location_open_now(uuid, text), public.replace_business_weekly_hours(uuid, uuid, jsonb),
  public.step_down_business_owner(uuid, uuid, public.business_role_base),
  public.business_shown_point(uuid, public.business_location_type, boolean, public.geography, public.geography),
  public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer),
  public.find_businesses_in_bounds(double precision, double precision, double precision, double precision, text[], boolean, integer, boolean),
  public.find_businesses_nearby(double precision, double precision, integer, uuid, text[], numeric, integer, text[]),
  public.find_nearest_activity_center(double precision, double precision, text),
  public.public_business_directory(text, text, text, text, double precision, double precision, double precision, double precision, boolean, boolean, boolean, boolean, integer, integer),
  public.customer_transactions_page(uuid, text, text, text[], timestamptz, text, uuid, integer) TO service_role;

COMMIT;
