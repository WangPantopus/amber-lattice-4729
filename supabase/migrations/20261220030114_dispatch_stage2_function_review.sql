-- Backwards compatible: yes. Three indexes and two CHECKs on the dispatch tables (which hold rows only where the
-- real_world_dispatch flag is on for someone), and six functions of the two dispatch migrations (20261219205830,
-- 20261219220044) replaced. No table, column, row, policy or client privilege changes. Every call the backend on
-- dev makes today answers as before, except where it would have done something this file names as a defect; the new
-- refusals are listed below and each is one the callers already map (a 409 or a retry).
--
-- Real-World Dispatch, Stage 2: fixes from the review of the two migrations (the findings are numbered as in that
-- review; the contract addendum, section S8, has the same list for the other sessions).
--
--  1  transition_dispatch answered "replayed" before it asked who was calling for which move. A repeat is now
--     answered only when the caller's role could have made that move from a status it names, with the terms it
--     names (TERMS_CHANGED otherwise); a move to offers_ready (a quote, an undo) is never answered as a repeat.
--  2  An approval is not undone under a quote whose deposit is paid while Wave C has not marked it accepted yet,
--     and the quote and its invoices are read under their own locks (QUOTE_ACCEPTED). approve_dispatch_quote and
--     the quote's link read the quote under its lock too.
--  3  An undone approval puts back only invites that can still be chosen: not run out, no block, and their Wave C
--     quote (when they have one) still open. The rest stay released.
--  4  One quote answers one invite and books one dispatch: both quote indexes are unique, and a quote another
--     invite or dispatch holds answers QUOTE_NOT_LINKABLE (QUOTE_NOT_OPEN at an approval).
--  5  The system's undo is refused while the dispatch's quote is still open in Wave C (QUOTE_STILL_OPEN), so a late
--     call about an earlier quote never undoes the approval of the one that replaced it; a caller that passes
--     expected_terms_digest is held to it as on any move.
--  6  An undo empties the sealed access note, its window and the payment ids with the choice (the ids are answered
--     as payments_detached).
--  7  An approved dispatch is never ended as unfilled (ALREADY_APPROVED). Cancelling one that was approved and never
--     booked lets the chosen invite go (in invites_closed, was 'accepted') and answers the invites that approval
--     had released (invites_released_before).
--  8  approve_dispatch_quote and claim_first_accept_invite answer NOT_APPROVABLE / NOT_ROUTING, never "replayed",
--     on a dispatch that is cancelled, refunded or unfilled.
--  9  While an approval stands nobody quotes beside it (ALREADY_APPROVED); a first quote after routing_expires_at
--     is ROUTING_EXPIRED whatever the invite was; a quote must be good for some time yet (INVITE_EXPIRED).
--  10 "Dispatch"(home_id) is indexed, and drafting -> routing takes the home's row lock before the dispatch's, the
--     order a home's deletion takes them in: a home is never deleted from under a dispatch that became active in
--     the same moment.
--  11 A candidate is an account of the kind it is invited as (a business a business account, a person a personal
--     one); favors and paid help are never quoted or approved from a quote (WRONG_ROUTE_MODE: they are taken by a
--     first accept, which holds the opt-in, the pause and the month's cap); an invite written directly is held to
--     the same rules as one the function writes (kind of candidate, block, 5 open at once for a service); an item
--     has an item route and a service a service route (CHECK).
--  12 A rental's deposit may be more than its fee.
--  13 A quote link is emptied by a direct write only when its quote is gone; a move to changed carries a digest
--     that differs; a proposed window is taken whole or not at all, and a dispatch's window is in order (CHECK);
--     approve_dispatch_quote takes only offers_ready; invites are locked in id order; paid help is booked only over
--     a payment that is authorized (PAYMENT_REQUIRED).
--
-- Not changed, on purpose: scope_packet stays writable after an approval. It carries the server's own notes (an
-- item's deal, a window being asked, counts), written at every status by the code on dev; what the requester
-- agreed to is the quote's own scope, which is inside terms_digest.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Indexes and checks ───────────────────────────────────────────────────

-- One quote answers one invite and books one dispatch (finding 4). The plain indexes become unique ones.
DROP INDEX IF EXISTS public.idx_dispatch_invite_quote;
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispatch_invite_quote
  ON public."DispatchInvite"(quote_id)
  WHERE quote_id IS NOT NULL;
DROP INDEX IF EXISTS public.idx_dispatch_linked_quote;
CREATE UNIQUE INDEX IF NOT EXISTS idx_dispatch_linked_quote
  ON public."Dispatch"(linked_quote_id)
  WHERE linked_quote_id IS NOT NULL;

-- A home's dispatches: read by every check of whether a home may be deleted, and by the deletion itself (finding 10).
CREATE INDEX IF NOT EXISTS idx_dispatch_home
  ON public."Dispatch"(home_id)
  WHERE home_id IS NOT NULL;

ALTER TABLE public."Dispatch"
  DROP CONSTRAINT IF EXISTS dispatch_kind_fits_route,
  ADD  CONSTRAINT dispatch_kind_fits_route CHECK (
    (dispatch_kind = 'item') = (route_mode IN ('item_free', 'item_borrow', 'item_rent', 'item_sale'))),
  DROP CONSTRAINT IF EXISTS dispatch_window_in_order,
  ADD  CONSTRAINT dispatch_window_in_order CHECK (
    scheduled_start_at IS NULL OR scheduled_end_at IS NULL OR scheduled_end_at >= scheduled_start_at);

-- ── 2. Guards ───────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.dispatch_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.license_required AND NOT OLD.license_required
     AND EXISTS (SELECT 1 FROM "DispatchInvite" i WHERE i.dispatch_id = NEW.id AND i.candidate_type = 'person'
                    AND i.status IN ('sent', 'quoted', 'accepted')) THEN
    RAISE EXCEPTION 'A dispatch that needs a licence cannot have a person invited' USING ERRCODE = 'PT409';
  END IF;
  IF coalesce(current_setting('pantopus.dispatch_txn', true), '') = 'on' THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'drafting' OR NEW.accepted_fulfiller_type IS NOT NULL OR NEW.accepted_fulfiller_id IS NOT NULL
       OR NEW.confirmed_at IS NOT NULL OR NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'A dispatch starts as a draft with no fulfiller' USING ERRCODE = 'PT409';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.accepted_fulfiller_type IS DISTINCT FROM OLD.accepted_fulfiller_type
     OR NEW.accepted_fulfiller_id IS DISTINCT FROM OLD.accepted_fulfiller_id
     OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
     OR NEW.origin_user_id IS DISTINCT FROM OLD.origin_user_id OR NEW.origin_type IS DISTINCT FROM OLD.origin_type
     OR NEW.dispatch_kind IS DISTINCT FROM OLD.dispatch_kind THEN
    RAISE EXCEPTION 'A dispatch''s status, fulfiller, origin and kind change only through the dispatch functions'
      USING ERRCODE = 'PT409';
  END IF;
  IF OLD.status <> 'drafting' AND (
       NEW.license_required IS DISTINCT FROM OLD.license_required OR NEW.route_mode IS DISTINCT FROM OLD.route_mode
       OR NEW.terms_digest IS DISTINCT FROM OLD.terms_digest OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
       OR NEW.deposit_cents IS DISTINCT FROM OLD.deposit_cents
       OR (NEW.linked_quote_id IS DISTINCT FROM OLD.linked_quote_id
           AND (NEW.linked_quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM "BusinessQuote" b WHERE b.id = OLD.linked_quote_id)))) THEN
    RAISE EXCEPTION 'After the draft, a dispatch''s licence rule, route and terms change only through the dispatch functions'
      USING ERRCODE = 'PT409';
  END IF;
  IF OLD.accepted_fulfiller_id IS NOT NULL AND (NEW.scheduled_start_at IS DISTINCT FROM OLD.scheduled_start_at
       OR NEW.scheduled_end_at IS DISTINCT FROM OLD.scheduled_end_at) THEN
    RAISE EXCEPTION 'Once a fulfiller is set, a dispatch''s dates change only through the dispatch functions' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.dispatch_invite_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_status text; v_license boolean; v_origin uuid; v_fulfiller uuid; v_mode text; v_kind text; v_account text;
