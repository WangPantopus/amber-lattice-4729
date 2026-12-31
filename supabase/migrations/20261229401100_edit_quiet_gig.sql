-- Backwards compatible: yes. One opt-in, service-only edit command. No table or trigger changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The HTTP route resolves personal or business gigs.manage, checks the schedule and price,
-- and turns the validated location into its stored fields before making this call.
CREATE FUNCTION public.edit_quiet_gig(
  p_gig_id uuid, p_owner_id uuid, p_actor_id uuid, p_expected_updated_at timestamptz, p_changes jsonb
) RETURNS SETOF public."Gig"
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  field_name text;
  assignments text[] := ARRAY[]::text[];
BEGIN
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR p_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Missing task changes' USING ERRCODE = '22023';
  END IF;
  -- Only touch supplied editable columns. Leave UPDATE OF triggers alone for unrelated changes.
  -- Values always travel as parameters, including nulls to clear optional fields.
  FOR field_name IN SELECT jsonb_object_keys(p_changes) LOOP
    IF field_name NOT IN (
      'requirements', 'title', 'description', 'price', 'category', 'deadline', 'estimated_duration',
      'attachments', 'cancellation_policy', 'is_urgent', 'tags', 'items', 'schedule_type', 'pay_type',
      'scheduled_start', 'time_window_start', 'time_window_end', 'special_instructions', 'access_notes',
      'required_tools', 'language_preference', 'preferred_helper_id', 'location_precision', 'reveal_policy',
      'visibility_scope', 'radius_miles', 'exact_location', 'approx_location', 'origin_mode', 'origin_home_id',
      'origin_place_id', 'exact_address', 'exact_city', 'exact_state', 'exact_zip', 'geocode_provider',
      'geocode_mode', 'geocode_accuracy', 'geocode_place_id', 'geocode_source_flow', 'geocode_created_at'
    ) THEN
      RAISE EXCEPTION 'Invalid task change' USING ERRCODE = '22023';
    END IF;
    assignments := array_append(assignments, format('%I = v.%I', field_name, field_name));
  END LOOP;

  -- The existing owner / posting-team check holds any concurrent permission change through the write.
  IF NOT coalesce(public.paid_gig_actor_allowed(p_owner_id, p_actor_id), false) THEN
    RAISE EXCEPTION 'GIG_EDIT_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Bid admission and checkout both lock this task. Read bids in a separate statement
  -- after obtaining the lock, so we also see a bid that committed while we waited.
  PERFORM 1 FROM public."Gig"
    WHERE id = p_gig_id AND user_id = p_owner_id AND updated_at = p_expected_updated_at
      AND status = 'open' AND accepted_by IS NULL AND cancelled_at IS NULL
      AND engagement_mode IS DISTINCT FROM 'instant_accept'
    FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- An existing offer can also change state. Back off if another writer already holds it.
  PERFORM 1 FROM public."GigBid" WHERE gig_id = p_gig_id ORDER BY id FOR SHARE NOWAIT;
  IF EXISTS (SELECT FROM public."GigPaymentAcceptance"
             WHERE gig_id = p_gig_id AND state IN ('initializing', 'pending', 'canceling'))
     OR EXISTS (SELECT FROM public."GigBid" WHERE gig_id = p_gig_id AND status = 'pending_payment') THEN
    RAISE EXCEPTION 'GIG_SCOPE_CHECKOUT' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = p_gig_id
             AND status IN ('pending', 'countered', 'accepted', 'assigned')) THEN
    RAISE EXCEPTION 'GIG_OFFER_WAITING' USING ERRCODE = '23514';
  END IF;

  RETURN QUERY EXECUTE format($write$
    UPDATE public."Gig" AS edited
    SET %s, updated_at = greatest(clock_timestamp(), edited.updated_at + interval '1 millisecond')
    FROM jsonb_populate_record(NULL::public."Gig", $1) AS v
    WHERE edited.id = $2 AND edited.user_id = $3 AND edited.updated_at = $4 AND edited.status = 'open'
      AND (edited.deadline IS NULL OR edited.deadline > clock_timestamp())
      AND (edited.undo_expires_at IS NULL OR edited.undo_expires_at <= clock_timestamp())
    RETURNING edited.*
  $write$, array_to_string(assignments, ', '))
    USING p_changes, p_gig_id, p_owner_id, p_expected_updated_at;
END $$;
REVOKE ALL ON FUNCTION public.edit_quiet_gig(uuid, uuid, uuid, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_quiet_gig(uuid, uuid, uuid, timestamptz, jsonb) TO service_role;
COMMIT;
