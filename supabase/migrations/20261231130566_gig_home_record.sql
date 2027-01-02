-- Backwards compatible: yes. One new function and nothing else: no table, column, row, trigger or existing function
-- changes, and no older server calls it. Deploy it before the server that uses it.
-- Way back: DROP FUNCTION public.gig_home_record(uuid, uuid, uuid, text, boolean, text);
--
-- A finished Task goes into a home's record only when its poster has read what is saved and presses Save
-- (backend/services/gigHomeSave.js). dispatch_home_record can't serve: it is bound to a Dispatch row and its one home.
-- The copy that confirming a Task used to make by itself stays stopped (20261229400800).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- p_review NULL only looks: { result: 'preview', review, other_readers, service, done_at, done_by, price_cents }.
-- With the review that was read it writes the entry: 'saved'. Otherwise: 'denied' (not their Task, not finished, or no
-- right to write this home's record now), 'no_age', 'taken' (this Task already has an entry that isn't theirs in this
-- home), 'changed' (what would be saved, or who can read it, isn't what was read).
-- p_helper is the short public name of whoever did it: the only thing about them that is kept. No id of theirs, no note,
-- photo, address, message or receipt is copied, and the entry has no link back to the Task.
CREATE FUNCTION public.gig_home_record(
  p_gig_id uuid, p_actor_id uuid, p_home_id uuid, p_helper text,
  p_show_price boolean DEFAULT false, p_review text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  g public."Gig"%ROWTYPE;
  p public."Payment"%ROWTYPE;
  resident public."HomeOccupancy"%ROWTYPE;
  entry public."HomeMaintenanceLog"%ROWTYPE;
  owner_id_now uuid;
  born date;
  ctx jsonb;
  readers jsonb;
  title text;
  helper text := nullif(left(trim(coalesce(p_helper, '')), 200), '');
  done_at timestamptz;
  price_cents bigint;
  revision text;
  log_id uuid;
  denied CONSTANT jsonb := '{"result":"denied"}'::jsonb;
BEGIN
  -- The order of confirm_gig_completion: the home and its people, the Task, its payment. Nobody can join, leave or lose
  -- a right until this is over.
  SELECT owner_id INTO owner_id_now FROM public."Home" WHERE id = p_home_id FOR UPDATE;
  IF NOT FOUND THEN RETURN denied; END IF;
  PERFORM 1 FROM public."HomeOccupancy" WHERE home_id = p_home_id ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomeOwner" WHERE home_id = p_home_id ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomePermissionOverride" WHERE home_id = p_home_id ORDER BY user_id, permission FOR SHARE;
  -- Held against a second press of the same button as well.
  SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id AND user_id = p_actor_id
    AND status = 'completed' AND owner_confirmed_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN denied; END IF;
  IF g.payment_id IS NOT NULL THEN
    SELECT * INTO p FROM public."Payment" WHERE id = g.payment_id FOR SHARE;
  END IF;

  -- Who may write, as for dispatch_home_record: a verified resident or manager, with the home's own rights now.
  SELECT * INTO resident FROM public."HomeOccupancy"
    WHERE home_id = p_home_id AND user_id = p_actor_id AND is_active
      AND verification_status = 'verified' AND verification_source NOT IN ('claim','household')
      AND coalesce(age_band::text, '') NOT IN ('child','teen')
      AND coalesce(role_base, public.home_invite_role(role)) NOT IN ('guest','restricted_member','service_provider');
  IF NOT FOUND THEN RETURN denied; END IF;
  ctx := public.home_record_context(p_home_id, p_actor_id);
  IF NOT coalesce(ctx @> '{"allowed":true,"private":false}'
      AND ctx->'permissions' ?& ARRAY['home.view','maintenance.view','maintenance.edit'], false)
    THEN RETURN denied; END IF;
  -- Adults only: by the home's own band, or by the account's date of birth where the home has none.
  IF coalesce(resident.age_band::text, '') <> 'adult' THEN
    SELECT date_of_birth INTO born FROM public."User" WHERE id = p_actor_id;
    IF born IS NULL THEN RETURN '{"result":"no_age"}'::jsonb; END IF;
    IF born > (current_date - interval '18 years')::date THEN RETURN denied; END IF;
  END IF;

  -- One entry for a Task, in one home, however often Save is pressed. An entry from before, when confirming made one by
  -- itself, counts too.
  log_id := left(encode(sha256(convert_to('pantopus:gig-home-log:v1:' || g.id::text, 'UTF8')), 'hex'), 32)::uuid;
  SELECT * INTO entry FROM public."HomeMaintenanceLog" WHERE id = log_id OR gig_id = g.id LIMIT 1;
  IF FOUND THEN
    RETURN CASE WHEN entry.home_id = p_home_id AND entry.created_by = p_actor_id
      THEN '{"result":"saved"}'::jsonb ELSE '{"result":"taken"}'::jsonb END;
  END IF;

  title := left(coalesce(nullif(trim(g.title), ''), 'Finished task'), 200);
  done_at := coalesce(g.worker_completed_at, g.owner_confirmed_at);
  -- What the poster paid for the work, less what came back. A favor, or money that all came back, has no price.
  price_cents := nullif(greatest(round(coalesce(g.price, 0) * 100)::bigint - coalesce(p.refunded_amount, 0), 0), 0);

  WITH candidates AS (
    SELECT user_id AS uid FROM public."HomeOccupancy" WHERE home_id = p_home_id
    UNION SELECT subject_id FROM public."HomeOwner"
      WHERE home_id = p_home_id AND subject_type = 'user' AND owner_status = 'verified'
    UNION SELECT user_id FROM public."HomePermissionOverride" WHERE home_id = p_home_id
    UNION SELECT owner_id_now
  ), access AS MATERIALIZED (
    SELECT uid, public.home_record_context(p_home_id, uid) AS grant_now
      FROM candidates WHERE uid IS NOT NULL AND uid <> p_actor_id
  )
  SELECT coalesce(jsonb_agg(uid ORDER BY uid), '[]') INTO readers FROM access
    WHERE grant_now @> '{"allowed":true,"private":false}'
      AND grant_now->'permissions' ? 'maintenance.view';

  -- The version of what was read: every field and the exact readers. Only their number leaves the server.
  revision := encode(sha256(convert_to(jsonb_build_array(g.id, p_actor_id, p_home_id, owner_id_now,
    resident.id, resident.updated_at, readers, title, done_at, helper, price_cents)::text, 'UTF8')), 'hex');
  IF p_review IS NULL THEN
    RETURN jsonb_build_object('result', 'preview', 'review', revision, 'other_readers', jsonb_array_length(readers),
      'service', title, 'done_at', done_at, 'done_by', helper, 'price_cents', price_cents);
  END IF;
  IF p_review IS DISTINCT FROM revision THEN RETURN '{"result":"changed"}'::jsonb; END IF;

  INSERT INTO public."HomeMaintenanceLog" (id, home_id, created_by, task, vendor, cost, performed_at, status, recurrence)
    VALUES (log_id, p_home_id, p_actor_id, title, helper,
      CASE WHEN p_show_price THEN price_cents / 100.0 END, done_at, 'completed', 'one_time')
    ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN '{"result":"taken"}'::jsonb; END IF;
  RETURN '{"result":"saved"}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.gig_home_record(uuid, uuid, uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_home_record(uuid, uuid, uuid, text, boolean, text) TO service_role;
COMMIT;
