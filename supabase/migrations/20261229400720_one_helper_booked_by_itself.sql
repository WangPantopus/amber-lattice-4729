-- One helper booked by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 5 to 8): what is asked before the bank, what is asked after it, and the booking in the same step.
--
-- Backwards compatible: yes. No automatic hire while deal_auto_hire is off. Existing scheduling
-- clients already handle 23P01 when the chosen time has gone. No existing appointment is moved.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- When its helper last said themself what the offer is, beside the key of what they had read. What they write after it is read by the poster first.
ALTER TABLE public."GigBid" ADD COLUMN read_at timestamptz;
COMMENT ON COLUMN public."GigBid".read_at IS 'When its helper last sent, changed or confirmed it themself (with read_key). Null: from before this was kept.';
-- Whether a helper left less than a day before the work began, where nothing excuses it. Written when the stop is asked for, since hours can change later.
ALTER TABLE public."GigStopRequest" ADD COLUMN late boolean;
COMMENT ON COLUMN public."GigStopRequest".late IS 'A helper who left a booked task less than a day before it began, with nothing that excuses it (21-hiring-hold-contract.md, section 9.2). Null: not asked, or from before.';
CREATE INDEX IF NOT EXISTS gig_stop_request_late_idx ON public."GigStopRequest" (actor_id, created_at) WHERE late;
CREATE INDEX IF NOT EXISTS agent_attempt_task_idx ON public."AgentAttempt" ((terms_snapshot->>'gig_id')) WHERE provider_kind = 'pantopus_native' AND spend_category = 'home_service';
CREATE INDEX IF NOT EXISTS agent_attempt_task_user_idx ON public."AgentAttempt" (user_id, reserved_at) WHERE provider_kind = 'pantopus_native' AND spend_category = 'home_service';

-- ─── Times, and how they are said ──────────────────────────────────────────

CREATE FUNCTION public.clock_words(p_at timestamptz, p_zone text) RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN t::time < time '00:01' THEN 'midnight' WHEN t::time >= time '12:00' AND t::time < time '12:01' THEN 'noon' WHEN extract(minute FROM t) = 0 THEN to_char(t, 'FMHH12 AM') ELSE to_char(t, 'FMHH12:MI AM') END FROM (SELECT p_at AT TIME ZONE p_zone AS t) x
$$;
-- "5:02 PM" today, "tomorrow at 8:30 AM", "Saturday at 10 AM", "Saturday, January 9 at 10 AM".
CREATE FUNCTION public.near_words(p_at timestamptz, p_now timestamptz, p_zone text) RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN days = 0 THEN '' WHEN days = 1 THEN 'tomorrow at ' WHEN days BETWEEN 2 AND 6 THEN to_char(d, 'FMDay') || ' at ' ELSE to_char(d, 'FMDay, FMMonth FMDD') || ' at ' END || public.clock_words(p_at, p_zone)
  FROM (SELECT (p_at AT TIME ZONE p_zone)::date AS d, (p_at AT TIME ZONE p_zone)::date - (p_now AT TIME ZONE p_zone)::date AS days) x
$$;

-- When its helper reads the address, and the least time in which the poster cancels free: half an hour, and after a booking between 9 PM and 8 AM until 8:30 AM, or until two hours before the work.
CREATE FUNCTION public.task_address_from(p_at timestamptz, p_starts timestamptz, p_zone text) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT greatest(p_at + interval '30 minutes', CASE WHEN t::time >= time '21:00' OR t::time < time '08:00' THEN least((t::date + CASE WHEN t::time >= time '21:00' THEN 1 ELSE 0 END + time '08:30') AT TIME ZONE p_zone, p_starts - interval '2 hours') END)
  FROM (SELECT p_at AT TIME ZONE p_zone AS t) x
$$;
-- Until when canceling the whole task costs nothing: the latest of that and the policy's own time. "Flexible" is free until the start.
CREATE FUNCTION public.task_free_until(p_policy text, p_accepted_at timestamptz, p_address_from timestamptz, p_starts timestamptz) RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT CASE coalesce(p_policy, 'standard') WHEN 'flexible' THEN greatest(p_starts, p_address_from) WHEN 'strict' THEN greatest(p_accepted_at + interval '10 minutes', p_address_from) ELSE greatest(p_accepted_at + interval '1 hour', p_address_from) END
$$;

-- ─── What a helper has agreed to ───────────────────────────────────────────

-- Yes to everything that the task asks for, for the list as it is now (services/deals/scope.js, scopeState).
CREATE FUNCTION public.gig_bid_is_whole(g public."Gig", b public."GigBid") RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(g.requirements) IS DISTINCT FROM 'array' OR g.requirements = '[]'::jsonb THEN true WHEN b.scope_version IS DISTINCT FROM g.scope_version OR jsonb_typeof(b.scope->'answers') IS DISTINCT FROM 'array' THEN false
  ELSE NOT EXISTS (SELECT FROM jsonb_array_elements(g.requirements) r WHERE r->>'by' IS DISTINCT FROM 'poster' AND NOT EXISTS (SELECT FROM jsonb_array_elements(b.scope->'answers') a WHERE a->>'key' = r->>'key' AND (a->>'by' = 'poster' OR a->>'answer' = 'included'))) END
$$;
-- From when to when: the offer's own hours, or the task's where it has one start, a length and no window. "Between 9 and noon" and an offer that names no hour isn't an agreement, and neither is another
-- hour than the one start the task has.
CREATE FUNCTION public.task_hours_agreed(g public."Gig", b public."GigBid") RETURNS tstzrange LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE WHEN windowed THEN CASE WHEN b.starts_at >= g.time_window_start AND b.ends_at <= g.time_window_end AND b.ends_at > b.starts_at THEN tstzrange(b.starts_at, b.ends_at, '[)') END
  WHEN one_start IS NOT NULL AND g.estimated_duration > 0 AND (b.starts_at IS NULL OR (b.starts_at = one_start AND b.ends_at > b.starts_at)) THEN public.deal_gig_hours(g, b) END
  FROM (SELECT coalesce(g.time_window_end > g.time_window_start, false) AS windowed, coalesce(g.time_window_start, g.scheduled_start) AS one_start) x
$$;
-- Whether they wrote anything to the poster since then: in the chat of the two, as a question on the task, or in a discussion that is open. Never what.
CREATE FUNCTION public.helper_wrote_since(g public."Gig", p_helper uuid, p_since timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- An edit can confirm the latest task but cannot take back a question. Only a reply there counts.
 SELECT p_since IS NULL OR EXISTS (SELECT FROM public."GigQuestion" q WHERE q.gig_id = g.id AND q.asked_by = p_helper AND q.created_at >= p_since
    AND (q.answered_by IS DISTINCT FROM g.user_id OR q.answered_at IS NULL OR q.answered_at <= q.created_at OR nullif(btrim(q.answer), '') IS NULL))
  OR EXISTS (SELECT FROM public."DealThread" t WHERE t.subject_kind = 'gig' AND t.subject_id = g.id AND p_helper IN (t.opener_id, t.responder_id) AND t.state = 'open')
  OR EXISTS (SELECT FROM public."ChatParticipant" h JOIN public."ChatRoom" r ON r.id = h.room_id JOIN public."ChatParticipant" o ON o.room_id = r.id AND o.user_id = g.user_id JOIN public."ChatMessage" m ON m.room_id = r.id
   WHERE h.user_id = p_helper AND (r.type = 'direct' OR r.gig_id = g.id) AND m.user_id = p_helper AND m.created_at >= p_since AND NOT coalesce(m.deleted, false) AND m.type NOT IN ('system', 'gig_offer', 'listing_offer')
    AND NOT EXISTS (SELECT FROM public."ChatMessage" reply WHERE reply.room_id = m.room_id AND reply.user_id = g.user_id
      AND reply.created_at > m.created_at AND NOT coalesce(reply.deleted, false) AND reply.type NOT IN ('system', 'gig_offer', 'listing_offer')
      AND nullif(btrim(reply.message), '') IS NOT NULL))
$$;
-- Keep the server's evidence for a later comparison. No names, addresses,
-- descriptions or other people's account details belong in this calendar.
CREATE FUNCTION public.helper_work_commitments(p_helper uuid, p_gig_id uuid, p_at timestamptz)
RETURNS TABLE(kind text, id uuid, during tstzrange) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- An unresolved payment counts through cancellation. A missing or mismatched
 -- offer cannot establish availability. Never borrow the one-hour display default.
 WITH work AS (
  SELECT 'task'::text AS kind, x.id, x AS gig, y AS bid
  FROM public."Gig" x LEFT JOIN public."GigBid" y
   ON y.gig_id = x.id AND y.user_id = p_helper AND y.status IN ('accepted', 'assigned')
  WHERE x.accepted_by = p_helper AND x.status IN ('assigned', 'in_progress') AND x.id IS DISTINCT FROM p_gig_id
  UNION ALL
  SELECT 'payment', a.id, x, y FROM public."GigPaymentAcceptance" a
  LEFT JOIN public."Gig" x ON x.id = a.gig_id AND x.status = 'open'
  LEFT JOIN public."GigBid" y ON y.id = a.bid_id AND y.gig_id = a.gig_id AND y.user_id = p_helper AND y.status = 'pending_payment'
  WHERE a.payee_id = p_helper AND a.gig_id IS DISTINCT FROM p_gig_id AND a.state IN ('initializing', 'pending', 'canceling')
 )
 SELECT w.kind, w.id, CASE
  WHEN (w.gig).id IS NULL OR (w.kind = 'payment' AND (w.bid).id IS NULL) THEN NULL
  WHEN (w.bid).starts_at IS NOT NULL OR (w.bid).ends_at IS NOT NULL THEN
   CASE WHEN (w.bid).ends_at > (w.bid).starts_at THEN tstzrange((w.bid).starts_at, (w.bid).ends_at, '[)') END
  WHEN (w.gig).estimated_duration > 0 AND (w.gig).estimated_duration <= 240 AND (w.gig).time_window_end IS NULL
   AND ((w.gig).scheduled_start IS NULL OR (w.gig).time_window_start IS NULL OR (w.gig).scheduled_start = (w.gig).time_window_start)
   THEN public.deal_gig_hours(w.gig, w.bid) END
 FROM work w
 UNION ALL
 SELECT 'slot', c.id, c.during FROM public."DealClaim" c
 WHERE c.claimant_id = p_helper AND c.kind = 'slot' AND c.state <> 'released'
  AND (c.subject_kind <> 'gig' OR c.subject_id IS DISTINCT FROM p_gig_id) AND (c.expires_at IS NULL OR c.expires_at > p_at)
$$;
REVOKE ALL ON FUNCTION public.helper_work_commitments(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.helper_commitments(p_helper uuid, p_gig_id uuid, p_at timestamptz)
RETURNS TABLE(kind text, id uuid, during tstzrange) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT * FROM public.helper_work_commitments(p_helper, p_gig_id, p_at)
 UNION ALL
 -- Include class seats and co-hosts too. The stored guards already include both buffers.
 SELECT 'booking', b.id, CASE WHEN b.guard_end > b.guard_start THEN tstzrange(b.guard_start, b.guard_end, '[)') END
 FROM public."Booking" b WHERE b.status IN ('pending', 'confirmed') AND (
  b.host_user_id = p_helper OR
  -- Legacy business-hosted appointments do not identify which worker is busy.
  (b.owner_type = 'business' AND b.host_user_id = b.owner_id AND EXISTS (
   SELECT FROM public."BusinessTeam" t WHERE t.business_user_id = b.owner_id
    AND t.user_id = p_helper AND t.is_active AND t.role_base <> 'viewer'
  ))
 )
 UNION ALL
 -- An anchor alone cannot prove that a recurring private block misses the job.
 -- Leave that decision to the helper until P07 can attest the expanded occurrences.
 SELECT 'block', b.id, CASE WHEN b.recurrence_rule IS NULL THEN tstzrange(b.start_at, b.end_at, '[)') END
 FROM public."AvailabilityBlock" b WHERE b.user_id = p_helper
$$;
REVOKE ALL ON FUNCTION public.helper_commitments(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- One read supplies both the decision and the snapshot. An unknown interval
-- stays for the poster to resolve by hand.
CREATE FUNCTION public.helper_calendar(p_helper uuid, p_gig_id uuid, p_hours tstzrange, p_at timestamptz)
RETURNS TABLE(free boolean, commitments jsonb) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 -- A positive decision records work commitments and the free/busy
 -- result only. Do not copy private blocks or client bookings into an attempt.
 SELECT coalesce(isfinite(lower(p_hours)) AND isfinite(upper(p_hours)) AND lower(p_hours) < upper(p_hours), false)
  AND coalesce(bool_and(coalesce(isfinite(lower(c.during)) AND isfinite(upper(c.during))
   AND lower(c.during) < upper(c.during) AND NOT (c.during && p_hours), false)), true),
  coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'id', c.id, 'start', lower(c.during), 'end', upper(c.during))
   ORDER BY c.kind, c.id) FILTER (WHERE c.kind IN ('task', 'slot', 'payment')), '[]'::jsonb)
 FROM public.helper_commitments(p_helper, p_gig_id, p_at) c
