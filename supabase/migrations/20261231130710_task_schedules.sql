-- Backwards compatible: yes. Three nullable or defaulted columns and one server function. No schedule exists and nothing calls the function yet; everything of it
-- stays behind `task_schedules`, off.
--
-- A standing schedule (GigSeries, 20261229400880): two people agreed once to a number of dated visits at one price, and the poster allowed one card for exactly that
-- sum each time. Five days before a visit this makes the ordinary task of it, with its own payment and NOTHING held: the same row as a later private visit
-- (answer_gig_request, 20261231130700). The hourly job holds it the day before, as for every task, and its charge, its stop and its refund are those of every task.
-- So each visit has one payment, and there is one place that asks the bank.
--
-- generate_gig_series_visit (20261229400900, 20261231130270) has no caller and is left as it is: it makes no visit with a price, and takes no place or card along.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigSeries"
 -- What the poster allowed: this card and this sum for each visit, for this version of the terms (gig_request_permission).
 ADD COLUMN permission jsonb CHECK (jsonb_typeof(permission) = 'object'),
 -- The rate that the helper was shown with the request (services/taskFee.js). Theirs to keep.
 ADD COLUMN fee jsonb CHECK (jsonb_typeof(fee) = 'object'),
 -- Numbers that came due and couldn't be booked, and why: {"3": "busy"}. Their dates are in skipped_dates, so they take nobody's time.
 ADD COLUMN not_made jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(not_made) = 'object');