BEGIN
  IF coalesce(current_setting('pantopus.dispatch_txn', true), '') = 'on' THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'sent' OR NEW.quote_id IS NOT NULL OR NEW.quote_cents IS NOT NULL OR NEW.deposit_cents IS NOT NULL
       OR NEW.quote_scope_notes IS NOT NULL OR NEW.proposed_window IS NOT NULL OR NEW.terms_digest IS NOT NULL
       OR NEW.responded_at IS NOT NULL THEN
      RAISE EXCEPTION 'An invite starts as sent, with no terms' USING ERRCODE = 'PT409';
    END IF;
    SELECT d.status, d.license_required, d.origin_user_id, d.accepted_fulfiller_id, d.route_mode, d.dispatch_kind
      INTO v_status, v_license, v_origin, v_fulfiller, v_mode, v_kind
      FROM "Dispatch" d WHERE d.id = NEW.dispatch_id FOR SHARE;
    IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key refuses it
    IF v_status NOT IN ('drafting', 'routing', 'offers_ready') OR v_fulfiller IS NOT NULL THEN
      RAISE EXCEPTION 'This dispatch no longer takes invites' USING ERRCODE = 'PT409';
    END IF;
    IF v_license AND NEW.candidate_type = 'person' THEN
      RAISE EXCEPTION 'A dispatch that needs a licence cannot have a person invited' USING ERRCODE = 'PT409';
    END IF;
    IF NEW.candidate_id = v_origin THEN
      RAISE EXCEPTION 'A requester is never invited to their own dispatch' USING ERRCODE = 'PT409';
    END IF;
    -- The same rules transition_dispatch holds for the invites it writes itself.
    IF NEW.candidate_type = 'fleet'
       OR (NEW.candidate_type = 'person' AND v_mode IN ('business_quote', 'direct_rebook', 'crew_day'))
       OR (NEW.candidate_type = 'business' AND v_mode IN ('favor', 'individual_paid')) THEN
      RAISE EXCEPTION 'This kind of candidate cannot be invited to this dispatch' USING ERRCODE = 'PT409';
    END IF;
    SELECT u.account_type::text INTO v_account FROM "User" u WHERE u.id = NEW.candidate_id;
    IF v_account IS NULL OR (NEW.candidate_type = 'business') <> (v_account = 'business')
       OR (NEW.candidate_type = 'person' AND v_account <> 'individual') THEN
      RAISE EXCEPTION 'The candidate is not an account of that kind' USING ERRCODE = 'PT409';
    END IF;
    IF public.dispatch_blocked(v_origin, NEW.candidate_id) THEN
      RAISE EXCEPTION 'A blocked pair is never put together' USING ERRCODE = 'PT409';
    END IF;
    -- A service is put to at most 5 candidates at once. An item takes any number of offers.
    IF v_kind = 'service' AND (SELECT count(*) FROM "DispatchInvite" x
                                WHERE x.dispatch_id = NEW.dispatch_id AND x.status IN ('sent', 'quoted')) >= 5 THEN
      RAISE EXCEPTION 'At most 5 invites are open at once' USING ERRCODE = 'PT409';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id OR NEW.candidate_type IS DISTINCT FROM OLD.candidate_type
     OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
     OR (NEW.quote_id IS DISTINCT FROM OLD.quote_id
         AND (NEW.quote_id IS NOT NULL OR EXISTS (SELECT 1 FROM "BusinessQuote" b WHERE b.id = OLD.quote_id)))
     OR NEW.quote_cents IS DISTINCT FROM OLD.quote_cents OR NEW.deposit_cents IS DISTINCT FROM OLD.deposit_cents
     OR NEW.quote_scope_notes IS DISTINCT FROM OLD.quote_scope_notes
     OR NEW.proposed_window IS DISTINCT FROM OLD.proposed_window OR NEW.terms_digest IS DISTINCT FROM OLD.terms_digest THEN
    RAISE EXCEPTION 'An invite''s candidate and terms change only through the dispatch functions' USING ERRCODE = 'PT409';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (OLD.status IN ('sent', 'quoted') AND NEW.status IN ('declined', 'expired')) THEN
      RAISE EXCEPTION 'Outside the dispatch functions an open invite can only be declined or run out' USING ERRCODE = 'PT409';
    END IF;
    IF NEW.status = 'declined' AND NEW.responded_at IS NULL THEN NEW.responded_at := now(); END IF;
  ELSIF OLD.status NOT IN ('sent', 'quoted')
        AND (NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.responded_at IS DISTINCT FROM OLD.responded_at) THEN
    RAISE EXCEPTION 'An invite that was answered or closed does not change' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;