$$;
REVOKE ALL ON FUNCTION public.helper_calendar(uuid, uuid, tstzrange, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.helper_is_free(p_helper uuid, p_gig_id uuid, p_hours tstzrange) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT free FROM public.helper_calendar(p_helper, p_gig_id, p_hours, clock_timestamp())
$$;

-- The reverse order matters too. A booking can have read an opening before
-- the helper committed to a Task. Run after booking_guard_range_trg, including
-- buffer-only moves. Re-read after the lock, with no exception for class seats:
-- sharing a class does not make its instructor free to work elsewhere.
CREATE FUNCTION public.booking_guard_work() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
 host uuid;
 occupied tstzrange;
BEGIN
 IF NEW.host_user_id IS NULL OR NEW.status NOT IN ('pending', 'confirmed') THEN RETURN NEW; END IF;
 IF TG_OP = 'UPDATE' AND OLD.status IN ('pending', 'confirmed')
  AND (OLD.host_user_id, OLD.owner_type, OLD.owner_id) IS NOT DISTINCT FROM (NEW.host_user_id, NEW.owner_type, NEW.owner_id)
  AND OLD.guard_start <= NEW.guard_start AND OLD.guard_end >= NEW.guard_end THEN
  RETURN NEW; -- confirmation or shortening of a time already occupied
 END IF;
 occupied := tstzrange(NEW.guard_start, NEW.guard_end, '[)');
 FOR host IN
  SELECT NEW.host_user_id
  UNION
  SELECT t.user_id FROM public."BusinessTeam" t
   WHERE NEW.owner_type = 'business' AND NEW.host_user_id = NEW.owner_id
    AND t.business_user_id = NEW.owner_id AND t.is_active AND t.role_base <> 'viewer'
  ORDER BY 1
 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-host:' || host::text, 0));
  -- Undated requests are not appointments. Only a real interval occupies
  -- the host here. The stricter automatic decision still refuses unknown time.
  IF EXISTS (
   SELECT FROM public.helper_work_commitments(host, NULL, clock_timestamp()) w
   LEFT JOIN public."DealClaim" c ON w.kind = 'slot' AND c.id = w.id
   LEFT JOIN public."GigBid" b ON b.id = c.bid_id AND b.user_id = host AND b.gig_id = c.subject_id
   WHERE w.during && occupied OR (
    -- deal_hold_bid_hours stores the gap after the bid. Keep that same
    -- gap before it when a new appointment would end just before the job.
    b.starts_at = lower(w.during) AND b.ends_at > b.starts_at AND upper(w.during) > b.ends_at
    AND NEW.guard_start < b.starts_at AND NEW.guard_end > b.starts_at - (upper(w.during) - b.ends_at)
   )
  ) THEN
   RAISE EXCEPTION 'Booking_no_overlap: time unavailable' USING ERRCODE = '23P01';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.booking_guard_work() FROM PUBLIC, anon, authenticated;
-- Alphabetical order: range, staff, time. Lock the people in UUID order
-- (including the business on a legacy row) before the class check takes
-- its single host lock. A buffer edit can consume real time on either side.
CREATE TRIGGER booking_guard_staff_trg
 BEFORE INSERT OR UPDATE OF host_user_id, owner_type, owner_id, status, start_at, end_at, buffer_before_min, buffer_after_min
 ON public."Booking" FOR EACH ROW EXECUTE FUNCTION public.booking_guard_work();
CREATE OR REPLACE TRIGGER booking_guard_time_trg
 BEFORE INSERT OR UPDATE OF start_at, end_at, status, host_user_id, enforce_exclusive,
   event_type_id, owner_type, buffer_before_min, buffer_after_min
 ON public."Booking" FOR EACH ROW EXECUTE FUNCTION public.booking_guard_class_time();

-- Serialize a new or moved private block with the last hiring read. Blocking
-- time never cancels work, discloses the reason or requires a free calendar.
CREATE FUNCTION public.lock_private_block_host() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('booking-host:' || NEW.user_id::text, 0));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lock_private_block_host() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER lock_private_block_host_trg
 BEFORE INSERT OR UPDATE OF user_id, start_at, end_at, recurrence_rule, timezone
 ON public."AvailabilityBlock" FOR EACH ROW EXECUTE FUNCTION public.lock_private_block_host();

