-- Backwards compatible: yes. Five nullable or defaulted columns, new server functions, a trigger that only a request with a schedule reaches, one that only a schedule's own deletion reaches, one that only the deletion of a booked visit of a schedule reaches, and one rule of guard_planned_gig_hours made milder. No schedule exists yet; everything of it stays behind `task_schedules`, off.
--
-- A standing schedule (GigSeries, 20261229400880): two people agreed once to a number of dated visits at one price, and the poster allowed one card for exactly that
-- sum each time. Five days before a visit this makes the ordinary task of it, with its own payment and NOTHING held: the same row as a later private visit
-- (answer_gig_request, 20261231130700). The hourly job holds it the day before, as for every task, and its charge, its stop and its refund are those of every task.
-- So each visit has one payment, and there is one place that asks the bank.
--
-- A visit that is made late, less than 24 hours ahead, because the rounds had stood still: it is made all the same, with nothing held, and the next run of that job
-- (authorizeUpcomingGigs, each hour at :05) asks the bank. Until it is held the helper can't start, and both read that. If it is refused with less than two hours to go,
-- the poster has as long as for every task to hold it with another card, and then that job calls it off and nothing is charged. A visit made between two runs, less than
-- an hour ahead, can so reach its start with nothing held. One whose start has passed isn't made at all.
--
-- The work and the place are those of the first visit, as both agreed to them, and they can't change afterwards. A task is edited only while it is `open`
-- (PATCH /gigs/:id, edit_quiet_gig), and a private visit never is: a draft until it is booked, and never open after that (keep_private_visit_private). Nothing edits a
-- finished or a canceled task.
--
-- generate_gig_series_visit (20261229400900, 20261231130270) has no caller and is left as it is: it makes no visit with a price, and takes no place or card along.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigSeries"
 -- What the poster allowed: this card and this sum for each visit, for this version of the terms (gig_request_permission).
 ADD COLUMN permission jsonb CHECK (jsonb_typeof(permission) = 'object'),
 -- What Pantopus keeps of each visit, as the helper read it before their yes (taskFee.priceTask), and the rate it came from: {"amount", "platform", "basis",
 -- "version", "rate"}. In cents; the rate is null while the repeat rate is off. Never more than this is kept of a visit.
 ADD COLUMN fee jsonb CHECK (fee IS NULL OR coalesce(jsonb_typeof(fee) = 'object' AND (fee->>'platform')::integer BETWEEN 0 AND (fee->>'amount')::integer, false)),
 -- Numbers that came due and couldn't be booked, and why: {"3": "busy"}. Their dates are in skipped_dates, so they take nobody's time.
 ADD COLUMN not_made jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(not_made) = 'object'),
 -- Who ended it. (When: updated_at, which nothing moves after that.)
 ADD COLUMN ended_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
 -- What the two are to read, each thing once: {"used_up:3": {"why": "busy"}}, by what happened and the number of the visit, and "told" when they have. Written by the
 -- step itself, so nothing is lost when a server stops right after it, and a notice that somebody deleted doesn't come back. For the server alone.
 ADD COLUMN notices jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(notices) = 'object'),
 -- What came of its cards: {"refused": [card ids that the bank refused for good], "counted_to": the last visit that couldn't be held before the poster agreed to a new card}.
 -- (Not in `permission`, which is compared as a whole.) For the server alone.
 ADD COLUMN cards jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(cards) = 'object');