-- ── 3. Closing open invites, rows locked in one order ───────────────────────

CREATE OR REPLACE FUNCTION public.dispatch_close_open_invites(p_dispatch_id uuid, p_keep_invite_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_closed jsonb;
BEGIN
  WITH open AS (
    SELECT x.id, x.status AS was FROM "DispatchInvite" x
     WHERE x.dispatch_id = p_dispatch_id AND x.status IN ('sent', 'quoted')
       AND (p_keep_invite_id IS NULL OR x.id <> p_keep_invite_id)
     ORDER BY x.id
       FOR UPDATE
  ), closed AS (
    UPDATE "DispatchInvite" i SET status = p_status FROM open o WHERE i.id = o.id
     RETURNING i.id, i.candidate_type, i.candidate_id, i.status, i.quote_id, o.was
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('invite_id', c.id, 'candidate_type', c.candidate_type,
             'candidate_id', c.candidate_id, 'status', c.status, 'was', c.was, 'quote_id', c.quote_id)), '[]'::jsonb)
      INTO v_closed FROM closed c;
  RETURN v_closed;
END $function$;

-- ── 4. transition_dispatch ──────────────────────────────────────────────────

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
  v_undo text; v_restored jsonb; v_home uuid; v_account text; v_expires timestamptz; v_before jsonb; v_detached jsonb;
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

  -- A dispatch that is about to be put to people holds its home: the home's row is locked first (the order a home's
  -- deletion takes them in), so a deletion that is under way finishes before this move and one that starts after
  -- it finds the dispatch under way and is refused.
  IF p_to_status = 'routing' THEN
    SELECT x.home_id INTO v_home FROM "Dispatch" x WHERE x.id = p_dispatch_id;
    IF v_home IS NOT NULL THEN PERFORM 1 FROM "Home" h WHERE h.id = v_home FOR KEY SHARE; END IF;
  END IF;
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
    -- A repeat of a finished move: answered only when this caller's role could have made that move from one of the
    -- statuses it names, and with the terms it names. A quote or an undo (a move to offers_ready) is never a repeat:
    -- each carries its own invite, and answering "done" would drop it.
    IF v_from = p_to_status AND p_to_status <> 'offers_ready' THEN
      IF NOT EXISTS (SELECT 1 FROM unnest(p_from_statuses) AS f(s)
                      WHERE v_actor = ANY (public.dispatch_transition_actors(f.s, p_to_status, d.dispatch_kind))) THEN
        IF EXISTS (SELECT 1 FROM unnest(p_from_statuses) AS f(s)
                    WHERE public.dispatch_transition_actors(f.s, p_to_status, d.dispatch_kind) IS NOT NULL) THEN
          RETURN jsonb_build_object('ok', false, 'error', 'ACTOR_NOT_ALLOWED');
        END IF;
        RETURN jsonb_build_object('ok', false, 'error', 'STATUS_MISMATCH', 'status', v_from);
      END IF;
      IF 'changed' = ANY (p_from_statuses) AND p_to_status = 'scheduled' AND NOT (v_patch ? 'expected_terms_digest') THEN
        RAISE EXCEPTION 'transition_dispatch: changed -> scheduled needs expected_terms_digest' USING ERRCODE = '22023'; END IF;
      IF v_patch ? 'expected_terms_digest' AND (v_patch->>'expected_terms_digest') IS DISTINCT FROM d.terms_digest THEN
        RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', d.terms_digest);
      END IF;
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
  IF p_to_status = 'changed' AND v_from <> 'needs_attention' AND btrim(v_patch->>'terms_digest') IS NOT DISTINCT FROM d.terms_digest THEN
    RAISE EXCEPTION 'transition_dispatch: a move to changed needs a terms_digest that differs from the one that stands' USING ERRCODE = '22023'; END IF;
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
        SELECT u.account_type::text INTO v_account FROM "User" u WHERE u.id = v_cand;
        IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_NOT_FOUND'); END IF;
        -- A business is a business account, a person a personal one: a licence is never met by naming a person a business.
        IF (v_type = 'business') <> (v_account IS NOT DISTINCT FROM 'business') OR (v_type = 'person' AND v_account IS DISTINCT FROM 'individual') THEN
          RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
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
    -- And the other way round: a business on a route that is put to people, or a fleet on any.
    IF EXISTS (SELECT 1 FROM "DispatchInvite" x WHERE x.dispatch_id = d.id AND x.status IN ('sent', 'quoted')
                  AND (x.candidate_type = 'fleet' OR (x.candidate_type = 'business' AND d.route_mode IN ('favor', 'individual_paid')))) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED');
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
       OR coalesce(v_quote_deposit, 0) < 0 OR (d.route_mode <> 'item_rent' AND coalesce(v_quote_deposit, 0) > v_quote_cents)
       OR char_length(coalesce(v_quote->>'quote_scope_notes', '')) > 1000 THEN
      RAISE EXCEPTION 'transition_dispatch: a quote needs quote_cents and terms_digest, a deposit within the price and notes of at most 1000 characters'
        USING ERRCODE = '22023'; END IF;

    SELECT * INTO i FROM "DispatchInvite" x WHERE x.id = (v_quote->>'id')::uuid AND x.dispatch_id = d.id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_FOUND'); END IF;
    IF v_actor_id IS DISTINCT FROM i.candidate_id THEN RETURN jsonb_build_object('ok', false, 'error', 'ACTOR_NOT_ALLOWED'); END IF;
    IF i.candidate_type = 'fleet' THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
    IF i.candidate_type = 'person' AND d.license_required THEN RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
    -- Favors and paid help are taken by a first accept (claim_first_accept_invite: opt-in, pause, the month's cap),
    -- never quoted; and a candidate fits the route it answers.
    IF d.route_mode IN ('favor', 'individual_paid') THEN RETURN jsonb_build_object('ok', false, 'error', 'WRONG_ROUTE_MODE'); END IF;
    IF i.candidate_type = 'person' AND d.route_mode IN ('business_quote', 'direct_rebook', 'crew_day') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
    -- While an approval stands, only the approved candidate may quote again (that undoes it); nobody quotes beside it.
    IF d.accepted_fulfiller_id IS NOT NULL AND NOT (i.status = 'accepted' AND d.accepted_fulfiller_id = i.candidate_id
         AND d.accepted_fulfiller_type = i.candidate_type) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_APPROVED'); END IF;
    IF i.status = 'accepted' AND v_from = 'offers_ready' AND d.accepted_fulfiller_id = i.candidate_id
       AND d.accepted_fulfiller_type = i.candidate_type THEN
      v_unapproved := true;
    ELSIF i.status NOT IN ('sent', 'quoted')
          AND NOT (d.dispatch_kind = 'item' AND i.status IN ('declined', 'expired', 'released')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_OPEN', 'invite_status', i.status);
    END IF;
    IF i.status = 'sent' AND i.expires_at IS NOT NULL AND i.expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
    -- A first quote after the window to answer has ended, whatever the invite was before.
    IF v_from = 'routing' AND d.routing_expires_at IS NOT NULL AND d.routing_expires_at <= v_now THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ROUTING_EXPIRED'); END IF;
    -- The quote must be good for some time yet: the deadline it names, else the one the invite holds.
    v_expires := CASE WHEN v_quote ? 'expires_at' THEN (v_quote->>'expires_at')::timestamptz ELSE i.expires_at END;
    IF v_expires IS NOT NULL AND v_expires <= v_now THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
    IF public.dispatch_blocked(d.origin_user_id, i.candidate_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;
    IF v_quote_id IS NOT NULL THEN
      -- Read under the quote's own lock (Wave C's functions take it): a replace, a withdraw or an accept that is
      -- under way is finished before this reads it. Wave C never locks a dispatch, so the order cannot cross.
      SELECT * INTO q FROM "BusinessQuote" b WHERE b.id = v_quote_id FOR SHARE;
      -- One quote answers one invite: a quote another invite or another dispatch already holds is not linked again.
      IF EXISTS (SELECT 1 FROM "DispatchInvite" x WHERE x.quote_id = v_quote_id AND x.id <> i.id)
         OR EXISTS (SELECT 1 FROM "Dispatch" x WHERE x.linked_quote_id = v_quote_id AND x.id <> d.id) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_NOT_LINKABLE'); END IF;
      IF q.id IS NULL OR q.business_user_id <> i.candidate_id OR q.customer_user_id <> d.origin_user_id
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

  ELSIF p_to_status = 'unfilled' THEN
    -- Nobody took it: never said of a dispatch whose requester approved a quote (undo the approval, or cancel).
    IF d.accepted_fulfiller_id IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_APPROVED'); END IF;

  ELSIF v_from = 'needs_attention' AND p_to_status IN ('scheduled', 'changed', 'in_motion', 'reported_done', 'confirmed') THEN
    IF d.confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_CONFIRMED'); END IF;

  ELSIF v_from = 'needs_attention' AND p_to_status = 'recorded' THEN
    IF d.confirmed_at IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_CONFIRMED'); END IF;
  END IF;

  -- An approval is never undone under a quote that Wave C holds as accepted (its deposit was paid, or it asked none
  -- and was accepted): whatever the caller read a moment ago, this is asked here, under the dispatch's lock. A quote
  -- still sent, closed or gone passes.
  IF v_unapproved AND d.linked_quote_id IS NOT NULL THEN
    -- Under the quote's own lock and its invoices' (Dispatch, invite, quote, invoice: Wave C takes the last two in
    -- that order and never the first two), so an accept or a deposit that is landing is seen, not raced.
    SELECT * INTO q FROM "BusinessQuote" b WHERE b.id = d.linked_quote_id FOR SHARE;
    IF q.id IS NOT NULL THEN
      PERFORM 1 FROM "BusinessInvoice" v WHERE v.quote_id = q.id ORDER BY v.id FOR SHARE;
      -- Accepted, or its deposit is paid and the quote not yet marked (Wave C marks it in a second step): held.
      IF q.status IN ('accepted', 'done')
         OR EXISTS (SELECT 1 FROM "BusinessInvoice" v WHERE v.quote_id = q.id AND v.status = 'paid') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_ACCEPTED');
      END IF;
      -- Still open in Wave C: it could yet be paid for. The undo is for a quote that has closed (or been replaced);
      -- a late call about an earlier quote never undoes the approval of this one.
      IF q.status = 'sent' AND q.expires_at > v_now THEN
        RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_STILL_OPEN');
      END IF;
    END IF;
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
    -- What was noted for the candidate who is no longer chosen goes with the choice: the sealed access note and its
    -- window (never read by whoever is chosen next), and the payments made for those terms. Their ids are answered
    -- (payments_detached): the caller lets their holds go, before asking or right after.
    IF d.payment_id IS NOT NULL OR d.deposit_payment_id IS NOT NULL THEN
      v_detached := jsonb_build_object('payment_id', d.payment_id, 'deposit_payment_id', d.deposit_payment_id);
    END IF;
    d.payment_id := NULL; d.deposit_payment_id := NULL;
    d.access_kind := NULL; d.access_grant_encrypted := NULL; d.access_valid_from := NULL; d.access_expires_at := NULL;
    -- An approval that is undone undoes its release too: the candidates it let go were told nothing, so the
    -- requester chooses among all of them again. A service only: on an item a released offer may be from an earlier
    -- deal, and people offer again themselves. Never a declined or expired invite.
    IF d.dispatch_kind = 'service' THEN
      WITH back AS (
        -- Only one that can still be chosen: its own time has not run out, no block stands between the two, and
        -- its Wave C quote (when it has one) is still open. The rest stay released.
        UPDATE "DispatchInvite" x SET status = CASE WHEN x.terms_digest IS NOT NULL THEN 'quoted' ELSE 'sent' END
         WHERE x.id IN (SELECT r.id FROM "DispatchInvite" r
                         WHERE r.dispatch_id = d.id AND r.status = 'released'
                           AND (r.expires_at IS NULL OR r.expires_at > v_now)
                           AND NOT public.dispatch_blocked(d.origin_user_id, r.candidate_id)
                           AND (r.quote_id IS NULL OR EXISTS (SELECT 1 FROM "BusinessQuote" b
                                  WHERE b.id = r.quote_id AND b.status = 'sent' AND b.expires_at > v_now))
                         ORDER BY r.id FOR UPDATE)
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
    -- Approved and never booked: the chosen invite is let go with the dispatch (answered with was 'accepted'), and
    -- the invites that approval released are answered apart (invites_released_before), so their Wave C quotes,
    -- still open because nobody was told, can be closed.
    IF v_from = 'offers_ready' AND d.accepted_fulfiller_id IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('invite_id', r.id, 'candidate_type', r.candidate_type,
               'candidate_id', r.candidate_id, 'status', r.status, 'was', 'released', 'quote_id', r.quote_id) ORDER BY r.id), '[]'::jsonb)
        INTO v_before FROM "DispatchInvite" r WHERE r.dispatch_id = d.id AND r.status = 'released';
      WITH let_go AS (
        UPDATE "DispatchInvite" x SET status = 'released'
         WHERE x.dispatch_id = d.id AND x.status = 'accepted'
         RETURNING x.id, x.candidate_type, x.candidate_id, x.status, x.quote_id
      ) SELECT v_closed || coalesce(jsonb_agg(jsonb_build_object('invite_id', g.id, 'candidate_type', g.candidate_type,
                 'candidate_id', g.candidate_id, 'status', g.status, 'was', 'accepted', 'quote_id', g.quote_id)), '[]'::jsonb)
          INTO v_closed FROM let_go g;
    END IF;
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
  IF v_before IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('invites_released_before', v_before); END IF;
  IF v_detached IS NOT NULL THEN v_answer := v_answer || jsonb_build_object('payments_detached', v_detached); END IF;
  RETURN v_answer;
END $function$;

-- ── 5. approve_dispatch_quote ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.approve_dispatch_quote(p_dispatch_id uuid, p_invite_id uuid, p_origin_user_id uuid, p_expected_terms_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_expected text := nullif(btrim(p_expected_terms_digest), '');
  v_now timestamptz := now();
  d "Dispatch"; i "DispatchInvite"; q "BusinessQuote";
  v_found boolean; v_start timestamptz; v_end timestamptz; v_released jsonb;
BEGIN
  IF p_dispatch_id IS NULL OR p_invite_id IS NULL OR p_origin_user_id IS NULL THEN
    RAISE EXCEPTION 'approve_dispatch_quote: p_dispatch_id, p_invite_id and p_origin_user_id are required' USING ERRCODE = '22023'; END IF;
  IF v_expected IS NULL THEN
    RAISE EXCEPTION 'approve_dispatch_quote: p_expected_terms_digest is required' USING ERRCODE = '22023'; END IF;

  SELECT * INTO d FROM "Dispatch" x WHERE x.id = p_dispatch_id AND x.origin_user_id = p_origin_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'DISPATCH_NOT_FOUND'); END IF;
  SELECT * INTO i FROM "DispatchInvite" x WHERE x.id = p_invite_id AND x.dispatch_id = d.id FOR UPDATE;
  v_found := FOUND;

  -- A dispatch that was called off, refunded or ended unfilled is not approved again, and a repeat is not "done".
  IF d.status IN ('cancelled', 'refunded', 'unfilled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_APPROVABLE', 'status', d.status); END IF;
  IF v_found AND i.status = 'accepted' AND d.accepted_fulfiller_id = i.candidate_id
     AND d.accepted_fulfiller_type = i.candidate_type THEN
    IF d.terms_digest IS DISTINCT FROM v_expected THEN
      RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', d.terms_digest); END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
      'notify_released', '[]'::jsonb);
  END IF;
  IF d.status <> 'offers_ready' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_APPROVABLE', 'status', d.status); END IF;
  IF d.accepted_fulfiller_id IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_APPROVED'); END IF;
  -- One answer for every invite that is not a standing quote: a decline is never told apart from an unknown id.
  IF NOT v_found OR i.status <> 'quoted' THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_FOUND'); END IF;

  IF i.candidate_type = 'fleet' THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
  IF i.candidate_type = 'person' AND d.license_required THEN RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
  -- Favors and paid help are taken by a first accept (opt-in, pause, the month's cap), never approved from a quote.
  IF d.route_mode IN ('favor', 'individual_paid') THEN RETURN jsonb_build_object('ok', false, 'error', 'WRONG_ROUTE_MODE'); END IF;
  IF i.candidate_type = 'person' AND d.route_mode IN ('business_quote', 'direct_rebook', 'crew_day') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
  IF public.dispatch_blocked(d.origin_user_id, i.candidate_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;
  IF i.expires_at IS NOT NULL AND i.expires_at <= v_now THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
  IF i.terms_digest IS DISTINCT FROM v_expected THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', i.terms_digest); END IF;
  IF i.quote_id IS NOT NULL THEN
    -- Under the quote's own lock (Wave C's replace, withdraw and accept take it): one that is under way is seen.
    SELECT * INTO q FROM "BusinessQuote" b WHERE b.id = i.quote_id FOR SHARE;
    -- One quote books one dispatch.
    IF EXISTS (SELECT 1 FROM "Dispatch" x WHERE x.linked_quote_id = i.quote_id AND x.id <> d.id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_NOT_OPEN'); END IF;
    IF q.id IS NULL OR q.status = 'replaced' OR q.total_cents <> i.quote_cents OR q.deposit_cents <> coalesce(i.deposit_cents, 0) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', i.terms_digest, 'quote_replaced', true); END IF;
    -- Accepted already (the requester said yes on the quote itself) is this same yes.
    IF q.status NOT IN ('sent', 'accepted') OR (q.status = 'sent' AND q.expires_at <= v_now) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'QUOTE_NOT_OPEN'); END IF;
  END IF;

  -- The window the candidate proposed, when it reads as two times.
  BEGIN
    v_start := (i.proposed_window->>'start_at')::timestamptz;
    v_end := (i.proposed_window->>'end_at')::timestamptz;
  EXCEPTION WHEN OTHERS THEN
    v_start := NULL; v_end := NULL;
  END;
  -- Both ends or neither: half a window is never laid over what the draft held.
  IF v_start IS NULL OR v_end IS NULL OR v_end < v_start THEN v_start := NULL; v_end := NULL; END IF;

  PERFORM set_config('pantopus.dispatch_txn', 'on', true);
  UPDATE "DispatchInvite" x SET status = 'accepted' WHERE x.id = i.id RETURNING * INTO i;
  v_released := public.dispatch_close_open_invites(d.id, i.id, 'released');
  UPDATE "Dispatch" x SET
    accepted_fulfiller_type = i.candidate_type, accepted_fulfiller_id = i.candidate_id,
    terms_digest = i.terms_digest, price_cents = i.quote_cents, deposit_cents = coalesce(i.deposit_cents, 0),
    linked_quote_id = i.quote_id,
    scheduled_start_at = CASE WHEN v_start IS NOT NULL THEN v_start ELSE x.scheduled_start_at END,
    scheduled_end_at = CASE WHEN v_start IS NOT NULL THEN v_end ELSE x.scheduled_end_at END,
    updated_at = v_now
  WHERE x.id = d.id RETURNING * INTO d;
  PERFORM set_config('pantopus.dispatch_txn', 'off', true);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
    'notify_released', v_released);
