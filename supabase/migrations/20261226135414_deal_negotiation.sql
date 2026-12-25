-- Backwards compatible: yes. Three new server-only tables, their functions, and triggers that note what is booked by hand. No
-- existing column, row or check changes, and the deployed backend neither reads nor writes any of it. Apply after
-- 20261226020000_deal_agent_pilot.sql and before the backend that uses it. The new tables rest on the founder's word of
-- December 25, 2026 ("you don't need to ask me for permission anymore"); what they hold and why: docs/product/deal-agent/04-storage-proposal.md.
-- To take it back: drop the seven triggers, the functions and the three tables. Nothing that exists depends on them.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. One negotiation between two people about one thing. Nothing in it is binding: a bid, a booking and a payment stay where they are.
CREATE TABLE public."DealThread" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN ('gig', 'listing')),
  subject_id uuid NOT NULL,
  -- Emptied when the account goes; only a thread that led to a booking outlives an account.
  opener_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  responder_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  owner_side text NOT NULL CHECK (owner_side IN ('opener', 'responder')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'agreed', 'committed', 'passed', 'expired', 'closed')),
  -- Why it ended, for the server's words. Someone who was blocked reads the same neutral line as anyone else.
  ended_reason text CHECK (ended_reason IN ('passed', 'expired', 'blocked', 'subject_closed', 'taken', 'booked', 'by_hand', 'hours_taken')),
  -- The newest step. Every write names the one it read.
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  turns_used smallint NOT NULL DEFAULT 0 CHECK (turns_used BETWEEN 0 AND 4),
  agreed_revision integer,
  expires_at timestamptz NOT NULL,
  -- When that person took over by hand: Pantopus writes nothing more for them here.
  manual_opener_at timestamptz,
  manual_responder_at timestamptz,
  -- The newest step each side's instruction has looked at, so that nothing is worked out twice.
  looked_opener integer NOT NULL DEFAULT 0,
  looked_responder integer NOT NULL DEFAULT 0,
  -- What the two were told of: the newest step, and the end when nobody tapped it. A notice someone deleted then never comes back.
  told_revision integer NOT NULL DEFAULT 0,
  told_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deal_thread_two_people CHECK (opener_id IS DISTINCT FROM responder_id OR opener_id IS NULL),
  CONSTRAINT deal_thread_agreed CHECK (state NOT IN ('agreed', 'committed') OR agreed_revision IS NOT NULL)
);
-- One for a pair and a subject, for good, whoever began: opening it again can't start the count again.
CREATE UNIQUE INDEX deal_thread_pair ON public."DealThread" (subject_kind, subject_id, least(opener_id, responder_id), greatest(opener_id, responder_id))
  WHERE opener_id IS NOT NULL AND responder_id IS NOT NULL;
CREATE INDEX deal_thread_subject_idx ON public."DealThread" (subject_kind, subject_id);
CREATE INDEX deal_thread_opener_idx ON public."DealThread" (opener_id, updated_at DESC);
CREATE INDEX deal_thread_responder_idx ON public."DealThread" (responder_id, updated_at DESC);
CREATE INDEX deal_thread_live_idx ON public."DealThread" (expires_at) WHERE state IN ('open', 'agreed');

-- What a step may hold: these keys and nothing else. No words of a person, no limit, no address (design page 10).
CREATE FUNCTION public.deal_terms_ok(p_intent text, p_terms jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
 SELECT CASE
  WHEN p_terms IS NULL OR jsonb_typeof(p_terms) <> 'object' THEN false
  WHEN p_intent IN ('agree', 'pass') THEN p_terms = '{}'::jsonb
  WHEN p_intent = 'question' THEN p_terms - ARRAY['schema', 'ask'] = '{}'::jsonb AND coalesce(jsonb_typeof(p_terms->'ask') = 'array', false)
   AND jsonb_array_length(p_terms->'ask') BETWEEN 1 AND 8
   AND NOT jsonb_path_exists(p_terms, '$.ask[*] ? (@.type() != "object" || !(@.kind == "scope" || @.kind == "supplies" || @.kind == "time" || @.kind == "duration"))')
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'ask') a WHERE a - ARRAY['kind', 'key'] <> '{}'::jsonb)
  ELSE p_terms - ARRAY['schema', 'currency', 'total_cents', 'duration_minutes', 'window', 'answers', 'extras', 'reason_codes'] = '{}'::jsonb
   AND p_terms->>'currency' = 'USD'
   AND coalesce(p_terms->>'total_cents' ~ '^[1-9][0-9]{1,7}$', false)
   AND (jsonb_typeof(p_terms->'duration_minutes') = 'null' OR coalesce(p_terms->>'duration_minutes' ~ '^[1-9][0-9]{0,3}$', false))
   AND (jsonb_typeof(p_terms->'window') = 'null' OR coalesce((p_terms->'window') - ARRAY['start', 'end', 'zone'] = '{}'::jsonb
     AND (p_terms->'window') ?& ARRAY['start', 'end', 'zone'], false))
   AND coalesce(jsonb_typeof(p_terms->'answers') = 'array' AND jsonb_typeof(p_terms->'extras') = 'array' AND jsonb_typeof(p_terms->'reason_codes') = 'array', false)
   AND jsonb_array_length(p_terms->'answers') <= 6 AND jsonb_array_length(p_terms->'extras') <= 4 AND jsonb_array_length(p_terms->'reason_codes') <= 8
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'answers') a WHERE a - ARRAY['key', 'answer'] <> '{}'::jsonb
     OR a->>'answer' IS NULL OR a->>'answer' NOT IN ('included', 'excluded', 'poster', 'unsure'))
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'extras') a WHERE a - ARRAY['key', 'quantity', 'payer', 'amount_cents'] <> '{}'::jsonb)
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_terms->'reason_codes') a WHERE coalesce(a #>> '{}' !~ '^[A-Z_]{3,40}$', true))
 END
$$;

-- Each step of a negotiation, written once: an offer, a question about what an offer leaves open, its answer, a yes, a pass.
-- Only an offer has a turn. An answer is the offer it completes with the open points filled in, so the newest offer or answer is
-- always everything that is on the table.
CREATE TABLE public."DealProposal" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public."DealThread"(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision >= 1),
  replaces integer,
  intent text NOT NULL CHECK (intent IN ('proposal', 'question', 'answer', 'agree', 'pass')),
  turn smallint CHECK (turn BETWEEN 1 AND 4),
  sender_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  side text NOT NULL CHECK (side IN ('opener', 'responder')),
  -- bid: the bid a helper had already sent by hand, which the first offer answers.
  origin text NOT NULL CHECK (origin IN ('person', 'agent', 'bid')),
  -- Which instruction sent it, and as it stood. No foreign key on purpose: deleting an instruction changes no step.
  rule_id uuid,
  rule_revision integer,
  terms jsonb NOT NULL,
  terms_digest text NOT NULL CHECK (char_length(terms_digest) BETWEEN 1 AND 64),
  facts_version integer NOT NULL,
  request_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deal_proposal_revision UNIQUE (thread_id, revision),
  CONSTRAINT deal_proposal_turn UNIQUE (thread_id, turn),
  CONSTRAINT deal_proposal_request UNIQUE (sender_id, request_id),
  CONSTRAINT deal_proposal_has_turn CHECK ((intent = 'proposal') = (turn IS NOT NULL)),
  CONSTRAINT deal_proposal_agent CHECK ((origin = 'agent') = (rule_id IS NOT NULL AND rule_revision IS NOT NULL)),
  CONSTRAINT deal_proposal_terms CHECK (public.deal_terms_ok(intent, terms))
);
CREATE UNIQUE INDEX deal_proposal_no_repeat ON public."DealProposal" (thread_id, terms_digest) WHERE intent = 'proposal';
CREATE INDEX deal_proposal_sender_idx ON public."DealProposal" (sender_id, created_at DESC);
CREATE INDEX deal_proposal_rule_idx ON public."DealProposal" (rule_id, created_at DESC) WHERE rule_id IS NOT NULL;