-- Whether Stripe has refused to ever pay them out, as payeeRefusal in services/gigEligibility.js. No account, or a setup that isn't finished, is no reason: the money waits in their wallet.
CREATE FUNCTION public.helper_cannot_be_paid(p_helper uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."StripeAccount" WHERE user_id = p_helper AND requirements->>'disabled_reason' LIKE 'rejected%')
$$;
-- Until when nobody books them by itself, or null: two booked tasks left late within thirty days, or one no-show that was reported and counted. By hand everything goes on.
CREATE FUNCTION public.helper_rests_until(p_user_id uuid, p_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH late AS (SELECT id, created_at AS at FROM public."GigStopRequest" WHERE actor_id = p_user_id AND late AND state = 'completed')
 SELECT greatest((SELECT max(second.at) + interval '30 days' FROM late second JOIN late first ON first.id <> second.id AND first.at <= second.at AND first.at > second.at - interval '30 days' WHERE second.at > p_at - interval '30 days' AND second.at <= p_at),
  (SELECT max(created_at) + interval '30 days' FROM public."GigIncident" WHERE reported_against = p_user_id AND type = 'no_show_worker' AND status <> 'dismissed' AND created_at > p_at - interval '30 days' AND created_at <= p_at))
$$;

-- ─── What is counted for things and tasks together ─────────────────────────

-- As in 20261229290107_item_holds_for_everybody.sql, and with a poster's late cancellations: they count together with those of a buyer.
CREATE OR REPLACE FUNCTION public.item_rests_until(p_user_id uuid, p_side text, p_at timestamptz) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 WITH late AS (SELECT t.id, (e->>'at')::timestamptz AS at FROM public."AgentAttempt" t CROSS JOIN LATERAL jsonb_array_elements(t.events) e WHERE t.provider_kind = 'pantopus_native' AND t.spend_category = 'shopping'
   AND e->>'did' = 'ended' AND e->>'late' = 'true' AND e->>'by' = p_side AND ((p_side = 'buyer' AND t.user_id = p_user_id) OR (p_side = 'seller' AND t.terms_snapshot->>'seller_id' = p_user_id::text))
  UNION ALL SELECT t.id, (e->>'at')::timestamptz FROM public."AgentAttempt" t CROSS JOIN LATERAL jsonb_array_elements(t.events) e WHERE p_side = 'buyer' AND t.user_id = p_user_id AND t.provider_kind = 'pantopus_native' AND t.spend_category = 'home_service'
   AND e->>'did' = 'ended' AND e->>'late' = 'true' AND e->>'by' = 'poster')
 SELECT max(second.at) + interval '30 days' FROM late second JOIN late first ON first.id <> second.id AND first.at <= second.at AND first.at > second.at - interval '30 days' WHERE second.at > p_at - interval '30 days' AND second.at <= p_at
$$;
-- A booking of theirs that support has to look at counts like a sale: a day after it came there, or half a day before the bank ends the hold, and two hours at least.
CREATE OR REPLACE FUNCTION public.item_problem_overdue(p_user_id uuid, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."ListingOffer" x WHERE x.handover->'problem' IS NOT NULL AND x.handover->'problem'->>'solved_at' IS NULL AND x.handover->'problem'->>'begun_at' IS NULL AND p_user_id IN (x.buyer_id, x.seller_id)
   AND (x.ending IN ('charging', 'charged') OR (x.ending IS NULL AND x.status = 'accepted')) AND public.item_problem_due(x) <= p_at)
  OR EXISTS (SELECT FROM public."Gig" g LEFT JOIN public."Payment" p ON p.id = g.payment_id CROSS JOIN LATERAL (SELECT coalesce(g.completion_problem_at, CASE WHEN g.ending->>'state' = 'with_support' THEN coalesce((g.ending->>'support_at')::timestamptz, g.updated_at) END) AS at) x
   WHERE g.user_id = p_user_id AND g.status IN ('in_progress', 'completed') AND g.owner_confirmed_at IS NULL AND coalesce(g.ending->>'state', '') <> 'agreed' AND x.at IS NOT NULL
    AND greatest(least(x.at + interval '24 hours', p.authorization_expires_at - interval '12 hours'), x.at + interval '2 hours') <= p_at)
$$;
-- As before, and a late or no-show fee counts as what was charged, once it was: until then the whole price is still held.
CREATE OR REPLACE FUNCTION public.person_card_month(p_user_id uuid, p_zone text, p_at timestamptz DEFAULT clock_timestamp(), p_except uuid DEFAULT NULL, p_idle uuid[] DEFAULT NULL, p_only uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH begun AS (SELECT date_trunc('month', p_at AT TIME ZONE p_zone) AT TIME ZONE p_zone AS at),
 cards AS (SELECT p.id, CASE WHEN p.payment_status::text = 'refund_pending' THEN f.cents ELSE least(f.cents, greatest(f.cents - coalesce(p.refunded_amount, 0), 0) + public.item_refunds_returned(p.id)) END AS cents, EXISTS (SELECT FROM public."AgentAttempt" a WHERE a.payment_id = p.id AND a.mandate_id IS NOT NULL AND NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "theirs")')) AS automatic
  FROM public."Payment" p CROSS JOIN begun CROSS JOIN LATERAL (SELECT CASE WHEN p.metadata->'gig_fee'->>'state' = 'captured' THEN (p.metadata->'gig_fee'->>'fee_cents')::integer ELSE p.amount_total END AS cents) f WHERE p.payer_id = p_user_id AND (p_only IS NULL OR p.id = ANY(p_only)) AND (p_except IS NULL OR p.metadata->>'agent_attempt_id' IS DISTINCT FROM p_except::text) AND (p.payment_status::text NOT IN ('authorize_pending', 'authorization_failed') OR (NOT coalesce(p.id = ANY(p_idle), false) AND p.created_at > p_at - interval '60 days')) AND p.payment_status::text IN ('authorize_pending', 'authorization_failed', 'authorized', 'capture_pending', 'captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'disputed', 'refunded_full')
   AND (p.payment_status::text <> 'refunded_full' OR public.item_refunds_returned(p.id) > 0) AND (p.payment_status::text IN ('authorize_pending', 'authorization_failed', 'authorized', 'capture_pending') OR coalesce(p.held_at, p.created_at) >= begun.at OR p.captured_at >= begun.at)),
 -- Set aside, and no payment of ours knows of it yet.
 asked AS (SELECT a.reserved_cents AS cents FROM public."AgentAttempt" a WHERE a.user_id = p_user_id AND a.reservation_state = 'reserved' AND a.payment_id IS NULL AND a.id IS DISTINCT FROM p_except)
 SELECT jsonb_build_object('automatic', coalesce((SELECT sum(cents) FROM cards WHERE automatic), 0) + coalesce((SELECT sum(cents) FROM asked), 0),
  'all', coalesce((SELECT sum(cents) FROM cards), 0) + coalesce((SELECT sum(cents) FROM asked), 0), 'ids', coalesce((SELECT jsonb_agg(id) FROM cards), '[]'::jsonb))
$$;

-- ─── 1: before the bank ────────────────────────────────────────────────────
/*
 Everything of section 5.4 that a database can know, in one step, and then the rows of the booking: the attempt with its key, and the one open row that a payment by hand has too (GigPaymentAcceptance), so
 that whoever comes second sees the first. What only words can tell (a licence, care, what a message says) the server has asked right before; the key of the task stands for it here.
 Locks: the switch, the person, their settings, the instruction, the mandate, the permission, the attempt, and then the task and the offer, as every step for a task takes them.
*/
CREATE FUNCTION public.reserve_task_hold(p_watch_id uuid, p_bid_id uuid, p_bid_updated_at timestamptz, p_total_cents integer, p_key text, p_said jsonb, p_idle uuid[] DEFAULT NULL, p_home_policy jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE lacking text[]; s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; g public."Gig"; b public."GigBid"; q public."GigPaymentAcceptance"; c public."PaymentMethod";
 paused timestamptz; at timestamptz; per jsonb; clock jsonb; spent jsonb; hours tstzrange; begun jsonb; most integer; month_most integer; person uuid; rule uuid; snapshot jsonb; helper_free boolean; commitments jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire' FOR SHARE;
 SELECT user_id, (permission->>'rule_id')::uuid INTO person, rule FROM public."AgentWatch" WHERE id = p_watch_id AND kind = 'home_service';
 PERFORM public.one_hold_at_a_time(person);
 -- After the waits for these, not before them.
 at := clock_timestamp();
 IF s.id IS NULL OR person IS NULL OR NOT coalesce(public.task_holds_on(person), false) THEN RETURN jsonb_build_object('ok', false, 'code', 'SWITCH_OFF'); END IF;
 IF p_total_cents IS NULL OR p_bid_id IS NULL OR nullif(btrim(p_key), '') IS NULL OR nullif(btrim(p_said->>'helper_name'), '') IS NULL OR nullif(btrim(p_said->>'poster_name'), '') IS NULL
  OR NOT public.task_permission_is_whole((SELECT permission FROM public."AgentWatch" WHERE id = p_watch_id)) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_BROKEN'); END IF;
 INSERT INTO public."UserNotificationPreferences" (user_id) VALUES (person) ON CONFLICT (user_id) DO NOTHING;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = person FOR SHARE;
 IF paused IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'PAUSED'); END IF;
 SELECT * INTO r FROM public."AgentRule" WHERE id = rule AND user_id = person FOR UPDATE;
 SELECT x.* INTO m FROM public."AgentSpendMandate" x JOIN public."AgentWatch" y ON y.mandate_id = x.id WHERE y.id = p_watch_id FOR UPDATE OF x;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = p_watch_id FOR UPDATE;
 per := w.permission;
 IF r.id IS NULL OR NOT r.enabled OR r.ends_at <= at OR r.config->>'role' IS DISTINCT FROM 'poster' OR r.config->>'repeat_id' IS NOT NULL OR r.config->'auto'->>'rule_id' IS DISTINCT FROM r.id::text
  OR r.config->>'gig_id' IS DISTINCT FROM per->>'gig_id' OR r.revision IS DISTINCT FROM (per->>'rule_revision')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'TASK_CHANGED'); END IF;
 IF m.id IS NULL OR m.user_id <> person OR m.identity_context <> 'personal' OR m.category <> 'home_service' OR m.seller_scope <> 'task_helpers' OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL OR m.authority_mode <> 'rule_binding' OR m.initiative_mode = 'off'
  OR m.daily_cap_cents < p_total_cents + public.item_mandate_spent(m.id, at - interval '1 day', p_key) OR m.rolling_7d_cap_cents < p_total_cents + public.item_mandate_spent(m.id, at - interval '7 days', p_key) THEN RETURN jsonb_build_object('ok', false, 'code', 'MANDATE_OFF'); END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE idempotency_key = p_key FOR UPDATE;
 IF a.id IS NOT NULL AND (a.watch_id <> w.id OR a.provider_ref IS DISTINCT FROM p_bid_id::text OR a.reserved_cents <> p_total_cents OR a.reservation_state <> 'reserved' OR a.dispatch_state <> 'claiming') THEN
  RETURN jsonb_build_object('ok', false, 'code', 'SENT'); -- done with already, or another one's key
 END IF;
 IF w.status <> 'active' OR NOT public.hire_switch_since(person, w.created_at) OR least(w.expires_at, (per->>'until')::timestamptz) <= at OR EXISTS (SELECT FROM public."AgentAttempt" WHERE watch_id = w.id AND reservation_state <> 'none' AND id IS DISTINCT FROM a.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;

 SELECT * INTO g FROM public."Gig" WHERE id = (per->>'gig_id')::uuid FOR UPDATE;
 SELECT * INTO b FROM public."GigBid" WHERE id = p_bid_id AND gig_id = g.id FOR UPDATE;
 SELECT * INTO q FROM public."GigPaymentAcceptance" WHERE gig_id = g.id AND state IN ('initializing', 'pending', 'canceling') FOR UPDATE;
 at := clock_timestamp();
 IF g.id IS NULL OR g.user_id <> person OR g.status IS DISTINCT FROM 'open' OR g.accepted_by IS NOT NULL OR coalesce(g.deadline <= at, false) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_OPEN'); END IF;
 -- They are paying for somebody, or have reserved somebody, themself.
 IF (q.id IS NOT NULL AND (a.id IS NULL OR q.id::text IS DISTINCT FROM a.terms_snapshot->>'acceptance_id')) OR EXISTS (SELECT FROM public."GigBid" WHERE gig_id = g.id AND status = 'pending_payment' AND (a.id IS NULL OR id <> b.id))
  OR EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = g.id AND reserved_until IS NOT NULL AND state <> 'released' AND (expires_at IS NULL OR expires_at > at)) THEN RETURN jsonb_build_object('ok', false, 'code', 'BY_HAND'); END IF;
 IF NOT coalesce(public.task_permission_fits(per, person, g), false) OR g.scope_version IS DISTINCT FROM (per->>'scope_version')::integer THEN RETURN jsonb_build_object('ok', false, 'code', 'TASK_CHANGED'); END IF;

 -- What the helper has agreed to: this offer, as it was compared.
 IF b.id IS NULL OR b.user_id = person OR (a.id IS NULL AND (b.status <> 'pending' OR b.updated_at IS DISTINCT FROM p_bid_updated_at)) OR (a.id IS NOT NULL AND b.status <> 'pending_payment') OR (a.id IS NULL AND coalesce(b.expires_at <= at + interval '2 minutes', false))
  OR round(b.bid_amount * 100) IS DISTINCT FROM p_total_cents THEN RETURN jsonb_build_object('ok', false, 'code', 'OFFER_CHANGED'); END IF;
 IF NOT public.gig_bid_is_whole(g, b) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_WHOLE'); END IF;
 IF b.read_key IS NULL OR b.read_at IS NULL OR b.read_key IS DISTINCT FROM per->>'read_key' THEN RETURN jsonb_build_object('ok', false, 'code', 'BEFORE_CHANGE', 'unsaid', b.read_key IS NULL); END IF;
 hours := public.task_hours_agreed(g, b);
 IF hours IS NULL OR isempty(hours) THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_HOURS', 'other', b.starts_at IS NOT NULL); END IF;
 IF lower(btrim(coalesce(b.message, ''), E' \t\n\r')) !~ '^(happy to help[!.]?)?$'
    OR (b.starts_at IS NULL AND btrim(coalesce(b.proposed_time, '')) <> '')
    OR public.helper_wrote_since(g, b.user_id, b.created_at) THEN RETURN jsonb_build_object('ok', false, 'code', 'HELPER_WROTE'); END IF;
 -- The helper. Why it isn't sure is never said to the poster.
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = person AND blocked_user_id = b.user_id) OR (blocker_user_id = b.user_id AND blocked_user_id = person)) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'block'); END IF;
 IF public.helper_cannot_be_paid(b.user_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'payouts'); END IF;
 IF EXISTS (SELECT FROM public."GigStopRequest" WHERE gig_id = g.id AND action IN ('worker_release', 'reopen_bidding') AND terms->>'workerId' = b.user_id::text) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'left_before'); END IF;
 IF public.helper_rests_until(b.user_id, at) IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'rests'); END IF;
 -- The poster.
 IF public.item_problem_overdue(person, at) THEN RETURN jsonb_build_object('ok', false, 'code', 'PROBLEM_OVERDUE'); END IF;
 IF public.item_holds_rest(person, 'buyer', at) THEN RETURN jsonb_build_object('ok', false, 'code', 'RESTING'); END IF;
 -- The bank takes a moment: one that is asked in the last two minutes is always confirmed too late.
 clock := public.item_hold_window(per, at);
 IF (clock->>'ok')::boolean THEN clock := public.item_hold_window(per, at + interval '2 minutes'); END IF;
 IF NOT (clock->>'ok')::boolean THEN RETURN jsonb_build_object('ok', false, 'code', 'HOURS', 'next', clock->'next'); END IF;
 IF upper(hours) + interval '48 hours' > at + public.item_hold_length(per->'card'->>'brand') THEN RETURN jsonb_build_object('ok', false, 'code', 'CARD_TOO_SHORT', 'from', upper(hours) + interval '48 hours' - public.item_hold_length(per->'card'->>'brand')); END IF;
 IF lower(hours) < at + interval '122 minutes' THEN RETURN jsonb_build_object('ok', false, 'code', 'TOO_SOON'); END IF;
 -- What the person chose, never more than $250 and $500 a month, whatever is written anywhere.
 most := least((per->>'per_purchase_cents')::integer, (r.config->>'limit_cents')::integer, m.per_tx_cap_cents, coalesce((s.limits->>'per_purchase_cents')::integer, 25000), 25000);
 IF r.config->>'limit_cents' IS NULL OR p_total_cents < 50 OR p_total_cents > most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_BOOKING', 'most', most); END IF;
 month_most := least((per->>'month_cents')::integer, m.calendar_month_cap_cents, coalesce((s.limits->>'month_cents')::integer, 50000), 50000);
 spent := public.person_card_month(person, per->>'zone', at, a.id, p_idle);
 IF (spent->>'all')::bigint + p_total_cents > month_most THEN RETURN jsonb_build_object('ok', false, 'code', 'OVER_MONTH', 'left', greatest(month_most - (spent->>'all')::bigint, 0)); END IF;
 IF EXISTS (SELECT FROM public."AgentAttempt" WHERE user_id = person AND reservation_state = 'reserved' AND processor_payment_state IN ('none', 'pending_verification', 'authorized') AND id IS DISTINCT FROM a.id) THEN RETURN jsonb_build_object('ok', false, 'code', 'ONE_OPEN'); END IF;
 SELECT * INTO c FROM public."PaymentMethod" WHERE id = (per->'card'->>'id')::uuid AND user_id = person;
 IF c.id IS NULL OR c.stripe_payment_method_id IS DISTINCT FROM per->'card'->>'stripe_id' OR c.card_brand IS DISTINCT FROM per->'card'->>'brand' OR c.card_last4 IS DISTINCT FROM per->'card'->>'last4' OR c.card_funding IS DISTINCT FROM 'credit' THEN RETURN jsonb_build_object('ok', false, 'code', 'CARD_CHANGED'); END IF;

 PERFORM public.lock_hiring_people(person, b.user_id);
 -- Both, also for work that needs no visit: a verified home and a verified identity. What the helper lacks is never said to the poster.
 lacking := public.hiring_lacks(person, p_home_policy);
 IF 'adult' = ANY(lacking) THEN RETURN jsonb_build_object('ok', false, 'code', 'TASK_CHANGED'); END IF;
 IF cardinality(lacking) > 0 THEN RETURN jsonb_build_object('ok', false, 'code', CASE WHEN 'home' = ANY(lacking) AND g.task_format::text IS DISTINCT FROM 'remote' THEN 'HOME_LOST' ELSE 'NOT_VERIFIED' END); END IF;
 IF cardinality(public.hiring_lacks(b.user_id, p_home_policy)) > 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'not_verified'); END IF;
 -- The waits for all these locks took their time: what ends by itself is asked once more.
 at := clock_timestamp();
 IF least(w.expires_at, (per->>'until')::timestamptz) <= at THEN RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_OVER'); END IF;
 SELECT cal.free, cal.commitments INTO helper_free, commitments FROM public.helper_calendar(b.user_id, g.id, hours, at) cal;
 IF helper_free IS NOT TRUE THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_SURE', 'why', 'hours'); END IF;
 IF a.id IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'attempt', to_jsonb(a), 'again', true); END IF;
 -- The same row as a booking by hand, and the same for everybody who looks: "Maya is paying now." It says that it is Pantopus's, so that the permission isn't ended as if they had paid themself.
 PERFORM set_config('app.task_hold', g.id::text, true);
 begun := public.begin_paid_gig_acceptance(g.id, b.id, person);
 PERFORM set_config('app.task_hold', '', true);
 IF begun ? 'error' THEN RETURN jsonb_build_object('ok', false, 'code', 'BY_HAND'); END IF;
 -- (Its own sweep finds what a stop of the server left: services/deals/spend/taskHold.js.)
 UPDATE public."GigPaymentAcceptance" SET recovery_after = at + interval '100 years' WHERE id = (begun->'attempt'->>'id')::uuid;
 snapshot := jsonb_build_object('helper_free', helper_free, 'helper_commitments', commitments, 'gig_id', g.id, 'bid_id', b.id, 'acceptance_id', begun->'attempt'->>'id', 'helper_id', b.user_id, 'helper_name', left(p_said->>'helper_name', 80), 'poster_name', left(p_said->>'poster_name', 80), 'title', g.title, 'why', left(p_said->>'why', 600), 'when', left(p_said->>'when', 120),
  'total_cents', p_total_cents, 'most_cents', most, 'policy', coalesce(g.cancellation_policy, 'standard'), 'remote', g.task_format::text IS NOT DISTINCT FROM 'remote', 'hours', jsonb_build_object('start', lower(hours), 'end', upper(hours)), 'read_key', per->>'read_key', 'scope_version', g.scope_version,
  'task', jsonb_build_object('title', g.title, 'description', g.description, 'category', g.category, 'requirements', g.requirements, 'estimated_duration', g.estimated_duration, 'home_id', g.origin_home_id),
  'offer', jsonb_build_object('amount', b.bid_amount, 'message', b.message, 'scope', b.scope, 'scope_version', b.scope_version, 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'read_at', b.read_at, 'sent_by_rule', b.sent_by_rule),
  'verified', jsonb_build_object('poster', jsonb_build_object('home', NOT 'home' = ANY(lacking), 'identity', (SELECT identity_verified_at FROM public."User" WHERE id = person)), 'helper', jsonb_build_object('home', NOT 'home' = ANY(public.hiring_lacks(b.user_id, p_home_policy)), 'identity', (SELECT identity_verified_at FROM public."User" WHERE id = b.user_id))),
  'card', (per->'card') || jsonb_build_object('customer_id', c.stripe_customer_id));
 INSERT INTO public."AgentAttempt" (watch_id, user_id, attempt_seq, idempotency_key, summary, occurrence_start_at, occurrence_end_at, local_timezone, spend_category, terms_snapshot, terms_digest, silence_default, decision_deadline_at, provider_kind, provider_ref,
   offer_model, provider_state, dispatch_state, dispatch_idempotency_key, liability_mode, liability_cents, mandate_id, reservation_state, reserved_cents, reserved_at, events)
  VALUES (w.id, person, 1 + coalesce((SELECT max(attempt_seq) FROM public."AgentAttempt" WHERE watch_id = w.id), 0), p_key, left('Booking for ' || g.title, 240), lower(hours), upper(hours), per->>'zone', 'home_service', snapshot, encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex'),
   'Nothing is charged without your yes unless you have opened the booking and don’t answer.', upper(hours) + interval '48 hours', 'pantopus_native', b.id::text, 'guaranteed_hold', 'held', 'claiming', p_key, 'individual_share', p_total_cents, m.id, 'reserved', p_total_cents, at,
   jsonb_build_array(jsonb_build_object('did', 'asked', 'at', to_jsonb(at), 'cents', p_total_cents))) RETURNING * INTO a;
 RETURN jsonb_build_object('ok', true, 'attempt', to_jsonb(a), 'again', false);
