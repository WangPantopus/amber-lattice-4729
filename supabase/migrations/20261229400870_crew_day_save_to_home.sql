-- Backwards compatible: yes. One new function and nothing else: no table, column, row, policy, trigger or existing function changes. The server from before it never
-- calls it and saves as it did. Deploy it before the server that uses it. Way back: DROP FUNCTION public.crew_day_save_to_home(uuid, uuid, uuid, timestamptz, uuid[], integer, uuid, text, text, text);
--
-- "Save to my home" (backend/services/crewDay/homeSave.js) in one step: everything is asked here, behind locks, and only then the row is written. Before the end of
-- the transaction nobody sees anything of it, so a server that stops halfway leaves nothing.
SET LOCAL lock_timeout = '5s';

-- Who may read the home's record is said by home_record_context alone. Its answer for each person is compared with the readers the payer was shown, which the server
-- read a moment before (`p_readers`, without the payer). `p_updated_at`: the visit as the server read it, so nothing about it is overlooked. `p_cost_cents`: the price
-- that is written, null for none. Answers { outcome, readers }:
--   saved, already (an earlier row of this person in this home stays as it is), taken (its place has another one), not_allowed, no_age, too_young, not_paid, changed.
CREATE FUNCTION public.crew_day_save_to_home(p_booking uuid, p_home uuid, p_user uuid, p_updated_at timestamptz, p_readers uuid[], p_cost_cents integer, p_log uuid,
  p_task text, p_vendor text, p_category text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
SET lock_timeout = '5s'
AS $$
DECLARE
  v_crew uuid;
  v_visit public."CrewDayBooking"%ROWTYPE;
  v_me public."HomeOccupancy"%ROWTYPE;
  v_mine jsonb;
  v_born date;
  v_row public."HomeMaintenanceLog"%ROWTYPE;
  v_readers uuid[];
  v_payments uuid[];
  v_back bigint;
BEGIN
  IF p_booking IS NULL OR p_home IS NULL OR p_user IS NULL OR p_log IS NULL OR p_updated_at IS NULL OR p_readers IS NULL OR coalesce(p_task, '') = '' OR p_cost_cents < 0 THEN
    RAISE EXCEPTION 'CREW_DAY_SAVE_ARGUMENTS' USING ERRCODE = '22023';
  END IF;

  -- The order of the locks: people, the home, its members, the visit, its payments. Whoever adds, changes or removes a member locks the home first as well, and a new
  -- member's row needs the home's key: both wait for this one. An account that is deleted goes from the person to its homes. A refund takes its payment and, by itself, the visit.
  SELECT d.business_user_id INTO v_crew FROM public."CrewDayBooking" b JOIN public."CrewDay" d ON d.id = b.crew_day_id WHERE b.id = p_booking;
  PERFORM 1 FROM public."User" WHERE id IN (p_user, v_crew) ORDER BY id FOR KEY SHARE;
  PERFORM 1 FROM public."Home" WHERE id = p_home FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_allowed'); END IF;
  PERFORM 1 FROM public."HomeOccupancy" WHERE home_id = p_home ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomeOwner" WHERE home_id = p_home ORDER BY id FOR SHARE;
  PERFORM 1 FROM public."HomePermissionOverride" WHERE home_id = p_home ORDER BY user_id, permission FOR SHARE;
  SELECT * INTO v_visit FROM public."CrewDayBooking" WHERE id = p_booking FOR SHARE;
  IF NOT FOUND OR v_visit.home_id IS DISTINCT FROM p_home THEN RETURN jsonb_build_object('outcome', 'changed'); END IF;
  -- What it was paid with: its own invoice and those of extra work, as the server counts them.
  SELECT coalesce(array_agg(i.payment_id), '{}'::uuid[]) INTO v_payments FROM public."BusinessInvoice" i WHERE i.crew_day_booking_id = p_booking AND i.payment_id IS NOT NULL
    AND (i.id = v_visit.invoice_id OR i.id::text IN (SELECT h->>'invoice_id' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_visit.extra->'holds') = 'array' THEN v_visit.extra->'holds' ELSE '[]'::jsonb END) h));
  PERFORM 1 FROM public."Payment" WHERE id = ANY (v_payments) ORDER BY id FOR SHARE;

  -- From here on nothing of it can change any more. First who asks: a verified adult of this home, who may read and edit its record.
  SELECT * INTO v_me FROM public."HomeOccupancy" WHERE home_id = p_home AND user_id = p_user;
  v_mine := public.home_record_context(p_home, p_user);
  IF v_me.id IS NULL OR v_me.is_active IS DISTINCT FROM true OR v_me.verification_status IS DISTINCT FROM 'verified' OR coalesce(v_me.age_band::text, '') IN ('child', 'teen')
    OR coalesce(v_mine->>'allowed', '') <> 'true' OR coalesce(v_mine->>'private', '') <> 'false' OR NOT coalesce(v_mine->'permissions' ?& ARRAY['maintenance.view', 'maintenance.edit'], false) THEN
    RETURN jsonb_build_object('outcome', 'not_allowed');
  END IF;
  -- Only a confirmed adult: by the home's own band, or where it has none by the account's date of birth.
  IF coalesce(v_me.age_band::text, '') <> 'adult' THEN
    SELECT date_of_birth INTO v_born FROM public."User" WHERE id = p_user;
    IF v_born IS NULL THEN RETURN jsonb_build_object('outcome', 'no_age'); END IF;
    IF v_born > (current_date - interval '18 years')::date THEN RETURN jsonb_build_object('outcome', 'too_young'); END IF;
  END IF;

  IF v_visit.status <> 'paid' THEN RETURN jsonb_build_object('outcome', 'not_paid'); END IF;

  SELECT * INTO v_row FROM public."HomeMaintenanceLog" WHERE id = p_log;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', CASE WHEN v_row.home_id = p_home AND v_row.created_by = p_user THEN 'already' ELSE 'taken' END);
  END IF;

  -- The visit as it was read, a refund that has reached the payment and not the visit yet, and the price that is written.
  SELECT coalesce(sum(p.refunded_amount), 0) INTO v_back FROM public."Payment" p WHERE p.id = ANY (v_payments);
  IF v_visit.updated_at <> p_updated_at OR v_back > v_visit.refunded_cents
    OR (p_cost_cents IS NOT NULL AND p_cost_cents <> v_visit.price_cents - v_visit.refunded_cents) THEN
    RETURN jsonb_build_object('outcome', 'changed');
  END IF;

  -- Everybody who could be a reader is asked for by that one function: members, owners who live elsewhere, and whoever has a right of their own.
  SELECT coalesce(array_agg(one.id ORDER BY one.id), '{}'::uuid[]) INTO v_readers FROM (
    SELECT user_id AS id FROM public."HomeOccupancy" WHERE home_id = p_home AND user_id IS NOT NULL
    UNION SELECT owner_id FROM public."Home" WHERE id = p_home AND owner_id IS NOT NULL
    UNION SELECT subject_id FROM public."HomeOwner" WHERE home_id = p_home AND subject_type = 'user' AND subject_id IS NOT NULL
    UNION SELECT user_id FROM public."HomePermissionOverride" WHERE home_id = p_home AND user_id IS NOT NULL
  ) one CROSS JOIN LATERAL public.home_record_context(p_home, one.id) AS may
  WHERE one.id <> p_user AND may->>'allowed' = 'true' AND may->>'private' = 'false' AND may->'permissions' ? 'maintenance.view';
  IF v_readers IS DISTINCT FROM (SELECT coalesce(array_agg(DISTINCT r ORDER BY r), '{}'::uuid[]) FROM unnest(p_readers) r) THEN
    RETURN jsonb_build_object('outcome', 'changed', 'readers', to_jsonb(v_readers));
  END IF;

  INSERT INTO public."HomeMaintenanceLog" (id, home_id, task, performed_at, performed_by, vendor, cost, category, notes, status, recurrence, created_by)
    VALUES (p_log, p_home, left(p_task, 200), coalesce(v_visit.done_at, v_visit.service_date::timestamptz), v_crew, p_vendor, p_cost_cents / 100.0, coalesce(p_category, 'generic'), NULL, 'completed', 'one_time', p_user)
    ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'taken'); END IF;
  RETURN jsonb_build_object('outcome', 'saved', 'readers', to_jsonb(v_readers));
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_save_to_home(uuid, uuid, uuid, timestamptz, uuid[], integer, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_save_to_home(uuid, uuid, uuid, timestamptz, uuid[], integer, uuid, text, text, text) TO service_role;