-- 2. What is spoken for: one purchase for one goal, one person for one task or item, one job for these hours.
CREATE TABLE public."DealClaim" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  kind text NOT NULL CHECK (kind IN ('goal', 'item', 'slot')),
  claimant_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  rule_id uuid,
  subject_kind text NOT NULL CHECK (subject_kind IN ('gig', 'listing')),
  subject_id uuid NOT NULL,
  -- A slot's hours, half-open, with the time between jobs once, after the end: two jobs then keep it whichever is first.
  during tstzrange,
  -- What a person books by hand is never refused here, only noted. What Pantopus holds overlaps nothing.
  by_hand boolean NOT NULL DEFAULT false,
  lane int8range GENERATED ALWAYS AS (CASE WHEN by_hand THEN int8range(seq, seq, '[]') ELSE int8range(NULL, NULL) END) STORED,
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'firm', 'released')),
  thread_id uuid REFERENCES public."DealThread"(id) ON DELETE SET NULL,
  proposal_revision integer,
  operation_id uuid,
  -- Only a held one without a payment behind it can run out.
  expires_at timestamptz,
  bid_id uuid,
  offer_id uuid,
  payment_id uuid,
  released_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deal_claim_goal_rule CHECK (kind <> 'goal' OR rule_id IS NOT NULL),
  CONSTRAINT deal_claim_slot_hours CHECK ((kind = 'slot') = (during IS NOT NULL) AND (during IS NULL OR NOT isempty(during))),
  CONSTRAINT deal_claim_slot EXCLUDE USING gist (claimant_id WITH =, lane WITH &&, during WITH &&) WHERE (kind = 'slot' AND state <> 'released')
);
CREATE UNIQUE INDEX deal_claim_goal ON public."DealClaim" (rule_id) WHERE kind = 'goal' AND state <> 'released';
CREATE UNIQUE INDEX deal_claim_item ON public."DealClaim" (subject_kind, subject_id) WHERE kind = 'item' AND state <> 'released';
CREATE INDEX deal_claim_thread_idx ON public."DealClaim" (thread_id) WHERE state <> 'released';
CREATE INDEX deal_claim_bid_idx ON public."DealClaim" (bid_id) WHERE bid_id IS NOT NULL AND state <> 'released';
CREATE INDEX deal_claim_claimant_idx ON public."DealClaim" (claimant_id);
CREATE INDEX deal_claim_runs_out_idx ON public."DealClaim" (expires_at) WHERE state = 'held' AND expires_at IS NOT NULL;

-- Server-only. The backend reads, and writes through the functions below; it may delete whole threads and old claims.
ALTER TABLE public."DealThread" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DealProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DealClaim" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."DealThread", public."DealProposal", public."DealClaim" FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON public."DealThread", public."DealClaim" TO service_role;
GRANT SELECT ON public."DealProposal" TO service_role;
GRANT UPDATE (looked_opener, looked_responder, told_revision, told_end) ON public."DealThread" TO service_role;
COMMENT ON TABLE public."DealThread" IS 'Deal agent, phase 3: one nonbinding negotiation between two people about one task or listing. Server-only.';
COMMENT ON TABLE public."DealProposal" IS 'Deal agent, phase 3: each step of a negotiation, never changed. Server-only.';
COMMENT ON TABLE public."DealClaim" IS 'Deal agent, phase 3: what is spoken for, by Pantopus or by hand. Server-only.';

-- A step is final. Only the name behind it goes, with the account.
CREATE FUNCTION public.deal_proposal_is_final() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
  IF EXISTS (SELECT FROM public."DealThread" WHERE id = OLD.thread_id) THEN RAISE EXCEPTION 'DEAL_PROPOSAL_FINAL' USING ERRCODE = '23514'; END IF;
  RETURN OLD;
 END IF;
 IF NEW.sender_id IS NULL AND OLD.sender_id IS NOT NULL AND to_jsonb(NEW) - 'sender_id' = to_jsonb(OLD) - 'sender_id'
   AND NOT EXISTS (SELECT FROM public."User" WHERE id = OLD.sender_id) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'DEAL_PROPOSAL_FINAL' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER deal_proposal_is_final BEFORE UPDATE OR DELETE ON public."DealProposal"
 FOR EACH ROW EXECUTE FUNCTION public.deal_proposal_is_final();

-- An account that goes takes its negotiations along, but for those that led to a booking: there only the name goes.
CREATE FUNCTION public.remove_deal_threads_of_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 DELETE FROM public."DealThread" WHERE (opener_id = OLD.id OR responder_id = OLD.id) AND state <> 'committed';
 RETURN OLD;
END $$;
CREATE TRIGGER remove_deal_threads_of_user BEFORE DELETE ON public."User"
 FOR EACH ROW EXECUTE FUNCTION public.remove_deal_threads_of_user();

-- 3. Small questions the functions share.

-- When a task stops being something to talk about: its deadline or its start, whichever is first. NULL: neither is set.
CREATE FUNCTION public.deal_gig_ends(g public."Gig") RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT least(g.deadline, coalesce(g.time_window_start, g.scheduled_start))
$$;

-- Whether the poster named the price (set price, Need now), as priceStyle in backend/services/gigPriceRules.js: nothing to discuss then.
CREATE FUNCTION public.deal_gig_is_fixed(g public."Gig") RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(g.engagement_mode = 'instant_accept' OR (g.engagement_mode IS DISTINCT FROM 'quotes' AND g.price > 0 AND coalesce(g.pay_type::text, '') NOT IN ('offers', 'hourly')), false)
$$;