END $function$;

-- ── 6. claim_first_accept_invite ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.claim_first_accept_invite(p_dispatch_id uuid, p_invite_id uuid, p_candidate_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_month text := to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM');
  d "Dispatch"; i "DispatchInvite"; h "HelperPreference";
  v_paid boolean; v_count integer; v_cap integer; v_released jsonb;
BEGIN
  IF p_dispatch_id IS NULL OR p_invite_id IS NULL OR p_candidate_id IS NULL THEN
    RAISE EXCEPTION 'claim_first_accept_invite: p_dispatch_id, p_invite_id and p_candidate_id are required' USING ERRCODE = '22023'; END IF;

  SELECT * INTO d FROM "Dispatch" x WHERE x.id = p_dispatch_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'DISPATCH_NOT_FOUND'); END IF;
  SELECT * INTO i FROM "DispatchInvite" x
   WHERE x.id = p_invite_id AND x.dispatch_id = d.id AND x.candidate_id = p_candidate_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_FOUND'); END IF;

  -- A dispatch that is over is not taken, and a repeat on it is not "done".
  IF d.status IN ('cancelled', 'refunded', 'unfilled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_ROUTING', 'status', d.status); END IF;
  IF i.status = 'accepted' AND d.accepted_fulfiller_id = i.candidate_id AND d.accepted_fulfiller_type = i.candidate_type THEN
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
      'notify_released', '[]'::jsonb, 'helper', NULL);
  END IF;
  IF d.status <> 'routing' THEN
    IF d.accepted_fulfiller_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_CLAIMED'); END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_ROUTING', 'status', d.status);
  END IF;
  IF d.route_mode NOT IN ('favor', 'individual_paid', 'item_free', 'item_borrow') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'WRONG_ROUTE_MODE'); END IF;
  -- D2-INV-1: work that needs a licence never goes to a person.
  IF d.license_required THEN RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
  IF i.candidate_type <> 'person' THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
  IF i.status <> 'sent' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_OPEN', 'invite_status', i.status); END IF;
  IF d.routing_expires_at IS NOT NULL AND d.routing_expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ROUTING_EXPIRED'); END IF;
  IF i.expires_at IS NOT NULL AND i.expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
  IF public.dispatch_blocked(d.origin_user_id, i.candidate_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;

  -- D2-INV-2: paid help is booked (and its address can open) only over a card hold that stands. The server asks
  -- its own rail first; here the row must at least name a payment that is authorized or taken.
  IF d.route_mode = 'individual_paid' AND d.price_cents > 0 AND NOT EXISTS (
       SELECT 1 FROM "Payment" p WHERE p.id = d.payment_id
          AND p.payment_status::text IN ('authorized', 'captured_hold')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'PAYMENT_REQUIRED');
  END IF;

  -- The helper's own row: two accepts by one person (of two dispatches) count one after the other.
  v_paid := d.route_mode = 'individual_paid';
  SELECT * INTO h FROM "HelperPreference" x WHERE x.user_id = p_candidate_id FOR UPDATE;
  IF NOT FOUND OR (v_paid AND NOT h.paid_help_enabled) OR (NOT v_paid AND NOT h.favors_enabled) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'HELPER_NOT_OPTED_IN'); END IF;
  IF h.paused THEN RETURN jsonb_build_object('ok', false, 'error', 'HELPER_PAUSED'); END IF;
  IF v_paid THEN
    v_cap := h.paid_monthly_cap;
    v_count := CASE WHEN h.paid_month_key IS NOT DISTINCT FROM v_month THEN h.paid_month_count ELSE 0 END;
  ELSE
    v_cap := h.favor_monthly_cap;
    v_count := CASE WHEN h.favor_month_key IS NOT DISTINCT FROM v_month THEN h.favor_month_count ELSE 0 END;
  END IF;
  IF v_count >= v_cap THEN
    RETURN jsonb_build_object('ok', false, 'error', 'MONTHLY_CAP_REACHED', 'month_key', v_month,
      'month_count', v_count, 'monthly_cap', v_cap);
  END IF;
  v_count := v_count + 1;

  PERFORM set_config('pantopus.dispatch_txn', 'on', true);
  IF v_paid THEN
    UPDATE "HelperPreference" x SET paid_month_key = v_month, paid_month_count = v_count, updated_at = v_now WHERE x.user_id = h.user_id;
  ELSE
    UPDATE "HelperPreference" x SET favor_month_key = v_month, favor_month_count = v_count, updated_at = v_now WHERE x.user_id = h.user_id;
  END IF;
  UPDATE "DispatchInvite" x SET status = 'accepted', responded_at = v_now WHERE x.id = i.id RETURNING * INTO i;
  v_released := public.dispatch_close_open_invites(d.id, i.id, 'released');
  UPDATE "Dispatch" x SET status = 'scheduled', accepted_fulfiller_type = i.candidate_type,
    accepted_fulfiller_id = i.candidate_id, updated_at = v_now
  WHERE x.id = d.id RETURNING * INTO d;
  PERFORM set_config('pantopus.dispatch_txn', 'off', true);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
    'notify_released', v_released,
    'helper', jsonb_build_object('pool', CASE WHEN v_paid THEN 'paid' ELSE 'favor' END, 'month_key', v_month,
      'month_count', v_count, 'monthly_cap', v_cap, 'cap_reached', v_count >= v_cap));
END $function$;

REVOKE ALL ON FUNCTION public.dispatch_guard(), public.dispatch_invite_guard(),
  public.dispatch_close_open_invites(uuid, uuid, text),
  public.transition_dispatch(uuid, text[], text, jsonb),
  public.approve_dispatch_quote(uuid, uuid, uuid, text),
  public.claim_first_accept_invite(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_dispatch(uuid, text[], text, jsonb),
  public.approve_dispatch_quote(uuid, uuid, uuid, text),
  public.claim_first_accept_invite(uuid, uuid, uuid)
  TO service_role;
REVOKE ALL ON FUNCTION public.dispatch_close_open_invites(uuid, uuid, text) FROM service_role;

COMMIT;