-- Whether these two can have a visit at all: gig_request_allowed without the finished task, whose payment can be open for a while. Each of these stays until a person does
-- something: a block, a payout account that Stripe has turned down for good (one that is only under review isn't asked about here), a business's account, a minor's.
CREATE FUNCTION public.gig_people_stand(p_poster_id uuid, p_helper_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT p_poster_id <> p_helper_id
  AND public.pulse_users_blocked(p_poster_id, p_helper_id) IS FALSE
  AND public.helper_cannot_be_paid(p_helper_id) IS FALSE
  AND (SELECT count(*) FROM public."User" WHERE id IN (p_poster_id, p_helper_id) AND account_type = 'individual') = 2
  AND (SELECT bool_and(('adult' = ANY(public.hiring_lacks(person.id, '{"enforce": false, "days": 0}'::jsonb))) IS FALSE)
       FROM unnest(ARRAY[p_poster_id, p_helper_id]) AS person(id))
$$;

-- The visits in a row, up to now, whose money couldn't be held: called off for it (finish_legacy_gig_auto_cancel), or not made because there was no card for it. Money that
-- was held starts the count again, and so does a new card that the poster agreed to (`counted_to`, allow_gig_series_card; `p_all` leaves that out). A visit that somebody
-- called off for another reason counts neither way.
CREATE FUNCTION public.gig_series_unheld(p_series_id uuid, p_all boolean DEFAULT false)
RETURNS integer[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH visits AS MATERIALIZED (
  SELECT g.series_occurrence_index::integer AS n, CASE WHEN g.status = 'cancelled' AND g.cancellation_reason = 'payment_authorization_failed' THEN false
    WHEN p.authorization_expires_at IS NOT NULL OR p.captured_at IS NOT NULL THEN true END AS held
   FROM public."Gig" g JOIN public."Payment" p ON p.id = g.payment_id WHERE g.series_id = p_series_id
  UNION ALL SELECT one.key::integer, false FROM public."GigSeries" s CROSS JOIN LATERAL jsonb_each_text(s.not_made) one WHERE s.id = p_series_id AND one.value LIKE 'CARD\_%'
 )
 SELECT coalesce(array_agg(n ORDER BY n), '{}') FROM visits WHERE held IS FALSE AND n > greatest((SELECT max(n) FROM visits WHERE held),
   CASE WHEN NOT p_all THEN (SELECT (cards->>'counted_to')::integer FROM public."GigSeries" WHERE id = p_series_id) END, 0)
$$;

-- Makes the next visit, once. `p_fee`: what Pantopus keeps of this one, worked out by the server for exactly this price (taskFee); null for a free visit. It is what
-- was agreed or less, as for every task: a helper gets the rate they were shown or today's, whichever is lower.
-- Answers `outcome`:
--   booked    `visit_id`; `lapsed` when a price change was waiting for an answer: this visit has the old price, and the proposal is over
--   existing  another round made it
--   skipped   its date was skipped: the number is used up
--   waiting   not yet, and why: `busy`, `unsettled` or the card's own code. Nothing has changed but what the two are to read; the next round tries again, until 24 hours before the visit
--   used_up   the number is gone, and why: one of those, or `passed`. The next number is tried for itself
--   paused    what doesn't pass by itself: `clock`, `source` (the finished task is gone, or its money went back), `home` (the poster has left it), `scope`, or `eligibility`
--             (gig_people_stand)
--   refused   the fee isn't for this sum, or is more than the helper agreed to. Nothing has changed; the server that asked is wrong
--   not_due, stale
CREATE FUNCTION public.book_gig_series_visit(p_series_id uuid, p_index integer, p_terms_version integer, p_fee jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET timezone = 'UTC' SET lock_timeout = '5s' AS $$
DECLARE
 s public."GigSeries"%ROWTYPE; first_visit public."Gig"%ROWTYPE; source public."Gig"%ROWTYPE; people record;
 hours tstzrange; at_time timestamptz; why text; outcome text; visit uuid; paying uuid; amount integer; platform integer; next_date date;
BEGIN
 SELECT poster_id, helper_id, hold_payment_method_id AS card INTO people FROM public."GigSeries" WHERE id = p_series_id;
 IF NOT FOUND THEN RETURN '{"outcome": "stale"}'; END IF;
 -- The order that assignment, bookings and blocks keep: the people, then the pair, then the rows.
 PERFORM public.lock_hiring_people(people.poster_id, people.helper_id);
 PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster_id, people.helper_id));
 -- The card before the schedule: whoever takes a card away locks it first, and then every row that names it.
 PERFORM 1 FROM public."PaymentMethod" WHERE id = people.card FOR KEY SHARE;
 SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id AND poster_id = people.poster_id AND helper_id = people.helper_id FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"outcome": "stale"}'; END IF;
 SELECT id INTO visit FROM public."Gig" WHERE series_id = s.id AND series_occurrence_index = p_index;
 IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'visit_id', visit); END IF;
 IF s.state <> 'active' OR s.next_occurrence_index IS DISTINCT FROM p_index OR s.terms_version IS DISTINCT FROM p_terms_version THEN RETURN '{"outcome": "stale"}'; END IF;
 -- Two in a row that couldn't be held: it is about to end (end_unheld_gig_series).
 IF s.price > 0 AND cardinality(public.gig_series_unheld(s.id)) >= 2 THEN RETURN '{"outcome": "stale"}'; END IF;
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
   WHEN source.id IS NULL OR first_visit.id IS NULL OR NOT EXISTS (SELECT FROM public."Payment" p WHERE p.id = source.payment_id
     AND p.payment_status NOT IN ('refunded_full', 'refunded', 'canceled', 'failed') AND p.dispute_status IS DISTINCT FROM 'lost' AND p.refund_reason IS DISTINCT FROM 'fraudulent') THEN 'source'
   WHEN public.gig_people_stand(s.poster_id, s.helper_id) IS NOT TRUE THEN 'eligibility'
   -- Months may have passed: whoever lives there now gets no visit of somebody who left. (A home that is gone leaves `home` without one.)
   WHEN NOT public.gig_visit_home_stands(s.poster_id, first_visit.origin_home_id) OR (first_visit.origin_mode = 'home' AND first_visit.origin_home_id IS NULL) THEN 'home'
   -- A license or an insurance is asked about before somebody says yes (services/gigEligibility.js), and nobody says yes here.
   WHEN first_visit.requires_license OR first_visit.requires_insurance OR first_visit.license_type IS NOT NULL THEN 'scope'
   -- A refund on its way, a dispute that isn't decided or a reported problem: it can be over by the next round.
   WHEN public.gig_request_allowed(source.id, s.poster_id, s.helper_id) IS NOT TRUE THEN 'unsettled' END;
  IF why IN ('clock', 'source', 'eligibility', 'home', 'scope') THEN
   UPDATE public."GigSeries" SET state = 'paused', pause_reason = why, paused_by = NULL, updated_at = at_time,
    notices = jsonb_build_object('paused:' || p_index, jsonb_build_object('why', why)) || notices WHERE id = s.id;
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
   -- The bank has refused it for good on an earlier visit, so it isn't asked again.
   IF why IS NULL AND coalesce(s.cards->'refused' ? s.hold_payment_method_id::text, false) THEN why := 'CARD_REFUSED'; END IF;
   amount := round(s.price * 100)::integer;
   platform := (p_fee->>'platform')::integer;
   -- The offer below keeps the agreed rate and the payment takes this fee, so they may differ in one way only: less for Pantopus. A lower one names its own basis.
   IF why IS NULL AND (coalesce((p_fee->>'amount')::integer <> amount OR (s.fee->>'amount')::integer <> amount OR platform NOT BETWEEN 0 AND (s.fee->>'platform')::integer, true)
     OR (p_fee->>'basis' IS NULL) <> (p_fee->>'version' IS NULL)
     OR (platform = (s.fee->>'platform')::integer AND s.fee->>'version' IS NOT NULL AND (p_fee->>'basis', p_fee->>'version') IS DISTINCT FROM (s.fee->>'basis', s.fee->>'version'))) THEN
    RETURN '{"outcome": "refused", "why": "fee"}';
   END IF;
  END IF;
  IF why IS NOT NULL THEN
   IF why <> 'passed' AND lower(hours) > at_time + interval '24 hours' THEN
    UPDATE public."GigSeries" SET notices = notices || jsonb_build_object('not_booked:' || p_index, jsonb_build_object('why', why)) WHERE id = s.id AND NOT notices ? ('not_booked:' || p_index);
    RETURN jsonb_build_object('outcome', 'waiting', 'why', why);
   END IF;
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
    VALUES (visit, s.helper_id, s.price, s.price, 'accepted', lower(hours), upper(hours), CASE WHEN s.price > 0 THEN nullif(s.fee->'rate', 'null'::jsonb) END, at_time, at_time);
   outcome := 'booked';
  END IF;
 END IF;

 next_date := public.gig_series_date(s, p_index + 1);
 IF next_date > s.end_date THEN next_date := NULL; END IF;
 UPDATE public."GigSeries" SET next_occurrence_date = next_date, next_occurrence_index = CASE WHEN next_date IS NOT NULL THEN p_index + 1 END,
  skipped_dates = CASE WHEN outcome = 'used_up' THEN array_append(skipped_dates, s.next_occurrence_date) ELSE skipped_dates END,
  not_made = CASE WHEN outcome = 'used_up' THEN not_made || jsonb_build_object(p_index::text, why) ELSE not_made END,
  notices = CASE WHEN outcome = 'used_up' THEN jsonb_build_object('used_up:' || p_index, jsonb_build_object('why', why))
   WHEN outcome = 'booked' AND s.pending_change IS NOT NULL THEN jsonb_build_object('old_price:' || p_index, '{}'::jsonb) ELSE '{}' END || notices,
  pending_change = CASE WHEN outcome = 'booked' THEN NULL ELSE pending_change END, updated_at = at_time WHERE id = s.id;
 RETURN jsonb_strip_nulls(jsonb_build_object('outcome', outcome, 'why', why, 'visit_id', visit, 'lapsed', CASE WHEN outcome = 'booked' AND s.pending_change IS NOT NULL THEN true END));
