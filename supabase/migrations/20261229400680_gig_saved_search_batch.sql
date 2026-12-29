-- Backwards compatible: yes. Keep one GigSavedSearch per choice. Existing clients can
-- create, retry, rename, pause, resume, resize and delete single searches as before.
-- A duplicate POST that would move a search or switch its alerts now needs review.
-- No backfill. Existing searches above the limit can still be edited or removed.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Match canonicalGigCategory and sameSearch on older native keys and text.
-- A pause, a move or a radius edit never creates another copy of the search.
CREATE FUNCTION public.gig_saved_search_key(s public."GigSavedSearch") RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_array(
    CASE WHEN k = 'tech' THEN 'techsupport' ELSE k END,
    lower(btrim(regexp_replace(coalesce(s.search, ''), '[[:space:]]+', ' ', 'g'))),
    s.min_price, s.max_price, s.schedule_type, s.pay_type)
  FROM (SELECT lower(regexp_replace(coalesce(s.category, ''), '[[:space:]_-]+', '', 'g')) AS k) normalized;
$$;
REVOKE ALL ON FUNCTION public.gig_saved_search_key(public."GigSavedSearch") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_saved_search_key(public."GigSavedSearch") TO service_role;

-- The old POST reads before it writes. Count after acquiring the same account lock
-- as the batch, including when two different categories are saved at 19 of 20.
CREATE FUNCTION public.guard_gig_saved_search() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp SET lock_timeout = '5s'
AS $$
BEGIN
  IF TG_WHEN = 'AFTER' THEN
    -- The BEFORE trigger still holds the account lock. Count the inserted
    -- rows only after their own CHECK constraints have had a chance to run.
    IF (SELECT count(*) FROM public."GigSavedSearch" WHERE user_id = NEW.user_id) > 20 THEN
      RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_LIMIT';
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM public."User" WHERE id = NEW.user_id FOR NO KEY UPDATE;
    IF EXISTS (SELECT 1 FROM public."GigSavedSearch" s WHERE s.user_id = NEW.user_id
               AND public.gig_saved_search_key(s) = public.gig_saved_search_key(NEW)) THEN
      -- Same outcome as the existing unique index for a concurrent legacy POST.
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'TASK_SEARCH_EXISTS';
    END IF;
  ELSE
    -- UPDATE OF coordinates identifies the legacy duplicate POST. PATCH for a
    -- deliberate rename, radius edit or pause does not write the coordinates.
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
    END IF;
    IF current_setting('app.gig_search_replacement', true) IS DISTINCT FROM OLD.id::text THEN
      IF (NEW.latitude, NEW.longitude, NEW.radius_miles, NEW.notify)
          IS DISTINCT FROM (OLD.latitude, OLD.longitude, OLD.radius_miles, OLD.notify) THEN
        RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
      END IF;
      NEW.name := OLD.name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_gig_saved_search() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_gig_saved_search
BEFORE INSERT OR UPDATE OF user_id, latitude, longitude ON public."GigSavedSearch"
FOR EACH ROW EXECUTE FUNCTION public.guard_gig_saved_search();
CREATE TRIGGER limit_gig_saved_search
AFTER INSERT ON public."GigSavedSearch"
FOR EACH ROW EXECUTE FUNCTION public.guard_gig_saved_search();

-- A single null category means Any task. Otherwise the API passes up to eight
-- canonical labels. A choice can carry the exact previous settings shown in a
-- replacement preview. A replacement never implies consent to resume delivery.
CREATE FUNCTION public.save_gig_searches(p_user_id uuid, p_filters jsonb, p_choices jsonb, p_apply boolean)
RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp SET lock_timeout = '5s'
AS $$
DECLARE
  criteria public."GigSavedSearch"%ROWTYPE;
  saved public."GigSavedSearch"%ROWTYPE;
  choice jsonb;
  previous jsonb;
  seen jsonb[] := ARRAY[]::jsonb[];
  search_key jsonb;
  kind text;
  wanted boolean;
  resume boolean;
  row_version text;
