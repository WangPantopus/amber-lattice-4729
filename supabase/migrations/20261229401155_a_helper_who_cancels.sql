-- Backwards compatible: yes. Same names, arguments and rights. After 20261229400730.
-- A helper's "cancel" was counted as a late cancellation of the poster, and two of those stop automatic booking
-- for the poster. Who sent it decides now. Nothing that is already written down is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.gig_stop_is_late(p_gig_id uuid, p_actor_id uuid, p_action text, p_reason text DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g public."Gig"; b public."GigBid"; a public."AgentAttempt"; starts timestamptz; at timestamptz := clock_timestamp(); booked jsonb;
BEGIN
 SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id;
 -- (What was written with "other" is kept after its name.)
 IF g.status IS DISTINCT FROM 'assigned' OR coalesce(p_reason, '') IN ('emergency', 'safety_concern', 'blocked', 'bigger_than_described') THEN RETURN false; END IF;
 SELECT * INTO b FROM public."GigBid" WHERE gig_id = g.id AND user_id = g.accepted_by AND status = 'accepted' ORDER BY id LIMIT 1;
 SELECT * INTO a FROM public."AgentAttempt" WHERE payment_id = g.payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') ORDER BY created_at DESC LIMIT 1;
 booked := jsonb_path_query_first(a.events, '$[*] ? (@.did == "booked")');
 starts := lower(public.deal_gig_hours(g, b));
 IF starts IS NULL THEN RETURN false; END IF;
 -- Nobody sees the automatic-booking warning for a manual booking while the feature is off.
 IF a.id IS NULL AND NOT EXISTS (SELECT FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire'
   AND (enabled_globally OR enabled_for_internal_team OR cardinality(beta_user_ids) > 0)) THEN RETURN false; END IF;
 -- A helper can also leave with "cancel" (gig_stop_actor_allowed). It is theirs then, and never counts as the poster's.
 IF p_action = 'worker_release' OR (p_action = 'cancel' AND p_actor_id = g.accepted_by) THEN
  RETURN coalesce(p_actor_id = g.accepted_by AND starts < at + interval '1 day'
   AND NOT EXISTS (SELECT FROM public."GigChangeOrder" c WHERE c.gig_id = g.id AND c.requested_by = g.accepted_by AND c.created_at >= g.accepted_at)
   AND (a.id IS NULL OR (at >= (booked->>'address_from')::timestamptz + interval '1 hour' AND jsonb_path_exists(a.events, '$[*] ? (@.did == "seen")'))), false);
 END IF;
 RETURN coalesce(p_action IN ('cancel', 'reopen_bidding') AND a.id IS NOT NULL
  AND CASE WHEN coalesce(g.cancellation_policy, 'standard') = 'flexible' THEN starts < at + interval '1 day' ELSE at >= (booked->>'free_until')::timestamptz END, false);
END $$;

CREATE OR REPLACE FUNCTION public.end_task_booking() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 UPDATE public."AgentAttempt" SET updated_at = clock_timestamp(), events = events || jsonb_build_array(jsonb_build_object('did', 'ended', 'at', to_jsonb(clock_timestamp()), 'by', CASE WHEN NEW.action = 'agreed_end' THEN 'both' WHEN NEW.action = 'worker_release' OR NEW.actor_id::text = terms_snapshot->>'helper_id' THEN 'helper' ELSE 'poster' END, 'late', coalesce(NEW.late, false)))
  WHERE payment_id = NEW.payment_id AND spend_category = 'home_service' AND jsonb_path_exists(events, '$[*] ? (@.did == "booked")') AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "ended")');
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.gig_stop_is_late(uuid, uuid, text, text), public.end_task_booking() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_stop_is_late(uuid, uuid, text, text) TO service_role;
COMMIT;