END $$;

-- The poster allows another card for the visits that aren't made yet: the same sum each time, their own new yes. Nothing is asked of the bank here. The terms stay what
-- both agreed to, so their version doesn't move. A visit that is a task already has its own payment, and its card is changed there.
CREATE FUNCTION public.allow_gig_series_card(p_series_id uuid, p_poster_id uuid, p_card_id uuid, p_terms_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."GigSeries"%ROWTYPE; wrong text; hours tstzrange; missed integer[]; counted integer;
BEGIN
 -- (The card first, as in book_gig_series_visit.)
 PERFORM 1 FROM public."PaymentMethod" WHERE id = p_card_id FOR KEY SHARE;
 SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id AND poster_id = p_poster_id AND state <> 'proposed' FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error": "NOT_FOUND"}'; END IF;
 IF s.state = 'ended' OR s.next_occurrence_index IS NULL OR cardinality(public.gig_series_unheld(s.id)) >= 2 THEN RETURN '{"error": "OVER"}'; END IF;
 IF s.terms_version IS DISTINCT FROM p_terms_version THEN RETURN '{"error": "CHANGED"}'; END IF;
 IF s.price = 0 THEN RETURN '{"error": "FREE"}'; END IF;
 -- As for a request: still good until the next visit is paid. Later ones read it again.
 hours := public.gig_series_hours(s, s.next_occurrence_date);
 wrong := public.gig_request_card_error(s.poster_id, p_card_id, greatest(coalesce(upper(hours), clock_timestamp()), clock_timestamp()));
 IF wrong IS NULL AND coalesce(s.cards->'refused' ? p_card_id::text, false) THEN wrong := 'CARD_REFUSED'; END IF;
 IF wrong IS NOT NULL THEN RETURN jsonb_build_object('error', wrong); END IF;
 -- The same press once more, after an answer that got lost.
 IF s.hold_payment_method_id = p_card_id AND public.gig_request_permitted(s.permission, s.poster_id, p_card_id, s.price, s.terms_version) THEN RETURN '{"first": false}'; END IF;
 -- A new card starts the count of visits that couldn't be held anew. One that failed in this row of visits already isn't new.
 missed := public.gig_series_unheld(s.id, true);
 counted := CASE WHEN EXISTS (SELECT FROM public."Gig" g JOIN public."Payment" p ON p.id = g.payment_id JOIN public."PaymentMethod" c ON c.id = p_card_id AND c.stripe_payment_method_id = p.stripe_payment_method_id
   WHERE g.series_id = s.id AND g.series_occurrence_index = ANY(missed)) THEN (s.cards->>'counted_to')::integer ELSE missed[cardinality(missed)] END;
 UPDATE public."GigSeries" SET hold_payment_method_id = p_card_id, updated_at = clock_timestamp(),
  permission = public.gig_request_permission(s.poster_id, p_card_id, s.price, s.terms_version, clock_timestamp()),
  cards = cards || CASE WHEN counted IS NOT NULL THEN jsonb_build_object('counted_to', counted) ELSE '{}' END WHERE id = s.id;
 RETURN '{"first": true}';
END $$;
-- The bank said of this card that it will never pay again (lost, stolen, expired, closed): it isn't asked about a later visit, and can't be allowed again for these.
CREATE FUNCTION public.refuse_gig_series_card(p_series_id uuid, p_card_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 UPDATE public."GigSeries" SET updated_at = clock_timestamp(), cards = cards || jsonb_build_object('refused', coalesce(cards->'refused', '[]') || to_jsonb(p_card_id::text))
  WHERE id = p_series_id AND NOT coalesce(cards->'refused' ? p_card_id::text, false)
$$;

-- The one way a schedule ends before its last date, whoever or whatever ends it. Only under its row's lock. What the two are to read of it: `p_key` and `p_note`.
CREATE FUNCTION public.close_gig_series(p_series_id uuid, p_actor_id uuid, p_key text, p_note jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
 UPDATE public."GigSeries" SET state = 'ended', ended_by = p_actor_id, pending_change = NULL, updated_at = clock_timestamp(), notices = jsonb_build_object(p_key, p_note) || notices WHERE id = p_series_id
$$;

-- Either of the two ends it, at any time and for good. No visit is made after this: the round takes the same lock. Dates that aren't tasks yet are gone and cost nothing;
-- a visit that is one stays a task, and is called off by the ordinary stop or not at all. `p_visit_ids`: every visit that is booked and hasn't begun, as they saw them.
-- There can be two or more: a weekly visit is made while the one before it waits if that one was moved to later, or nobody began it. If the round made one meanwhile, or
-- one is gone, nothing ends and all of them are named: they haven't said yet what becomes of it. `p_kept`: those that stay booked, which the other one reads.
CREATE FUNCTION public.end_gig_series(p_series_id uuid, p_actor_id uuid, p_terms_version integer, p_visit_ids uuid[] DEFAULT '{}', p_kept uuid[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."GigSeries"%ROWTYPE; booked uuid[];
BEGIN
 SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id AND p_actor_id IN (poster_id, helper_id) AND state <> 'proposed' FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error": "NOT_FOUND"}'; END IF;
 IF s.state = 'ended' THEN RETURN '{"first": false}'; END IF;
 IF s.terms_version IS DISTINCT FROM p_terms_version THEN RETURN '{"error": "CHANGED"}'; END IF;
 SELECT coalesce(array_agg(id ORDER BY series_occurrence_index), '{}') INTO booked FROM public."Gig" WHERE series_id = s.id AND status = 'assigned' AND started_at IS NULL;
 IF NOT (booked <@ coalesce(p_visit_ids, '{}') AND coalesce(p_visit_ids, '{}') <@ booked) THEN RETURN jsonb_build_object('error', 'NEXT_CHANGED', 'visit_ids', to_jsonb(booked)); END IF;
 PERFORM public.close_gig_series(s.id, p_actor_id, 'ended:0', jsonb_build_object('kept', to_jsonb(coalesce(p_kept, '{}'))));
 RETURN '{"first": true}';
END $$;

-- Two visits in a row whose money couldn't be held: the schedule ends, so that the helper keeps no more days free for nothing. Counted and ended in this one step, under the
-- same lock as making a visit, allowing a card and ending it by hand, so rounds that overlap end it once. Nobody pays anything.
-- A visit that is a task already: with its money held or being asked for, or begun, it stays the ordinary task it is. With nothing asked of the bank yet it is called off
-- here, so nothing is held after the end. (The hold's own job takes the task's lock too: whichever comes first decides.)
CREATE FUNCTION public.end_unheld_gig_series(p_series_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."GigSeries"%ROWTYPE; people record; visit public."Gig"%ROWTYPE; p public."Payment"%ROWTYPE; missed integer[]; kept uuid[] := '{}'; off uuid[] := '{}';
BEGIN
 SELECT poster_id, helper_id INTO people FROM public."GigSeries" WHERE id = p_series_id;
 IF NOT FOUND THEN RETURN '{"ended": false}'; END IF;
 -- (The order of book_gig_series_visit.)
 PERFORM public.lock_hiring_people(people.poster_id, people.helper_id);
 PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster_id, people.helper_id));
 SELECT * INTO s FROM public."GigSeries" WHERE id = p_series_id AND poster_id = people.poster_id AND helper_id = people.helper_id AND state IN ('active', 'paused') AND price > 0 FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"ended": false}'; END IF;
 missed := public.gig_series_unheld(s.id);
 IF cardinality(missed) < 2 THEN RETURN '{"ended": false}'; END IF;
 FOR visit IN SELECT * FROM public."Gig" WHERE series_id = s.id AND status = 'assigned' AND started_at IS NULL ORDER BY series_occurrence_index FOR UPDATE LOOP
  SELECT * INTO p FROM public."Payment" WHERE id = visit.payment_id FOR UPDATE;
  IF p.payment_status = 'ready_to_authorize' AND p.stripe_payment_intent_id IS NULL AND NOT EXISTS (SELECT FROM public."GigLegacyAuthorization" WHERE payment_id = p.id) THEN
   UPDATE public."Payment" SET payment_status = 'canceled', updated_at = clock_timestamp() WHERE id = p.id;
   UPDATE public."Gig" SET status = 'cancelled', cancelled_at = clock_timestamp(), cancellation_reason = 'schedule_ended', cancellation_zone = 1, cancellation_fee = 0, payment_status = 'canceled',
    updated_at = clock_timestamp() WHERE id = visit.id;
   off := off || visit.id;
  ELSE kept := kept || visit.id; END IF;
 END LOOP;
 PERFORM public.close_gig_series(s.id, NULL, 'ended_unheld:0', jsonb_build_object('missed', to_jsonb(missed), 'kept', to_jsonb(kept), 'off', to_jsonb(off)));
 RETURN jsonb_build_object('ended', true, 'missed', to_jsonb(missed), 'off', to_jsonb(off));
END $$;
-- After the first one that was called off: its poster is to read that the next one ends the schedule, and that the card can be changed. (For one that wasn't made at all the
-- notice of that says it.) Answers how many.
CREATE FUNCTION public.note_gig_series_unheld(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 WITH one AS MATERIALIZED (
  SELECT s.id, u.missed[1] AS n FROM public."GigSeries" s CROSS JOIN LATERAL (SELECT public.gig_series_unheld(s.id) AS missed) u
  WHERE s.state = 'active' AND s.price > 0 AND s.next_occurrence_index IS NOT NULL AND cardinality(u.missed) = 1 AND NOT s.not_made ? u.missed[1]::text AND NOT s.notices ? ('not_held:' || u.missed[1])
  LIMIT p_limit FOR UPDATE OF s SKIP LOCKED
 ), noted AS (UPDATE public."GigSeries" s SET notices = s.notices || jsonb_build_object('not_held:' || one.n, '{}'::jsonb) FROM one WHERE s.id = one.id RETURNING s.id)
 SELECT count(*)::integer FROM noted
$$;
-- Which ones to look at.
CREATE FUNCTION public.gig_series_to_end(p_limit integer DEFAULT 100)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT s.id FROM public."GigSeries" s WHERE s.state IN ('active', 'paused') AND s.price > 0 AND cardinality(public.gig_series_unheld(s.id)) >= 2 ORDER BY s.updated_at LIMIT p_limit
$$;

-- Every agreed date of a schedule with its hours, by the clock where the visits are, also of one that is only being asked about. `starts_at` is null where a clock change
-- makes the hour come twice or never.
CREATE FUNCTION public.gig_series_dates(p_series jsonb)
RETURNS TABLE(n integer, day date, starts_at timestamptz, ends_at timestamptz) LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT v.n, v.day, lower(v.hours), upper(v.hours) FROM (
  SELECT k AS n, public.gig_series_date(s, k) AS day, public.gig_series_hours(s, public.gig_series_date(s, k)) AS hours, s.end_date
  FROM jsonb_populate_record(NULL::public."GigSeries", p_series) s CROSS JOIN LATERAL generate_series(1, least(s.max_occurrences, 26)) k
 ) v WHERE v.end_date IS NULL OR v.day <= v.end_date ORDER BY v.n
$$;

-- ── Asking and agreeing ──
-- A request that repeats is a private request (20261231130560, 20261231130700) for its first visit, and a schedule that stands as `proposed` beside it: nobody's time is
-- taken by it, no round reads it, and it has no page of its own. It starts in the same moment as the first visit is booked, or never.

-- The schedule with a first visit's start, its length and its price. `p_change`: {"start", "minutes", "price", "for"}; only the price when `for` is 'first', as then the
-- first visit alone is moved, and the others stay where they were.
CREATE FUNCTION public.gig_series_with(p_series jsonb, p_change jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT p_series || jsonb_build_object('price', (p_change->>'price')::numeric) || CASE WHEN p_change->>'for' = 'all' THEN jsonb_build_object(
   'first_date', wall::date, 'local_start', wall::time(0), 'duration_minutes', (p_change->>'minutes')::integer,
   'day_of_week', CASE WHEN p_series->>'cadence' <> 'monthly' THEN extract(dow FROM wall)::integer END,
   'day_of_month', CASE WHEN p_series->>'cadence' = 'monthly' THEN extract(day FROM wall)::integer END) ELSE '{}'::jsonb END
 FROM (SELECT (p_change->>'start')::timestamptz AT TIME ZONE (p_series->>'timezone') AS wall) w
$$;

-- How the later dates fit the helper's calendar, each `free`, `busy` or `unclear` (gig_request_hours). The first is the request's own. For the helper alone.
CREATE FUNCTION public.gig_series_times(p_series jsonb, p_gig_id uuid)
RETURNS TABLE(n integer, fits text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH taken AS MATERIALIZED (
  SELECT during FROM public.helper_commitments((p_series->>'helper_id')::uuid, p_gig_id, clock_timestamp())
  UNION ALL SELECT tstzrange(scheduled_start, scheduled_start + estimated_duration * interval '1 hour', '[)') FROM public."Gig"
   WHERE preferred_helper_id = (p_series->>'helper_id')::uuid AND direct_invite_status = 'holding' AND id IS DISTINCT FROM p_gig_id
 )
 SELECT d.n, CASE WHEN EXISTS (SELECT FROM taken t WHERE t.during && tstzrange(d.starts_at, d.ends_at, '[)')) THEN 'busy'
  WHEN EXISTS (SELECT FROM taken t WHERE t.during IS NULL) THEN 'unclear' ELSE 'free' END
 FROM public.gig_series_dates(p_series) d WHERE d.n > 1 ORDER BY d.n
$$;

-- Sends a request and what it repeats, both or neither. `p_plan`: the schedule as its poster was shown it (gig_series_with), worked out by the server.
CREATE FUNCTION public.send_gig_schedule_request(p_id uuid, p_source_id uuid, p_poster_id uuid, p_terms jsonb, p_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE done jsonb; s public."GigSeries"%ROWTYPE; plan public."GigSeries"%ROWTYPE; r public."Gig"%ROWTYPE;
BEGIN
 done := public.send_gig_request(p_id, p_source_id, p_poster_id, p_terms);
 IF done ? 'error' THEN RETURN done; END IF;
 plan := jsonb_populate_record(NULL::public."GigSeries", p_plan);
 IF NOT (done->>'first')::boolean THEN
  -- The same form once more, or another one under its name: what was sent first stands.
  SELECT * INTO s FROM public."GigSeries" WHERE id = (done->'request'->>'series_id')::uuid;
  IF (s.cadence, s.max_occurrences, s.end_date) IS DISTINCT FROM (plan.cadence, plan.max_occurrences, plan.end_date) THEN RETURN jsonb_build_object('error', 'ALREADY_ASKED', 'request', done->'request'); END IF;
  RETURN done;
 END IF;
 INSERT INTO public."GigSeries" (poster_id, helper_id, source_gig_id, service_title, scope, timezone, cadence, first_date, local_start, duration_minutes, day_of_week, day_of_month,
   max_occurrences, end_date, price, hold_payment_method_id, poster_approved_at)
  SELECT g.user_id, g.preferred_helper_id, g.direct_invite_source_id, g.title, jsonb_build_object('category', g.category, 'description', g.description), plan.timezone, plan.cadence, plan.first_date,
   plan.local_start, plan.duration_minutes, plan.day_of_week, plan.day_of_month, plan.max_occurrences, plan.end_date, g.price, g.hold_payment_method_id, g.created_at
  FROM public."Gig" g WHERE g.id = p_id RETURNING * INTO STRICT s;
 UPDATE public."Gig" SET series_id = s.id, series_occurrence_index = 1 WHERE id = p_id RETURNING * INTO r;
 RETURN jsonb_build_object('request', to_jsonb(r), 'first', true);
END $$;

-- An answer to a request that repeats: answer_gig_request with the two things that only such a one has. A yes names the plan it was read with (`p_plan_version`), so that
-- nobody says yes to one visit and gets twelve; and it needs every date free, as they stand now. `dates`: the numbers that aren't, for the helper's eyes only.
CREATE FUNCTION public.answer_gig_schedule_request(p_id uuid, p_actor_id uuid, p_version integer, p_answer text, p_details jsonb, p_plan_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE people record; r public."Gig"%ROWTYPE; s public."GigSeries"%ROWTYPE; plan jsonb; helper boolean; done jsonb; taken integer[]; card uuid := (p_details->>'card_id')::uuid;
BEGIN
 SELECT user_id AS poster, preferred_helper_id AS asked INTO people FROM public."Gig" WHERE id = p_id AND direct_invite_version > 0;
 IF people.poster IS NULL OR p_actor_id IS NULL OR (p_actor_id <> people.poster AND p_actor_id IS DISTINCT FROM people.asked) THEN RETURN '{"error": "NOT_FOUND"}'; END IF;
 helper := p_actor_id IS NOT DISTINCT FROM people.asked;
 PERFORM public.lock_hiring_people(people.poster, people.asked);
 IF people.asked IS NOT NULL THEN PERFORM pg_advisory_xact_lock(public.direct_message_block_lock_key(people.poster, people.asked)); END IF;
 -- (The card first, as in book_gig_series_visit. Then the request, then its schedule, as when the booking starts it.)
 PERFORM 1 FROM public."PaymentMethod" WHERE id = card AND user_id = people.poster FOR KEY SHARE;
 SELECT * INTO r FROM public."Gig" WHERE id = p_id FOR UPDATE;
 SELECT * INTO s FROM public."GigSeries" WHERE id = r.series_id FOR UPDATE;
 IF NOT FOUND THEN RETURN '{"error": "NOT_FOUND"}'; END IF;
 -- Only for whoever's turn it is: everybody else is answered below, and learns nothing of the helper's calendar.
 IF r.direct_invite_version = p_version AND r.direct_invite_expires_at > clock_timestamp() AND s.state = 'proposed'
  AND ((p_answer = 'yes' AND r.direct_invite_status = CASE WHEN helper THEN 'pending' ELSE 'countered' END) OR (p_answer = 'pay' AND NOT helper AND r.direct_invite_status = 'unpaid')) THEN
  plan := to_jsonb(s);
  IF r.direct_invite_counter IS NOT NULL AND NOT r.direct_invite_counter ? 'taken_back' THEN
   plan := public.gig_series_with(plan, r.direct_invite_counter) || jsonb_build_object('terms_version', s.terms_version + 1);
  END IF;
  IF p_answer = 'yes' AND p_plan_version IS DISTINCT FROM (plan->>'terms_version')::integer THEN RETURN jsonb_build_object('error', 'PLAN_CHANGED', 'request', to_jsonb(r)); END IF;
  SELECT array_agg(t.n ORDER BY t.n) INTO taken FROM public.gig_series_times(plan, r.id) t WHERE t.fits = 'busy';
  IF taken IS NOT NULL THEN RETURN jsonb_build_object('error', 'BUSY', 'request', to_jsonb(r), 'dates', to_jsonb(taken)); END IF;
 END IF;
 done := public.answer_gig_request(p_id, p_actor_id, p_version, p_answer, p_details);
 IF done ? 'error' OR NOT (done->>'first')::boolean THEN RETURN done; END IF;
 IF p_answer = 'suggest' THEN
  UPDATE public."Gig" SET direct_invite_counter = direct_invite_counter || jsonb_build_object('for', CASE WHEN p_details->>'for' = 'all' THEN 'all' ELSE 'first' END) WHERE id = p_id RETURNING * INTO r;
  RETURN done || jsonb_build_object('request', to_jsonb(r));
 ELSIF card IS NOT NULL AND NOT helper AND p_answer IN ('yes', 'pay') THEN
  -- The card they chose now is the one for every visit.
  UPDATE public."GigSeries" SET hold_payment_method_id = card, updated_at = clock_timestamp() WHERE id = s.id AND state = 'proposed' AND hold_payment_method_id IS DISTINCT FROM card;
 END IF;
 RETURN done;
END $$;

-- The first visit is booked: the schedule starts, in the same moment and on exactly what the two agreed to. Whichever way it was booked: with its money held
-- (finalize_paid_gig_acceptance), for a later day with nothing held, or for nothing (answer_gig_request). The card and the sum are those the poster allowed in the request, and what Pantopus
-- keeps is what this first payment says, so nothing of it is worked out a second time. If one of the dates is taken by now (guard_planned_gig_hours), the visit isn't booked either.
CREATE FUNCTION public.start_gig_series() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public."GigSeries"%ROWTYPE; p public."Payment"%ROWTYPE; at_time timestamptz := clock_timestamp(); changed boolean;
BEGIN
 SELECT * INTO s FROM public."GigSeries" WHERE id = NEW.series_id AND poster_id = NEW.user_id AND helper_id = NEW.accepted_by AND state = 'proposed' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 changed := NEW.direct_invite_counter IS NOT NULL AND NOT NEW.direct_invite_counter ? 'taken_back';
 IF changed THEN
  s := jsonb_populate_record(s, public.gig_series_with(to_jsonb(s), NEW.direct_invite_counter));
  s.terms_version := s.terms_version + 1;
 END IF;
 IF s.price IS DISTINCT FROM NEW.price THEN RAISE EXCEPTION 'The schedule and its first visit differ' USING ERRCODE = '23514'; END IF;
 IF NEW.price > 0 THEN SELECT * INTO STRICT p FROM public."Payment" WHERE id = NEW.payment_id; END IF;
 UPDATE public."GigSeries" SET state = 'active', terms_version = s.terms_version, price = s.price, first_date = s.first_date, local_start = s.local_start, duration_minutes = s.duration_minutes,
  day_of_week = s.day_of_week, day_of_month = s.day_of_month, next_occurrence_index = 2, next_occurrence_date = public.gig_series_date(s, 2),
  poster_approved_at = CASE WHEN changed THEN at_time ELSE coalesce(s.poster_approved_at, at_time) END, helper_approved_at = at_time, updated_at = at_time,
  hold_payment_method_id = CASE WHEN NEW.price > 0 THEN NEW.hold_payment_method_id END,
  permission = CASE WHEN NEW.price > 0 THEN jsonb_set(NEW.direct_invite_details->'permission', '{version}', to_jsonb(s.terms_version)) END,
  fee = CASE WHEN NEW.price > 0 THEN jsonb_build_object('amount', p.amount_total, 'platform', p.amount_platform_fee, 'basis', p.fee_basis, 'version', p.metadata->'task_fee_version', 'rate', NEW.direct_invite_details->'fee') END
  WHERE id = s.id;
 RETURN NULL;
END $$;
CREATE TRIGGER start_gig_series AFTER UPDATE ON public."Gig" FOR EACH ROW
 WHEN (NEW.series_id IS NOT NULL AND NEW.series_occurrence_index = 1 AND NEW.direct_invite_status = 'accepted' AND OLD.direct_invite_status IS DISTINCT FROM 'accepted') EXECUTE FUNCTION public.start_gig_series();

-- As it was (20261231130270), but for one thing: what has no clear time in the helper's calendar doesn't stand in the way, as when a single request is answered
-- (gig_request_hours) and when a visit is made. A private block that repeats has none, so nobody with one could ever have agreed to a schedule. The helper reads `unclear` before their yes.
CREATE OR REPLACE FUNCTION public.guard_planned_gig_hours() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.state <> 'active' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.state = 'active'
     AND (OLD.id, OLD.helper_id, OLD.timezone, OLD.first_date, OLD.local_start, OLD.duration_minutes,
          OLD.cadence, OLD.max_occurrences, OLD.end_date)
         IS NOT DISTINCT FROM
         (NEW.id, NEW.helper_id, NEW.timezone, NEW.first_date, NEW.local_start, NEW.duration_minutes,
          NEW.cadence, NEW.max_occurrences, NEW.end_date)
     AND NEW.skipped_dates @> OLD.skipped_dates THEN
    -- Keeping or releasing time cannot consume a new interval.
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.timezone)
     OR array_position(NEW.skipped_dates, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Review the dates for this schedule' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-host:' || NEW.helper_id::text, 0));

  IF EXISTS (
    WITH proposed AS MATERIALIZED (
      SELECT * FROM public.planned_gig_hours(NEW)
    ), busy AS (
      SELECT c.during FROM public.helper_commitments(NEW.helper_id, NULL, clock_timestamp()) c
        WHERE c.kind <> 'planned'
      UNION ALL
      SELECT p.during FROM public."GigSeries" s
        CROSS JOIN LATERAL public.planned_gig_hours(s) p
        WHERE s.helper_id = NEW.helper_id AND s.state = 'active' AND s.id <> NEW.id
    )
    SELECT FROM proposed p
      WHERE p.during IS NULL OR EXISTS (
        SELECT FROM proposed q WHERE q.visit_number < p.visit_number AND q.during && p.during
      ) OR EXISTS (
        SELECT FROM busy b WHERE b.during && p.during
      )
  ) THEN
    RAISE EXCEPTION 'A scheduled visit is unavailable' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;

-- ── The last visits ──
-- Notes on each schedule with two visits left to come that both are to read it. Not of one that had only two from the start: they have just agreed to those. Answers how many.
CREATE FUNCTION public.note_gig_series_two_left(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 WITH near AS MATERIALIZED (
  SELECT s.id FROM public."GigSeries" s CROSS JOIN LATERAL (SELECT count(*) AS dates FROM public.gig_series_dates(to_jsonb(s))) t
  WHERE s.state = 'active' AND NOT s.notices ? 'two_left:0' AND (s.next_occurrence_index IS NULL OR s.next_occurrence_index >= t.dates - 1) AND t.dates > 2
   AND 2 = (SELECT count(*) FROM public.planned_gig_hours(s)) + (SELECT count(*) FROM public."Gig" g WHERE g.series_id = s.id AND g.status = 'assigned' AND g.started_at IS NULL)
  LIMIT p_limit FOR UPDATE OF s SKIP LOCKED
 ), noted AS (UPDATE public."GigSeries" s SET notices = s.notices || '{"two_left:0": {}}' FROM near WHERE s.id = near.id RETURNING s.id)
 SELECT count(*)::integer FROM noted
$$;

-- Ends what is over by itself: every date has passed and no visit of it is still to come or going on. Nobody ended it, so `ended_by` stays empty.
CREATE FUNCTION public.finish_gig_series(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 WITH over AS MATERIALIZED (
  SELECT s.id FROM public."GigSeries" s
  WHERE s.state IN ('active', 'paused') AND (s.state = 'paused' OR s.next_occurrence_index IS NULL)
   AND (SELECT max(d.ends_at) FROM public.gig_series_dates(to_jsonb(s)) d) <= clock_timestamp()
   AND NOT EXISTS (SELECT FROM public."Gig" g WHERE g.series_id = s.id AND (g.status = 'in_progress' OR (g.status = 'assigned' AND g.scheduled_start + g.estimated_duration * interval '1 hour' > clock_timestamp())))
  LIMIT p_limit FOR UPDATE OF s SKIP LOCKED
 ), done AS (
  UPDATE public."GigSeries" s SET state = 'ended', pending_change = NULL, updated_at = clock_timestamp(), notices = '{"finished:0": {}}' || s.notices FROM over WHERE s.id = over.id RETURNING s.id
 )
 SELECT count(*)::integer FROM done
$$;

-- A schedule goes with the account of either person, and its visits stay with the other one, without the link. That link is taken off before the row goes: the account's own
-- links on the same visit (accepted_by, preferred_helper_id) are cleared in the same step, and that would look for the schedule again and refuse the whole deletion.
-- Not while a visit is booked or under way: nobody may be left with a visit that has no helper. DELETE /account asks for that first; this is for a visit booked just after.
CREATE FUNCTION public.unlink_gig_series_visits() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF EXISTS (SELECT FROM public."Gig" WHERE series_id = OLD.id AND status IN ('assigned', 'in_progress')) THEN
  RAISE EXCEPTION 'A visit of this schedule is still booked' USING ERRCODE = '23503';
 END IF;
 UPDATE public."Gig" SET series_id = NULL WHERE series_id = OLD.id;
 RETURN OLD;
END $$;
CREATE TRIGGER unlink_gig_series_visits BEFORE DELETE ON public."GigSeries" FOR EACH ROW EXECUTE FUNCTION public.unlink_gig_series_visits();

-- The same for the visit itself: with the poster's account their tasks go before the schedule does, so the one above would find no visit any more, and the helper's booked visit
-- would be gone without a word. For every other task not even the function is called.
CREATE FUNCTION public.keep_booked_gig_series_visit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 RAISE EXCEPTION 'A visit of this schedule is still booked' USING ERRCODE = '23503';
END $$;
CREATE TRIGGER keep_booked_gig_series_visit BEFORE DELETE ON public."Gig" FOR EACH ROW
 WHEN (OLD.series_id IS NOT NULL AND OLD.status IN ('assigned', 'in_progress')) EXECUTE FUNCTION public.keep_booked_gig_series_visit();

-- Schedules with something that the two haven't read yet, and the note that they have.
CREATE FUNCTION public.gig_series_untold(p_limit integer DEFAULT 100)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT s.id FROM public."GigSeries" s WHERE EXISTS (SELECT FROM jsonb_each(s.notices) one WHERE NOT one.value ? 'told') ORDER BY s.updated_at DESC LIMIT p_limit
$$;
CREATE FUNCTION public.gig_series_told(p_series_id uuid, p_keys text[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
 UPDATE public."GigSeries" s SET notices = s.notices || coalesce((SELECT jsonb_object_agg(k, s.notices->k || '{"told": true}') FROM unnest(p_keys) k WHERE s.notices ? k), '{}') WHERE s.id = p_series_id
$$;

REVOKE ALL ON FUNCTION public.book_gig_series_visit(uuid, integer, integer, jsonb), public.allow_gig_series_card(uuid, uuid, uuid, integer), public.end_gig_series(uuid, uuid, integer, uuid[], uuid[]), public.gig_series_dates(jsonb),
 public.gig_series_unheld(uuid, boolean), public.refuse_gig_series_card(uuid, uuid), public.close_gig_series(uuid, uuid, text, jsonb), public.end_unheld_gig_series(uuid), public.gig_series_to_end(integer), public.note_gig_series_unheld(integer),
 public.gig_people_stand(uuid, uuid), public.gig_series_with(jsonb, jsonb), public.gig_series_times(jsonb, uuid), public.send_gig_schedule_request(uuid, uuid, uuid, jsonb, jsonb), public.answer_gig_schedule_request(uuid, uuid, integer, text, jsonb, integer), public.note_gig_series_two_left(integer), public.finish_gig_series(integer), public.gig_series_untold(integer), public.gig_series_told(uuid, text[]), public.start_gig_series(), public.unlink_gig_series_visits(), public.keep_booked_gig_series_visit(), public.guard_planned_gig_hours() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_gig_series_visit(uuid, integer, integer, jsonb), public.allow_gig_series_card(uuid, uuid, uuid, integer), public.end_gig_series(uuid, uuid, integer, uuid[], uuid[]), public.gig_series_dates(jsonb),
 public.gig_series_unheld(uuid, boolean), public.refuse_gig_series_card(uuid, uuid), public.close_gig_series(uuid, uuid, text, jsonb), public.end_unheld_gig_series(uuid), public.gig_series_to_end(integer), public.note_gig_series_unheld(integer),
 public.gig_people_stand(uuid, uuid), public.gig_series_with(jsonb, jsonb), public.gig_series_times(jsonb, uuid), public.send_gig_schedule_request(uuid, uuid, uuid, jsonb, jsonb), public.answer_gig_schedule_request(uuid, uuid, integer, text, jsonb, integer), public.note_gig_series_two_left(integer), public.finish_gig_series(integer), public.gig_series_untold(integer), public.gig_series_told(uuid, text[]) TO service_role;
COMMIT;
