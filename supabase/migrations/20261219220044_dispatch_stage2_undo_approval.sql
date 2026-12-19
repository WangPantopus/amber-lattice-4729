-- Backwards compatible: yes. Two functions of the dispatch migration (20261219205830) are replaced, nothing else:
-- no table, column, index, row, trigger or privilege changes. Every call that worked before works the same, except
-- one: a re-quote that undoes an approval now also puts the invites that approval released back (below). The
-- backend on dev refuses nothing and reads nothing new because of it.
--
-- Real-World Dispatch, Stage 2: an approval that is undone undoes its release too (lead ruling of 2026-12-19, from
-- the failure-injection review of PR #6212).
--
-- approve_dispatch_quote releases the other candidates at the approval, as the spec says. Until the job is booked
-- nobody has been told. So when the approval is undone before that, the requester should be choosing among all of
-- them again, not be left with one changed quote while the others' Wave C quotes sit open in the conversation.
--
--   1. A re-quote of the approved invite on a dispatch still offers_ready (unapproved: true, as before) also puts
--      every released invite of a service dispatch back: quoted when it holds terms, else sent. They are answered
--      as invites_restored, for the server only.
--   2. New control key "unapprove" ('declined' | 'expired'), with offers_ready -> offers_ready, asked by system:
--      the chosen quote closed in Wave C before the job was booked. The approved invite takes that status, the
--      dispatch's fulfiller and terms are emptied, the released invites go back as in 1, and the dispatch ends
--      offers_ready when a quote is left to choose, routing when none is.
--
-- Neither undo happens while Wave C holds the chosen quote as accepted or done (QUOTE_ACCEPTED, nothing written):
-- asked here under the dispatch's lock, whatever the caller read before.
--
-- A declined or expired invite is never put back, and a decline is still never returned, counted or named.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- THE legal-transition table, as in 20261219205830, with one change: offers_ready -> offers_ready also takes system.
CREATE OR REPLACE FUNCTION public.dispatch_transition_actors(p_from text, p_to text, p_dispatch_kind text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_from = 'drafting' AND p_to = 'routing' THEN ARRAY['origin', 'system']
    WHEN p_from = 'routing' AND p_to = 'routing' THEN ARRAY['origin', 'system']
    WHEN p_from = 'routing' AND p_to = 'offers_ready' THEN ARRAY['candidate']
    -- candidate: another quote, or a changed one. system: an approval undone because its quote closed before it was booked.
    WHEN p_from = 'offers_ready' AND p_to = 'offers_ready' THEN ARRAY['candidate', 'system']
    WHEN p_from = 'offers_ready' AND p_to = 'routing' THEN ARRAY['system']
    -- An item whose deal was called off before the handoff goes back on offer.
    WHEN p_from IN ('scheduled', 'changed') AND p_to = 'routing' AND p_dispatch_kind = 'item' THEN ARRAY['origin', 'fulfiller', 'system']
    WHEN p_from = 'offers_ready' AND p_to = 'scheduled' THEN ARRAY['origin', 'system']
    WHEN p_from = 'scheduled' AND p_to = 'in_motion' THEN ARRAY['fulfiller']
    WHEN p_from IN ('scheduled', 'in_motion') AND p_to = 'reported_done' THEN ARRAY['fulfiller']
    WHEN p_from = 'reported_done' AND p_to = 'in_motion' THEN ARRAY['fulfiller']
    WHEN p_from IN ('scheduled', 'in_motion', 'changed') AND p_to = 'changed' THEN ARRAY['fulfiller', 'system']
    WHEN p_from = 'changed' AND p_to = 'scheduled' THEN ARRAY['origin']
    WHEN p_from IN ('scheduled', 'in_motion', 'reported_done') AND p_to = 'confirmed' THEN
      CASE WHEN p_dispatch_kind = 'item' THEN ARRAY['origin', 'fulfiller', 'system', 'team']
           ELSE ARRAY['origin', 'system', 'team'] END
    WHEN p_from = 'confirmed' AND p_to = 'recorded' THEN ARRAY['system']
    WHEN p_from IN ('scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed', 'recorded')
         AND p_to = 'needs_attention' THEN ARRAY['origin', 'fulfiller', 'system', 'team']
    WHEN p_from = 'needs_attention' AND p_to IN ('scheduled', 'changed', 'in_motion', 'reported_done') THEN ARRAY['system', 'team']
    WHEN p_from = 'needs_attention' AND p_to = 'confirmed' THEN ARRAY['origin', 'system', 'team']
    WHEN p_from = 'needs_attention' AND p_to IN ('recorded', 'cancelled', 'refunded') THEN ARRAY['system', 'team']
    WHEN p_from IN ('drafting', 'routing', 'offers_ready') AND p_to = 'cancelled' THEN ARRAY['origin', 'system', 'team']
    WHEN p_from IN ('scheduled', 'changed', 'in_motion') AND p_to = 'cancelled' THEN ARRAY['origin', 'fulfiller', 'system', 'team']
    WHEN p_from = 'reported_done' AND p_to = 'cancelled' THEN ARRAY['system', 'team']
    WHEN p_from IN ('routing', 'offers_ready') AND p_to = 'unfilled' THEN ARRAY['system']
    WHEN p_from IN ('cancelled', 'confirmed', 'recorded') AND p_to = 'refunded' THEN ARRAY['system', 'team']
    ELSE NULL
  END
$function$;

/* transition_dispatch as in 20261219205830 (its whole contract stands: see that file's comment and the contract
   addendum), with the two additions this file's head describes. What is new in the answer:
     unapproved: true        also for the system's unapprove
     invites_restored        [{ invite_id, candidate_type, candidate_id, status, quote_id }]: the invites put back,
                             for the server only; never a declined or expired one
   New refusals: NOT_APPROVED for an unapprove when nobody is approved; QUOTE_ACCEPTED for either undo (the system's
   unapprove, or a candidate's re-quote of the approved invite) while Wave C holds the dispatch's linked quote as
   accepted or done: a paid deposit is never left on a dispatch that has let go of it. A move to offers_ready carries exactly one of
   invite (a candidate) and unapprove (system); anything else raises. With unapprove the dispatch's status in the
   answer is offers_ready or routing: read it. */
CREATE OR REPLACE FUNCTION public.transition_dispatch(p_dispatch_id uuid, p_from_statuses text[], p_to_status text, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  c_statuses constant text[] := ARRAY['drafting', 'routing', 'offers_ready', 'scheduled', 'changed', 'in_motion',
    'reported_done', 'confirmed', 'recorded', 'needs_attention', 'unfilled', 'cancelled', 'refunded'];
  c_closed constant text[] := ARRAY['confirmed', 'recorded', 'cancelled', 'refunded', 'unfilled'];
  c_keys constant text[] := ARRAY['actor', 'actor_id', 'expected_terms_digest', 'invites', 'invite', 'unapprove',
    'scope_packet', 'area_label', 'place_ref', 'scheduled_start_at', 'scheduled_end_at', 'completion_proof',
    'access_kind', 'access_grant_encrypted', 'access_valid_from', 'access_expires_at', 'payment_id',
    'deposit_payment_id', 'support_case_id', 'home_log_id', 'routing_expires_at', 'crew_day_group_id',
    'terms_digest', 'price_cents', 'deposit_cents', 'route_mode', 'license_required',
    'rebook_source_business_id', 'rebook_source_dispatch_id'];
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_now timestamptz := now();
  v_actor text; v_actor_id uuid; v_bad text; v_from text; v_actors text[];
  d "Dispatch"; i "DispatchInvite"; q "BusinessQuote";
  v_el jsonb; v_type text; v_cand uuid; v_open integer; v_new_count integer := 0;
  v_new jsonb := '[]'::jsonb; v_added jsonb; v_closed jsonb; v_invite jsonb; v_quote jsonb;
  v_quote_cents integer; v_quote_deposit integer; v_quote_digest text; v_quote_id uuid;
  v_unapproved boolean := false; v_reopen boolean := false; v_terms_move boolean; v_answer jsonb;
  v_undo text; v_restored jsonb;
BEGIN
  -- Arguments.
  IF p_dispatch_id IS NULL THEN RAISE EXCEPTION 'transition_dispatch: p_dispatch_id is required' USING ERRCODE = '22023'; END IF;
  IF p_to_status IS NULL OR NOT (p_to_status = ANY (c_statuses)) THEN
    RAISE EXCEPTION 'transition_dispatch: % is not a status', coalesce(p_to_status, 'null') USING ERRCODE = '22023'; END IF;
  IF p_from_statuses IS NULL OR cardinality(p_from_statuses) = 0 OR NOT (p_from_statuses <@ c_statuses) THEN
    RAISE EXCEPTION 'transition_dispatch: p_from_statuses must name one or more statuses' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(v_patch) <> 'object' THEN
    RAISE EXCEPTION 'transition_dispatch: p_patch must be an object' USING ERRCODE = '22023'; END IF;
  SELECT k INTO v_bad FROM jsonb_object_keys(v_patch) AS t(k) WHERE NOT (k = ANY (c_keys)) LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'transition_dispatch: p_patch cannot set %', v_bad USING ERRCODE = '22023'; END IF;
  v_actor := v_patch->>'actor';
  IF v_actor IS NULL OR v_actor NOT IN ('origin', 'fulfiller', 'candidate', 'system', 'team') THEN
    RAISE EXCEPTION 'transition_dispatch: p_patch.actor must be origin, fulfiller, candidate, system or team' USING ERRCODE = '22023'; END IF;
  v_actor_id := (v_patch->>'actor_id')::uuid;
  IF v_actor IN ('origin', 'fulfiller', 'candidate') AND v_actor_id IS NULL THEN
    RAISE EXCEPTION 'transition_dispatch: p_patch.actor_id is required for %', v_actor USING ERRCODE = '22023'; END IF;

  -- Everything that moves a dispatch waits here in turn.
  SELECT * INTO d FROM "Dispatch" x WHERE x.id = p_dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'DISPATCH_NOT_FOUND'); END IF;
  v_from := d.status;
  -- Who is asking comes first: a repeat of a finished move is answered only to someone the dispatch knows.
  IF (v_actor = 'origin' AND v_actor_id IS DISTINCT FROM d.origin_user_id)
     OR (v_actor = 'fulfiller' AND v_actor_id IS DISTINCT FROM d.accepted_fulfiller_id)
     OR (v_actor = 'candidate' AND NOT EXISTS (SELECT 1 FROM "DispatchInvite" x
                                                WHERE x.dispatch_id = d.id AND x.candidate_id = v_actor_id)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACTOR_NOT_ALLOWED');
  END IF;
  IF NOT (v_from = ANY (p_from_statuses)) THEN
    IF v_from = p_to_status THEN
      RETURN jsonb_build_object('ok', true, 'replayed', true, 'from', v_from, 'dispatch', to_jsonb(d));
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'STATUS_MISMATCH', 'status', v_from);
  END IF;

  v_actors := public.dispatch_transition_actors(v_from, p_to_status, d.dispatch_kind);
  IF v_actors IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ILLEGAL_TRANSITION', 'status', v_from, 'to', p_to_status);
  END IF;
  IF NOT (v_actor = ANY (v_actors)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ACTOR_NOT_ALLOWED');
  END IF;

  -- Which keys go with which move.
  IF v_patch ? 'invites' AND NOT (p_to_status = 'routing' AND v_from IN ('drafting', 'routing')) THEN
    RAISE EXCEPTION 'transition_dispatch: invites go only with a move to routing' USING ERRCODE = '22023'; END IF;
  IF v_from = 'routing' AND p_to_status = 'routing' AND NOT (v_patch ? 'invites') THEN
    RAISE EXCEPTION 'transition_dispatch: routing -> routing needs invites' USING ERRCODE = '22023'; END IF;
  -- A move to offers_ready is a candidate's quote (invite) or the system undoing an approval (unapprove): one of them.
  v_undo := v_patch->>'unapprove';
  IF v_patch ? 'unapprove' AND (v_undo IS NULL OR v_undo NOT IN ('declined', 'expired')
       OR v_from <> 'offers_ready' OR p_to_status <> 'offers_ready' OR v_actor <> 'system') THEN
    RAISE EXCEPTION 'transition_dispatch: unapprove is declined or expired, asked by system, with offers_ready -> offers_ready' USING ERRCODE = '22023'; END IF;
  IF (p_to_status = 'offers_ready') IS DISTINCT FROM ((v_patch ? 'invite') <> (v_patch ? 'unapprove')) OR (v_patch ? 'invite' AND v_actor <> 'candidate') THEN
    RAISE EXCEPTION 'transition_dispatch: a move to offers_ready carries a candidate''s invite or the system''s unapprove, one of them, and no other move does' USING ERRCODE = '22023'; END IF;
  IF (v_patch ? 'route_mode' OR v_patch ? 'license_required' OR v_patch ? 'rebook_source_business_id'
      OR v_patch ? 'rebook_source_dispatch_id') AND v_from <> 'drafting' THEN
    RAISE EXCEPTION 'transition_dispatch: route_mode, license_required and the rebook source are set only from drafting' USING ERRCODE = '22023'; END IF;
  v_reopen := v_from IN ('scheduled', 'changed') AND p_to_status = 'routing';
  -- D2-INV-5: the terms are born in the draft, proposed again by a move to changed, and reset when an item deal is
  -- undone. No other move may carry them, so a row can never say something the requester did not approve.
  v_terms_move := v_from = 'drafting' OR v_reopen OR (p_to_status = 'changed' AND v_from <> 'needs_attention');
  IF (v_patch ? 'terms_digest' OR v_patch ? 'price_cents' OR v_patch ? 'deposit_cents') AND NOT v_terms_move THEN
    RAISE EXCEPTION 'transition_dispatch: terms_digest, price_cents and deposit_cents are set only from drafting, with a move to changed, or when an item deal is undone' USING ERRCODE = '22023'; END IF;
  -- The digest covers the dates: once there is a fulfiller they move only with those same moves.
  IF (v_patch ? 'scheduled_start_at' OR v_patch ? 'scheduled_end_at') AND d.accepted_fulfiller_id IS NOT NULL AND NOT v_terms_move THEN
    RAISE EXCEPTION 'transition_dispatch: once a fulfiller is set, scheduled_start_at and scheduled_end_at move only with a move to changed' USING ERRCODE = '22023'; END IF;
  IF p_to_status = 'changed' AND v_from <> 'needs_attention' AND nullif(btrim(v_patch->>'terms_digest'), '') IS NULL THEN
    RAISE EXCEPTION 'transition_dispatch: a move to changed needs the new terms_digest' USING ERRCODE = '22023'; END IF;
  IF v_from = 'changed' AND p_to_status = 'scheduled' AND NOT (v_patch ? 'expected_terms_digest') THEN
    RAISE EXCEPTION 'transition_dispatch: changed -> scheduled needs expected_terms_digest' USING ERRCODE = '22023'; END IF;

  IF v_patch ? 'expected_terms_digest' AND (v_patch->>'expected_terms_digest') IS DISTINCT FROM d.terms_digest THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', d.terms_digest);
  END IF;

  -- The patch's columns, on the row in hand (written at the end, with the move).
  IF v_patch ? 'scope_packet' THEN
    IF jsonb_typeof(v_patch->'scope_packet') <> 'object' THEN
      RAISE EXCEPTION 'transition_dispatch: scope_packet must be an object' USING ERRCODE = '22023'; END IF;
    d.scope_packet := v_patch->'scope_packet';
  END IF;
  IF v_patch ? 'area_label' THEN d.area_label := v_patch->>'area_label'; END IF;
  IF v_patch ? 'place_ref' THEN d.place_ref := v_patch->>'place_ref'; END IF;
  IF v_patch ? 'scheduled_start_at' THEN d.scheduled_start_at := (v_patch->>'scheduled_start_at')::timestamptz; END IF;
  IF v_patch ? 'scheduled_end_at' THEN d.scheduled_end_at := (v_patch->>'scheduled_end_at')::timestamptz; END IF;
  IF v_patch ? 'completion_proof' THEN d.completion_proof := nullif(v_patch->'completion_proof', 'null'::jsonb); END IF;
  IF v_patch ? 'access_kind' THEN d.access_kind := v_patch->>'access_kind'; END IF;
  IF v_patch ? 'access_grant_encrypted' THEN d.access_grant_encrypted := v_patch->>'access_grant_encrypted'; END IF;
  IF v_patch ? 'access_valid_from' THEN d.access_valid_from := (v_patch->>'access_valid_from')::timestamptz; END IF;
  IF v_patch ? 'access_expires_at' THEN d.access_expires_at := (v_patch->>'access_expires_at')::timestamptz; END IF;
  IF v_patch ? 'payment_id' THEN d.payment_id := (v_patch->>'payment_id')::uuid; END IF;
  IF v_patch ? 'deposit_payment_id' THEN d.deposit_payment_id := (v_patch->>'deposit_payment_id')::uuid; END IF;
  IF v_patch ? 'support_case_id' THEN d.support_case_id := (v_patch->>'support_case_id')::uuid; END IF;
  IF v_patch ? 'home_log_id' THEN d.home_log_id := (v_patch->>'home_log_id')::uuid; END IF;
  IF v_patch ? 'routing_expires_at' THEN d.routing_expires_at := (v_patch->>'routing_expires_at')::timestamptz; END IF;
  IF v_patch ? 'crew_day_group_id' THEN d.crew_day_group_id := (v_patch->>'crew_day_group_id')::uuid; END IF;
  IF v_patch ? 'terms_digest' THEN d.terms_digest := nullif(btrim(v_patch->>'terms_digest'), ''); END IF;
  IF v_patch ? 'price_cents' THEN d.price_cents := (v_patch->>'price_cents')::integer; END IF;
  IF v_patch ? 'deposit_cents' THEN d.deposit_cents := (v_patch->>'deposit_cents')::integer; END IF;
  IF v_patch ? 'route_mode' THEN d.route_mode := v_patch->>'route_mode'; END IF;
  IF v_patch ? 'license_required' THEN d.license_required := (v_patch->>'license_required')::boolean; END IF;
  IF v_patch ? 'rebook_source_business_id' THEN d.rebook_source_business_id := (v_patch->>'rebook_source_business_id')::uuid; END IF;
  IF v_patch ? 'rebook_source_dispatch_id' THEN d.rebook_source_dispatch_id := (v_patch->>'rebook_source_dispatch_id')::uuid; END IF;

  -- What each move needs. Nothing has been written yet.
  IF p_to_status = 'routing' AND v_from IN ('drafting', 'routing') THEN
    IF d.license_required AND d.route_mode IN ('favor', 'individual_paid') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
    IF d.routing_expires_at IS NULL OR d.routing_expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ROUTING_EXPIRY_REQUIRED'); END IF;
    IF v_patch ? 'invites' THEN
      IF jsonb_typeof(v_patch->'invites') <> 'array' OR jsonb_array_length(v_patch->'invites') NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'transition_dispatch: invites must be 1 to 5 candidates' USING ERRCODE = '22023'; END IF;
      FOR v_el IN SELECT t.e FROM jsonb_array_elements(v_patch->'invites') AS t(e) LOOP
        v_type := v_el->>'candidate_type';
        v_cand := (v_el->>'candidate_id')::uuid;
        IF v_type IS NULL OR v_type NOT IN ('person', 'business', 'fleet') OR v_cand IS NULL THEN
          RAISE EXCEPTION 'transition_dispatch: an invite needs candidate_type and candidate_id' USING ERRCODE = '22023'; END IF;
        IF v_cand = d.origin_user_id THEN
          RAISE EXCEPTION 'transition_dispatch: a requester is never invited to their own dispatch' USING ERRCODE = '22023'; END IF;
        IF v_type = 'fleet'
           OR (v_type = 'person' AND d.route_mode IN ('business_quote', 'direct_rebook', 'crew_day'))
           OR (v_type = 'business' AND d.route_mode IN ('favor', 'individual_paid')) THEN
          RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
        IF v_type = 'person' AND d.license_required THEN
          RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
        IF NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = v_cand) THEN
          RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_NOT_FOUND'); END IF;
        IF public.dispatch_blocked(d.origin_user_id, v_cand) THEN
          RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;
        -- One already invited (whatever became of it) is not asked twice; nor is one named twice here.
        IF NOT EXISTS (SELECT 1 FROM "DispatchInvite" x
                        WHERE x.dispatch_id = d.id AND x.candidate_type = v_type AND x.candidate_id = v_cand)
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_new) AS n(e)
                            WHERE n.e->>'candidate_type' = v_type AND (n.e->>'candidate_id')::uuid = v_cand) THEN
          v_new := v_new || jsonb_build_array(jsonb_build_object('candidate_type', v_type, 'candidate_id', v_cand,
            'expires_at', (v_el->>'expires_at')::timestamptz));
          v_new_count := v_new_count + 1;
        END IF;
      END LOOP;
    END IF;
    -- A person invited before the dispatch came to need a licence, or to a route that takes none.
    IF EXISTS (SELECT 1 FROM "DispatchInvite" x WHERE x.dispatch_id = d.id AND x.status IN ('sent', 'quoted')
                  AND x.candidate_type = 'person'
                  AND (d.license_required OR d.route_mode IN ('business_quote', 'direct_rebook', 'crew_day'))) THEN
      RETURN jsonb_build_object('ok', false, 'error', CASE WHEN d.license_required THEN 'LICENSE_REQUIRED' ELSE 'CANDIDATE_TYPE_NOT_ALLOWED' END);
    END IF;
    SELECT count(*)::integer INTO v_open FROM "DispatchInvite" x WHERE x.dispatch_id = d.id AND x.status IN ('sent', 'quoted');
    -- A service is routed to someone. An item may be put on offer before anyone has asked.
    IF v_open + v_new_count < 1 AND d.dispatch_kind = 'service' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'NO_OPEN_INVITES'); END IF;
    IF v_open + v_new_count > 5 THEN RETURN jsonb_build_object('ok', false, 'error', 'TOO_MANY_INVITES'); END IF;

  ELSIF v_undo IS NOT NULL THEN
    IF d.accepted_fulfiller_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_APPROVED'); END IF;
    v_unapproved := true;

  ELSIF p_to_status = 'offers_ready' THEN
    v_quote := v_patch->'invite';
    IF jsonb_typeof(v_quote) <> 'object' OR (v_quote->>'id') IS NULL THEN
      RAISE EXCEPTION 'transition_dispatch: invite must be an object with an id' USING ERRCODE = '22023'; END IF;
    v_quote_cents := (v_quote->>'quote_cents')::integer;
    v_quote_deposit := (v_quote->>'deposit_cents')::integer;
    v_quote_digest := nullif(btrim(v_quote->>'terms_digest'), '');
    v_quote_id := (v_quote->>'quote_id')::uuid;
    IF v_quote_cents IS NULL OR v_quote_cents < 0 OR v_quote_digest IS NULL
       OR coalesce(v_quote_deposit, 0) < 0 OR coalesce(v_quote_deposit, 0) > v_quote_cents
       OR char_length(coalesce(v_quote->>'quote_scope_notes', '')) > 1000 THEN
      RAISE EXCEPTION 'transition_dispatch: a quote needs quote_cents and terms_digest, a deposit within the price and notes of at most 1000 characters'
        USING ERRCODE = '22023'; END IF;

    SELECT * INTO i FROM "DispatchInvite" x WHERE x.id = (v_quote->>'id')::uuid AND x.dispatch_id = d.id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_FOUND'); END IF;
    IF v_actor_id IS DISTINCT FROM i.candidate_id THEN RETURN jsonb_build_object('ok', false, 'error', 'ACTOR_NOT_ALLOWED'); END IF;
    IF i.candidate_type = 'fleet' THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
    IF i.candidate_type = 'person' AND d.license_required THEN RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
    IF i.status = 'accepted' AND v_from = 'offers_ready' AND d.accepted_fulfiller_id = i.candidate_id
       AND d.accepted_fulfiller_type = i.candidate_type THEN
      v_unapproved := true;
    ELSIF i.status NOT IN ('sent', 'quoted')
          AND NOT (d.dispatch_kind = 'item' AND i.status IN ('declined', 'expired', 'released')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_OPEN', 'invite_status', i.status);
    END IF;
    IF i.status = 'sent' AND i.expires_at IS NOT NULL AND i.expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
    IF i.status = 'sent' AND v_from = 'routing' AND d.routing_expires_at IS NOT NULL AND d.routing_expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ROUTING_EXPIRED'); END IF;
    IF public.dispatch_blocked(d.origin_user_id, i.candidate_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;
    IF v_quote_id IS NOT NULL THEN
      SELECT * INTO q FROM "BusinessQuote" b WHERE b.id = v_quote_id;
      IF NOT FOUND OR q.business_user_id <> i.candidate_id OR q.customer_user_id <> d.origin_user_id
         OR q.status <> 'sent' OR q.expires_at <= v_now THEN
        RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_NOT_LINKABLE'); END IF;
      IF q.total_cents <> v_quote_cents OR q.deposit_cents <> coalesce(v_quote_deposit, 0) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_MISMATCH'); END IF;
    END IF;

  ELSIF v_reopen THEN
    IF d.routing_expires_at IS NULL OR d.routing_expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ROUTING_EXPIRY_REQUIRED'); END IF;

  ELSIF v_from = 'offers_ready' AND p_to_status = 'routing' THEN
    IF d.accepted_fulfiller_id IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_APPROVED'); END IF;
    IF EXISTS (SELECT 1 FROM "DispatchInvite" x WHERE x.dispatch_id = d.id AND x.status = 'quoted') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'QUOTED_INVITES_REMAIN'); END IF;

  ELSIF v_from = 'offers_ready' AND p_to_status = 'scheduled' THEN
    IF d.accepted_fulfiller_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_APPROVED'); END IF;

  ELSIF v_from = 'needs_attention' AND p_to_status IN ('scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed') THEN
    IF d.confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_CONFIRMED'); END IF;

  ELSIF v_from = 'needs_attention' AND p_to_status = 'recorded' THEN
    IF d.confirmed_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_CONFIRMED'); END IF;
  END IF;

  -- An approval is never undone under a quote that Wave C holds as accepted (its deposit was paid, or it asked none
  -- and was accepted): whatever the caller read a moment ago, this is asked here, under the dispatch's lock. A quote
  -- still sent, closed or gone passes.
  IF v_unapproved AND d.linked_quote_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM "BusinessQuote" b WHERE b.id = d.linked_quote_id AND b.status IN ('accepted', 'done')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_ACCEPTED');
  END IF;

  -- The move.
  PERFORM set_config('pantopus.dispatch_txn', 'on', true);

  IF v_new_count > 0 THEN
    WITH made AS (
      INSERT INTO "DispatchInvite" (dispatch_id, candidate_type, candidate_id, status, sent_at, expires_at)
      SELECT d.id, n.e->>'candidate_type', (n.e->>'candidate_id')::uuid, 'sent', v_now, (n.e->>'expires_at')::timestamptz
        FROM jsonb_array_elements(v_new) AS n(e)
      RETURNING *
    ) SELECT jsonb_agg(to_jsonb(m)) INTO v_added FROM made m;
  END IF;

  IF v_undo IS NOT NULL THEN
    -- The chosen quote closed before the job was booked: its invite is closed with it and the choice is undone.
    UPDATE "DispatchInvite" x SET status = v_undo
     WHERE x.dispatch_id = d.id AND x.status = 'accepted' RETURNING * INTO i;
    v_invite := to_jsonb(i);
  ELSIF p_to_status = 'offers_ready' THEN
    UPDATE "DispatchInvite" x SET status = 'quoted', quote_id = v_quote_id, quote_cents = v_quote_cents,
      deposit_cents = v_quote_deposit, quote_scope_notes = v_quote->>'quote_scope_notes',
      proposed_window = nullif(v_quote->'proposed_window', 'null'::jsonb), terms_digest = v_quote_digest,
      responded_at = v_now,
      expires_at = CASE WHEN v_quote ? 'expires_at' THEN (v_quote->>'expires_at')::timestamptz ELSE x.expires_at END
     WHERE x.id = i.id RETURNING * INTO i;
    v_invite := to_jsonb(i);
  END IF;
  IF v_unapproved THEN
    d.accepted_fulfiller_type := NULL; d.accepted_fulfiller_id := NULL; d.terms_digest := NULL;
    d.price_cents := 0; d.deposit_cents := 0; d.linked_quote_id := NULL;
    d.scheduled_start_at := NULL; d.scheduled_end_at := NULL;
    -- An approval that is undone undoes its release too: the candidates it let go were told nothing, so the
    -- requester chooses among all of them again. A service only: on an item a released offer may be from an earlier
    -- deal, and people offer again themselves. Never a declined or expired invite.
    IF d.dispatch_kind = 'service' THEN
      WITH back AS (
        UPDATE "DispatchInvite" x SET status = CASE WHEN x.terms_digest IS NOT NULL THEN 'quoted' ELSE 'sent' END
         WHERE x.dispatch_id = d.id AND x.status = 'released'
         RETURNING x.id, x.candidate_type, x.candidate_id, x.status, x.quote_id
      ) SELECT coalesce(jsonb_agg(jsonb_build_object('invite_id', b.id, 'candidate_type', b.candidate_type,
                 'candidate_id', b.candidate_id, 'status', b.status, 'quote_id', b.quote_id)), '[]'::jsonb)
          INTO v_restored FROM back b;
    END IF;
  END IF;

  IF v_reopen THEN
    WITH undone AS (
      UPDATE "DispatchInvite" x SET status = 'released'
       WHERE x.dispatch_id = d.id AND x.status = 'accepted'
       RETURNING x.id, x.candidate_type, x.candidate_id, x.status, x.quote_id
    ) SELECT coalesce(jsonb_agg(jsonb_build_object('invite_id', u.id, 'candidate_type', u.candidate_type,
               'candidate_id', u.candidate_id, 'status', u.status, 'was', 'accepted', 'quote_id', u.quote_id)), '[]'::jsonb)
        INTO v_closed FROM undone u;
    d.accepted_fulfiller_type := NULL; d.accepted_fulfiller_id := NULL; d.terms_digest := NULL;
    d.linked_quote_id := NULL; d.payment_id := NULL; d.deposit_payment_id := NULL;
    d.scheduled_start_at := NULL; d.scheduled_end_at := NULL;
    d.access_kind := NULL; d.access_grant_encrypted := NULL; d.access_valid_from := NULL; d.access_expires_at := NULL;
    d.price_cents := coalesce((v_patch->>'price_cents')::integer, 0);
    d.deposit_cents := coalesce((v_patch->>'deposit_cents')::integer, 0);
  END IF;

  d.status := p_to_status;
  -- The system's undo leaves the dispatch waiting on offers when a quote is left to choose, for quotes when none is.
  IF v_undo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "DispatchInvite" x WHERE x.dispatch_id = d.id AND x.status = 'quoted') THEN
    d.status := 'routing';
  END IF;
  IF p_to_status = ANY (c_closed) THEN
    d.closed_at := coalesce(d.closed_at, v_now);
    IF p_to_status = 'confirmed' THEN d.confirmed_at := v_now; END IF;
    v_closed := public.dispatch_close_open_invites(d.id, NULL,
      CASE WHEN p_to_status = 'unfilled' THEN 'expired' ELSE 'released' END);
  ELSIF p_to_status = 'needs_attention' THEN
    d.closed_at := NULL;
  END IF;
  -- The sealed access note goes on every close, and once its time has passed.
  IF p_to_status = ANY (c_closed) OR (d.access_expires_at IS NOT NULL AND d.access_expires_at <= v_now) THEN
    d.access_grant_encrypted := NULL;
    IF p_to_status = ANY (c_closed) THEN d.access_expires_at := least(coalesce(d.access_expires_at, v_now), v_now); END IF;
  END IF;

  UPDATE "Dispatch" x SET
    status = d.status, license_required = d.license_required, route_mode = d.route_mode,
    scope_packet = d.scope_packet, area_label = d.area_label, place_ref = d.place_ref,
    accepted_fulfiller_type = d.accepted_fulfiller_type, accepted_fulfiller_id = d.accepted_fulfiller_id,
    terms_digest = d.terms_digest, price_cents = d.price_cents, deposit_cents = d.deposit_cents,
    payment_id = d.payment_id, deposit_payment_id = d.deposit_payment_id, linked_quote_id = d.linked_quote_id,
    scheduled_start_at = d.scheduled_start_at, scheduled_end_at = d.scheduled_end_at,
    rebook_source_business_id = d.rebook_source_business_id, rebook_source_dispatch_id = d.rebook_source_dispatch_id,
    completion_proof = d.completion_proof, access_kind = d.access_kind,
    access_grant_encrypted = d.access_grant_encrypted, access_valid_from = d.access_valid_from,
    access_expires_at = d.access_expires_at, support_case_id = d.support_case_id, home_log_id = d.home_log_id,
    routing_expires_at = d.routing_expires_at, crew_day_group_id = d.crew_day_group_id,
    confirmed_at = d.confirmed_at, closed_at = d.closed_at, updated_at = v_now
  WHERE x.id = d.id RETURNING * INTO d;

  PERFORM set_config('pantopus.dispatch_txn', 'off', true);

  v_answer := jsonb_build_object('ok', true, 'replayed', false, 'from', v_from, 'dispatch', to_jsonb(d));
  IF v_invite IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('invite', v_invite); END IF;
  IF v_unapproved THEN v_answer := v_answer || jsonb_build_object('unapproved', true); END IF;
  IF v_added IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('invites_added', v_added); END IF;
  IF v_closed IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('invites_closed', v_closed); END IF;
  IF v_restored IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('invites_restored', v_restored); END IF;
  RETURN v_answer;
END $function$;

REVOKE ALL ON FUNCTION public.dispatch_transition_actors(text, text, text), public.transition_dispatch(uuid, text[], text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_transition_actors(text, text, text), public.transition_dispatch(uuid, text[], text, jsonb)
  TO service_role;

COMMIT;
