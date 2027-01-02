-- Backwards compatible: yes. A private request from a poster to one helper who already did a paid task for them, for one
-- new visit. Off behind the switch `book_again`. Only three nullable or defaulted columns are new, and the backend before
-- this one reads and calls none of it. It takes no money: a visit with a price is refused (PAYMENT_REQUIRED) until the
-- function that holds it exists.
--
-- Until both have said yes the request stands as a "Gig" in the state `draft`, which no list, map, count, alert or offer
-- takes. The yes makes it an ordinary assigned task of these two. A no, silence or a block leaves it a draft for good.
--   direct_invite_status      pending    the helper was asked
--                             countered  the helper suggested one change, and the poster was asked
--                             accepted | declined | expired | withdrawn (taken back) | ended (a block, or one of them is gone)
--   direct_invite_expires_at  until when the one who was asked can answer
--   direct_invite_counter     the one change: start, minutes, price, note; asked_until, the helper's own time before it; taken_back
--   direct_invite_version     counts every step; each answer names the one it was given for
--   direct_invite_source_id   the finished task it began from
--   direct_invite_details     note (to the helper), reason and answer_note (from whoever said no), ended_by, asked (what was
--                             asked before a change was agreed) and last (the step before, so that an answer sent twice counts once)
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('book_again', false, false, ARRAY[]::uuid[],
  'Tasks: ask the same helper again, privately. Goes by the poster. A request that was sent can still be answered when it goes off. Goes on only once the iPhone and Android versions are out that know a task can end as canceled when its helper leaves. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."Gig"
  ADD COLUMN direct_invite_version integer NOT NULL DEFAULT 0,
  ADD COLUMN direct_invite_source_id uuid REFERENCES public."Gig"(id) ON DELETE SET NULL,
  ADD COLUMN direct_invite_details jsonb CHECK (jsonb_typeof(direct_invite_details) = 'object'),
  DROP CONSTRAINT "Gig_direct_invite_status_check",
  ADD CONSTRAINT "Gig_direct_invite_status_check" CHECK (direct_invite_status IN
    ('pending', 'countered', 'declined', 'expired', 'accepted', 'withdrawn', 'ended'));

-- One open request from one finished task.
CREATE UNIQUE INDEX gig_request_open_once ON public."Gig" (direct_invite_source_id) WHERE direct_invite_status IN ('pending', 'countered');
CREATE INDEX gig_request_source ON public."Gig" (direct_invite_source_id) WHERE direct_invite_source_id IS NOT NULL;
CREATE INDEX gig_request_due ON public."Gig" (direct_invite_expires_at) WHERE direct_invite_status IN ('pending', 'countered');
CREATE INDEX gig_request_helper ON public."Gig" (preferred_helper_id, created_at DESC) WHERE direct_invite_status IS NOT NULL;

-- Whether this poster may ask this helper from this task now. Never says why not.
-- Two people only: for a business it isn't said who would answer.
CREATE FUNCTION public.gig_request_allowed(p_source_id uuid, p_poster_id uuid, p_helper_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT p_poster_id <> p_helper_id
  AND public.is_paid_task_completion(p_source_id, p_poster_id, p_helper_id) IS TRUE
  AND public.pulse_users_blocked(p_poster_id, p_helper_id) IS FALSE
  AND public.helper_cannot_be_paid(p_helper_id) IS FALSE
  AND (SELECT count(*) FROM public."User" WHERE id IN (p_poster_id, p_helper_id) AND account_type = 'individual') = 2
  AND (SELECT bool_and(('adult' = ANY(public.hiring_lacks(person.id, '{"enforce": false, "days": 0}'::jsonb))) IS FALSE)
       FROM unnest(ARRAY[p_poster_id, p_helper_id]) AS person(id))
$$;

-- What the helper's own calendar says about these hours: free, busy, or unclear (a repeating block or a task without a
-- length can't be read as hours; the helper decides, as with any offer). Only the helper is told.
CREATE FUNCTION public.gig_request_hours(p_helper_id uuid, p_gig_id uuid, p_start timestamptz, p_minutes integer)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN bool_or(c.during && tstzrange(p_start, p_start + make_interval(mins => p_minutes), '[)')) THEN 'busy'
  WHEN bool_or(c.during IS NULL) THEN 'unclear' ELSE 'free' END
 FROM public.helper_commitments(p_helper_id, p_gig_id, clock_timestamp()) c
$$;

-- What a visit must be to be asked for, at the sending and again with a change; null when it is fine.
CREATE FUNCTION public.gig_request_terms_error(p_start timestamptz, p_minutes integer, p_price numeric)
RETURNS text LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN p_start IS NULL OR NOT isfinite(p_start) OR p_start <= clock_timestamp() THEN 'PAST'
  WHEN p_start > clock_timestamp() + interval '180 days' THEN 'TOO_FAR'
  WHEN p_minutes IS NULL OR p_minutes NOT BETWEEN 15 AND 1440 THEN 'LENGTH'
  WHEN p_price IS NULL OR p_price < 0 OR p_price = 'NaN'::numeric THEN 'PRICE'
  WHEN p_price > 0 THEN 'PAYMENT_REQUIRED' END
$$;

-- p_id is the app's own: the same request sent twice is one. Nothing of how to get in is taken from the finished task, nor
-- what its poster wrote about people: those notes and details were for that visit.
CREATE FUNCTION public.send_gig_request(p_id uuid, p_source_id uuid, p_poster_id uuid, p_terms jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
 source public."Gig"%ROWTYPE; r public."Gig"%ROWTYPE;
 begins timestamptz := (p_terms->>'start')::timestamptz;
 minutes integer := (p_terms->>'minutes')::integer;
 cost numeric := (p_terms->>'price')::numeric;
 wrong text; at_time timestamptz;
BEGIN
 SELECT * INTO source FROM public."Gig" WHERE id = p_source_id AND user_id = p_poster_id AND accepted_by IS NOT NULL AND status = 'completed';
 IF NOT FOUND OR p_id IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- The order that assignment, bookings and blocks keep: the people, then the pair, then the rows.
 PERFORM public.lock_hiring_people(p_poster_id, source.accepted_by);
 PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(p_poster_id, source.accepted_by));
 SELECT * INTO r FROM public."Gig" WHERE id = p_id FOR UPDATE;
 IF FOUND THEN
  IF r.user_id IS DISTINCT FROM p_poster_id OR r.direct_invite_source_id IS DISTINCT FROM p_source_id THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  -- Another request under the same name: what was sent first stands, and they are shown it.
  IF r.direct_invite_version = 1 AND (r.scheduled_start IS DISTINCT FROM begins OR r.price IS DISTINCT FROM cost
    OR round(r.estimated_duration * 60)::integer IS DISTINCT FROM minutes) THEN RETURN jsonb_build_object('error', 'ALREADY_ASKED', 'request', to_jsonb(r)); END IF;
  RETURN jsonb_build_object('request', to_jsonb(r), 'first', false);
 END IF;
 SELECT * INTO r FROM public."Gig" WHERE direct_invite_source_id = p_source_id AND direct_invite_status IN ('pending', 'countered') FOR UPDATE;
 IF FOUND THEN
  IF r.direct_invite_expires_at > clock_timestamp() THEN RETURN jsonb_build_object('error', 'ALREADY_ASKED', 'request', to_jsonb(r)); END IF;
  -- Its time is up and the clock (end_gig_requests) hasn't been by yet: it says so itself in a moment.
  RETURN jsonb_build_object('error', 'JUST_ENDED', 'request', to_jsonb(r));
 END IF;
 SELECT * INTO source FROM public."Gig" WHERE id = p_source_id AND user_id = p_poster_id AND accepted_by = source.accepted_by FOR SHARE;
 PERFORM 1 FROM public."Payment" WHERE id = source.payment_id FOR SHARE;
 PERFORM 1 FROM public."StripeAccount" WHERE user_id = source.accepted_by FOR SHARE;
 -- 180 days, as the list of past helpers (GET /gigs/rebookable).
 IF source.id IS NULL OR source.owner_confirmed_at < clock_timestamp() - interval '180 days'
  OR public.gig_request_allowed(source.id, p_poster_id, source.accepted_by) IS NOT TRUE THEN RETURN jsonb_build_object('error', 'UNAVAILABLE'); END IF;
 wrong := public.gig_request_terms_error(begins, minutes, cost);
 IF wrong IS NOT NULL THEN RETURN jsonb_build_object('error', wrong); END IF;
 -- One person can't be asked over and over.
 IF (SELECT count(*) FROM public."Gig" WHERE preferred_helper_id = source.accepted_by AND user_id = p_poster_id
   AND direct_invite_status IS NOT NULL AND direct_invite_status <> 'accepted' AND created_at > clock_timestamp() - interval '7 days') >= 5 THEN
  RETURN jsonb_build_object('error', 'TOO_MANY');
 END IF;
 at_time := clock_timestamp();
 INSERT INTO public."Gig" (
  id, user_id, created_by, preferred_helper_id, status, title, description, category, price, pay_type, engagement_mode, source_flow,
  schedule_type, scheduled_start, estimated_duration, starts_asap, is_urgent, allow_external_share, cancellation_policy,
  requirements, tags, items, required_tools, language_preference, scope_description, service_type, task_format, task_archetype, logistics_details,
  requires_license, license_type, requires_insurance, delivery_proof_required,
  pickup_address, pickup_location, dropoff_address, dropoff_location,
  origin_mode, origin_home_id, origin_user_place_id, origin_place_id, exact_address, exact_city, exact_state, exact_zip, exact_location, approx_location,
  location_precision, reveal_policy, visibility_scope, radius_miles,
  geocode_provider, geocode_mode, geocode_accuracy, geocode_place_id, geocode_source_flow, geocode_created_at,
  created_at, updated_at, direct_invite_status, direct_invite_expires_at, direct_invite_version, direct_invite_source_id, direct_invite_details
 ) VALUES (
  p_id, p_poster_id, p_poster_id, source.accepted_by, 'draft', p_terms->>'title', p_terms->>'description', source.category, cost, 'fixed', 'curated_offers', 'classic',
  'scheduled', begins, minutes / 60.0, false, false, false, source.cancellation_policy,
  nullif(p_terms->'requirements', 'null'::jsonb), source.tags, source.items, source.required_tools, source.language_preference, source.scope_description, source.service_type, source.task_format, source.task_archetype,
  CASE WHEN jsonb_typeof(source.logistics_details) = 'object' THEN source.logistics_details - 'accessInstructions' END,
  source.requires_license, source.license_type, source.requires_insurance, source.delivery_proof_required,
  source.pickup_address, source.pickup_location, source.dropoff_address, source.dropoff_location,
  source.origin_mode, source.origin_home_id, source.origin_user_place_id, source.origin_place_id, source.exact_address, source.exact_city, source.exact_state, source.exact_zip, source.exact_location, source.approx_location,
  source.location_precision, source.reveal_policy, source.visibility_scope, source.radius_miles,
  source.geocode_provider, source.geocode_mode, source.geocode_accuracy, source.geocode_place_id, source.geocode_source_flow, source.geocode_created_at,
  at_time, at_time, 'pending', least(at_time + interval '24 hours', begins), 1, source.id,
  jsonb_strip_nulls(jsonb_build_object('note', nullif(btrim(left(p_terms->>'note', 500)), '')))
 ) RETURNING * INTO r;
 RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
END $$;

-- Every answer, of either side: yes, no, suggest (the helper, once) and take_back. p_version is the step that the person read.
CREATE FUNCTION public.answer_gig_request(p_id uuid, p_actor_id uuid, p_version integer, p_answer text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
 r public."Gig"%ROWTYPE; people record; helper boolean; at_time timestamptz; step jsonb; note text; wrong text;
 begins timestamptz; minutes integer; cost numeric; change jsonb; state text;
BEGIN
 SELECT user_id AS poster, preferred_helper_id AS asked INTO people FROM public."Gig" WHERE id = p_id AND direct_invite_version > 0;
 IF people.poster IS NULL OR p_actor_id IS NULL OR (p_actor_id <> people.poster AND p_actor_id IS DISTINCT FROM people.asked) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p_answer IS NULL OR p_answer NOT IN ('yes', 'no', 'suggest', 'take_back') THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 helper := p_actor_id = people.asked;
 PERFORM public.lock_hiring_people(people.poster, people.asked);
 IF people.asked IS NOT NULL THEN PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster, people.asked)); END IF;
 SELECT * INTO r FROM public."Gig" WHERE id = p_id AND user_id = people.poster AND preferred_helper_id IS NOT DISTINCT FROM people.asked FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 at_time := clock_timestamp();
 step := jsonb_build_object('by', CASE WHEN helper THEN 'helper' ELSE 'poster' END, 'answer', p_answer, 'version', p_version);
 -- The same answer once more, after one that got lost on its way.
 IF r.direct_invite_details->'last' = step THEN RETURN jsonb_build_object('request', to_jsonb(r), 'first', false); END IF;
 IF r.direct_invite_status NOT IN ('pending', 'countered') OR r.direct_invite_expires_at <= at_time OR r.status <> 'draft' THEN RETURN jsonb_build_object('error', 'OVER', 'request', to_jsonb(r)); END IF;
 IF r.direct_invite_version IS DISTINCT FROM p_version THEN RETURN jsonb_build_object('error', 'CHANGED', 'request', to_jsonb(r)); END IF;
 -- Whose turn it is. Whoever isn't asked can only take back what they sent.
 IF (p_answer IN ('yes', 'no') AND helper IS DISTINCT FROM (r.direct_invite_status = 'pending'))
  OR (p_answer = 'take_back' AND helper IS DISTINCT FROM (r.direct_invite_status = 'countered'))
  OR (p_answer = 'suggest' AND NOT (helper AND r.direct_invite_status = 'pending')) THEN RETURN jsonb_build_object('error', 'NOT_YOURS', 'request', to_jsonb(r)); END IF;
 note := nullif(btrim(left(p_details->>'note', 500)), '');
 change := r.direct_invite_counter;

 IF p_answer IN ('yes', 'suggest') THEN
  PERFORM 1 FROM public."Payment" WHERE id = (SELECT payment_id FROM public."Gig" WHERE id = r.direct_invite_source_id) FOR SHARE;
  PERFORM 1 FROM public."StripeAccount" WHERE user_id = people.asked FOR SHARE;
  IF public.gig_request_allowed(r.direct_invite_source_id, people.poster, people.asked) IS NOT TRUE THEN
   UPDATE public."Gig" SET direct_invite_status = 'ended', direct_invite_expires_at = at_time, direct_invite_version = direct_invite_version + 1, updated_at = at_time WHERE id = r.id RETURNING * INTO r;
   RETURN jsonb_build_object('error', 'UNAVAILABLE', 'request', to_jsonb(r), 'ended', true);
  END IF;
  IF p_answer = 'suggest' THEN
   IF change IS NOT NULL THEN RETURN jsonb_build_object('error', 'ONCE', 'request', to_jsonb(r)); END IF;
   begins := (p_details->>'start')::timestamptz; minutes := (p_details->>'minutes')::integer; cost := (p_details->>'price')::numeric;
  ELSIF helper THEN
   begins := r.scheduled_start; minutes := round(r.estimated_duration * 60)::integer; cost := r.price;
  ELSE
   begins := (change->>'start')::timestamptz; minutes := (change->>'minutes')::integer; cost := (change->>'price')::numeric;
  END IF;
  wrong := public.gig_request_terms_error(begins, minutes, cost);
  IF wrong IS NOT NULL THEN RETURN jsonb_build_object('error', wrong, 'request', to_jsonb(r)); END IF;
  IF p_answer = 'suggest' AND begins = r.scheduled_start AND minutes = round(r.estimated_duration * 60)::integer AND cost = r.price THEN RETURN jsonb_build_object('error', 'SAME', 'request', to_jsonb(r)); END IF;
  IF public.gig_request_hours(people.asked, r.id, begins, minutes) = 'busy' THEN RETURN jsonb_build_object('error', 'BUSY', 'request', to_jsonb(r)); END IF;
 END IF;

 IF p_answer = 'yes' THEN
  UPDATE public."Gig" SET status = 'assigned', accepted_by = people.asked, accepted_at = at_time, updated_at = at_time,
   scheduled_start = begins, estimated_duration = minutes / 60.0, price = cost,
   direct_invite_status = 'accepted', direct_invite_expires_at = NULL, direct_invite_version = direct_invite_version + 1,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step)
    || CASE WHEN helper THEN '{}'::jsonb ELSE jsonb_build_object('asked', jsonb_build_object('start', r.scheduled_start, 'minutes', round(r.estimated_duration * 60)::integer, 'price', r.price)) END
   WHERE id = r.id RETURNING * INTO r;
  -- The helper's jobs, their calendar and the agreed time are read from their accepted offer.
  INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, starts_at, ends_at, created_at, updated_at)
   VALUES (r.id, r.accepted_by, r.price, r.price, 'accepted', begins, begins + make_interval(mins => minutes), at_time, at_time);
 ELSIF p_answer = 'suggest' THEN
  UPDATE public."Gig" SET direct_invite_status = 'countered', direct_invite_expires_at = least(at_time + interval '24 hours', begins),
   direct_invite_counter = jsonb_strip_nulls(jsonb_build_object('start', begins, 'minutes', minutes, 'price', cost, 'note', note, 'asked_until', r.direct_invite_expires_at)),
   direct_invite_version = direct_invite_version + 1, updated_at = at_time,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step) WHERE id = r.id RETURNING * INTO r;
 ELSIF p_answer = 'take_back' AND helper AND (change->>'asked_until')::timestamptz > at_time THEN
  -- What the poster asked still waits for them, for as long as it did. Their one change is used.
  UPDATE public."Gig" SET direct_invite_status = 'pending', direct_invite_expires_at = (change->>'asked_until')::timestamptz,
   direct_invite_counter = change || '{"taken_back": true}'::jsonb, direct_invite_version = direct_invite_version + 1, updated_at = at_time,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step) WHERE id = r.id RETURNING * INTO r;
 ELSE
  state := CASE WHEN p_answer = 'no' THEN 'declined' ELSE 'withdrawn' END;
  UPDATE public."Gig" SET direct_invite_status = state, direct_invite_expires_at = at_time, direct_invite_version = direct_invite_version + 1, updated_at = at_time,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('last', step, 'ended_by', step->>'by',
    'reason', CASE WHEN p_answer = 'no' THEN p_details->>'reason' END, 'answer_note', CASE WHEN p_answer = 'no' THEN note END)) WHERE id = r.id RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