END $$;

-- ─── 3: after it, and the booking ──────────────────────────────────────────

-- The checkout of a booking that isn't made is over, and the offer waits again as before, as after cancel_paid_gig_acceptance: that one refuses a row without a payment, and a declined card leaves none.
CREATE FUNCTION public.close_task_checkout(p_acceptance_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE q public."GigPaymentAcceptance"; p public."Payment";
BEGIN
 SELECT * INTO q FROM public."GigPaymentAcceptance" WHERE id = p_acceptance_id;
 PERFORM FROM public."Gig" WHERE id = q.gig_id FOR UPDATE;
 PERFORM FROM public."GigBid" WHERE id = q.bid_id FOR UPDATE;
 SELECT * INTO q FROM public."GigPaymentAcceptance" WHERE id = p_acceptance_id FOR UPDATE;
 IF q.id IS NULL OR q.state NOT IN ('initializing', 'pending', 'canceling') THEN RETURN false; END IF;
 -- By its own number: one that was recorded and isn't bound to the row yet counts as well.
 SELECT * INTO p FROM public."Payment" WHERE gig_id = q.gig_id AND metadata->>'acceptance_attempt_id' = q.id::text AND payment_status::text NOT IN ('canceled', 'failed') LIMIT 1 FOR UPDATE;
 IF p.id IS NOT NULL THEN RETURN false; END IF; -- held until the bank says otherwise
 -- With the payment that is over, as cancel_paid_gig_acceptance leaves it: only then the task can be canceled later (read_gig_stop_preview).
 UPDATE public."GigPaymentAcceptance" SET state = 'canceled', updated_at = clock_timestamp(), payment_id = coalesce(payment_id, (SELECT x.id FROM public."Payment" x WHERE x.gig_id = q.gig_id AND x.metadata->>'acceptance_attempt_id' = q.id::text ORDER BY x.created_at LIMIT 1)) WHERE id = q.id;
 UPDATE public."GigBid" SET status = 'pending', pending_payment_intent_id = NULL, pending_payment_expires_at = NULL, updated_at = clock_timestamp() WHERE id = q.bid_id AND status = 'pending_payment';
 RETURN true;
END $$;

/*
 What the bank said, written once. Held, and everything still as it was: booked in this same step, so that a hold and a booking are never apart, with the notices of both, and the instruction ends with it. In any
 other case nobody is booked, nobody hears of a booking, and the hold is let go (release_task_hold). `p_why`: what only the server can ask, found right before this.
*/
CREATE FUNCTION public.settle_task_hold(p_attempt_id uuid, p_said text, p_payment_id uuid DEFAULT NULL, p_ref text DEFAULT NULL, p_why text DEFAULT NULL, p_before uuid[] DEFAULT NULL, p_home_policy jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE s public."FeatureFlag"; r public."AgentRule"; m public."AgentSpendMandate"; w public."AgentWatch"; a public."AgentAttempt"; g public."Gig"; b public."GigBid"; p public."Payment"; paused timestamptz; at timestamptz; held timestamptz; lacking text[]; why text; done jsonb; free timestamptz; address timestamptz;
BEGIN
 IF p_said NOT IN ('held', 'nothing') OR (p_said = 'held') <> (p_payment_id IS NOT NULL) OR (p_said = 'nothing' AND nullif(btrim(p_ref), '') IS NULL) THEN RAISE EXCEPTION 'settle_task_hold: %', p_said USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 IF a.id IS NULL OR a.provider_kind <> 'pantopus_native' OR a.spend_category IS DISTINCT FROM 'home_service' THEN RAISE EXCEPTION 'settle_task_hold: no such booking' USING ERRCODE = '22023'; END IF;
 -- The order of reserve_task_hold.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('deal_auto_hold', 0));
 SELECT * INTO s FROM public."FeatureFlag" WHERE flag_name = 'deal_auto_hire' FOR SHARE;
 PERFORM public.one_hold_at_a_time(a.user_id);
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = a.user_id FOR SHARE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id;
 SELECT * INTO r FROM public."AgentRule" WHERE id = (w.permission->>'rule_id')::uuid FOR UPDATE;
 SELECT * INTO m FROM public."AgentSpendMandate" WHERE id = a.mandate_id FOR UPDATE;
 SELECT * INTO w FROM public."AgentWatch" WHERE id = a.watch_id FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
 IF a.dispatch_state <> 'claiming' THEN
  RETURN jsonb_build_object('done', false, 'booked', jsonb_path_exists(a.events, '$[*] ? (@.did == "booked")'), 'why', jsonb_path_query_first(a.events, '$[*] ? (@.did == "letting_go" || @.did == "nothing").why'), 'attempt', to_jsonb(a));
 END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = (a.terms_snapshot->>'gig_id')::uuid FOR UPDATE;
 SELECT * INTO b FROM public."GigBid" WHERE id = a.provider_ref::uuid FOR UPDATE;
 at := clock_timestamp();

 IF p_said = 'nothing' THEN
  IF EXISTS (SELECT FROM public."Payment" x WHERE x.payer_id = a.user_id AND x.metadata->>'agent_attempt_id' = a.id::text AND x.payment_status::text NOT IN ('canceled', 'failed')) THEN RAISE EXCEPTION 'settle_task_hold: a payment is there' USING ERRCODE = '22023'; END IF;
  UPDATE public."AgentAttempt" SET dispatch_state = 'sent', provider_state = 'rejected', processor_payment_state = 'released', processor_resolution_ref = p_ref, verified_return_cents = reserved_cents, reservation_state = 'released', updated_at = at,
   events = events || jsonb_build_array(jsonb_build_object('did', 'nothing', 'at', to_jsonb(at), 'why', coalesce(p_why, 'stopped'), 'ref', p_ref)) WHERE id = a.id RETURNING * INTO a;
  UPDATE public."AgentWatch" SET status = 'completed', updated_at = at WHERE id = w.id AND status = 'active';
  PERFORM public.close_task_checkout((a.terms_snapshot->>'acceptance_id')::uuid);
  RETURN jsonb_build_object('done', true, 'booked', false, 'why', coalesce(p_why, 'stopped'), 'attempt', to_jsonb(a));
 END IF;

 -- Held still, so that a cancellation in the same moment is either seen here or follows after.
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF p.id IS NULL OR p.metadata->>'agent_attempt_id' IS DISTINCT FROM a.id::text OR p.payer_id IS DISTINCT FROM a.user_id OR p.gig_id IS DISTINCT FROM (a.terms_snapshot->>'gig_id')::uuid OR p.amount_total <> a.reserved_cents OR p.payment_status::text NOT IN ('authorized', 'canceled') THEN
  RAISE EXCEPTION 'settle_task_hold: not the payment of this booking' USING ERRCODE = '22023';
 END IF;
 PERFORM public.lock_hiring_people(a.user_id, b.user_id);
 at := clock_timestamp();
 lacking := public.hiring_lacks(a.user_id, p_home_policy);
 held := coalesce(p.held_at, at);
 why := CASE WHEN p.payment_status::text <> 'authorized' THEN 'stopped'
  -- What either of them said while the bank was asked comes first: they know why, and nobody else hears of it.
  WHEN jsonb_path_exists(a.events, '$[*] ? (@.did == "wish" && @.what == "cancel")') THEN 'CANCELED' WHEN jsonb_path_exists(a.events, '$[*] ? (@.did == "wish" && @.what == "withdraw")') THEN 'WITHDRAWN'
  WHEN g.id IS NULL OR g.user_id <> a.user_id OR g.status IS DISTINCT FROM 'open' OR b.id IS NULL OR b.status <> 'pending_payment' THEN 'NOT_OPEN'
  WHEN s.id IS NULL OR NOT coalesce(public.task_holds_on(a.user_id), false) OR NOT public.hire_switch_since(a.user_id, w.created_at) THEN 'SWITCH_OFF'
  WHEN paused IS NOT NULL THEN 'PAUSED'
  WHEN w.status <> 'active' OR m.id IS NULL OR m.revoked_at IS NOT NULL OR m.paused_at IS NOT NULL THEN 'TAKEN_BACK'
  WHEN r.id IS NULL OR NOT r.enabled OR r.revision IS DISTINCT FROM (w.permission->>'rule_revision')::integer OR NOT coalesce(public.task_permission_fits(w.permission, a.user_id, g), false) THEN 'TASK_CHANGED'
  WHEN p_why IN ('HOME_LOST', 'NOT_VERIFIED') THEN p_why
  WHEN 'adult' = ANY(lacking) THEN 'TASK_CHANGED'
  WHEN 'home' = ANY(lacking) AND g.task_format::text IS DISTINCT FROM 'remote' THEN 'HOME_LOST' WHEN cardinality(lacking) > 0 THEN 'NOT_VERIFIED'
  WHEN round(b.bid_amount * 100) <> a.reserved_cents OR b.starts_at IS DISTINCT FROM (a.terms_snapshot->'offer'->>'starts_at')::timestamptz OR b.ends_at IS DISTINCT FROM (a.terms_snapshot->'offer'->>'ends_at')::timestamptz OR b.scope IS DISTINCT FROM nullif(a.terms_snapshot->'offer'->'scope', 'null'::jsonb) OR b.read_key IS DISTINCT FROM w.permission->>'read_key' THEN 'OFFER_CHANGED'
  WHEN EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = a.user_id AND blocked_user_id = b.user_id) OR (blocker_user_id = b.user_id AND blocked_user_id = a.user_id)) THEN 'NOT_SURE'
  WHEN lower(btrim(coalesce(b.message, ''), E' \t\n\r')) !~ '^(happy to help[!.]?)?$'
    OR (b.starts_at IS NULL AND btrim(coalesce(b.proposed_time, '')) <> '')
    OR public.helper_wrote_since(g, b.user_id, b.created_at) THEN 'HELPER_WROTE'
  WHEN cardinality(public.hiring_lacks(b.user_id, p_home_policy)) > 0 OR public.helper_cannot_be_paid(b.user_id) OR NOT public.helper_is_free(b.user_id, g.id, tstzrange(a.occurrence_start_at, a.occurrence_end_at, '[)')) OR public.helper_rests_until(b.user_id, at) IS NOT NULL THEN 'NOT_SURE'
  WHEN p_why IS NOT NULL THEN p_why
  -- (The offer may have run out while the bank was asked: whoever sent it was told that somebody is paying for it.)
  WHEN a.occurrence_start_at < held + interval '2 hours' THEN 'TOO_SOON'
  WHEN NOT (public.item_hold_window(w.permission, held)->>'ok')::boolean THEN 'HOURS'
  WHEN p.authorization_expires_at IS NULL OR p.authorization_expires_at < a.occurrence_end_at + interval '48 hours' THEN 'TOO_SHORT'
  ELSE public.item_month_says(a.id, p_before) END;
 UPDATE public."AgentAttempt" SET dispatch_state = 'sent', provider_state = 'held', processor_payment_state = 'authorized', payment_id = p.id, provider_hold_expires_at = p.authorization_expires_at, updated_at = at,
  events = events || jsonb_build_array(jsonb_build_object('did', 'held', 'at', to_jsonb(held), 'cents', p.amount_total, 'card_until', to_jsonb(p.authorization_expires_at)))
   || CASE WHEN why IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('did', 'letting_go', 'at', to_jsonb(at), 'why', why)) END WHERE id = a.id RETURNING * INTO a;
 UPDATE public."AgentWatch" SET status = 'completed', updated_at = at WHERE id = w.id AND status = 'active';
 IF why IS NOT NULL THEN
  -- (Let go already, before this was written: then the offer waits again now.)
  PERFORM public.follow_task_hold(a.id, p);
  PERFORM public.close_task_checkout((a.terms_snapshot->>'acceptance_id')::uuid);
  SELECT * INTO a FROM public."AgentAttempt" WHERE id = a.id;
  RETURN jsonb_build_object('done', true, 'booked', false, 'why', why, 'attempt', to_jsonb(a));
 END IF;

 -- Booked is now, by the clock that the booking itself has (accepted_at is this transaction's own time).
 address := public.task_address_from(now(), a.occurrence_start_at, w.permission->>'zone');
 free := public.task_free_until(g.cancellation_policy, now(), address, a.occurrence_start_at);
 UPDATE public."Gig" SET address_from = address WHERE id = g.id;
 UPDATE public."AgentAttempt" SET provider_state = 'confirmed', events = events || jsonb_build_array(jsonb_build_object('did', 'booked', 'at', to_jsonb(now()), 'free_until', to_jsonb(free), 'address_from', to_jsonb(address))) WHERE id = a.id;
 done := public.bind_paid_gig_acceptance((a.terms_snapshot->>'acceptance_id')::uuid, p.id);
 IF NOT done ? 'error' THEN done := public.finalize_paid_gig_acceptance_as_actor(g.id, b.id, a.user_id, p.id, a.user_id); END IF;
 -- Everything of this step or nothing: the next look asks again, and says why.
 IF done ? 'error' THEN RAISE EXCEPTION 'settle_task_hold: not booked (%)', done->>'error' USING ERRCODE = 'PT409'; END IF;
 -- The instruction has done what it was for. Were the booking called off in a minute, it would reserve the next one.
 UPDATE public."AgentRule" SET enabled = false, paused_reason = 'fulfilled', next_run_at = NULL, revision = revision + 1, updated_at = at WHERE id = r.id AND enabled;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = a.id;
 RETURN jsonb_build_object('done', true, 'booked', true, 'why', NULL, 'attempt', to_jsonb(a), 'gig', done->'gig', 'room_id', done->'room_id', 'free_until', free, 'address_from', address);
END $$;

-- What the poster or the helper wants while the bank is asked: kept with the attempt, and done by settle_task_hold and the server right after it. Answers whether the bank is being asked.
CREATE FUNCTION public.wish_of_task_hold(p_gig_id uuid, p_what text, p_by uuid, p_more jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt";
BEGIN
 IF p_what NOT IN ('cancel', 'withdraw', 'stop') THEN RAISE EXCEPTION 'wish_of_task_hold: %', p_what USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE provider_kind = 'pantopus_native' AND spend_category = 'home_service' AND terms_snapshot->>'gig_id' = p_gig_id::text AND reservation_state = 'reserved' AND dispatch_state = 'claiming' FOR UPDATE;
 IF a.id IS NULL THEN RETURN jsonb_build_object('asked', false); END IF;
 -- The poster's own, or the helper's own: nobody else has a say in it.
 IF p_by IS DISTINCT FROM (CASE p_what WHEN 'withdraw' THEN (a.terms_snapshot->>'helper_id')::uuid ELSE a.user_id END) THEN RETURN jsonb_build_object('asked', false); END IF;
 IF p_what = 'stop' THEN UPDATE public."AgentWatch" SET status = 'cancelled', updated_at = clock_timestamp() WHERE id = a.watch_id AND status = 'active';
 ELSIF NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "wish" && @.what == $what)', jsonb_build_object('what', p_what)) THEN
  UPDATE public."AgentAttempt" SET updated_at = clock_timestamp(), events = events || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('did', 'wish', 'what', p_what, 'at', to_jsonb(clock_timestamp()), 'more', p_more))) WHERE id = a.id;
 END IF;
 RETURN jsonb_build_object('asked', true, 'attempt_id', a.id);
