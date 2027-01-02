-- Backwards compatible: yes. A private request to the same helper (20261231130560) may have a price. Still behind `book_again`, off.
-- The money is held on the card that the poster chose when they asked, at the yes, by the functions that hold it for any accepted
-- offer (begin_paid_gig_acceptance, finalize_paid_gig_acceptance). Nobody is booked before it is held, unless the visit is too far
-- ahead for any hold to last: then it is booked with nothing held, and both read that. Two more states:
--   holding   both said yes, and the bank is being asked. The request stays a draft, which no list, search, map or count of open
--             tasks can show, and has one offer: the helper's. gigRequests' clock finishes what a stopped server left.
--   unpaid    both said yes, and nothing is held: the card was declined, has expired or is gone. The poster has a day to pay.
-- direct_invite_details also keeps fee (the rate the helper was shown, services/taskFee.js), unpaid (what was wrong) and permission:
-- what the poster said yes to, exactly this card and this sum, with the version of the request that it is for. Nothing is asked of
-- the bank without it. A price that the helper changed has none until the poster says yes to it.
-- The functions that hold the money take such a draft as they take an open task (the block after answer_gig_request); nothing else in
-- them changes, but that one yes has one attempt: what was turned down isn't asked again. No stored row is changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Gig" DROP CONSTRAINT "Gig_direct_invite_status_check", ADD CONSTRAINT "Gig_direct_invite_status_check" CHECK (direct_invite_status IN
  ('pending', 'countered', 'declined', 'expired', 'accepted', 'withdrawn', 'ended', 'holding', 'unpaid'));
DROP INDEX public.gig_request_open_once;
CREATE UNIQUE INDEX gig_request_open_once ON public."Gig" (direct_invite_source_id) WHERE direct_invite_status IN ('pending', 'countered', 'holding', 'unpaid');
DROP INDEX public.gig_request_due;
CREATE INDEX gig_request_due ON public."Gig" (direct_invite_expires_at) WHERE direct_invite_status IN ('pending', 'countered', 'holding', 'unpaid');

-- Why this card can't be held for a visit that ends then, or null. It must still be good two days after the visit: until then the
-- money may be held or taken.
CREATE FUNCTION public.gig_request_card_error(p_poster_id uuid, p_card_id uuid, p_ends timestamptz)
RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT nullif(coalesce((SELECT CASE
   WHEN c.card_exp_year IS NULL OR c.card_exp_month IS NULL THEN ''
   -- A card is good through the last day of the month it names.
   WHEN make_date(c.card_exp_year, c.card_exp_month, 1) + interval '1 month' <= clock_timestamp() THEN 'CARD_EXPIRED'
   WHEN make_date(c.card_exp_year, c.card_exp_month, 1) + interval '1 month' <= p_ends + interval '48 hours' THEN 'CARD_ENDS_FIRST' ELSE '' END
  FROM public."PaymentMethod" c WHERE c.id = p_card_id AND c.user_id = p_poster_id AND c.payment_method_type = 'card'), 'CARD_REQUIRED'), '')
$$;
-- Whether the bank, asked now with nobody there, would keep the hold until two days after the visit: the rule of an automatic
-- booking (reserve_task_hold, item_hold_length). If not, the visit is booked with nothing held, and the hourly job that holds the
-- money of every booked task (authorizeUpcomingGigs) asks the bank 24 hours before it starts. That fits every card: a visit is
-- 24 hours long at most, so 96 hours are enough, and the shortest hold is 114.
CREATE FUNCTION public.gig_request_holds_now(p_card_id uuid, p_ends timestamptz)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT p_ends + interval '48 hours' <= clock_timestamp() + public.item_hold_length((SELECT card_brand FROM public."PaymentMethod" WHERE id = p_card_id))
$$;