END $$;

-- What the clock does: a request whose time is up is over. Answers with the ones it ended and who had been asked.
CREATE FUNCTION public.end_gig_requests(p_limit integer DEFAULT 100)
RETURNS TABLE(request jsonb, waited_for text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 WITH due AS MATERIALIZED (
  SELECT g.id, g.direct_invite_status AS was FROM public."Gig" g
  WHERE g.direct_invite_status IN ('pending', 'countered') AND g.direct_invite_version > 0
   AND (g.direct_invite_expires_at <= clock_timestamp() OR g.preferred_helper_id IS NULL)
  ORDER BY g.direct_invite_expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED
 )
 UPDATE public."Gig" g SET direct_invite_status = CASE WHEN g.preferred_helper_id IS NULL THEN 'ended' ELSE 'expired' END,
  direct_invite_version = g.direct_invite_version + 1, updated_at = clock_timestamp()
 FROM due WHERE g.id = due.id
 RETURNING to_jsonb(g), CASE WHEN due.was = 'pending' THEN 'helper' ELSE 'poster' END
$$;

-- A block ends what one of the two asked the other. Neither is told why.
CREATE FUNCTION public.end_gig_requests_on_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 UPDATE public."Gig" SET direct_invite_status = 'ended', direct_invite_expires_at = clock_timestamp(), direct_invite_version = direct_invite_version + 1, updated_at = clock_timestamp()
 WHERE direct_invite_status IN ('pending', 'countered') AND direct_invite_version > 0
  AND ((user_id = NEW.blocker_user_id AND preferred_helper_id = NEW.blocked_user_id) OR (user_id = NEW.blocked_user_id AND preferred_helper_id = NEW.blocker_user_id));
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- The block stands all the same. A yes asks about it again.
 RAISE WARNING 'A block was not noted for private requests: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER end_gig_requests_on_block AFTER INSERT ON public."UserBlock" FOR EACH ROW EXECUTE FUNCTION public.end_gig_requests_on_block();

-- What was asked in private never becomes a task for everybody, whoever writes the row.
-- While it is a draft only the steps above change what was asked (each counts one version), and it can become nothing but the
-- agreed task of the one who was asked. An agreed one whose helper leaves, or whom the poster lets go, would open for offers
-- again as an ordinary task does; it is over instead. That it was private is never taken off.
CREATE FUNCTION public.keep_private_visit_private() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE stop public."GigStopRequest"%ROWTYPE;
BEGIN
 IF OLD.direct_invite_status IS NOT NULL AND NEW.direct_invite_status IS NULL THEN
  RAISE EXCEPTION 'A private request stays private' USING ERRCODE = '23514';
 END IF;
 IF OLD.status = 'draft' AND OLD.direct_invite_status IS NOT NULL THEN
  IF (NEW.status IS DISTINCT FROM 'draft' AND (NEW.status IS DISTINCT FROM 'assigned' OR NEW.direct_invite_status <> 'accepted' OR NEW.accepted_by IS NULL OR NEW.accepted_by IS DISTINCT FROM OLD.preferred_helper_id))
   OR (NEW.direct_invite_version = OLD.direct_invite_version AND ROW(NEW.user_id, NEW.title, NEW.description, NEW.category, NEW.price, NEW.scheduled_start, NEW.estimated_duration, NEW.requirements, NEW.accepted_by, NEW.direct_invite_status)
    IS DISTINCT FROM ROW(OLD.user_id, OLD.title, OLD.description, OLD.category, OLD.price, OLD.scheduled_start, OLD.estimated_duration, OLD.requirements, OLD.accepted_by, OLD.direct_invite_status)) THEN
   RAISE EXCEPTION 'A private request is changed by its own steps only' USING ERRCODE = '23514';
  END IF;
 ELSIF OLD.status IN ('assigned', 'in_progress') AND NEW.status = 'open' AND (NEW.direct_invite_status IS NOT NULL OR NEW.series_occurrence_index IS NOT NULL) THEN
  NEW.status := 'cancelled';
  NEW.cancelled_at := coalesce(NEW.cancelled_at, clock_timestamp());
  -- Who ended it, and why, as the stop itself says: the helper who left, or the poster who let them go. A task has one
  -- unfinished stop at most (gig_stop_request_active). Without one nobody is named.
  SELECT * INTO stop FROM public."GigStopRequest" WHERE gig_id = OLD.id AND state <> 'completed' AND action IN ('worker_release', 'reopen_bidding');
  NEW.cancelled_by := coalesce(NEW.cancelled_by, stop.actor_id);
  NEW.cancellation_reason := coalesce(NEW.cancellation_reason, CASE WHEN stop.reason LIKE 'other: %' THEN 'other' ELSE stop.reason END);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_private_visit_private BEFORE UPDATE ON public."Gig" FOR EACH ROW
 WHEN (OLD.direct_invite_status IS NOT NULL OR OLD.series_occurrence_index IS NOT NULL)
 EXECUTE FUNCTION public.keep_private_visit_private();

-- So its notices don't say that it is open for offers again. Only these words are added to the function as it stands.
DO $migration$
DECLARE
 definition text := pg_get_functiondef('public.materialize_gig_stop_notices(uuid)'::regprocedure);
 before constant text := $line$WHEN r.reason='bigger_than_described' THEN 'They said the job is bigger than described.$line$;
BEGIN
 IF cardinality(string_to_array(definition, before)) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Review materialize_gig_stop_notices before adding the words for a private visit'; END IF;
 EXECUTE replace(definition, before, $line$WHEN r.action IN ('worker_release','reopen_bidding') AND (SELECT direct_invite_status IS NOT NULL OR series_occurrence_index IS NOT NULL FROM public."Gig" WHERE id=r.gig_id) THEN
    CASE WHEN recipient<>(r.terms->>'workerId')::uuid THEN CASE WHEN r.reason='bigger_than_described' THEN 'They said the job is bigger than described. ' ELSE '' END
      ||'Nobody is booked for it now, and nobody else was asked.'||CASE WHEN r.payment_id IS NULL THEN '' ELSE ' The hold is released, and nothing was charged.' END
     WHEN r.action='worker_release' THEN 'We told the poster. Nobody pays a fee.' ELSE 'The poster called it off before work started. Nobody pays a fee.' END
   $line$ || before);
END
$migration$;

REVOKE ALL ON FUNCTION public.gig_request_allowed(uuid,uuid,uuid), public.gig_request_hours(uuid,uuid,timestamptz,integer), public.gig_request_terms_error(timestamptz,integer,numeric),
 public.send_gig_request(uuid,uuid,uuid,jsonb), public.answer_gig_request(uuid,uuid,integer,text,jsonb), public.end_gig_requests(integer),
 public.end_gig_requests_on_block(), public.keep_private_visit_private() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_request_allowed(uuid,uuid,uuid), public.gig_request_hours(uuid,uuid,timestamptz,integer), public.gig_request_terms_error(timestamptz,integer,numeric),
 public.send_gig_request(uuid,uuid,uuid,jsonb), public.answer_gig_request(uuid,uuid,integer,text,jsonb), public.end_gig_requests(integer) TO service_role;
COMMIT;