-- Makes the next visit, once. `p_fee`: what Pantopus keeps of this one, worked out by the server for exactly this price (taskFee); null for a free visit.
-- Answers `outcome`:
--   booked    `visit_id`; `lapsed` when a price change was waiting for an answer: this visit has the old price, and the proposal is over
--   existing  another round made it
--   skipped   its date was skipped: the number is used up
--   waiting   not yet, and why: `busy` or the card's own code. Nothing has changed; the next round tries again, until 24 hours before the visit
--   used_up   the number is gone, and why: `busy`, the card's code, or `passed`
--   paused    no visit can be made before somebody does something: `clock`, `source`, `scope` or `eligibility`
--   not_due, stale
CREATE FUNCTION public.book_gig_series_visit(p_series_id uuid, p_index integer, p_terms_version integer, p_fee jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET timezone = 'UTC' SET lock_timeout = '5s' AS $$
DECLARE
 s public."GigSeries"%ROWTYPE; first_visit public."Gig"%ROWTYPE; source public."Gig"%ROWTYPE; people record;
 hours tstzrange; at_time timestamptz; why text; outcome text; visit uuid; paying uuid; amount integer; platform integer; next_date date;
BEGIN
 SELECT poster_id, helper_id INTO people FROM public."GigSeries" WHERE id = p_series_id;
 IF NOT FOUND THEN RETURN '{"outcome": "stale"}'; END IF;
 -- The order that assignment, bookings and blocks keep: the people, then the pair, then the rows.
 PERFORM public.lock_hiring_people(people.poster_id, people.helper_id);
 PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster_id, people.helper_id));
 SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id AND poster_id = people.poster_id AND helper_id = people.helper_id FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"outcome": "stale"}'; END IF;
 SELECT id INTO visit FROM public."Gig" WHERE series_id = s.id AND series_occurrence_index = p_index;
 IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'visit_id', visit); END IF;
 IF s.state <> 'active' OR s.next_occurrence_index IS DISTINCT FROM p_index OR s.terms_version IS DISTINCT FROM p_terms_version THEN RETURN '{"outcome": "stale"}'; END IF;
 at_time := clock_timestamp();
 IF s.next_occurrence_date > (at_time AT TIME ZONE s.timezone)::date + 5 THEN RETURN '{"outcome": "not_due"}'; END IF;

 IF s.next_occurrence_date = ANY(s.skipped_dates) THEN
  outcome := 'skipped';
 ELSE
  hours := public.gig_series_hours(s, s.next_occurrence_date);
  SELECT * INTO source FROM public."Gig" WHERE id = s.source_gig_id AND user_id = s.poster_id AND accepted_by = s.helper_id FOR SHARE;
  -- The first visit has the place and the work as both agreed to them.
  SELECT * INTO first_visit FROM public."Gig" WHERE series_id = s.id AND series_occurrence_index = 1 AND user_id = s.poster_id FOR SHARE;
  PERFORM 1 FROM public."Payment" WHERE id = source.payment_id FOR SHARE;
  PERFORM 1 FROM public."StripeAccount" WHERE user_id = s.helper_id FOR SHARE;
  why := CASE
   -- A clock change that makes the agreed hour come twice or never.
   WHEN hours IS NULL THEN 'clock'
   WHEN lower(hours) <= at_time THEN 'passed'
   WHEN source.id IS NULL OR first_visit.id IS NULL OR public.is_paid_task_completion(source.id, s.poster_id, s.helper_id) IS NOT TRUE THEN 'source'
   WHEN public.gig_request_allowed(source.id, s.poster_id, s.helper_id) IS NOT TRUE THEN 'eligibility'
   -- A license or an insurance is asked about before somebody says yes (services/gigEligibility.js), and nobody says yes here.
   WHEN first_visit.requires_license OR first_visit.requires_insurance OR first_visit.license_type IS NOT NULL THEN 'scope' END;
  IF why IN ('clock', 'source', 'eligibility', 'scope') THEN
   UPDATE public."GigSeries" SET state = 'paused', pause_reason = why, paused_by = NULL, updated_at = at_time WHERE id = s.id;
   RETURN jsonb_build_object('outcome', 'paused', 'why', why);
  END IF;
  -- Both agreed to this hour, so only what really overlaps it counts: a task without a clear time doesn't, as when a request is answered (gig_request_hours).
  IF why IS NULL AND (EXISTS (
    SELECT FROM public.helper_commitments(s.helper_id, NULL, at_time) c WHERE c.kind <> 'planned' AND c.during && hours
   ) OR EXISTS (
    -- Another visit of theirs whose money is being held at this moment.
    SELECT FROM public."Gig" WHERE preferred_helper_id = s.helper_id AND direct_invite_status = 'holding'
     AND tstzrange(scheduled_start, scheduled_start + estimated_duration * interval '1 hour', '[)') && hours
   ) OR EXISTS (
    -- Every planned visit of theirs but this one, which is about to become a task.
    SELECT FROM public."GigSeries" other CROSS JOIN LATERAL public.planned_gig_hours(other) p
    WHERE other.helper_id = s.helper_id AND other.state = 'active' AND (other.id, p.visit_number) <> (s.id, p_index) AND p.during && hours
   )) THEN why := 'busy'; END IF;
  IF why IS NULL AND s.price > 0 THEN
   -- The card is read again for each visit. Gone, another one now, or not good until the visit is paid: nothing is booked on it.
   why := public.gig_request_card_error(s.poster_id, s.hold_payment_method_id, upper(hours));
   IF why IS NULL AND (NOT public.gig_request_permitted(s.permission, s.poster_id, s.hold_payment_method_id, s.price, s.terms_version)
    OR NOT EXISTS (SELECT FROM public."PaymentMethod" c JOIN public."User" u ON u.id = c.user_id AND u.stripe_customer_id = c.stripe_customer_id WHERE c.id = s.hold_payment_method_id)) THEN why := 'CARD_CHANGED'; END IF;
   amount := round(s.price * 100)::integer;
   platform := (p_fee->>'platform')::integer;
   IF why IS NULL AND ((p_fee->>'amount')::integer IS DISTINCT FROM amount OR coalesce(platform NOT BETWEEN 0 AND amount, true)) THEN RETURN '{"outcome": "stale"}'; END IF;
  END IF;
  IF why IS NOT NULL THEN
   IF why <> 'passed' AND lower(hours) > at_time + interval '24 hours' THEN RETURN jsonb_build_object('outcome', 'waiting', 'why', why); END IF;
   outcome := 'used_up';
  ELSE
   INSERT INTO public."Gig" (
    user_id, created_by, preferred_helper_id, accepted_by, accepted_at, status, title, description, category, price, pay_type, engagement_mode, source_flow,
    schedule_type, scheduled_start, estimated_duration, starts_asap, is_urgent, allow_external_share, cancellation_policy,
    requirements, tags, items, required_tools, language_preference, scope_description, service_type, task_format, task_archetype, logistics_details, delivery_proof_required,
    pickup_address, pickup_location, dropoff_address, dropoff_location,
    origin_mode, origin_home_id, origin_user_place_id, origin_place_id, exact_address, exact_city, exact_state, exact_zip, exact_location, approx_location,
    location_precision, reveal_policy, visibility_scope, radius_miles,
    geocode_provider, geocode_mode, geocode_accuracy, geocode_place_id, geocode_source_flow, geocode_created_at,
    created_at, updated_at, direct_invite_status, direct_invite_details, hold_payment_method_id, series_id, series_occurrence_index
   ) VALUES (
    s.poster_id, s.poster_id, s.helper_id, s.helper_id, at_time, 'assigned', first_visit.title, first_visit.description, first_visit.category, s.price, 'fixed', 'curated_offers', 'classic',
    'scheduled', lower(hours), s.duration_minutes / 60.0, false, false, false, first_visit.cancellation_policy,
    first_visit.requirements, first_visit.tags, first_visit.items, first_visit.required_tools, first_visit.language_preference, first_visit.scope_description, first_visit.service_type,
    first_visit.task_format, first_visit.task_archetype, CASE WHEN jsonb_typeof(first_visit.logistics_details) = 'object' THEN first_visit.logistics_details - 'accessInstructions' END, first_visit.delivery_proof_required,
    first_visit.pickup_address, first_visit.pickup_location, first_visit.dropoff_address, first_visit.dropoff_location,
    first_visit.origin_mode, first_visit.origin_home_id, first_visit.origin_user_place_id, first_visit.origin_place_id, first_visit.exact_address, first_visit.exact_city, first_visit.exact_state, first_visit.exact_zip,
    first_visit.exact_location, first_visit.approx_location, first_visit.location_precision, first_visit.reveal_policy, first_visit.visibility_scope, first_visit.radius_miles,
    first_visit.geocode_provider, first_visit.geocode_mode, first_visit.geocode_accuracy, first_visit.geocode_place_id, first_visit.geocode_source_flow, first_visit.geocode_created_at,
    at_time, at_time, 'accepted', CASE WHEN s.price > 0 THEN jsonb_build_object('later', true, 'permission', s.permission) END,
    CASE WHEN s.price > 0 THEN s.hold_payment_method_id END, s.id, p_index
   ) RETURNING id INTO visit;
   IF s.price > 0 THEN
    INSERT INTO public."Payment" (gig_id, payer_id, payee_id, amount_total, amount_subtotal, amount_to_payee, amount_platform_fee, currency, payment_type, payment_status,
      stripe_customer_id, stripe_payment_method_id, home_id, fee_basis, metadata)
     SELECT visit, s.poster_id, s.helper_id, amount, amount, amount - platform, platform, 'usd', 'gig_payment', 'ready_to_authorize',
      c.stripe_customer_id, c.stripe_payment_method_id, first_visit.origin_home_id, p_fee->>'basis',
      jsonb_strip_nulls(jsonb_build_object('private_visit', true, 'gig_series_id', s.id, 'task_fee_version', p_fee->'version'))
     FROM public."PaymentMethod" c WHERE c.id = s.hold_payment_method_id AND c.user_id = s.poster_id RETURNING id INTO STRICT paying;
    UPDATE public."Gig" SET payment_id = paying, payment_status = 'ready_to_authorize' WHERE id = visit;
   END IF;
   INSERT INTO public."GigBid" (gig_id, user_id, bid_amount, posted_price, status, starts_at, ends_at, fee_terms, created_at, updated_at)
    VALUES (visit, s.helper_id, s.price, s.price, 'accepted', lower(hours), upper(hours), CASE WHEN s.price > 0 THEN s.fee END, at_time, at_time);
   outcome := 'booked';
  END IF;
 END IF;

 next_date := public.gig_series_date(s, p_index + 1);
 IF next_date > s.end_date THEN next_date := NULL; END IF;
 UPDATE public."GigSeries" SET next_occurrence_date = next_date, next_occurrence_index = CASE WHEN next_date IS NOT NULL THEN p_index + 1 END,
  skipped_dates = CASE WHEN outcome = 'used_up' THEN array_append(skipped_dates, s.next_occurrence_date) ELSE skipped_dates END,
  not_made = CASE WHEN outcome = 'used_up' THEN not_made || jsonb_build_object(p_index::text, why) ELSE not_made END,
  pending_change = CASE WHEN outcome = 'booked' THEN NULL ELSE pending_change END, updated_at = at_time WHERE id = s.id;
 RETURN jsonb_strip_nulls(jsonb_build_object('outcome', outcome, 'why', why, 'visit_id', visit, 'lapsed', CASE WHEN outcome = 'booked' AND s.pending_change IS NOT NULL THEN true END));
END $$;

REVOKE ALL ON FUNCTION public.book_gig_series_visit(uuid, integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_gig_series_visit(uuid, integer, integer, jsonb) TO service_role;
COMMIT;