-- The hours a booked task takes: the bid's own, else the task's start and length (one hour when it isn't said). NULL: no day.
CREATE FUNCTION public.deal_gig_hours(g public."Gig", b public."GigBid") RETURNS tstzrange
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT CASE
  WHEN b.starts_at IS NOT NULL AND b.ends_at > b.starts_at THEN tstzrange(b.starts_at, b.ends_at, '[)')
  WHEN coalesce(g.scheduled_start, g.time_window_start) IS NOT NULL THEN tstzrange(coalesce(g.scheduled_start, g.time_window_start),
    coalesce(g.scheduled_start, g.time_window_start) + make_interval(secs => 3600 * CASE WHEN g.estimated_duration > 0 THEN least(g.estimated_duration, 240) ELSE 1 END), '[)')
 END
$$;

-- Whether a bid says exactly what was agreed: the total, the hours, every answer and every extra.
CREATE FUNCTION public.deal_bid_is_as_agreed(p_terms jsonb, b public."GigBid") RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT coalesce(round(b.bid_amount * 100)::bigint = (p_terms->>'total_cents')::bigint, false)
  AND b.starts_at IS NOT DISTINCT FROM (p_terms->'window'->>'start')::timestamptz
  AND b.ends_at IS NOT DISTINCT FROM (p_terms->'window'->>'end')::timestamptz
  AND (SELECT coalesce(jsonb_object_agg(a->>'key', a->>'answer'), '{}'::jsonb) FROM jsonb_array_elements(p_terms->'answers') a)
    = (SELECT coalesce(jsonb_object_agg(a->>'key', CASE WHEN a->>'by' = 'poster' THEN 'poster' ELSE a->>'answer' END), '{}'::jsonb) FROM jsonb_array_elements(coalesce(b.scope->'answers', '[]'::jsonb)) a)
  AND (SELECT coalesce(jsonb_object_agg(e->>'key', jsonb_build_array(e->'quantity', e->'amount_cents')), '{}'::jsonb) FROM jsonb_array_elements(p_terms->'extras') e)
    = (SELECT coalesce(jsonb_object_agg(e->>'key', jsonb_build_array(e->'quantity', e->'amount_cents')), '{}'::jsonb) FROM jsonb_array_elements(coalesce(b.scope->'extras', '[]'::jsonb)) e)
$$;

-- Whether an instruction may act right now: on, not past its end, as it was read, for negotiating, and its owner hasn't paused everything.
-- The rows stay locked until the step is written, so a pause that comes first wins and one that comes later stops the next step.
CREATE FUNCTION public.deal_rule_may_act(p_rule_id uuid, p_rule_revision integer, p_subject_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public."AgentRule"; paused timestamptz;
BEGIN
 SELECT * INTO r FROM public."AgentRule" WHERE id = p_rule_id AND kind = 'deal' FOR SHARE;
 IF NOT FOUND OR NOT r.enabled OR r.revision <> p_rule_revision OR r.ends_at <= clock_timestamp()
   OR r.config->>'level' IS DISTINCT FROM 'negotiate' THEN RETURN false; END IF;
 IF r.config->>'role' = 'poster' AND r.config->>'gig_id' IS DISTINCT FROM p_subject_id::text THEN RETURN false; END IF;
 SELECT autopilot_paused_at INTO paused FROM public."UserNotificationPreferences" WHERE user_id = r.user_id FOR SHARE;
 RETURN paused IS NULL;
END $$;

-- Whether a poster's instruction was read for the task as it is now. Asked under the task's lock: a change that came first wins.
CREATE FUNCTION public.deal_rule_is_current(p_rule_id uuid, g public."Gig") RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT EXISTS (SELECT FROM public."AgentRule" r WHERE r.id = p_rule_id AND (r.config->>'role' <> 'poster' OR r.config->>'scope_version' = g.scope_version::text))
$$;

-- 4. Claims.

-- Lets go of claims and says why. Never one with a payment behind it: that is the acceptance's to settle.
CREATE FUNCTION public.deal_let_go(p_claims uuid[], p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
 UPDATE public."DealClaim" c SET state = 'released', released_reason = p_reason, updated_at = clock_timestamp()
  WHERE c.id = ANY(p_claims) AND c.state <> 'released'
   AND NOT EXISTS (SELECT FROM public."GigPaymentAcceptance" a WHERE a.bid_id = c.bid_id AND a.state IN ('initializing', 'pending', 'canceling'));
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n;
END $$;

-- Ends a negotiation that isn't over yet and lets go of what it held.
CREATE FUNCTION public.deal_end_thread(p_thread_id uuid, p_state text, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 UPDATE public."DealThread" SET state = p_state, ended_reason = p_reason, updated_at = clock_timestamp()
  WHERE id = p_thread_id AND state IN ('open', 'agreed');
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE thread_id = p_thread_id AND state = 'held' AND bid_id IS NULL), p_reason);
 RETURN true;
END $$;

-- Notes hours that are a person's own doing. It never refuses. Once they are booked (p_booked), what Pantopus only held for those hours
-- gives way and its negotiation ends; before that both stay, and the hours that are held already are not noted twice.
CREATE FUNCTION public.deal_note_hours(p_claimant uuid, p_subject_id uuid, p_during tstzrange, p_state text, p_bid_id uuid, p_thread_id uuid, p_booked boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE other record;
BEGIN
 IF p_during IS NULL OR isempty(p_during) THEN RETURN; END IF;
 FOR attempt IN 1..3 LOOP
  IF p_booked THEN
   FOR other IN SELECT id, thread_id FROM public."DealClaim" WHERE claimant_id = p_claimant AND kind = 'slot' AND state = 'held' AND NOT by_hand
     AND during && p_during AND subject_id <> p_subject_id ORDER BY thread_id, id LOOP
    -- The negotiation first, then what it holds: the order every other function locks them in.
    IF other.thread_id IS NOT NULL THEN PERFORM public.deal_end_thread(other.thread_id, 'closed', 'hours_taken'); END IF;
    PERFORM public.deal_let_go(ARRAY[other.id], 'hours_taken');
   END LOOP;
  END IF;
  BEGIN
   INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, during, by_hand, state, thread_id, bid_id)
    VALUES ('slot', p_claimant, 'gig', p_subject_id, p_during, true, p_state, p_thread_id, p_bid_id);
   RETURN;
  EXCEPTION WHEN exclusion_violation THEN
   IF NOT p_booked THEN RETURN; END IF; -- Else held in the same moment: look again, and it gives way.
  END;
 END LOOP;
END $$;

-- Takes what an agreement needs, all or nothing: the task, the poster's goal, the helper's hours. The same operation again answers
-- with what it took. Called inside answer_deal, and by itself once a later phase commits.
-- p_helper_answers: the yes is the helper's own, by hand or by p_helper_rule; else their last step says whose doing it is.
CREATE FUNCTION public.claim_deal(p_thread_id uuid, p_expected_revision integer, p_operation_id uuid, p_expires_at timestamptz, p_helper_answers boolean DEFAULT false, p_helper_rule uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE t public."DealThread"; g public."Gig"; offer public."DealProposal"; helper uuid; goal uuid; hours tstzrange; near tstzrange; speaks uuid; automatic boolean; buffer integer; failed text; subject uuid; no_bid public."GigBid";
BEGIN
 SELECT subject_id INTO subject FROM public."DealThread" WHERE id = p_thread_id AND subject_kind = 'gig';
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = subject FOR UPDATE;
 SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id FOR UPDATE;
 IF EXISTS (SELECT FROM public."DealClaim" WHERE operation_id = p_operation_id) THEN
  IF EXISTS (SELECT FROM public."DealClaim" WHERE operation_id = p_operation_id AND thread_id IS DISTINCT FROM t.id) THEN RETURN jsonb_build_object('error', 'REQUEST_REUSED'); END IF;
  RETURN jsonb_build_object('claims', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.kind) FROM public."DealClaim" c WHERE c.operation_id = p_operation_id), 'reused', true);
 END IF;
 IF t.state NOT IN ('open', 'agreed') THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
 IF t.revision <> p_expected_revision THEN RETURN jsonb_build_object('error', 'STALE'); END IF;
 IF g.status IS DISTINCT FROM 'open' THEN RETURN jsonb_build_object('error', 'TAKEN'); END IF;
 SELECT * INTO offer FROM public."DealProposal" WHERE thread_id = t.id AND intent IN ('proposal', 'answer') ORDER BY revision DESC LIMIT 1;
 helper := CASE WHEN t.owner_side = 'opener' THEN t.responder_id ELSE t.opener_id END;
 -- The poster's instruction, if one spoke here, and whether the helper's did. Of the helper's only the time between jobs is read.
 SELECT rule_id INTO goal FROM public."DealProposal" WHERE thread_id = t.id AND side = t.owner_side AND rule_id IS NOT NULL ORDER BY revision DESC LIMIT 1;
 IF p_helper_answers THEN speaks := p_helper_rule;
 ELSE SELECT rule_id INTO speaks FROM public."DealProposal" WHERE thread_id = t.id AND side <> t.owner_side AND intent IN ('proposal', 'answer', 'agree') ORDER BY revision DESC LIMIT 1; END IF;
 automatic := speaks IS NOT NULL;
 SELECT CASE WHEN r.config->>'buffer_minutes' ~ '^[0-9]{1,3}$' THEN (r.config->>'buffer_minutes')::integer END INTO buffer FROM public."AgentRule" r WHERE r.id = speaks;
 buffer := coalesce(buffer, 0);
 -- The hours of the offer; without any, the task's own, when it has a fixed start.
 IF jsonb_typeof(offer.terms->'window') = 'object' THEN hours := tstzrange((offer.terms->'window'->>'start')::timestamptz, (offer.terms->'window'->>'end')::timestamptz, '[)');
 ELSIF g.time_window_end IS NULL THEN hours := public.deal_gig_hours(g, no_bid); END IF;
 IF hours IS NOT NULL THEN
  near := tstzrange(lower(hours) - make_interval(mins => buffer), upper(hours) + make_interval(mins => buffer), '[)');
  hours := tstzrange(lower(hours), upper(hours) + make_interval(mins => buffer), '[)');
 END IF;
 -- What ran out without a payment behind it holds nothing any more.
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state = 'held' AND expires_at <= clock_timestamp()
   AND ((subject_kind = 'gig' AND subject_id = g.id) OR (kind = 'slot' AND claimant_id = helper) OR (goal IS NOT NULL AND rule_id = goal))), 'expired');
 BEGIN
  failed := 'TAKEN';
  INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, thread_id, proposal_revision, operation_id, expires_at)
   VALUES ('item', helper, 'gig', g.id, t.id, offer.revision, p_operation_id, p_expires_at);
  IF goal IS NOT NULL THEN
   INSERT INTO public."DealClaim" (kind, claimant_id, rule_id, subject_kind, subject_id, thread_id, proposal_revision, operation_id, expires_at)
    VALUES ('goal', g.user_id, goal, 'gig', g.id, t.id, offer.revision, p_operation_id, p_expires_at);
  END IF;
  IF hours IS NOT NULL THEN
   failed := 'HOURS_TAKEN';
   -- Booked by hand before any claim was kept, or moved since: the tasks themselves say so.
   -- With the time between jobs on both sides of theirs: what is booked by hand is noted without one.
   IF automatic AND (EXISTS (SELECT FROM public."Gig" o LEFT JOIN public."GigBid" b ON b.gig_id = o.id AND b.user_id = helper AND b.status IN ('accepted', 'assigned')
     WHERE o.accepted_by = helper AND o.id <> g.id AND o.status IN ('assigned', 'in_progress') AND public.deal_gig_hours(o, b) && near)
    OR EXISTS (SELECT FROM public."DealClaim" c WHERE c.claimant_id = helper AND c.kind = 'slot' AND c.state <> 'released' AND c.by_hand AND c.subject_id <> g.id AND c.during && near)) THEN
    RAISE EXCEPTION 'hours' USING ERRCODE = '23P01';
   END IF;
   IF automatic THEN
    INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, during, thread_id, proposal_revision, operation_id, expires_at)
     VALUES ('slot', helper, 'gig', g.id, hours, t.id, offer.revision, p_operation_id, p_expires_at);
   ELSE
    PERFORM public.deal_note_hours(helper, g.id, hours, 'held', NULL, t.id, false);
    UPDATE public."DealClaim" SET proposal_revision = offer.revision, operation_id = p_operation_id, expires_at = p_expires_at
     WHERE thread_id = t.id AND kind = 'slot' AND state = 'held' AND operation_id IS NULL;
   END IF;
  END IF;
 EXCEPTION WHEN unique_violation OR exclusion_violation THEN RETURN jsonb_build_object('error', failed);
 END;
 RETURN jsonb_build_object('claims', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.kind) FROM public."DealClaim" c WHERE c.operation_id = p_operation_id), 'reused', false);
