-- Backwards compatible: yes. Additive only: one existing server-only function keeps its name, arguments, answers, owner and
-- grants. No table, column, index, policy or data changes.
--
--   * business_shown_point: the names in it are settled when it is created, not looked up each time it runs, so a caller's
--     search_path can't change what it does. A SET search_path clause would do that too, but Postgres can't fold a function
--     with one into the query that calls it, and the map and nearby lists call this one for every business they look at:
--     with the clause a city's map took half as long again (20,000 businesses), without it the same time as before.
BEGIN;
SET LOCAL lock_timeout = '5s';

/*
 * The point a location shows to people outside the business.
 *   - A home-based business: its nearby point (display_location), or none when it has none.
 *   - One that goes to its customers, and a mailing address: near the middle of the square of about 3 miles it is in
 *     (a twentieth of a degree). The address behind it may be the owner's home, and nobody was told a point would show,
 *     so it says which part of town and no more. Up to a hundredth of a degree from the middle, always the same and worked
 *     out from the location's id alone: two of them in one square are two pins, and where they are says nothing more.
 *   - Anything else, or any of these once its owner chose to show the exact address: the place itself.
 * Keep the body as RETURN, not AS a string: that is what settles its names here (see the note at the top).
 */
CREATE OR REPLACE FUNCTION public.business_shown_point(p_id uuid, p_type public.business_location_type, p_show_exact boolean, p_location public.geography, p_display public.geography)
 RETURNS public.geography
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 RETURN CASE
    WHEN p_show_exact IS TRUE THEN p_location
    WHEN p_type = 'home_based_private' THEN p_display
    WHEN p_type IN ('service_area_only', 'mailing_only') THEN public.ST_Translate(public.ST_SnapToGrid(p_location::public.geometry, 0.05),
      (get_byte(uuid_send(p_id), 0) - 127.5) / 12750, (get_byte(uuid_send(p_id), 1) - 127.5) / 12750)::public.geography
    ELSE p_location END;

-- Only the server calls it, as before.
REVOKE ALL ON FUNCTION public.business_shown_point(uuid, public.business_location_type, boolean, public.geography, public.geography) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_shown_point(uuid, public.business_location_type, boolean, public.geography, public.geography) TO service_role;

COMMIT;