-- Whether the poster may still ask somebody to this home: what posting a task for it asks (checkHomePermission, 'home.view'). A place that is no home needs nobody's leave.
CREATE FUNCTION public.gig_visit_home_stands(p_poster_id uuid, p_home_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT p_home_id IS NULL OR coalesce(public.home_effective_access(p_home_id, p_poster_id)->'permissions' ? 'home.view', false)
$$;

-- What the poster allowed, as it is kept with the request: this card as it is now, and this sum, for this version of it.
CREATE FUNCTION public.gig_request_permission(p_poster_id uuid, p_card_id uuid, p_price numeric, p_version integer, p_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT jsonb_build_object('card_id', c.id, 'stripe_id', c.stripe_payment_method_id, 'brand', c.card_brand, 'last4', c.card_last4,
  'cents', round(p_price * 100)::integer, 'version', p_version, 'at', p_at)
 FROM public."PaymentMethod" c WHERE c.id = p_card_id AND c.user_id = p_poster_id AND c.payment_method_type = 'card'
$$;
-- Whether that permission is for this version and this sum, and its card is still the one they meant.
CREATE FUNCTION public.gig_request_permitted(p_permission jsonb, p_poster_id uuid, p_card_id uuid, p_price numeric, p_version integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT coalesce(p_permission - 'at' = public.gig_request_permission(p_poster_id, p_card_id, p_price, p_version, NULL) - 'at', false)
$$;

-- As before, and a visit whose money is being held at this moment counts as taken: two yeses can't be for the same hours.
CREATE OR REPLACE FUNCTION public.gig_request_hours(p_helper_id uuid, p_gig_id uuid, p_start timestamptz, p_minutes integer)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN bool_or(c.during && tstzrange(p_start, p_start + make_interval(mins => p_minutes), '[)')) THEN 'busy'
  WHEN bool_or(c.during IS NULL) THEN 'unclear' ELSE 'free' END
 FROM (
  SELECT during FROM public.helper_commitments(p_helper_id, p_gig_id, clock_timestamp())
  UNION ALL SELECT tstzrange(scheduled_start, scheduled_start + estimated_duration * interval '1 hour', '[)') FROM public."Gig"
   WHERE preferred_helper_id = p_helper_id AND direct_invite_status = 'holding' AND id <> p_gig_id
 ) c
$$;

-- As before; a price is fine now (the card is asked about beside it).
CREATE OR REPLACE FUNCTION public.gig_request_terms_error(p_start timestamptz, p_minutes integer, p_price numeric)
RETURNS text LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN p_start IS NULL OR NOT isfinite(p_start) OR p_start <= clock_timestamp() THEN 'PAST'
  WHEN p_start > clock_timestamp() + interval '180 days' THEN 'TOO_FAR'
  WHEN p_minutes IS NULL OR p_minutes NOT BETWEEN 15 AND 1440 THEN 'LENGTH'
  WHEN p_price IS NULL OR p_price < 0 OR p_price = 'NaN'::numeric OR p_price > 999999.99 OR (p_price > 0 AND p_price < 0.50) THEN 'PRICE' END
$$;

-- As before, with the card and the rate.
CREATE OR REPLACE FUNCTION public.send_gig_request(p_id uuid, p_source_id uuid, p_poster_id uuid, p_terms jsonb)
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
 SELECT * INTO r FROM public."Gig" WHERE direct_invite_source_id = p_source_id AND direct_invite_status IN ('pending', 'countered', 'holding', 'unpaid') FOR UPDATE;
 IF FOUND THEN
  IF r.direct_invite_status = 'holding' OR r.direct_invite_expires_at > clock_timestamp() THEN RETURN jsonb_build_object('error', 'ALREADY_ASKED', 'request', to_jsonb(r)); END IF;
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
 IF wrong IS NULL AND cost > 0 THEN wrong := public.gig_request_card_error(p_poster_id, (p_terms->>'card_id')::uuid, begins + make_interval(mins => minutes)); END IF;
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
  created_at, updated_at, direct_invite_status, direct_invite_expires_at, direct_invite_version, direct_invite_source_id, direct_invite_details, hold_payment_method_id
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
  jsonb_strip_nulls(jsonb_build_object('note', nullif(btrim(left(p_terms->>'note', 500)), ''), 'fee', nullif(p_terms->'fee', 'null'::jsonb),
   'permission', CASE WHEN cost > 0 THEN public.gig_request_permission(p_poster_id, (p_terms->>'card_id')::uuid, cost, 1, at_time) END)),
  CASE WHEN cost > 0 THEN (p_terms->>'card_id')::uuid END
 ) RETURNING * INTO r;
 RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
END $$;

-- As before. With a price, the last yes begins the hold instead of booking; `pay` is the poster's, when nothing was held.
CREATE OR REPLACE FUNCTION public.answer_gig_request(p_id uuid, p_actor_id uuid, p_version integer, p_answer text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
 r public."Gig"%ROWTYPE; people record; helper boolean; at_time timestamptz; step jsonb; note text; wrong text;
 begins timestamptz; minutes integer; cost numeric; change jsonb; state text; card uuid; unpaid boolean; paying uuid; amount integer;
BEGIN
 SELECT user_id AS poster, preferred_helper_id AS asked INTO people FROM public."Gig" WHERE id = p_id AND direct_invite_version > 0;
 IF people.poster IS NULL OR p_actor_id IS NULL OR (p_actor_id <> people.poster AND p_actor_id IS DISTINCT FROM people.asked) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p_answer IS NULL OR p_answer NOT IN ('yes', 'no', 'suggest', 'take_back', 'pay') THEN RETURN jsonb_build_object('error', 'NOT_YOURS'); END IF;
 helper := p_actor_id = people.asked;
 PERFORM public.lock_hiring_people(people.poster, people.asked);
 IF people.asked IS NOT NULL THEN PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster, people.asked)); END IF;
 SELECT * INTO r FROM public."Gig" WHERE id = p_id AND user_id = people.poster AND preferred_helper_id IS NOT DISTINCT FROM people.asked FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 at_time := clock_timestamp();
 step := jsonb_build_object('by', CASE WHEN helper THEN 'helper' ELSE 'poster' END, 'answer', p_answer, 'version', p_version);
 -- The same answer once more, after one that got lost on its way.
 IF r.direct_invite_details->'last' = step THEN RETURN jsonb_build_object('request', to_jsonb(r), 'first', false); END IF;
 -- The bank is being asked at this moment.
 IF r.direct_invite_status = 'holding' THEN RETURN jsonb_build_object('error', 'HOLDING', 'request', to_jsonb(r)); END IF;
 unpaid := r.direct_invite_status = 'unpaid';
 IF r.direct_invite_status NOT IN ('pending', 'countered', 'unpaid') OR r.direct_invite_expires_at <= at_time OR r.status <> 'draft' THEN RETURN jsonb_build_object('error', 'OVER', 'request', to_jsonb(r)); END IF;
 IF r.direct_invite_version IS DISTINCT FROM p_version THEN RETURN jsonb_build_object('error', 'CHANGED', 'request', to_jsonb(r)); END IF;
 -- Whose turn it is. Whoever isn't asked can only take back what they sent.
 -- Once both said yes and the money isn't held, the poster pays, or either of them calls it off.
 IF (p_answer = 'pay' AND (helper OR NOT unpaid)) OR (unpaid AND p_answer NOT IN ('pay', 'take_back'))
  OR (p_answer IN ('yes', 'no') AND helper IS DISTINCT FROM (r.direct_invite_status = 'pending'))
  OR (p_answer = 'take_back' AND NOT unpaid AND helper IS DISTINCT FROM (r.direct_invite_status = 'countered'))
  OR (p_answer = 'suggest' AND NOT (helper AND r.direct_invite_status = 'pending')) THEN RETURN jsonb_build_object('error', 'NOT_YOURS', 'request', to_jsonb(r)); END IF;
 note := nullif(btrim(left(p_details->>'note', 500)), '');
 change := r.direct_invite_counter;

 card := coalesce(CASE WHEN NOT helper THEN (p_details->>'card_id')::uuid END, r.hold_payment_method_id);

 IF p_answer IN ('yes', 'suggest', 'pay') THEN
  PERFORM 1 FROM public."Payment" WHERE id = (SELECT payment_id FROM public."Gig" WHERE id = r.direct_invite_source_id) FOR SHARE;
  PERFORM 1 FROM public."StripeAccount" WHERE user_id = people.asked FOR SHARE;
  -- (The home was asked about when the request was sent. Its poster may have left it since.)
  IF public.gig_request_allowed(r.direct_invite_source_id, people.poster, people.asked) IS NOT TRUE OR NOT public.gig_visit_home_stands(people.poster, r.origin_home_id) THEN
   UPDATE public."Gig" SET direct_invite_status = 'ended', direct_invite_expires_at = at_time, direct_invite_version = direct_invite_version + 1, updated_at = at_time WHERE id = r.id RETURNING * INTO r;
   RETURN jsonb_build_object('error', 'UNAVAILABLE', 'request', to_jsonb(r), 'ended', true);
  END IF;
  IF p_answer = 'suggest' THEN
   IF change IS NOT NULL THEN RETURN jsonb_build_object('error', 'ONCE', 'request', to_jsonb(r)); END IF;
   begins := (p_details->>'start')::timestamptz; minutes := (p_details->>'minutes')::integer; cost := (p_details->>'price')::numeric;
  ELSIF helper OR unpaid THEN
   begins := r.scheduled_start; minutes := round(r.estimated_duration * 60)::integer; cost := r.price;
  ELSE
   begins := (change->>'start')::timestamptz; minutes := (change->>'minutes')::integer; cost := (change->>'price')::numeric;
  END IF;
  wrong := public.gig_request_terms_error(begins, minutes, cost);
  IF wrong IS NOT NULL THEN RETURN jsonb_build_object('error', wrong, 'request', to_jsonb(r)); END IF;
  IF p_answer = 'suggest' AND begins = r.scheduled_start AND minutes = round(r.estimated_duration * 60)::integer AND cost = r.price THEN RETURN jsonb_build_object('error', 'SAME', 'request', to_jsonb(r)); END IF;
  IF public.gig_request_hours(people.asked, r.id, begins, minutes) = 'busy' THEN RETURN jsonb_build_object('error', 'BUSY', 'request', to_jsonb(r)); END IF;
 END IF;

 IF p_answer IN ('yes', 'pay') AND cost > 0 THEN
  -- Nobody is booked before the money is held. The card is looked at once more: days may have passed.
  wrong := public.gig_request_card_error(people.poster, card, begins + make_interval(mins => minutes));
  IF wrong IS NOT NULL AND NOT helper THEN RETURN jsonb_build_object('error', wrong, 'request', to_jsonb(r)); END IF;
  -- The helper says yes to what the poster allowed, or nothing is asked of the bank: a card that is another one now is the poster's to choose.
  IF wrong IS NULL AND helper AND NOT public.gig_request_permitted(r.direct_invite_details->'permission', people.poster, card, cost, p_version) THEN wrong := 'CARD_CHANGED'; END IF;
  IF wrong IS NULL AND NOT public.gig_request_holds_now(card, begins + make_interval(mins => minutes)) THEN
   -- A later visit: booked now, with nothing held. Its payment waits for the day before with exactly this card, as the one of a
   -- task that somebody took at once (reserve_instant_gig). The fee is the server's (services/taskFee.js), for exactly this sum.
   amount := round(cost * 100)::integer;
   IF (p_details->'fee'->>'amount')::integer IS DISTINCT FROM amount OR coalesce((p_details->'fee'->>'platform')::integer NOT BETWEEN 0 AND amount, true) THEN RETURN jsonb_build_object('error', 'CHANGED', 'request', to_jsonb(r)); END IF;
   INSERT INTO public."Payment" (gig_id, payer_id, payee_id, amount_total, amount_subtotal, amount_to_payee, amount_platform_fee, currency, payment_type, payment_status,
     stripe_customer_id, stripe_payment_method_id, home_id, fee_basis, metadata)
    SELECT r.id, people.poster, people.asked, amount, amount, amount - (p_details->'fee'->>'platform')::integer, (p_details->'fee'->>'platform')::integer, 'usd', 'gig_payment', 'ready_to_authorize',
     c.stripe_customer_id, c.stripe_payment_method_id, r.origin_home_id, p_details->'fee'->>'basis', jsonb_strip_nulls(jsonb_build_object('private_visit', true, 'task_fee_version', p_details->'fee'->'version'))
    FROM public."PaymentMethod" c JOIN public."User" u ON u.id = c.user_id AND u.stripe_customer_id = c.stripe_customer_id WHERE c.id = card AND c.user_id = people.poster RETURNING id INTO paying;
   IF paying IS NULL AND NOT helper THEN RETURN jsonb_build_object('error', 'CARD_CHANGED', 'request', to_jsonb(r)); END IF;
   IF paying IS NULL THEN wrong := 'CARD_CHANGED'; END IF;
  END IF;
  IF paying IS NOT NULL THEN
   UPDATE public."Gig" SET status = 'assigned', accepted_by = people.asked, accepted_at = at_time, updated_at = at_time, payment_id = paying, payment_status = 'ready_to_authorize',
    scheduled_start = begins, estimated_duration = minutes / 60.0, price = cost, hold_payment_method_id = card,
    direct_invite_status = 'accepted', direct_invite_expires_at = NULL, direct_invite_version = direct_invite_version + 1,
    direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step, 'later', true)
     || CASE WHEN helper THEN '{}'::jsonb ELSE jsonb_build_object('permission', public.gig_request_permission(people.poster, card, cost, r.direct_invite_version + 1, at_time)) END
     || CASE WHEN helper OR unpaid THEN '{}'::jsonb ELSE jsonb_build_object('asked', jsonb_build_object('start', r.scheduled_start, 'minutes', round(r.estimated_duration * 60)::integer, 'price', r.price)) END
    WHERE id = r.id RETURNING * INTO r;
   INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, starts_at, ends_at, fee_terms, created_at, updated_at)
    VALUES (r.id, r.accepted_by, r.price, r.price, 'accepted', begins, begins + make_interval(mins => minutes), r.direct_invite_details->'fee', at_time, at_time);
   RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
  END IF;
  UPDATE public."Gig" SET scheduled_start = begins, estimated_duration = minutes / 60.0, price = cost, hold_payment_method_id = card, updated_at = at_time,
   direct_invite_status = CASE WHEN wrong IS NULL THEN 'holding' ELSE 'unpaid' END,
   direct_invite_expires_at = least(at_time + interval '24 hours', begins), direct_invite_version = direct_invite_version + 1,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step)
    || CASE WHEN helper OR unpaid THEN '{}'::jsonb ELSE jsonb_build_object('asked', jsonb_build_object('start', r.scheduled_start, 'minutes', round(r.estimated_duration * 60)::integer, 'price', r.price)) END
    || CASE WHEN wrong IS NOT NULL THEN jsonb_build_object('unpaid', wrong)
     WHEN helper THEN jsonb_build_object('permission', jsonb_set(r.direct_invite_details->'permission', '{version}', to_jsonb(r.direct_invite_version + 1)))
     ELSE jsonb_build_object('permission', public.gig_request_permission(people.poster, card, cost, r.direct_invite_version + 1, at_time)) END
   WHERE id = r.id RETURNING * INTO r;
  -- The offer that today's hold is asked for (begin_paid_gig_acceptance), with the rate that its helper was shown.
  IF wrong IS NULL THEN
   INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, starts_at, ends_at, fee_terms, created_at, updated_at)
    VALUES (r.id, people.asked, r.price, r.price, 'pending', begins, begins + make_interval(mins => minutes), r.direct_invite_details->'fee', at_time, at_time);
  END IF;
  RETURN jsonb_build_object('request', to_jsonb(r), 'first', true, 'hold', wrong IS NULL);
 ELSIF p_answer = 'yes' THEN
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
   -- The rate they were shown with the first price of a free request. One that was kept already stays.
   direct_invite_details = jsonb_strip_nulls(jsonb_build_object('fee', nullif(p_details->'rate', 'null'::jsonb))) || coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step)
   WHERE id = r.id RETURNING * INTO r;
 -- (Once both said yes, whoever takes it back calls it off.)
 ELSIF p_answer = 'take_back' AND NOT unpaid AND helper AND (change->>'asked_until')::timestamptz > at_time THEN
  -- What the poster asked still waits for them, for as long as it did. Their one change is used.
  UPDATE public."Gig" SET direct_invite_status = 'pending', direct_invite_expires_at = (change->>'asked_until')::timestamptz,
   direct_invite_counter = change || '{"taken_back": true}'::jsonb, direct_invite_version = direct_invite_version + 1, updated_at = at_time,
   -- Nothing of what the poster asked and allowed has changed.
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('last', step) || CASE WHEN direct_invite_details ? 'permission'
    THEN jsonb_build_object('permission', jsonb_set(direct_invite_details->'permission', '{version}', to_jsonb(direct_invite_version + 1))) ELSE '{}'::jsonb END WHERE id = r.id RETURNING * INTO r;
 ELSE
  state := CASE WHEN p_answer = 'no' THEN 'declined' ELSE 'withdrawn' END;
  UPDATE public."Gig" SET direct_invite_status = state, direct_invite_expires_at = at_time, direct_invite_version = direct_invite_version + 1, updated_at = at_time,
   direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('last', step, 'ended_by', step->>'by',
    'reason', CASE WHEN p_answer = 'no' THEN p_details->>'reason' END, 'answer_note', CASE WHEN p_answer = 'no' THEN note END)) WHERE id = r.id RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