END $$;

-- Something that happened with it, noted once: { did, at, … }. Answers whether it is new. What decides anything (asked, held, booked, ended) is written by the steps above and below alone.
CREATE FUNCTION public.note_task_hold(p_attempt_id uuid, p_did text, p_more jsonb DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
 IF p_did NOT IN ('refused', 'told', 'seen', 'reminded', 'helper_told', 'wish_done', 'rest_told', 'home_told', 'said', 'unknown') THEN RAISE EXCEPTION 'note_task_hold: %', p_did USING ERRCODE = '22023'; END IF;
 UPDATE public."AgentAttempt" SET updated_at = clock_timestamp(), events = events || jsonb_build_array(coalesce(p_more, '{}'::jsonb) || jsonb_build_object('did', p_did, 'at', to_jsonb(clock_timestamp())))
  WHERE id = p_attempt_id AND provider_kind = 'pantopus_native' AND spend_category = 'home_service' AND NOT jsonb_path_exists(events, '$[*] ? (@.did == $did)', jsonb_build_object('did', p_did));
 RETURN FOUND;
END $$;

-- ─── What becomes of it ────────────────────────────────────────────────────

/*
 The record follows the payment, whoever ended it: let go, charged, given back, or only a fee of it. A hold that the poster renews or places again is another one at the bank, chosen by them: with it
 this one ends (`theirs`), and from then on it is a booking by hand for the month, for "one open" and for the second look.
*/
CREATE FUNCTION public.follow_task_hold(p_attempt_id uuid, p public."Payment") RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a public."AgentAttempt"; now_is text; fee jsonb := p.metadata->'gig_fee'; at timestamptz := clock_timestamp(); charged boolean;
BEGIN
 now_is := CASE WHEN p.payment_status::text = 'canceled' THEN 'released' WHEN p.payment_status::text = 'refunded_full' THEN 'refunded'
  WHEN p.payment_status::text IN ('captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial') THEN 'settled' END;
 IF now_is IS NULL THEN RETURN; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND payment_id = p.id FOR UPDATE;
 IF a.id IS NULL THEN RETURN; END IF;
 charged := coalesce(fee->>'state' = 'captured', false);
 IF a.processor_payment_state = 'settled' AND p.payment_status::text = 'transferred' AND NOT jsonb_path_exists(a.events, '$[*] ? (@.did == "paid_out")') THEN
  UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'paid_out', 'at', to_jsonb(at))), updated_at = at WHERE id = a.id;
 END IF;
 IF a.processor_payment_state = now_is OR a.processor_payment_state IN ('released', 'refunded') THEN RETURN; END IF;
 UPDATE public."AgentAttempt" SET processor_payment_state = now_is, updated_at = at,
  processor_resolution_ref = CASE WHEN now_is IN ('released', 'refunded') THEN coalesce(p.stripe_payment_intent_id, p.id::text) ELSE processor_resolution_ref END,
  verified_return_cents = CASE WHEN now_is IN ('released', 'refunded') THEN reserved_cents WHEN charged THEN greatest(reserved_cents - (fee->>'fee_cents')::integer, 0) ELSE verified_return_cents END,
  reservation_state = CASE WHEN now_is IN ('released', 'refunded') THEN 'released' ELSE reservation_state END,
  provider_state = CASE WHEN now_is = 'settled' AND NOT charged THEN 'confirmed' ELSE 'cancelled' END,
  outcome_state = CASE WHEN now_is = 'settled' AND NOT charged THEN 'confirmed_happened' ELSE outcome_state END, outcome_source = CASE WHEN now_is = 'settled' AND NOT charged THEN 'user_confirmed' ELSE outcome_source END,
  outcome_recorded_at = CASE WHEN now_is = 'settled' AND NOT charged THEN at ELSE outcome_recorded_at END,
  events = events || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('did', CASE WHEN now_is = 'released' THEN 'let_go' WHEN now_is = 'refunded' THEN 'given_back' WHEN charged THEN 'fee' ELSE 'charged' END, 'at', to_jsonb(at), 'cents', CASE WHEN charged THEN fee->'fee_cents' ELSE to_jsonb(p.amount_total) END,
   'kind', CASE WHEN charged THEN fee->>'kind' END))) WHERE id = a.id;