END $$;

-- Lets one claim go after a pass, a withdrawal or an end that was checked. One whose payment isn't known to be over stays.
CREATE FUNCTION public.release_deal_claim(p_claim_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE c public."DealClaim";
BEGIN
 SELECT * INTO c FROM public."DealClaim" WHERE id = p_claim_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF c.state = 'released' THEN RETURN jsonb_build_object('released', true, 'reused', true); END IF;
 IF c.bid_id IS NOT NULL AND EXISTS (SELECT FROM public."GigBid" WHERE id = c.bid_id AND status IN ('pending_payment', 'accepted', 'assigned')) THEN
  RETURN jsonb_build_object('error', 'PAYMENT_UNSETTLED');
 END IF;
 IF public.deal_let_go(ARRAY[c.id], left(p_reason, 40)) = 0 THEN RETURN jsonb_build_object('error', 'PAYMENT_UNSETTLED'); END IF;
 RETURN jsonb_build_object('released', true, 'reused', false);
END $$;

-- 5. The negotiation. Locks, always in this order: the sender's own instruction, the task, the helper's bid, the thread, claims.

-- What both functions check of a task and its two people before a step. NULL: go ahead.
CREATE FUNCTION public.deal_gig_refusal(g public."Gig", p_helper uuid, p_facts_version integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
 IF g.status IS DISTINCT FROM 'open' OR coalesce(g.deadline <= clock_timestamp(), false) THEN RETURN 'CLOSED'; END IF;
 IF coalesce(public.deal_gig_ends(g) <= clock_timestamp(), false) THEN RETURN 'STARTED'; END IF;
 IF public.deal_gig_is_fixed(g) THEN RETURN 'NO_COUNTER'; END IF;
 IF EXISTS (SELECT FROM public."UserBlock" WHERE (blocker_user_id = g.user_id AND blocked_user_id = p_helper) OR (blocker_user_id = p_helper AND blocked_user_id = g.user_id)) THEN RETURN 'BLOCKED'; END IF;
 IF g.scope_version <> p_facts_version THEN RETURN 'FACTS_CHANGED'; END IF;
 RETURN NULL;
END $$;

-- Writes one offer, question or answer. p_expected_revision 0 opens the thread: a helper with a first offer, or the poster with an answer
-- to a bid that waits (p_opening: { bid_id, bid_updated_at, terms, digest }), which then counts as the helper's first turn.
-- It never writes a bid.
CREATE FUNCTION public.propose_deal(
  p_subject_kind text, p_subject_id uuid, p_sender uuid, p_counterparty uuid, p_expected_revision integer, p_request_id uuid, p_intent text,
  p_terms jsonb, p_digest text, p_facts_version integer, p_expires_at timestamptz, p_rule_id uuid DEFAULT NULL, p_rule_revision integer DEFAULT NULL, p_opening jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE g public."Gig"; b public."GigBid"; t public."DealThread"; last public."DealProposal"; done public."DealProposal"; made public."DealProposal";
 helper uuid; owns boolean; mine text; refusal text; has_bid boolean; new_turn smallint; ends timestamptz; starts timestamptz;
BEGIN
 IF p_subject_kind <> 'gig' OR p_intent NOT IN ('proposal', 'question', 'answer') THEN RETURN jsonb_build_object('error', 'NOT_SUPPORTED'); END IF;
 IF p_rule_id IS NOT NULL AND NOT public.deal_rule_may_act(p_rule_id, p_rule_revision, p_subject_id) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = p_subject_id FOR UPDATE;
 IF NOT FOUND OR p_sender = p_counterparty OR g.user_id NOT IN (p_sender, p_counterparty) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 owns := g.user_id = p_sender;
 helper := CASE WHEN owns THEN p_counterparty ELSE p_sender END;
 SELECT * INTO b FROM public."GigBid" WHERE gig_id = g.id AND user_id = helper AND status IN ('pending', 'countered', 'pending_payment', 'accepted', 'assigned')
  AND (status <> 'pending' OR expires_at IS NULL OR expires_at > clock_timestamp()) ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 has_bid := FOUND;
 SELECT * INTO t FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = g.id
  AND least(opener_id, responder_id) = least(p_sender, p_counterparty) AND greatest(opener_id, responder_id) = greatest(p_sender, p_counterparty) FOR UPDATE;
 -- The same tap again: what it did the first time. Under the lock, so two at once can't both be first.
 SELECT * INTO done FROM public."DealProposal" WHERE sender_id = p_sender AND request_id = p_request_id;
 IF FOUND THEN
  IF done.thread_id IS DISTINCT FROM t.id OR done.intent <> p_intent OR done.terms_digest <> p_digest THEN RETURN jsonb_build_object('error', 'REQUEST_REUSED'); END IF;
  RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(done), 'reused', true);
 END IF;
 -- One that ended says only that, before anything else is looked at: a block reads like any other end.
 IF t.state NOT IN ('open', 'agreed') THEN RETURN jsonb_build_object('error', 'OVER', 'thread', to_jsonb(t)); END IF;
 refusal := public.deal_gig_refusal(g, helper, p_facts_version);
 IF refusal IS NOT NULL THEN RETURN jsonb_build_object('error', refusal); END IF;
 IF p_rule_id IS NOT NULL AND NOT public.deal_rule_is_current(p_rule_id, g) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 IF has_bid AND b.status IN ('pending_payment', 'accepted', 'assigned') THEN RETURN jsonb_build_object('error', 'BOOKING_BEGUN'); END IF;
 -- An offer is good until the hour it names at most.
 starts := CASE WHEN p_intent <> 'question' THEN (p_terms->'window'->>'start')::timestamptz END;
 IF starts <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'TIME_PASSED'); END IF;
 IF has_bid AND b.status = 'countered' THEN RETURN jsonb_build_object('error', 'COUNTER_WAITING'); END IF;
 -- Pantopus says nothing more about a task that is already as good as settled with someone else: to nobody new, and to nobody for its poster.
 IF p_rule_id IS NOT NULL AND (owns OR t.id IS NULL) AND EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = g.id AND state <> 'released'
   AND claimant_id <> helper AND (expires_at IS NULL OR expires_at > clock_timestamp())) THEN RETURN jsonb_build_object('error', 'TAKEN'); END IF;

 IF t.id IS NULL THEN
  IF p_expected_revision <> 0 THEN RETURN jsonb_build_object('error', 'STALE'); END IF;
  ends := least(public.deal_gig_ends(g), clock_timestamp() + interval '7 days');
  IF owns THEN
   IF NOT has_bid OR p_opening IS NULL THEN RETURN jsonb_build_object('error', 'NO_BID'); END IF;
   IF b.id::text IS DISTINCT FROM p_opening->>'bid_id' OR b.updated_at IS DISTINCT FROM (p_opening->>'bid_updated_at')::timestamptz THEN RETURN jsonb_build_object('error', 'BID_CHANGED'); END IF;
   IF p_digest = p_opening->>'digest' THEN RETURN jsonb_build_object('error', 'REPEAT'); END IF;
   ends := least(ends, b.expires_at);
  ELSIF has_bid THEN RETURN jsonb_build_object('error', 'BID_STANDS');
  ELSIF p_intent <> 'proposal' THEN RETURN jsonb_build_object('error', 'NOTHING_TO_ANSWER');
  END IF;
  INSERT INTO public."DealThread" (subject_kind, subject_id, opener_id, responder_id, owner_side, expires_at)
   VALUES ('gig', g.id, helper, g.user_id, 'responder', ends) RETURNING * INTO t;
  IF owns THEN
   INSERT INTO public."DealProposal" (thread_id, revision, intent, turn, sender_id, side, origin, terms, terms_digest, facts_version, request_id, expires_at, created_at)
    VALUES (t.id, 1, 'proposal', 1, helper, 'opener', 'bid', p_opening->'terms', p_opening->>'digest', coalesce(b.scope_version, 1), gen_random_uuid(), ends, b.created_at) RETURNING * INTO last;
   t.revision := 1; t.turns_used := 1;
  END IF;
 ELSE
  mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
  IF p_expected_revision = 0 THEN RETURN jsonb_build_object('error', 'EXISTS', 'thread', to_jsonb(t)); END IF;
  IF t.state <> 'open' THEN RETURN jsonb_build_object('error', 'AGREED', 'thread', to_jsonb(t)); END IF;
  IF t.revision <> p_expected_revision THEN RETURN jsonb_build_object('error', 'STALE', 'thread', to_jsonb(t)); END IF;
  IF t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'EXPIRED', 'thread', to_jsonb(t)); END IF;
  IF p_rule_id IS NOT NULL AND (CASE mine WHEN 'opener' THEN t.manual_opener_at ELSE t.manual_responder_at END) IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
  SELECT * INTO last FROM public."DealProposal" WHERE thread_id = t.id ORDER BY revision DESC LIMIT 1;
 END IF;
 mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
 -- `last` is empty only for a helper's first offer.
 IF last.id IS NOT NULL THEN
  IF last.side = mine THEN RETURN jsonb_build_object('error', 'NOT_YOUR_TURN', 'thread', to_jsonb(t)); END IF;
  IF last.intent = 'question' AND p_intent <> 'answer' THEN RETURN jsonb_build_object('error', 'ANSWER_FIRST', 'thread', to_jsonb(t)); END IF;
  IF last.intent <> 'question' AND p_intent = 'answer' THEN RETURN jsonb_build_object('error', 'NOTHING_TO_ANSWER', 'thread', to_jsonb(t)); END IF;
 END IF;
 IF p_intent = 'question' AND EXISTS (SELECT FROM public."DealProposal" WHERE thread_id = t.id AND side = mine AND intent = 'question') THEN
  RETURN jsonb_build_object('error', 'ASKED_ALREADY', 'thread', to_jsonb(t));
 END IF;
 IF p_intent = 'proposal' THEN
  IF t.turns_used >= 4 THEN RETURN jsonb_build_object('error', 'NO_TURNS', 'thread', to_jsonb(t)); END IF;
  IF EXISTS (SELECT FROM public."DealProposal" WHERE thread_id = t.id AND intent IN ('proposal', 'answer') AND terms_digest = p_digest) THEN RETURN jsonb_build_object('error', 'REPEAT', 'thread', to_jsonb(t)); END IF;
  new_turn := t.turns_used + 1;
 END IF;
 INSERT INTO public."DealProposal" (thread_id, revision, replaces, intent, turn, sender_id, side, origin, rule_id, rule_revision, terms, terms_digest, facts_version, request_id, expires_at)
  VALUES (t.id, t.revision + 1, nullif(t.revision, 0), p_intent, new_turn, p_sender, mine, CASE WHEN p_rule_id IS NULL THEN 'person' ELSE 'agent' END, p_rule_id, p_rule_revision,
   p_terms, p_digest, p_facts_version, p_request_id, least(p_expires_at, t.expires_at, starts)) RETURNING * INTO made;
 -- A step by hand is a take-over: Pantopus says nothing more for that person here. So is a bid they had sent themselves.
 UPDATE public."DealThread" SET revision = made.revision, turns_used = t.turns_used + CASE WHEN new_turn IS NULL THEN 0 ELSE 1 END, updated_at = clock_timestamp(),
   manual_opener_at = CASE WHEN (p_rule_id IS NULL AND mine = 'opener') OR last.origin = 'bid' THEN coalesce(manual_opener_at, clock_timestamp()) ELSE manual_opener_at END,
   manual_responder_at = CASE WHEN p_rule_id IS NULL AND mine = 'responder' THEN coalesce(manual_responder_at, clock_timestamp()) ELSE manual_responder_at END
  WHERE id = t.id RETURNING * INTO t;
 RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(made), 'reused', false);