END $$;

-- Where a task must be open to have money held for an offer, or an offer at all, a private visit whose money is being held will do: it is a draft until it is booked.
-- Only that condition is added to each function as it stands, and for every other task it says what it did. In order: the hold itself (as for any accepted offer), the
-- guard on new offers, for the helper who was asked alone, and the helper's calendar, where such a hold has its hours.
DO $migration$
DECLARE
 change record; definition text;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('begin_paid_gig_acceptance', 2, $a$g.status IS DISTINCT FROM 'open'$a$, $b$(g.status IS DISTINCT FROM 'open' AND (g.status IS DISTINCT FROM 'draft' OR g.direct_invite_status IS DISTINCT FROM 'holding'))$b$),
  -- And one attempt for each yes: every last yes has its own offer (answer_gig_request). Once it was turned down, or its checkout was closed, nothing is asked for it again.
  ('begin_paid_gig_acceptance', 1, $a$SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN$a$, $b$IF g.status = 'draft' AND ((g.direct_invite_details->'refused'->>'version')::integer IS NOT DISTINCT FROM g.direct_invite_version
  OR EXISTS (SELECT FROM public."GigPaymentAcceptance" WHERE bid_id = b.id AND state = 'canceled')) THEN RETURN jsonb_build_object('error', 'REFUSED'); END IF;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE gig_id=g.id AND state IN$b$),
  ('bind_paid_gig_acceptance', 1, $a$g.status IS DISTINCT FROM 'open'$a$, $b$(g.status IS DISTINCT FROM 'open' AND (g.status IS DISTINCT FROM 'draft' OR g.direct_invite_status IS DISTINCT FROM 'holding'))$b$),
  ('finalize_paid_gig_acceptance', 1, $a$g.status IS DISTINCT FROM 'open'$a$, $b$(g.status IS DISTINCT FROM 'open' AND (g.status IS DISTINCT FROM 'draft' OR g.direct_invite_status IS DISTINCT FROM 'holding'))$b$),
  ('cancel_paid_gig_acceptance', 1, $a$g.status IS DISTINCT FROM 'open'$a$, $b$(g.status IS DISTINCT FROM 'open' AND (g.status IS DISTINCT FROM 'draft' OR g.direct_invite_status IS DISTINCT FROM 'holding'))$b$),
  ('guard_gig_bid_admission', 1, $a$g.status<>'open'$a$, $b$(g.status<>'open' AND (g.status<>'draft' OR g.direct_invite_status IS DISTINCT FROM 'holding' OR NEW.user_id IS DISTINCT FROM g.preferred_helper_id))$b$),
  ('helper_work_commitments', 1, $a$x.status = 'open'$a$, $b$(x.status = 'open' OR (x.status = 'draft' AND x.direct_invite_status = 'holding'))$b$)
 ) AS one(name, times, before, after) LOOP
  definition := pg_get_functiondef(('public.' || change.name)::regproc);
  IF cardinality(string_to_array(definition, change.before)) IS DISTINCT FROM change.times + 1 THEN RAISE EXCEPTION 'Review % before letting it take a private visit', change.name; END IF;
  EXECUTE replace(definition, change.before, change.after);
 END LOOP;