END $$;
-- One way in for both, by what the attempt is for. (For a thing nothing changes: the trigger and settle_item_hold call the other one.)
CREATE OR REPLACE FUNCTION public.follow_item_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF NEW.gig_id IS NOT NULL AND EXISTS (SELECT FROM public."AgentAttempt" WHERE id = (NEW.metadata->>'agent_attempt_id')::uuid AND spend_category = 'home_service') THEN PERFORM public.follow_task_hold((NEW.metadata->>'agent_attempt_id')::uuid, NEW);
 ELSE PERFORM public.follow_item_hold((NEW.metadata->>'agent_attempt_id')::uuid, NEW); END IF;
 RETURN NULL;
END $$;
-- Another hold at the bank, by the poster's own tap (record_gig_hold_renewal, record_legacy_gig_authorization): theirs from here on, and read by them.
CREATE FUNCTION public.hand_over_task_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE number uuid := (OLD.metadata->>'agent_attempt_id')::uuid; at timestamptz := clock_timestamp();
BEGIN
 UPDATE public."AgentAttempt" SET reservation_state = 'released', processor_payment_state = CASE WHEN processor_payment_state = 'authorized' THEN 'released' ELSE processor_payment_state END, processor_resolution_ref = coalesce(processor_resolution_ref, OLD.stripe_payment_intent_id),
   verified_return_cents = reserved_cents, updated_at = at, events = events || CASE WHEN jsonb_path_exists(events, '$[*] ? (@.did == "seen")') THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('did', 'seen', 'at', to_jsonb(at), 'how', 'renewed')) END || jsonb_build_array(jsonb_build_object('did', 'theirs', 'at', to_jsonb(at)))
  WHERE id = number AND spend_category = 'home_service' AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "theirs")');
 IF FOUND THEN NEW.metadata := (NEW.metadata - 'agent_attempt_id') || jsonb_build_object('was_automatic', number); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hand_over_task_hold BEFORE UPDATE OF stripe_payment_intent_id ON public."Payment" FOR EACH ROW WHEN (OLD.gig_id IS NOT NULL AND OLD.metadata ? 'agent_attempt_id' AND OLD.stripe_payment_intent_id IS NOT NULL AND NEW.stripe_payment_intent_id IS DISTINCT FROM OLD.stripe_payment_intent_id)
 EXECUTE FUNCTION public.hand_over_task_hold();
