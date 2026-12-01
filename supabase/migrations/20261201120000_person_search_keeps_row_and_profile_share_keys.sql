-- Backwards compatible: yes. Functions only: replaces the body of the trigger function public.person_search_touch
-- (20261128010000_person_search.sql) with the same signature, owner and grants, and adds two functions that only the
-- server's own role may run. No table, column, index, policy, trigger or row changes. A backend from before it never
-- calls the new functions; the backend that calls profile_share_set_keys falls back to its earlier write while the
-- function isn't there yet (services/profilePage/index.js setShareKeys).
--
-- 1. People search. The trigger makes one account's search row again after each change to that account, and each
--    refresh takes a lock for the account that is held until the transaction ends. A statement that changes thousands
--    of accounts at once (a backfill over "LocalProfile", "UserPrivacySettings", "BusinessProfile" or the named "User"
--    columns) runs out of room for those locks (SQLSTATE 53200, "out of shared memory"). The trigger treated that like
--    any other failure and deleted the account's search row: the statement succeeded and those people could no longer
--    be found by name, with nothing reporting it. Now a refresh that fails for want of a lock leaves the row as it
--    was (every result is checked again against today's tables before it is shown, so an older row cannot show someone
--    who chose not to be found), and person_search_refill() makes every row again without the locks: a backfill calls
--    it as its last statement. Any other failure still removes the row, as before.
-- 2. A person's share settings. "User".profile_share is one JSON value, and its two writers (PUT /me/share and the
--    Known-for lines put on top) read it and wrote the whole value back, so two saves at the same moment lost one: a
--    switch a person had just turned off came back on. profile_share_set_keys merges only the keys it is given, in one
--    statement, against the row as it is when it runs.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As 20261128010000, with one more case: no room for the account's lock leaves its row as it was.
CREATE OR REPLACE FUNCTION public.person_search_touch()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[] := '{}'::uuid[];
  v_id uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_ids := v_ids || ((to_jsonb(OLD) ->> TG_ARGV[0])::uuid);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_ids := v_ids || ((to_jsonb(NEW) ->> TG_ARGV[0])::uuid);
  END IF;
  FOR v_id IN SELECT DISTINCT x.id FROM unnest(v_ids) AS x(id) WHERE x.id IS NOT NULL LOOP
    BEGIN
      PERFORM public.person_search_refresh(v_id);
    EXCEPTION
      WHEN SQLSTATE '53200' THEN
        RAISE WARNING 'person_search_refresh(%) had no room for its lock, row left as it was: % (%)', v_id, SQLERRM, SQLSTATE;
      WHEN OTHERS THEN
        RAISE WARNING 'person_search_refresh(%) failed: % (%)', v_id, SQLERRM, SQLSTATE;
        DELETE FROM "PersonSearch" s WHERE s.user_id = v_id;
    END;
  END LOOP;
  RETURN NULL;
END;
$$;

-- Makes every account's search row again, without the per-account locks (as the first fill in 20261128010000 did).
-- For a migration that changed many accounts at once to call as its last statement. Answers how many accounts it read.
CREATE OR REPLACE FUNCTION public.person_search_refill()
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  FOR r IN SELECT u.id FROM public."User" u LOOP
    PERFORM public.person_search_refresh(r.id, false);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- A person's share settings: merge the keys of `p_set` into "User".profile_share (an empty object when never saved).
-- Answers whether the account's row was written. Every key not named stays as it is. `p_set` must be an object.
CREATE OR REPLACE FUNCTION public.profile_share_set_keys(
  p_user_id uuid,
  p_set jsonb
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH written AS (
    UPDATE public."User" u
    SET profile_share = COALESCE(u.profile_share, '{}'::jsonb) || p_set
    WHERE u.id = p_user_id AND jsonb_typeof(p_set) = 'object'
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM written);
$$;

COMMENT ON FUNCTION public.person_search_refill() IS
  'Makes every account''s people-search row again without per-account locks. For a migration that changed many accounts at once. Server role only.';
COMMENT ON FUNCTION public.profile_share_set_keys(uuid, jsonb) IS
  'Writes only the given keys of a person''s share settings (User.profile_share) in one statement, so saves at the same moment keep each other. Server role only.';

REVOKE ALL ON FUNCTION public.person_search_touch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.person_search_refill() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.profile_share_set_keys(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.person_search_refill() TO service_role;
GRANT EXECUTE ON FUNCTION public.profile_share_set_keys(uuid, jsonb) TO service_role;

COMMIT;