END
$migration$;

-- The bank said no to this yes, or these two can't be booked any more: written down before its checkout is let go of, under the lock that an attempt begins with. From
-- here on nothing is asked for this yes. The first word stands. `p_nothing_made`: Stripe turned the request itself down, so there is nothing to look for.
CREATE FUNCTION public.refuse_gig_request_hold(p_id uuid, p_version integer, p_why text, p_nothing_made boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."Gig"%ROWTYPE; said jsonb;
BEGIN
 SELECT * INTO r FROM public."Gig" WHERE id = p_id AND direct_invite_status = 'holding' AND direct_invite_version = p_version FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error": "CHANGED"}'; END IF;
 said := r.direct_invite_details->'refused';
 IF (said->>'version')::integer IS DISTINCT FROM p_version THEN
  said := jsonb_build_object('version', p_version, 'why', p_why, 'nothing_made', p_nothing_made,
   'attempt', (SELECT id FROM public."GigPaymentAcceptance" WHERE gig_id = p_id AND state IN ('initializing', 'pending', 'canceling')));
  UPDATE public."Gig" SET direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('refused', said) WHERE id = p_id;
 END IF;
 RETURN jsonb_build_object('refused', said);
END $$;

-- Nothing is held after all, and the bank holds nothing any more (the checkout is closed first): back to waiting for the poster.
CREATE FUNCTION public.gig_request_not_held(p_id uuid, p_why text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE r public."Gig"%ROWTYPE; people record; at_time timestamptz; stands boolean;
BEGIN
 SELECT user_id AS poster, preferred_helper_id AS asked INTO people FROM public."Gig" WHERE id = p_id AND direct_invite_status = 'holding';
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 IF people.asked IS NOT NULL THEN
  PERFORM public.lock_hiring_people(people.poster, people.asked);
  PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster, people.asked));
 END IF;
 SELECT * INTO r FROM public."Gig" WHERE id = p_id AND direct_invite_status = 'holding' FOR UPDATE;
 IF NOT FOUND OR EXISTS (SELECT FROM public."GigPaymentAcceptance" WHERE gig_id = p_id AND state IN ('initializing', 'pending', 'canceling')) THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
 at_time := clock_timestamp();
 -- (Nor is there anything to pay for once its time has come, as after an outage.)
 stands := people.asked IS NOT NULL AND r.scheduled_start > at_time AND public.gig_request_allowed(r.direct_invite_source_id, people.poster, people.asked) IS TRUE AND public.gig_visit_home_stands(people.poster, r.origin_home_id);
 UPDATE public."GigBid" SET status = 'withdrawn', withdrawn_at = at_time, updated_at = at_time WHERE gig_id = p_id AND status = 'pending';
 UPDATE public."Gig" SET direct_invite_status = CASE WHEN stands THEN 'unpaid' ELSE 'ended' END,
  direct_invite_expires_at = CASE WHEN stands THEN least(at_time + interval '24 hours', r.scheduled_start) ELSE at_time END,
  direct_invite_version = direct_invite_version + 1, updated_at = at_time,
  direct_invite_details = coalesce(direct_invite_details, '{}'::jsonb) || jsonb_build_object('unpaid', p_why) WHERE id = p_id RETURNING * INTO r;
 RETURN jsonb_build_object('request', to_jsonb(r));