END $$;

-- A yes to the newest offer, or a pass. A yes is for discussion: it books nothing, and holds the task and the hours for a day at most.
-- Anyone may pass at any time until a booking stands on it.
CREATE FUNCTION public.answer_deal(p_thread_id uuid, p_expected_revision integer, p_sender uuid, p_request_id uuid, p_answer text, p_facts_version integer,
  p_rule_id uuid DEFAULT NULL, p_rule_revision integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE g public."Gig"; t public."DealThread"; last public."DealProposal"; done public."DealProposal"; made public."DealProposal"; helper uuid; subject uuid; mine text; refusal text; taken jsonb; until timestamptz; begun boolean;
BEGIN
 IF p_answer NOT IN ('agree', 'pass') THEN RETURN jsonb_build_object('error', 'NOT_SUPPORTED'); END IF;
 SELECT subject_id, CASE WHEN owner_side = 'opener' THEN responder_id ELSE opener_id END INTO subject, helper FROM public."DealThread"
  WHERE id = p_thread_id AND subject_kind = 'gig' AND p_sender IN (opener_id, responder_id);
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF p_rule_id IS NOT NULL AND NOT public.deal_rule_may_act(p_rule_id, p_rule_revision, subject) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO g FROM public."Gig" WHERE id = subject FOR UPDATE;
 PERFORM 1 FROM public."GigBid" WHERE gig_id = subject AND user_id = helper ORDER BY id FOR UPDATE;
 SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id FOR UPDATE;
 SELECT * INTO done FROM public."DealProposal" WHERE sender_id = p_sender AND request_id = p_request_id;
 IF FOUND THEN
  IF done.thread_id <> t.id OR done.intent <> p_answer THEN RETURN jsonb_build_object('error', 'REQUEST_REUSED'); END IF;
  RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(done), 'reused', true);
 END IF;
 IF t.state NOT IN ('open', 'agreed') THEN RETURN jsonb_build_object('error', 'OVER', 'thread', to_jsonb(t)); END IF;
 IF t.revision <> p_expected_revision THEN RETURN jsonb_build_object('error', 'STALE', 'thread', to_jsonb(t)); END IF;
 mine := CASE WHEN t.opener_id = p_sender THEN 'opener' ELSE 'responder' END;
 IF p_rule_id IS NOT NULL AND (CASE mine WHEN 'opener' THEN t.manual_opener_at ELSE t.manual_responder_at END) IS NOT NULL THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
 SELECT * INTO last FROM public."DealProposal" WHERE thread_id = t.id ORDER BY revision DESC LIMIT 1;
 -- A checkout for this helper is a booking on its way: it is finished or let go as one, not talked away.
 begun := EXISTS (SELECT FROM public."GigBid" WHERE gig_id = g.id AND user_id = helper AND status IN ('pending_payment', 'accepted', 'assigned'));
 IF begun THEN RETURN jsonb_build_object('error', 'BOOKING_BEGUN', 'thread', to_jsonb(t)); END IF;
 IF p_answer = 'agree' THEN
  IF t.state = 'agreed' THEN RETURN jsonb_build_object('error', 'AGREED', 'thread', to_jsonb(t)); END IF;
  refusal := public.deal_gig_refusal(g, helper, p_facts_version);
  IF refusal IS NOT NULL THEN RETURN jsonb_build_object('error', refusal, 'thread', to_jsonb(t)); END IF;
  IF p_rule_id IS NOT NULL AND NOT public.deal_rule_is_current(p_rule_id, g) THEN RETURN jsonb_build_object('error', 'STOPPED'); END IF;
  IF last.side = mine THEN RETURN jsonb_build_object('error', 'NOT_YOUR_TURN', 'thread', to_jsonb(t)); END IF;
  IF last.intent NOT IN ('proposal', 'answer') THEN RETURN jsonb_build_object('error', 'ANSWER_FIRST', 'thread', to_jsonb(t)); END IF;
  -- The offer was about the task as it was then. A task without a list has no version that goes up: its window says so too.
  IF last.facts_version <> g.scope_version OR (last.terms->'window'->>'start')::timestamptz < g.time_window_start OR (last.terms->'window'->>'end')::timestamptz > g.time_window_end THEN RETURN jsonb_build_object('error', 'FACTS_CHANGED', 'thread', to_jsonb(t)); END IF;
  IF last.expires_at <= clock_timestamp() OR t.expires_at <= clock_timestamp() THEN RETURN jsonb_build_object('error', 'EXPIRED', 'thread', to_jsonb(t)); END IF;
  IF jsonb_path_exists(last.terms, '$.answers[*] ? (@.answer == "unsure")') THEN RETURN jsonb_build_object('error', 'UNSAID', 'thread', to_jsonb(t)); END IF;
  IF EXISTS (SELECT FROM public."GigBid" WHERE gig_id = g.id AND status IN ('pending_payment', 'accepted', 'assigned')) THEN RETURN jsonb_build_object('error', 'TAKEN', 'thread', to_jsonb(t)); END IF;
  until := least(public.deal_gig_ends(g), clock_timestamp() + interval '24 hours', (last.terms->'window'->>'start')::timestamptz);
  taken := public.claim_deal(t.id, t.revision, p_request_id, until, p_sender = helper, p_rule_id);
  IF taken ? 'error' THEN RETURN jsonb_build_object('error', taken->>'error', 'thread', to_jsonb(t)); END IF;
 END IF;
 INSERT INTO public."DealProposal" (thread_id, revision, replaces, intent, sender_id, side, origin, rule_id, rule_revision, terms, terms_digest, facts_version, request_id, expires_at)
  VALUES (t.id, t.revision + 1, t.revision, p_answer, p_sender, mine, CASE WHEN p_rule_id IS NULL THEN 'person' ELSE 'agent' END, p_rule_id, p_rule_revision,
   '{}'::jsonb, p_answer, p_facts_version, p_request_id, coalesce(until, t.expires_at)) RETURNING * INTO made;
 UPDATE public."DealThread" SET revision = made.revision, updated_at = clock_timestamp(),
   manual_opener_at = CASE WHEN p_rule_id IS NULL AND mine = 'opener' THEN coalesce(manual_opener_at, clock_timestamp()) ELSE manual_opener_at END,
   manual_responder_at = CASE WHEN p_rule_id IS NULL AND mine = 'responder' THEN coalesce(manual_responder_at, clock_timestamp()) ELSE manual_responder_at END,
   agreed_revision = CASE WHEN p_answer = 'agree' THEN last.revision ELSE agreed_revision END, state = CASE WHEN p_answer = 'agree' THEN 'agreed' ELSE state END,
   expires_at = coalesce(until, expires_at) WHERE id = t.id;
 IF p_answer = 'pass' THEN PERFORM public.deal_end_thread(t.id, 'passed', 'passed'); END IF;
 SELECT * INTO t FROM public."DealThread" WHERE id = p_thread_id;
 RETURN jsonb_build_object('thread', to_jsonb(t), 'proposal', to_jsonb(made), 'reused', false);