-- When the bank's yes was written down, as for a thing.
CREATE TRIGGER note_task_hold_made BEFORE INSERT ON public."Payment" FOR EACH ROW WHEN (NEW.held_at IS NULL AND NEW.gig_id IS NOT NULL AND NEW.payment_status::text = 'authorized' AND NEW.metadata ? 'agent_attempt_id') EXECUTE FUNCTION public.note_item_hold();

-- Held, and it may not stay: before anybody is asked to let it go. Not once somebody is booked by it: that is ended by the ways every booking has.
CREATE FUNCTION public.release_task_hold(p_attempt_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE a public."AgentAttempt"; g public."Gig"; p public."Payment";
BEGIN
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND provider_kind = 'pantopus_native' AND spend_category = 'home_service';
 SELECT * INTO g FROM public."Gig" WHERE id = (a.terms_snapshot->>'gig_id')::uuid FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE metadata->>'agent_attempt_id' = a.id::text AND payment_status::text = 'authorized' ORDER BY created_at LIMIT 1 FOR UPDATE;
 IF p.id IS NULL THEN PERFORM public.close_task_checkout((a.terms_snapshot->>'acceptance_id')::uuid); RETURN jsonb_build_object('go', false, 'why', 'GONE'); END IF;
 IF g.payment_id = p.id THEN RETURN jsonb_build_object('go', false, 'why', 'BOOKED'); END IF;
 RETURN jsonb_build_object('go', true, 'payment_id', p.id);
END $$;

-- A new assignee has a new booking. A cancelled or finished booking can keep its helper in history.
-- If it ended before disclosure, the previous release time must never open the place later.
CREATE FUNCTION public.forget_address_from() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 IF NEW.accepted_by IS DISTINCT FROM OLD.accepted_by THEN
  NEW.address_from := NULL;
 ELSIF OLD.address_from IS NOT NULL AND (NEW.status IN ('cancelled', 'completed', 'open', 'draft') OR NEW.cancelled_at IS NOT NULL)
   AND least(clock_timestamp(), NEW.cancelled_at, NEW.worker_completed_at) <= OLD.address_from THEN
  NEW.address_from := 'infinity'::timestamptz;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER forget_address_from BEFORE UPDATE OF accepted_by, status, cancelled_at, worker_completed_at ON public."Gig"
 FOR EACH ROW WHEN (OLD.accepted_by IS NOT NULL) EXECUTE FUNCTION public.forget_address_from();

-- What only a task has ends its permission, but not the row that Pantopus itself opens for it (reserve_task_hold).
CREATE OR REPLACE FUNCTION public.end_permission_of_chosen_task() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE task uuid := CASE TG_TABLE_NAME WHEN 'GigBid' THEN (to_jsonb(NEW)->>'gig_id')::uuid ELSE (to_jsonb(NEW)->>'subject_id')::uuid END;
BEGIN
 IF current_setting('app.task_hold', true) IS DISTINCT FROM task::text THEN PERFORM public.end_task_permission(task); END IF;
 RETURN NULL;
END $$;

-- ─── What both read ────────────────────────────────────────────────────────

ALTER TABLE public."GigAcceptanceDelivery" DROP CONSTRAINT "GigAcceptanceDelivery_kind_check", ADD CONSTRAINT "GigAcceptanceDelivery_kind_check" CHECK (kind IN ('bid_accepted', 'bid_on_standby', 'payout_onboarding_nudge', 'bid_reserved'));
-- As in 20261229400050_bank_account_once_picked.sql. A booking that Pantopus made by itself reads differently: neither of the two picked, and the address comes later.
CREATE OR REPLACE FUNCTION public.materialize_paid_gig_acceptance(p_attempt_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE auto public."AgentAttempt"; t jsonb; did jsonb; price text; card text; a public."GigPaymentAcceptance"%ROWTYPE; g public."Gig"%ROWTYPE;
 room uuid; recipient record; event_id uuid; note_id uuid; note_title text; note_body text; note_icon text; note_link text; cents integer;
BEGIN
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id;
 SELECT * INTO g FROM public."Gig" WHERE id=a.gig_id FOR UPDATE;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=p_attempt_id FOR UPDATE;
 IF a.state IS DISTINCT FROM 'accepted' OR g.payment_id IS DISTINCT FROM a.payment_id
 OR g.accepted_by IS DISTINCT FROM a.payee_id OR g.user_id IS DISTINCT FROM a.payer_id THEN
 RAISE EXCEPTION 'Acceptance effects do not match the assignment' USING ERRCODE='PT409'; END IF;
 IF a.room_id IS NOT NULL THEN RETURN a.room_id; END IF;
 -- Its own words, from what was kept with it: who, when, for how much, and until when nobody has to do anything.
 SELECT * INTO auto FROM public."AgentAttempt" WHERE provider_kind='pantopus_native' AND spend_category='home_service' AND terms_snapshot->>'gig_id'=g.id::text AND terms_snapshot->>'acceptance_id'=a.id::text;
 IF auto.id IS NOT NULL THEN
  t:=auto.terms_snapshot; did:=jsonb_path_query_first(auto.events,'$[*] ? (@.did == "booked")');
  price:='$'||CASE WHEN a.amount%100=0 THEN to_char(a.amount/100,'FM999,990') ELSE to_char(a.amount/100.0,'FM999,990.00') END;
  card:=CASE lower(t->'card'->>'brand') WHEN 'visa' THEN 'Visa' WHEN 'mastercard' THEN 'Mastercard' WHEN 'amex' THEN 'American Express' WHEN 'american_express' THEN 'American Express' WHEN 'discover' THEN 'Discover' ELSE 'card' END||' ending in '||(t->'card'->>'last4');
 END IF;
 SELECT id INTO room FROM public."ChatRoom" WHERE gig_id=g.id AND type='gig' ORDER BY created_at,id LIMIT 1;
 IF room IS NULL THEN
  INSERT INTO public."ChatRoom"(type,gig_id,name) VALUES('gig',g.id,left('Gig: '||g.title,255)) RETURNING id INTO room;
 END IF;
 INSERT INTO public."ChatParticipant"(room_id,user_id,role,is_active) VALUES
 (room,a.payer_id,'owner',true),(room,a.payee_id,'member',true)
 ON CONFLICT(room_id,user_id) DO UPDATE SET is_active=true,left_at=NULL;
 IF NOT EXISTS(SELECT FROM public."ChatMessage" WHERE room_id=room AND metadata->>'acceptance_attempt_id'=a.id::text) THEN
  -- (Its poster didn't write it: then it is a line of the system.)
  INSERT INTO public."ChatMessage"(room_id,user_id,type,message,metadata)
  VALUES(room,a.payer_id,CASE WHEN auto.id IS NULL THEN 'gig_offer' ELSE 'system' END,CASE WHEN auto.id IS NULL THEN 'Offer accepted for "'||g.title||'" • Budget: $'||(a.amount/100.0)::numeric(12,2)||' • Open gig: /gigs/'||g.id
    ELSE 'Pantopus booked '||(t->>'helper_name')||' for '||(t->>'poster_name')||': '||g.title||', '||price||'.' END,
   jsonb_build_object('gigId',g.id,'gig_id',g.id,'title',g.title,'category',g.category,'status','assigned',
    'price',a.amount/100.0,'auto_generated',true,'acceptance_attempt_id',a.id));
 END IF;
 UPDATE public."GigPaymentAcceptance" SET room_id=room WHERE id=a.id;
 IF a.effects_preexisting THEN RETURN room; END IF;
 FOR recipient IN
  SELECT a.payee_id AS user_id,'bid_accepted'::text AS kind
  UNION SELECT a.payer_id,'bid_reserved' WHERE auto.id IS NOT NULL
  UNION SELECT b.user_id,'bid_on_standby' FROM public."GigBid" b
   WHERE b.gig_id=g.id AND b.status IN ('pending','countered') AND b.user_id<>a.payee_id
 LOOP
  event_id:=NULL;
  INSERT INTO public."GigAcceptanceDelivery"(acceptance_id,user_id,kind)
   VALUES(a.id,recipient.user_id,recipient.kind) ON CONFLICT DO NOTHING RETURNING id INTO event_id;
  IF event_id IS NULL THEN CONTINUE; END IF;
  note_link:='/gigs/'||g.id;
  IF recipient.kind='bid_accepted' AND auto.id IS NOT NULL THEN
   note_title:='Pantopus booked you for '||(t->>'poster_name')||': '||g.title; note_icon:='🎉';
   note_body:=(t->>'when')||', '||price||'. The money is held. Wait until '||public.near_words((did->>'address_from')::timestamptz,(did->>'at')::timestamptz,auto.local_timezone)||' before you prepare or leave: '||(t->>'poster_name')||' may still look at it. Can’t make it? You can leave it for free.';
   -- Asked for only now, as after a booking by hand: what waits for them is what is left after the fee.
   IF NOT EXISTS(SELECT FROM public."StripeAccount" WHERE user_id=a.payee_id AND payouts_enabled) THEN
    SELECT amount_to_payee INTO cents FROM public."Payment" WHERE id=a.payment_id;
    note_body:=note_body||' Add your bank account, so you can '||CASE WHEN cents>0 THEN 'get your $'||regexp_replace(to_char(cents/100.0,'FM999999990.00'),'\.00$','')||'.' ELSE 'be paid.' END;
   END IF;
  ELSIF recipient.kind='bid_reserved' THEN
   note_title:='I booked '||(t->>'helper_name')||': '||g.title; note_icon:='✅';
   note_body:=(t->>'when')||'. '||price||' is held on your '||card||', and you haven’t been charged. '||CASE WHEN t->>'policy'='flexible' THEN 'Canceling is free until the work starts.'
    ELSE 'Canceling this booking is free until the work starts, and canceling the whole task until '||public.near_words((did->>'free_until')::timestamptz,(did->>'at')::timestamptz,auto.local_timezone)||'.' END;
  ELSIF recipient.kind='bid_accepted' THEN
   note_title:='You were picked!'; note_body:='"'||g.title||'" is yours. Open the task to see the details.'; note_icon:='🎉';
   -- Asked for only now, and once: somebody who can't be paid out yet reads it here and on the task's page.
   IF NOT EXISTS(SELECT FROM public."StripeAccount" WHERE user_id=a.payee_id AND payouts_enabled) THEN
    SELECT amount_to_payee INTO cents FROM public."Payment" WHERE id=a.payment_id;
    note_body:='"'||g.title||'" is yours. Open the task and add your bank account, so you can '||CASE WHEN cents>0
     THEN 'get your $'||regexp_replace(to_char(cents/100.0,'FM999999990.00'),'\.00$','')||'.' ELSE 'be paid.' END;
   END IF;
  ELSE
   note_title:='Someone else was picked for "'||g.title||'"';
   note_body:='Your offer still stands until it lapses, in case plans change. You can take it back any time.'; note_icon:='⏳';
  END IF;
  INSERT INTO public."Notification"(user_id,type,title,body,icon,link,metadata,idempotency_key)
   VALUES(recipient.user_id,recipient.kind,note_title,note_body,note_icon,note_link,
    jsonb_build_object('gig_id',g.id,'acceptance_attempt_id',a.id,'address_unlocked',recipient.kind='bid_accepted' AND auto.id IS NULL),
    'gig-acceptance:'||event_id) RETURNING id INTO note_id;
  UPDATE public."GigAcceptanceDelivery" SET notification_id=note_id WHERE id=event_id;
 END LOOP;
 RETURN room;
END $function$;
-- As in 20260922020200_paid_gig_recovery_delivery.sql, with the notice of the poster, who didn't book by a tap.
CREATE OR REPLACE FUNCTION public.read_gig_acceptance_delivery(p_id uuid, p_lease_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE event public."GigAcceptanceDelivery"%ROWTYPE; a public."GigPaymentAcceptance"%ROWTYPE;
 g public."Gig"%ROWTYPE; note public."Notification"%ROWTYPE; eligible boolean;
BEGIN
 SELECT * INTO event FROM public."GigAcceptanceDelivery" WHERE id=p_id AND lease_id=p_lease_id AND state='processing'
  AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','LEASE_LOST'); END IF;
 SELECT * INTO a FROM public."GigPaymentAcceptance" WHERE id=event.acceptance_id;
 SELECT * INTO g FROM public."Gig" WHERE id=a.gig_id;
 SELECT * INTO note FROM public."Notification" WHERE id=event.notification_id AND user_id=event.user_id;
 eligible:=note.id IS NOT NULL AND a.state='accepted' AND g.payment_id=a.payment_id AND g.accepted_by=a.payee_id
  AND g.user_id=a.payer_id AND g.status IN ('assigned','in_progress','completed');
 IF event.kind='bid_on_standby' THEN
  eligible:=eligible AND EXISTS(SELECT FROM public."GigBid" WHERE gig_id=g.id AND user_id=event.user_id AND status IN ('pending','countered'));
 ELSE
  eligible:=eligible AND event.user_id=CASE event.kind WHEN 'bid_reserved' THEN a.payer_id ELSE a.payee_id END AND EXISTS(SELECT FROM public."ChatParticipant"
   WHERE room_id=a.room_id AND user_id=event.user_id AND is_active);
 END IF;
 IF event.kind='payout_onboarding_nudge' THEN
  eligible:=eligible AND NOT EXISTS(SELECT FROM public."StripeAccount" WHERE user_id=event.user_id AND stripe_account_id IS NOT NULL);
 END IF;
 RETURN jsonb_build_object('eligible',coalesce(eligible,false),'notification',CASE WHEN eligible THEN to_jsonb(note) ELSE NULL END);
END $$;

REVOKE ALL ON FUNCTION public.clock_words(timestamptz, text), public.near_words(timestamptz, timestamptz, text), public.task_address_from(timestamptz, timestamptz, text), public.task_free_until(text, timestamptz, timestamptz, timestamptz), public.gig_bid_is_whole(public."Gig", public."GigBid"),
 public.task_hours_agreed(public."Gig", public."GigBid"), public.helper_wrote_since(public."Gig", uuid, timestamptz), public.helper_is_free(uuid, uuid, tstzrange), public.helper_cannot_be_paid(uuid), public.helper_rests_until(uuid, timestamptz), public.reserve_task_hold(uuid, uuid, timestamptz, integer, text, jsonb, uuid[], jsonb), public.close_task_checkout(uuid),
 public.settle_task_hold(uuid, text, uuid, text, text, uuid[], jsonb), public.wish_of_task_hold(uuid, text, uuid, jsonb), public.note_task_hold(uuid, text, jsonb), public.follow_task_hold(uuid, public."Payment"), public.hand_over_task_hold(), public.release_task_hold(uuid), public.forget_address_from(),
 public.person_card_month(uuid, text, timestamptz, uuid, uuid[], uuid[]), public.follow_item_hold(), public.end_permission_of_chosen_task(), public.materialize_paid_gig_acceptance(uuid), public.read_gig_acceptance_delivery(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clock_words(timestamptz, text), public.near_words(timestamptz, timestamptz, text), public.task_address_from(timestamptz, timestamptz, text), public.task_free_until(text, timestamptz, timestamptz, timestamptz), public.gig_bid_is_whole(public."Gig", public."GigBid"),
 public.task_hours_agreed(public."Gig", public."GigBid"), public.helper_wrote_since(public."Gig", uuid, timestamptz), public.helper_is_free(uuid, uuid, tstzrange), public.helper_cannot_be_paid(uuid), public.helper_rests_until(uuid, timestamptz), public.reserve_task_hold(uuid, uuid, timestamptz, integer, text, jsonb, uuid[], jsonb), public.close_task_checkout(uuid),
 public.settle_task_hold(uuid, text, uuid, text, text, uuid[], jsonb), public.wish_of_task_hold(uuid, text, uuid, jsonb), public.note_task_hold(uuid, text, jsonb), public.follow_task_hold(uuid, public."Payment"), public.release_task_hold(uuid),
 public.person_card_month(uuid, text, timestamptz, uuid, uuid[], uuid[]), public.read_gig_acceptance_delivery(uuid, uuid) TO service_role;
COMMIT;