END $$;

-- As before, and a request whose money was just held (finalize_paid_gig_acceptance) is the booked visit of these two.
CREATE OR REPLACE FUNCTION public.keep_private_visit_private() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE stop public."GigStopRequest"%ROWTYPE;
BEGIN
 IF OLD.direct_invite_status IS NOT NULL AND NEW.direct_invite_status IS NULL THEN
  RAISE EXCEPTION 'A private request stays private' USING ERRCODE = '23514';
 END IF;
 IF OLD.status = 'draft' AND OLD.direct_invite_status = 'holding' AND NEW.status = 'assigned' AND NEW.accepted_by = OLD.preferred_helper_id THEN
  NEW.direct_invite_status := 'accepted'; NEW.direct_invite_expires_at := NULL; NEW.direct_invite_version := OLD.direct_invite_version + 1;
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

-- As before; a yes that was never paid for ends the same way, and waited for the `money`.
CREATE OR REPLACE FUNCTION public.end_gig_requests(p_limit integer DEFAULT 100)
RETURNS TABLE(request jsonb, waited_for text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 WITH due AS MATERIALIZED (
  SELECT g.id, g.direct_invite_status AS was FROM public."Gig" g
  WHERE g.direct_invite_status IN ('pending', 'countered', 'unpaid') AND g.direct_invite_version > 0
   AND (g.direct_invite_expires_at <= clock_timestamp() OR g.preferred_helper_id IS NULL)
  ORDER BY g.direct_invite_expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED
 )
 UPDATE public."Gig" g SET direct_invite_status = CASE WHEN g.preferred_helper_id IS NULL THEN 'ended' ELSE 'expired' END,
  direct_invite_version = g.direct_invite_version + 1, updated_at = clock_timestamp()
 FROM due WHERE g.id = due.id
 RETURNING to_jsonb(g), CASE due.was WHEN 'pending' THEN 'helper' WHEN 'unpaid' THEN 'money' ELSE 'poster' END
$$;

-- As before; while the bank is asked, the booking itself asks about a block.
CREATE OR REPLACE FUNCTION public.end_gig_requests_on_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
BEGIN
 UPDATE public."Gig" SET direct_invite_status = 'ended', direct_invite_expires_at = clock_timestamp(), direct_invite_version = direct_invite_version + 1, updated_at = clock_timestamp()
 WHERE direct_invite_status IN ('pending', 'countered', 'unpaid') AND direct_invite_version > 0
  AND ((user_id = NEW.blocker_user_id AND preferred_helper_id = NEW.blocked_user_id) OR (user_id = NEW.blocked_user_id AND preferred_helper_id = NEW.blocker_user_id));
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- The block stands all the same. A yes asks about it again.
 RAISE WARNING 'A block was not noted for private requests: %', SQLERRM;
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.gig_request_card_error(uuid,uuid,timestamptz), public.gig_request_holds_now(uuid,timestamptz), public.gig_request_permission(uuid,uuid,numeric,integer,timestamptz), public.gig_request_permitted(jsonb,uuid,uuid,numeric,integer), public.refuse_gig_request_hold(uuid,integer,text,boolean), public.gig_request_not_held(uuid,text), public.gig_visit_home_stands(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_request_card_error(uuid,uuid,timestamptz), public.gig_request_holds_now(uuid,timestamptz), public.gig_request_permission(uuid,uuid,numeric,integer,timestamptz), public.gig_request_permitted(jsonb,uuid,uuid,numeric,integer), public.refuse_gig_request_hold(uuid,integer,text,boolean), public.gig_request_not_held(uuid,text), public.gig_visit_home_stands(uuid,uuid) TO service_role;
-- What both read when a task is stopped (materialize_gig_stop_notices), for every task: a hold is said to be released only when one stood at that moment. A payment
-- alone doesn't mean that: its hold may be still to come, refused, or ended. The stop's own copy of the payment doesn't say, so it is noted when a stop begins.
-- True: authorized, and its end not passed. False: known that none stood. Null: not known, as for a payment that its poster can still finish on the page (also after the
-- card was declined), a hold whose answer never came, or a stop from before this. Only these words read it, no money does.
ALTER TABLE public."GigStopRequest" ADD COLUMN money_held boolean;
CREATE FUNCTION public.note_gig_stop_money() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 SELECT CASE
   WHEN p.payment_status = 'authorized' THEN p.authorization_expires_at > clock_timestamp()
   WHEN p.payment_status = 'authorize_pending' OR (p.payment_status = 'authorization_failed' AND p.stripe_payment_intent_id IS NOT NULL) OR EXISTS(SELECT FROM public."GigLegacyAuthorization" a WHERE a.payment_id = p.id AND NOT a.superseded
    AND a.requested_at IS NOT NULL AND a.intent_id IS NULL AND a.provider_status IS NULL) THEN NULL
   WHEN public.gig_money_not_held(p.id) THEN false
  END INTO NEW.money_held FROM public."Payment" p WHERE p.id = NEW.payment_id;
 RETURN NEW;
END $$;
CREATE TRIGGER note_gig_stop_money BEFORE INSERT ON public."GigStopRequest" FOR EACH ROW WHEN (NEW.payment_id IS NOT NULL) EXECUTE FUNCTION public.note_gig_stop_money();
REVOKE ALL ON FUNCTION public.note_gig_stop_money() FROM PUBLIC, anon, authenticated;
-- The ones that are only replaced above: who may call them stays as it was, and is said here once more.
REVOKE ALL ON FUNCTION public.gig_request_hours(uuid,uuid,timestamptz,integer), public.send_gig_request(uuid,uuid,uuid,jsonb), public.answer_gig_request(uuid,uuid,integer,text,jsonb), public.keep_private_visit_private(), public.end_gig_requests(integer), public.end_gig_requests_on_block() FROM PUBLIC, anon, authenticated;

-- Only these words are added to the function as it stands. A fee or money back comes only with a cancellation, which has its own words, so "nothing was charged" holds
-- for all three. (`charge_id` in the stop's copy: a hold stood once and had ended, so "nothing was held" would be untrue.)
DO $migration$
DECLARE
 definition text := pg_get_functiondef('public.materialize_gig_stop_notices(uuid)'::regprocedure);
 never constant text := $line$CASE WHEN r.money_held IS FALSE AND r.payment_snapshot->>'charge_id' IS NULL THEN ' Nothing was held or charged.' ELSE ' Nothing was charged.' END$line$;
 change text[];
BEGIN
 FOREACH change SLICE 1 IN ARRAY ARRAY[
  -- Ended by agreement, or by support: both sides.
  ARRAY[$line$||CASE WHEN r.payment_id IS NULL THEN '' WHEN recipient=(r.terms->>'workerId')::uuid THEN ' The money$line$,
   $line$||CASE WHEN r.payment_id IS NULL THEN '' WHEN r.money_held IS NOT TRUE THEN CASE WHEN r.money_held IS NULL THEN ' Nothing was charged.' ELSE '' END||' Nobody pays a fee.' WHEN recipient=(r.terms->>'workerId')::uuid THEN ' The money$line$],
  -- A private visit whose helper has gone.
  ARRAY[$line$WHEN r.payment_id IS NULL THEN '' ELSE ' The hold is released, and nothing was charged.' END$line$,
   $line$WHEN r.payment_id IS NULL THEN '' WHEN r.money_held IS NOT TRUE THEN $line$ || never || $line$ ELSE ' The hold is released, and nothing was charged.' END$line$],
  -- Any other task whose helper has gone.
  ARRAY[$line$WHEN r.payment_id IS NULL THEN 'It’s open for offers again.' ELSE$line$,
   $line$WHEN r.payment_id IS NULL THEN 'It’s open for offers again.' WHEN r.money_held IS NOT TRUE THEN 'It’s open for offers again.'||$line$ || never || $line$ ELSE$line$]
 ] LOOP
  IF cardinality(string_to_array(definition, change[1])) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Review materialize_gig_stop_notices before changing what is said about a hold'; END IF;
  definition := replace(definition, change[1], change[2]);
 END LOOP;
 EXECUTE definition;
END
$migration$;
COMMIT;