END $$;

-- "I'll do it by hand": from this moment nothing is written for this person here. A step that is being written waits for the lock and is refused.
CREATE FUNCTION public.take_over_deal(p_thread_id uuid, p_person uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE t public."DealThread";
BEGIN
 UPDATE public."DealThread" SET updated_at = clock_timestamp(),
   manual_opener_at = CASE WHEN opener_id = p_person THEN coalesce(manual_opener_at, clock_timestamp()) ELSE manual_opener_at END,
   manual_responder_at = CASE WHEN responder_id = p_person THEN coalesce(manual_responder_at, clock_timestamp()) ELSE manual_responder_at END
  WHERE id = p_thread_id AND p_person IN (opener_id, responder_id) RETURNING * INTO t;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 RETURN jsonb_build_object('thread', to_jsonb(t));
END $$;

-- Negotiations and holds whose time is up. Answers those it ended, so that whoever waited can be told once.
CREATE FUNCTION public.expire_deals(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE row record; ended jsonb := '[]'::jsonb;
BEGIN
 FOR row IN SELECT id, state FROM public."DealThread" d WHERE d.state IN ('open', 'agreed') AND d.expires_at <= clock_timestamp()
   -- A booking that has begun is settled by its payment, not by the clock.
   AND NOT EXISTS (SELECT FROM public."DealClaim" c WHERE c.thread_id = d.id AND c.state = 'held' AND c.expires_at IS NULL AND c.bid_id IS NOT NULL)
   ORDER BY d.expires_at LIMIT least(p_limit, 1000) FOR UPDATE SKIP LOCKED LOOP
  IF public.deal_end_thread(row.id, 'expired', 'expired') THEN ended := ended || jsonb_build_object('id', row.id, 'was', row.state); END IF;
 END LOOP;
 -- What a note missed (it may never stop a booking, so it can be lost): the tasks and the bids themselves say how things stand.
 FOR row IN SELECT d.id, o.accepted_by, CASE WHEN d.owner_side = 'opener' THEN d.responder_id ELSE d.opener_id END AS helper
   FROM public."DealThread" d JOIN public."Gig" o ON o.id = d.subject_id WHERE d.subject_kind = 'gig' AND d.state IN ('open', 'agreed') AND o.status <> 'open' LIMIT least(p_limit, 1000) FOR UPDATE OF d SKIP LOCKED LOOP
  PERFORM public.deal_end_thread(row.id, 'closed', CASE WHEN row.accepted_by IS NULL THEN 'subject_closed' WHEN row.accepted_by = row.helper THEN 'booked' ELSE 'taken' END);
 END LOOP;
 PERFORM public.deal_let_go(ARRAY(SELECT c.id FROM public."DealClaim" c WHERE c.state <> 'released' AND c.bid_id IS NOT NULL
   AND NOT EXISTS (SELECT FROM public."GigBid" b WHERE b.id = c.bid_id AND b.status IN ('pending_payment', 'accepted', 'assigned')) ORDER BY c.id LIMIT 1000 FOR UPDATE SKIP LOCKED), 'settled');
 PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE state = 'held' AND expires_at <= clock_timestamp() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED), 'expired');
 RETURN ended;