BEGIN
  IF p_apply IS NULL OR p_user_id IS NULL OR jsonb_typeof(p_filters) IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_choices) IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_choices) NOT BETWEEN 1 AND 8
      OR p_filters - ARRAY['search','min_price','max_price','schedule_type','pay_type',
                            'latitude','longitude','radius_miles','notify'] <> '{}'::jsonb
      OR jsonb_typeof(p_filters->'notify') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_filters->'latitude') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_filters->'longitude') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_filters->'radius_miles') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'INVALID_TASK_SEARCH';
  END IF;
  criteria := jsonb_populate_record(NULL::public."GigSavedSearch", p_filters);
  criteria.search := nullif(btrim(regexp_replace(criteria.search, '[[:space:]]+', ' ', 'g')), '');
  IF criteria.latitude NOT BETWEEN -90 AND 90 OR criteria.longitude NOT BETWEEN -180 AND 180
      OR criteria.radius_miles <= 0 OR criteria.radius_miles > 100
      OR criteria.min_price NOT BETWEEN 0 AND 100000 OR criteria.max_price NOT BETWEEN 0 AND 100000
      OR criteria.min_price > criteria.max_price THEN
    RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'INVALID_TASK_SEARCH';
  END IF;

  PERFORM 1 FROM public."User" WHERE id = p_user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT404', MESSAGE = 'TASK_SEARCH_UNAVAILABLE';
  END IF;
  FOR choice IN SELECT value FROM jsonb_array_elements(p_choices) LOOP
    kind := choice->>'category';
    previous := choice->'previous';
    IF jsonb_typeof(choice) IS DISTINCT FROM 'object' OR NOT (choice ? 'category')
        OR choice - ARRAY['category','previous','resume'] <> '{}'::jsonb
        OR (kind IS NULL AND jsonb_array_length(p_choices) <> 1)
        OR (kind IS NOT NULL AND (jsonb_typeof(choice->'category') <> 'string'
            OR btrim(kind) = '' OR kind <> btrim(kind) OR length(kind) > 100))
        OR (choice ? 'resume' AND jsonb_typeof(choice->'resume') <> 'boolean')
        OR (previous IS NOT NULL AND jsonb_typeof(previous) <> 'object') THEN
      RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'INVALID_TASK_SEARCH';
    END IF;
    criteria.category := kind;
    search_key := public.gig_saved_search_key(criteria);
    IF search_key = ANY(seen) THEN
      RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'INVALID_TASK_SEARCH';
    END IF;
    seen := array_append(seen, search_key);
    resume := COALESCE((choice->>'resume')::boolean, false);
    IF resume AND (NOT criteria.notify OR previous->'notify' IS DISTINCT FROM 'false'::jsonb) THEN
      RAISE EXCEPTION USING ERRCODE = 'PT400', MESSAGE = 'INVALID_TASK_SEARCH';
    END IF;
    wanted := criteria.notify AND (previous->'notify' IS DISTINCT FROM 'false'::jsonb OR resume);

    -- Ambiguous historical rows need review, never a first-row win.
    BEGIN
      SELECT s.* INTO STRICT saved FROM public."GigSavedSearch" s
       WHERE s.user_id = p_user_id
         AND public.gig_saved_search_key(s) = search_key
       FOR UPDATE;
    EXCEPTION
      WHEN no_data_found THEN saved := NULL;
      WHEN too_many_rows THEN
        RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
    END;

    -- Area, radius and pause alone cannot distinguish an old retry from a new
    -- pause after a successful resume. Compare the version of this exact row.
    -- It is only for immediate review, never a durable ID or authorization.
    SELECT md5(s.id::text || ':' || s.xmin::text) INTO row_version
      FROM public."GigSavedSearch" s WHERE s.id = saved.id AND s.user_id = p_user_id;
    IF NOT p_apply THEN
      RETURN NEXT CASE WHEN saved.id IS NULL THEN jsonb_build_object('category', kind)
        ELSE to_jsonb(saved) || jsonb_build_object('version', row_version) END;
      CONTINUE;
    END IF;

    IF saved.id IS NULL THEN
      IF previous IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
      END IF;
      INSERT INTO public."GigSavedSearch" (user_id, category, search, min_price, max_price,
        schedule_type, pay_type, latitude, longitude, radius_miles, notify)
      VALUES (p_user_id, kind, criteria.search, criteria.min_price, criteria.max_price,
        criteria.schedule_type, criteria.pay_type, criteria.latitude, criteria.longitude, criteria.radius_miles, wanted)
      RETURNING * INTO saved;
    ELSIF previous IS NOT NULL AND previous->>'id' IS DISTINCT FROM saved.id::text THEN
      RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
    ELSIF (saved.latitude, saved.longitude, saved.radius_miles, saved.notify)
        IS DISTINCT FROM (criteria.latitude, criteria.longitude, criteria.radius_miles, wanted) THEN
      IF previous IS DISTINCT FROM jsonb_build_object('id', saved.id, 'version', row_version, 'latitude', saved.latitude,
          'longitude', saved.longitude, 'radius_miles', saved.radius_miles, 'notify', saved.notify) THEN
        RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'TASK_SEARCH_CHANGED';
      END IF;
      -- Transaction local, limited to this row. Keep name, creation and delivery history.
      PERFORM set_config('app.gig_search_replacement', saved.id::text, true);
      UPDATE public."GigSavedSearch" SET latitude = criteria.latitude, longitude = criteria.longitude,
        radius_miles = criteria.radius_miles, notify = wanted
       WHERE id = saved.id AND user_id = p_user_id RETURNING * INTO STRICT saved;
      PERFORM set_config('app.gig_search_replacement', '', true);
    END IF;
    RETURN NEXT to_jsonb(saved);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.save_gig_searches(uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_gig_searches(uuid, jsonb, jsonb, boolean) TO service_role;

COMMIT;