END $$;

-- 6. What people do by hand, in any app. These only take note: none of them can stop a bid, a booking or a sale, so whatever goes wrong
-- in here is left for expire_deals and for claim_deal, which reads the bookings themselves again.

CREATE FUNCTION public.note_gig_bid_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE b public."GigBid"; g public."Gig"; t public."DealThread"; other record; was text := ''; now_is text := ''; same boolean; changed boolean; booked boolean; agreed jsonb;
BEGIN
 IF TG_OP = 'DELETE' THEN b := OLD; ELSE b := NEW; now_is := NEW.status; END IF;
 IF TG_OP <> 'INSERT' THEN was := OLD.status; END IF;
 changed := TG_OP = 'INSERT';
 IF TG_OP = 'UPDATE' THEN
  changed := ROW(NEW.bid_amount, NEW.starts_at, NEW.ends_at, NEW.scope->'answers', NEW.scope->'extras') IS DISTINCT FROM ROW(OLD.bid_amount, OLD.starts_at, OLD.ends_at, OLD.scope->'answers', OLD.scope->'extras');
  IF now_is = was AND NOT changed AND NEW.expires_at IS NOT DISTINCT FROM OLD.expires_at AND NEW.pending_payment_intent_id IS NOT DISTINCT FROM OLD.pending_payment_intent_id THEN RETURN NULL; END IF;
 END IF;
 SELECT * INTO t FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND b.user_id IN (opener_id, responder_id) FOR UPDATE;
 IF t.id IS NOT NULL AND t.agreed_revision IS NOT NULL THEN
  SELECT terms INTO agreed FROM public."DealProposal" WHERE thread_id = t.id AND revision = t.agreed_revision;
  same := public.deal_bid_is_as_agreed(agreed, b);
 END IF;

 IF now_is IN ('pending_payment', 'accepted', 'assigned') THEN
  SELECT * INTO g FROM public."Gig" WHERE id = b.gig_id;
  booked := now_is <> 'pending_payment';
  -- A checkout holds what it can beside what is held already: it may still be let go. Once it is a booking, that is the one.
  IF booked THEN
   FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state IN ('open', 'agreed') AND id IS DISTINCT FROM t.id ORDER BY id LOOP
    PERFORM public.deal_end_thread(other.id, 'closed', 'taken');
   END LOOP;
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released' AND claimant_id <> b.user_id AND kind <> 'goal'), 'taken');
   -- The hours that were booked, which needn't be those that were settled, and without the time between jobs.
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = b.gig_id AND claimant_id = b.user_id AND state <> 'released'), 'booked');
  END IF;
  UPDATE public."DealClaim" SET bid_id = b.id, by_hand = by_hand OR booked, expires_at = NULL, state = CASE WHEN booked THEN 'firm' ELSE 'held' END,
    payment_id = CASE WHEN b.pending_payment_intent_id ~* '^[0-9a-f]{8}-[0-9a-f-]{27}$' THEN b.pending_payment_intent_id::uuid ELSE payment_id END, updated_at = clock_timestamp()
   WHERE subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released' AND (claimant_id = b.user_id OR (kind = 'goal' AND thread_id = t.id));
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'gig' AND subject_id = b.gig_id AND state <> 'released') THEN
   INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, state, bid_id, thread_id) VALUES ('item', b.user_id, 'gig', b.gig_id, true, CASE WHEN booked THEN 'firm' ELSE 'held' END, b.id, t.id);
  END IF;
  IF NOT EXISTS (SELECT FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = b.gig_id AND claimant_id = b.user_id AND state <> 'released') THEN
   PERFORM public.deal_note_hours(b.user_id, b.gig_id, public.deal_gig_hours(g, b), CASE WHEN booked THEN 'firm' ELSE 'held' END, b.id, t.id, booked);
  END IF;
  IF booked THEN
   IF t.state = 'agreed' AND same THEN UPDATE public."DealThread" SET state = 'committed', updated_at = clock_timestamp() WHERE id = t.id;
   ELSIF t.id IS NOT NULL THEN PERFORM public.deal_end_thread(t.id, 'closed', 'booked'); END IF;
  END IF;
  RETURN NULL;
 END IF;

 IF was IN ('pending_payment', 'accepted', 'assigned') THEN
  -- A checkout that was let go, or a booking that ended. What was agreed is held a little longer, if it still stands.
  -- Whichever of their bids it was for: settled terms don't depend on it.
  IF now_is = 'pending' AND t.state = 'agreed' AND t.expires_at > clock_timestamp() THEN
   UPDATE public."DealClaim" SET state = 'held', bid_id = NULL, payment_id = NULL, expires_at = t.expires_at, updated_at = clock_timestamp()
    WHERE bid_id = b.id AND thread_id = t.id AND proposal_revision IS NOT NULL AND state <> 'released';
  END IF;
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE bid_id = b.id AND state <> 'released'), CASE WHEN now_is = '' THEN 'deleted' ELSE now_is END);
  RETURN NULL;
 END IF;

 IF t.id IS NULL OR t.state NOT IN ('open', 'agreed') THEN RETURN NULL; END IF;
 IF now_is = 'pending' AND t.state = 'agreed' AND same THEN
  -- The bid that was agreed is sent: it waits as long as any bid does, and the hold with it.
  UPDATE public."DealThread" SET expires_at = coalesce(least(b.expires_at, b.starts_at, public.deal_gig_ends(o)), t.expires_at), updated_at = clock_timestamp() FROM public."Gig" o WHERE "DealThread".id = t.id AND o.id = b.gig_id RETURNING "DealThread".expires_at INTO t.expires_at;
  UPDATE public."DealClaim" SET expires_at = t.expires_at, updated_at = clock_timestamp() WHERE thread_id = t.id AND state = 'held' AND bid_id IS NULL;
 ELSIF now_is = 'expired' THEN
  RETURN NULL; -- Its own end ends the negotiation that came from it.
 ELSIF changed OR now_is IN ('countered', 'withdrawn', 'rejected', '') THEN
  PERFORM public.deal_end_thread(t.id, 'closed', 'by_hand');
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A bid was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER note_gig_bid_for_deals AFTER INSERT OR UPDATE OF status, bid_amount, starts_at, ends_at, scope, expires_at, pending_payment_intent_id OR DELETE ON public."GigBid"
 FOR EACH ROW EXECUTE FUNCTION public.note_gig_bid_for_deals();

CREATE FUNCTION public.note_gig_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE other record; b public."GigBid";
BEGIN
 IF TG_OP = 'DELETE' THEN
  DELETE FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = OLD.id AND state <> 'committed';
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = OLD.id AND state <> 'released'), 'deleted');
  RETURN NULL;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'open' THEN
  FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state IN ('open', 'agreed') ORDER BY id LOOP
   -- Taking a bid ends them with its own words, just before or after this.
   IF NEW.accepted_by IS NULL THEN PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed'); END IF;
  END LOOP;
  IF NEW.status IN ('cancelled', 'completed') THEN
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state <> 'released' AND (NEW.status = 'cancelled' OR kind = 'slot')), NEW.status);
  END IF;
 ELSIF NEW.status = 'open' AND public.deal_gig_is_fixed(NEW) AND NOT public.deal_gig_is_fixed(OLD) THEN
  -- A set price now: there is nothing left to discuss.
  FOR other IN SELECT id FROM public."DealThread" WHERE subject_kind = 'gig' AND subject_id = NEW.id AND state IN ('open', 'agreed') ORDER BY id LOOP
   PERFORM public.deal_end_thread(other.id, 'closed', 'subject_closed');
  END LOOP;
 ELSIF NEW.accepted_by IS NOT NULL AND NEW.status IN ('assigned', 'in_progress') THEN
  -- Moved after it was booked: the hours move with it.
  SELECT * INTO b FROM public."GigBid" WHERE gig_id = NEW.id AND user_id = NEW.accepted_by AND status IN ('accepted', 'assigned') ORDER BY created_at DESC LIMIT 1;
  IF public.deal_gig_hours(NEW, b) IS DISTINCT FROM public.deal_gig_hours(OLD, b) THEN
   PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'slot' AND subject_kind = 'gig' AND subject_id = NEW.id AND state <> 'released'), 'moved');
   PERFORM public.deal_note_hours(NEW.accepted_by, NEW.id, public.deal_gig_hours(NEW, b), 'firm', b.id, NULL, true);
  END IF;
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A task was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER note_gig_for_deals AFTER UPDATE OF status, scheduled_start, time_window_start, estimated_duration, price, pay_type, engagement_mode OR DELETE ON public."Gig"
 FOR EACH ROW EXECUTE FUNCTION public.note_gig_for_deals();

-- A sale by hand: the newest yes is the one. Nothing negotiates about items yet; the note is here so that it sees them all when it does.
CREATE FUNCTION public.note_listing_offer_for_deals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE was text := ''; now_is text := ''; o public."ListingOffer";
BEGIN
 IF TG_OP = 'DELETE' THEN o := OLD; ELSE o := NEW; now_is := NEW.status::text; END IF;
 IF TG_OP <> 'INSERT' THEN was := OLD.status::text; END IF;
 IF now_is = was THEN RETURN NULL; END IF;
 IF now_is = 'accepted' AND was <> 'completed' THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE kind = 'item' AND subject_kind = 'listing' AND subject_id = o.listing_id AND state <> 'released'), 'taken');
  INSERT INTO public."DealClaim" (kind, claimant_id, subject_kind, subject_id, by_hand, state, offer_id) VALUES ('item', o.buyer_id, 'listing', o.listing_id, true, 'firm', o.id);
 ELSIF was IN ('accepted', 'completed') AND now_is NOT IN ('accepted', 'completed') THEN
  PERFORM public.deal_let_go(ARRAY(SELECT id FROM public."DealClaim" WHERE offer_id = o.id AND state <> 'released'), CASE WHEN now_is = '' THEN 'deleted' ELSE now_is END);
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'An offer was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER note_listing_offer_for_deals AFTER INSERT OR UPDATE OF status OR DELETE ON public."ListingOffer"
 FOR EACH ROW EXECUTE FUNCTION public.note_listing_offer_for_deals();

-- Blocking ends what the two were discussing at once, about a business's tasks too. Neither is told why.
CREATE FUNCTION public.end_deals_on_block() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '3s' AS $$
DECLARE one record;
BEGIN
 FOR one IN SELECT id FROM public."DealThread" WHERE state IN ('open', 'agreed') AND ((opener_id = NEW.blocker_user_id AND responder_id = NEW.blocked_user_id) OR (opener_id = NEW.blocked_user_id AND responder_id = NEW.blocker_user_id)) ORDER BY id LOOP
  PERFORM public.deal_end_thread(one.id, 'closed', 'blocked');
 END LOOP;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'A block was not noted for deals: %', SQLERRM;
 RETURN NULL;
END $$;
CREATE TRIGGER end_deals_on_block AFTER INSERT ON public."UserBlock"
 FOR EACH ROW EXECUTE FUNCTION public.end_deals_on_block();

REVOKE ALL ON FUNCTION public.deal_terms_ok(text, jsonb), public.deal_proposal_is_final(), public.remove_deal_threads_of_user(), public.deal_gig_ends(public."Gig"), public.deal_gig_is_fixed(public."Gig"),
 public.deal_gig_hours(public."Gig", public."GigBid"), public.deal_bid_is_as_agreed(jsonb, public."GigBid"), public.deal_rule_may_act(uuid, integer, uuid), public.deal_let_go(uuid[], text),
 public.deal_end_thread(uuid, text, text), public.deal_note_hours(uuid, uuid, tstzrange, text, uuid, uuid, boolean), public.claim_deal(uuid, integer, uuid, timestamptz, boolean, uuid), public.deal_rule_is_current(uuid, public."Gig"), public.release_deal_claim(uuid, text),
 public.deal_gig_refusal(public."Gig", uuid, integer), public.propose_deal(text, uuid, uuid, uuid, integer, uuid, text, jsonb, text, integer, timestamptz, uuid, integer, jsonb),
 public.answer_deal(uuid, integer, uuid, uuid, text, integer, uuid, integer), public.take_over_deal(uuid, uuid), public.expire_deals(integer), public.note_gig_bid_for_deals(), public.note_gig_for_deals(),
 public.note_listing_offer_for_deals(), public.end_deals_on_block() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.propose_deal(text, uuid, uuid, uuid, integer, uuid, text, jsonb, text, integer, timestamptz, uuid, integer, jsonb),
 public.answer_deal(uuid, integer, uuid, uuid, text, integer, uuid, integer), public.claim_deal(uuid, integer, uuid, timestamptz, boolean, uuid), public.release_deal_claim(uuid, text),
 public.take_over_deal(uuid, uuid), public.expire_deals(integer) TO service_role;

-- 7. The switch, off for everyone. Only the founder turns it on.
INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('deal_negotiation', false, false, ARRAY[]::uuid[], 'Offers for discussion on tasks that take bids, by hand or by Pantopus inside a reviewed instruction. Needs gig_scope; "Negotiate for me" also needs deal_agent.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
