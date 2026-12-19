-- Backwards compatible: yes. Additive only: one flag row (off), three new tables only the server reads (founder
-- decision A1 of 2026-12-18), their indexes, two guard triggers on the new tables, and new service_role-only
-- functions. No existing table, column, row, policy or client privilege changes. One existing function,
-- home_delete_eligibility, gains two conditions that read the new "Dispatch" table and that no home meets today
-- (the table is empty until the flag is on). A backend from before this change never reads or
-- writes any of the rest.
--
-- Real-World Dispatch, Stage 2 (Track A spec section 3; D2-INV-1, 2, 3, 5):
--
--   1. Flag row real_world_dispatch, off: every part of Stage 2 stays dark until it is turned on for a person.
--   2. "HelperPreference": one person's private "Ways I Can Help" choices. All off by default. Never listed.
--   3. "Dispatch": one real-world need (a service or an item), from its draft to its record.
--   4. "DispatchInvite": one private ask to one candidate. A decline stays with the candidate.
--   5. transition_dispatch, approve_dispatch_quote, claim_first_accept_invite: the only way a dispatch's status or
--      its accepted fulfiller changes. Each takes the dispatch's row lock first, so an approve, a cancel, a quote
--      and two accepts of one dispatch go one at a time, and each writes nothing when it refuses.
--
-- What the database itself holds, whatever the server code does:
--   - a dispatch that needs a licence never has a person as its fulfiller, as a candidate, or as its route;
--   - a closed dispatch (confirmed, recorded, cancelled, refunded, unfilled) holds no sealed access note;
--   - status, fulfiller and (after the draft) the agreed terms move only through the three functions;
--   - an invite becomes quoted, accepted or released only through them; outside them it can only be declined or
--     run out.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. The flag ─────────────────────────────────────────────────────────────

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('real_world_dispatch', false, false, ARRAY[]::uuid[],
  'Stage 2 Unified Real-World Dispatch (2A business quotes/rebook, 2B local help/crew days, 2C agent selling/rentals)')
ON CONFLICT (flag_name) DO NOTHING;

-- ── 2. Tables ───────────────────────────────────────────────────────────────

-- Private individual opt-in settings ("Ways I Can Help")
CREATE TABLE IF NOT EXISTS public."HelperPreference" (
  user_id                  uuid PRIMARY KEY REFERENCES public."User"(id) ON DELETE CASCADE,
  paused                   boolean NOT NULL DEFAULT false,
  -- Pool A: $0 favors & tool lending
  favors_enabled           boolean NOT NULL DEFAULT false,
  favor_categories         text[] NOT NULL DEFAULT '{}',
  favor_radius_miles       numeric(4,1) NOT NULL DEFAULT 1.5 CHECK (favor_radius_miles BETWEEN 0.2 AND 15.0),
  favor_monthly_cap        integer NOT NULL DEFAULT 2 CHECK (favor_monthly_cap BETWEEN 0 AND 30),
  favor_month_key          text, -- e.g. '2026-12'
  favor_month_count        integer NOT NULL DEFAULT 0 CHECK (favor_month_count >= 0),
  -- Pool B: Paid individual help (non-regulated categories only)
  paid_help_enabled        boolean NOT NULL DEFAULT false,
  paid_categories          text[] NOT NULL DEFAULT '{}',
  paid_radius_miles        numeric(4,1) NOT NULL DEFAULT 3.0 CHECK (paid_radius_miles BETWEEN 0.5 AND 25.0),
  paid_monthly_cap         integer NOT NULL DEFAULT 8 CHECK (paid_monthly_cap BETWEEN 0 AND 100),
  paid_month_key           text,
  paid_month_count         integer NOT NULL DEFAULT 0 CHECK (paid_month_count >= 0),
  rate_guidance            jsonb NOT NULL DEFAULT '{}'::jsonb, -- { pet_care: { kind: 'hourly', cents: 2500 } }
  availability_windows     jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Hours in the person's own time zone when nothing is sent to them. Both set or both empty.
  quiet_hours_start_local  time,
  quiet_hours_end_local    time,
  -- Pool D: Agent selling & peer rental defaults
  selling_defaults         jsonb NOT NULL DEFAULT '{}'::jsonb, -- { verified_only: true, pickup_windows: [...] }
  -- Minor / guardian sponsorship (gated behind legal review)
  guardian_user_id         uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  guardian_approved_at     timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT helper_preference_quiet_hours_pair CHECK ((quiet_hours_start_local IS NULL) = (quiet_hours_end_local IS NULL))
);

-- Universal Real-World Dispatch (services & goods)
CREATE TABLE IF NOT EXISTS public."Dispatch" (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_kind            text NOT NULL CHECK (dispatch_kind IN ('service', 'item')),
  route_mode               text NOT NULL CHECK (route_mode IN (
                             'business_quote', 'direct_rebook', 'crew_day',
                             'favor', 'individual_paid',
                             'item_free', 'item_borrow', 'item_rent', 'item_sale',
                             'fleet'
                           )),
  -- Polymorphic origin (Stage 2 human/business + Stage 3 external_agent)
  origin_type              text NOT NULL DEFAULT 'user' CHECK (origin_type IN ('user', 'household', 'business', 'external_agent')),
  origin_user_id           uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  external_mandate_ref     text, -- Stage 3 AP2 / AgentRule mandate reference
  home_id                  uuid REFERENCES public."Home"(id) ON DELETE SET NULL,
  place_ref                text,
  area_label               text, -- City/area label shown before acceptance (never street)
  -- Grouping & chaining
  crew_day_group_id        uuid, -- Shared across homes on the same bundled Crew Day route
  parent_dispatch_id       uuid REFERENCES public."Dispatch"(id) ON DELETE SET NULL, -- e.g., runner pickup chained to item sale
  rebook_source_dispatch_id uuid REFERENCES public."Dispatch"(id) ON DELETE SET NULL,
  rebook_source_business_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- Lifecycle state machine
  status                   text NOT NULL DEFAULT 'drafting' CHECK (status IN (
                             'drafting', 'routing', 'offers_ready', 'scheduled', 'changed',
                             'in_motion', 'reported_done', 'confirmed', 'recorded',
                             'needs_attention', 'unfilled', 'cancelled', 'refunded'
                           )),
  license_required         boolean NOT NULL DEFAULT false,
  scope_packet             jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Accepted fulfiller (Stage 2 person/business + Stage 3 fleet)
  accepted_fulfiller_type  text CHECK (accepted_fulfiller_type IS NULL OR accepted_fulfiller_type IN ('person', 'business', 'fleet')),
  accepted_fulfiller_id    uuid, -- User.id (person or business user)
  fleet_unit_ref           text, -- Stage 3 unit identifier (always paired with liable business_user_id)
  -- Commercial & settlement binding
  terms_digest             text,
  currency                 text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  price_cents              integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  deposit_cents            integer NOT NULL DEFAULT 0 CHECK (deposit_cents >= 0),
  payment_id               uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  deposit_payment_id       uuid REFERENCES public."Payment"(id) ON DELETE SET NULL,
  linked_quote_id          uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL,
  scheduled_start_at       timestamptz,
  scheduled_end_at         timestamptz,
  -- Proof, access & escalation
  completion_proof         jsonb,
  access_kind              text CHECK (access_kind IS NULL OR access_kind IN ('exterior_only', 'porch_pickup', 'gate_code', 'smart_lock_token', 'person_present')),
  access_grant_encrypted   text, -- AES-256-GCM sealed instructions/PIN; wiped on expiry/close
  access_valid_from        timestamptz,
  access_expires_at        timestamptz,
  support_case_id          uuid,
  home_log_id              uuid, -- Written back to HomeMaintenanceLog on Confirmed
  routing_expires_at       timestamptz,
  confirmed_at             timestamptz,
  closed_at                timestamptz,
  client_request_id        uuid NOT NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (origin_user_id, client_request_id),
  -- D2-INV-1: work that needs a licence never goes to a person.
  CONSTRAINT dispatch_license_never_person CHECK (
    NOT license_required
    OR (accepted_fulfiller_type IS DISTINCT FROM 'person' AND route_mode NOT IN ('favor', 'individual_paid'))),
  -- D2-INV-2: a closed dispatch holds no sealed access note.
  CONSTRAINT dispatch_closed_holds_no_access CHECK (
    access_grant_encrypted IS NULL
    OR status NOT IN ('confirmed', 'recorded', 'cancelled', 'refunded', 'unfilled'))
);

CREATE INDEX IF NOT EXISTS idx_dispatch_origin_status
  ON public."Dispatch"(origin_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dispatch_fulfiller_active
  ON public."Dispatch"(accepted_fulfiller_id, status)
  WHERE accepted_fulfiller_id IS NOT NULL AND status IN ('scheduled', 'changed', 'in_motion', 'reported_done');
CREATE INDEX IF NOT EXISTS idx_dispatch_crew_day
  ON public."Dispatch"(crew_day_group_id)
  WHERE crew_day_group_id IS NOT NULL;

-- Private routing invites (2-5 per dispatch; declines stay strictly private)
CREATE TABLE IF NOT EXISTS public."DispatchInvite" (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id              uuid NOT NULL REFERENCES public."Dispatch"(id) ON DELETE CASCADE,
  candidate_type           text NOT NULL CHECK (candidate_type IN ('person', 'business', 'fleet')),
  candidate_id             uuid NOT NULL, -- User.id (person or business)
  status                   text NOT NULL DEFAULT 'sent' CHECK (status IN (
                             'sent', 'declined', 'quoted', 'accepted', 'released', 'expired'
                           )),
  -- For Pool C (2A): links directly to the Wave C BusinessQuote
  quote_id                 uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL,
  quote_cents              integer CHECK (quote_cents IS NULL OR quote_cents >= 0),
  deposit_cents            integer CHECK (deposit_cents IS NULL OR deposit_cents >= 0),
  quote_scope_notes        text CHECK (quote_scope_notes IS NULL OR char_length(quote_scope_notes) <= 1000),
  proposed_window          jsonb, -- { start_at, end_at, label }
  terms_digest             text,
  sent_at                  timestamptz NOT NULL DEFAULT now(),
  responded_at             timestamptz,
  expires_at               timestamptz,
  UNIQUE (dispatch_id, candidate_type, candidate_id)
);

CREATE INDEX IF NOT EXISTS idx_dispatch_invite_candidate_open
  ON public."DispatchInvite"(candidate_id, status, sent_at DESC)
  WHERE status IN ('sent', 'quoted');

-- Beside the spec's four: the invite and the dispatch of a Wave C quote (every accept, deposit and close of a
-- quote looks them up, and so does the foreign key when a quote is deleted).
CREATE INDEX IF NOT EXISTS idx_dispatch_invite_quote
  ON public."DispatchInvite"(quote_id)
  WHERE quote_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dispatch_linked_quote
  ON public."Dispatch"(linked_quote_id)
  WHERE linked_quote_id IS NOT NULL;

COMMENT ON TABLE public."HelperPreference" IS
  'Dispatch Stage 2: one person''s private choices about helping others nearby. Server only. Never listed, never searchable.';
COMMENT ON TABLE public."Dispatch" IS
  'Dispatch Stage 2: one real-world need. Server only. Its status and fulfiller change only through transition_dispatch, approve_dispatch_quote and claim_first_accept_invite.';
COMMENT ON TABLE public."DispatchInvite" IS
  'Dispatch Stage 2: one private ask to one candidate. Server only. A declined row is never shown to, counted for or hinted to the requester.';
COMMENT ON COLUMN public."Dispatch".access_grant_encrypted IS
  'Sealed access note (the server holds the key). Emptied on every closing status and once access_expires_at has passed. Never sent to a client as it is.';

-- Only the server reads and writes these: row-level security on with no policy, and no client privileges.
ALTER TABLE public."HelperPreference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Dispatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DispatchInvite" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."HelperPreference", public."Dispatch", public."DispatchInvite" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."HelperPreference", public."Dispatch", public."DispatchInvite" TO service_role;

-- ── 3. Guards ───────────────────────────────────────────────────────────────

/* A dispatch's status, its fulfiller and its closing stamps move only through the three functions below, which say
   so for the length of their own writes (pantopus.dispatch_txn). Anything else may insert a draft and may write
   the columns that are not part of the state machine. Once a dispatch has left drafting, whether it needs a
   licence, how it is routed and the agreed terms stand too; only the link to a quote may empty when the quote is
   deleted. Once it has a fulfiller its dates stand as well: the terms digest covers them. And at any time, by anyone: a dispatch cannot start to need a licence while a person is invited to it. */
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
       OR (NEW.linked_quote_id IS DISTINCT FROM OLD.linked_quote_id AND NEW.linked_quote_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'After the draft, a dispatch''s licence rule, route and terms change only through the dispatch functions'
      USING ERRCODE = 'PT409';
  END IF;
  IF OLD.accepted_fulfiller_id IS NOT NULL AND (NEW.scheduled_start_at IS DISTINCT FROM OLD.scheduled_start_at
       OR NEW.scheduled_end_at IS DISTINCT FROM OLD.scheduled_end_at) THEN
    RAISE EXCEPTION 'Once a fulfiller is set, a dispatch''s dates change only through the dispatch functions' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END $function$;

/* An invite is written as sent, with no terms, on a dispatch that is still being routed and not yet approved;
   never a person on a dispatch that needs a licence, never the requester themself. Outside the three functions it can then only be
   declined or run out (from sent or quoted), and its deadline may move while it is open. Its terms, and the steps
   to quoted, accepted and released, are the functions'. The insert waits for the dispatch's row, so an invite
   cannot slip in beside an approve, an accept or a cancel. */
CREATE OR REPLACE FUNCTION public.dispatch_invite_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_status text; v_license boolean; v_origin uuid; v_fulfiller uuid;
BEGIN
  IF coalesce(current_setting('pantopus.dispatch_txn', true), '') = 'on' THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'sent' OR NEW.quote_id IS NOT NULL OR NEW.quote_cents IS NOT NULL OR NEW.deposit_cents IS NOT NULL
       OR NEW.quote_scope_notes IS NOT NULL OR NEW.proposed_window IS NOT NULL OR NEW.terms_digest IS NOT NULL
       OR NEW.responded_at IS NOT NULL THEN
      RAISE EXCEPTION 'An invite starts as sent, with no terms' USING ERRCODE = 'PT409';
    END IF;
    SELECT d.status, d.license_required, d.origin_user_id, d.accepted_fulfiller_id INTO v_status, v_license, v_origin, v_fulfiller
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
    RETURN NEW;
  END IF;

  IF NEW.dispatch_id IS DISTINCT FROM OLD.dispatch_id OR NEW.candidate_type IS DISTINCT FROM OLD.candidate_type
     OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
     OR (NEW.quote_id IS DISTINCT FROM OLD.quote_id AND NEW.quote_id IS NOT NULL)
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

REVOKE ALL ON FUNCTION public.dispatch_guard(), public.dispatch_invite_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS dispatch_guard ON public."Dispatch";
CREATE TRIGGER dispatch_guard
  BEFORE INSERT OR UPDATE ON public."Dispatch"
  FOR EACH ROW EXECUTE FUNCTION public.dispatch_guard();
DROP TRIGGER IF EXISTS dispatch_invite_guard ON public."DispatchInvite";
CREATE TRIGGER dispatch_invite_guard
  BEFORE INSERT OR UPDATE ON public."DispatchInvite"
  FOR EACH ROW EXECUTE FUNCTION public.dispatch_invite_guard();

-- ── 4. Helpers ──────────────────────────────────────────────────────────────

/* THE legal-transition table: who may ask to move a dispatch from p_from to p_to. Null when the move is not legal
   for anyone. Roles: origin (the requester), fulfiller (the accepted fulfiller), candidate (an invited candidate
   answering with a quote), system (a job, a webhook, or a consequence the server draws itself), team (Pantopus
   support). routing -> scheduled is not here: only claim_first_accept_invite makes it. */
CREATE OR REPLACE FUNCTION public.dispatch_transition_actors(p_from text, p_to text, p_dispatch_kind text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_from = 'drafting' AND p_to = 'routing' THEN ARRAY['origin', 'system']
    WHEN p_from = 'routing' AND p_to = 'routing' THEN ARRAY['origin', 'system']
    WHEN p_from IN ('routing', 'offers_ready') AND p_to = 'offers_ready' THEN ARRAY['candidate']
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

/* True when either of two people has blocked the other. */
CREATE OR REPLACE FUNCTION public.dispatch_blocked(p_a uuid, p_b uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM "UserBlock" k
                  WHERE (k.blocker_user_id = p_a AND k.blocked_user_id = p_b)
                     OR (k.blocker_user_id = p_b AND k.blocked_user_id = p_a))
$function$;

/* Closes a dispatch's other open invites (sent or quoted) as p_status, keeping p_keep_invite_id as it is, and
   answers those it closed as [{ invite_id, candidate_type, candidate_id, status, was, quote_id }] (was: sent or
   quoted, what it was before), for notices and for closing their Wave C quotes only: a declined invite is never
   among them and is never touched. The caller holds the dispatch's lock and has set pantopus.dispatch_txn. */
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
       FOR UPDATE
  ), closed AS (
    UPDATE "DispatchInvite" i SET status = p_status FROM open o WHERE i.id = o.id
     RETURNING i.id, i.candidate_type, i.candidate_id, i.status, i.quote_id, o.was
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('invite_id', c.id, 'candidate_type', c.candidate_type,
             'candidate_id', c.candidate_id, 'status', c.status, 'was', c.was, 'quote_id', c.quote_id)), '[]'::jsonb)
      INTO v_closed FROM closed c;
  RETURN v_closed;
END $function$;

-- ── 5. transition_dispatch ──────────────────────────────────────────────────

/* Moves a dispatch from one of p_from_statuses to p_to_status, under its row lock, when
   dispatch_transition_actors allows the pair for the caller's role. The only way a status moves, besides the one
   move each of approve_dispatch_quote (none: it approves and leaves the status) and claim_first_accept_invite
   (routing -> scheduled) makes itself.

   p_patch control keys:
     actor                  required: origin | fulfiller | candidate | system | team
     actor_id               required for origin (the dispatch's origin_user_id), fulfiller (its accepted_fulfiller_id)
                            and candidate (the candidate_id of the invite in "invite")
     expected_terms_digest  when given, must equal the dispatch's terms_digest (TERMS_CHANGED). Required for
                            changed -> scheduled: approving a change is approving exactly those terms.
     invites                [{ candidate_type, candidate_id, expires_at? }], 1 to 5; with drafting -> routing and
                            routing -> routing only. Inserted as sent; one already invited is skipped; at most 5
                            invites are sent or quoted at once.
     invite                 one candidate's quote { id, quote_id?, quote_cents, deposit_cents?, quote_scope_notes?,
                            proposed_window?, terms_digest, expires_at? }; with routing | offers_ready ->
                            offers_ready only, and required there. Sets the invite quoted (from sent or quoted;
                            on an item dispatch also from declined, expired or released: a person may offer on
                            an item again). A linked Wave C quote
                            must be that business's, to the requester, still sent, not expired, with the same
                            total and deposit. When the invite is the approved one and the dispatch is still
                            offers_ready, the approval is undone (unapproved: true): the terms changed before the
                            job was scheduled, so the requester approves again.
   p_patch column keys, written with the move (JSON null empties a nullable column): scope_packet, area_label,
     place_ref, scheduled_start_at, scheduled_end_at, completion_proof, access_kind, access_grant_encrypted,
     access_valid_from, access_expires_at, payment_id, deposit_payment_id, support_case_id, home_log_id,
     routing_expires_at, crew_day_group_id; and from drafting only: route_mode, license_required,
     rebook_source_business_id, rebook_source_dispatch_id.
     terms_digest, price_cents and deposit_cents only where terms are born or proposed again: from drafting, with
     a move to changed (not from needs_attention), and when an item deal is undone. scheduled_start_at and
     scheduled_end_at the same, once a fulfiller is set. On any other move those keys raise.

   What a move stamps and wipes:
     into confirmed, recorded, cancelled, refunded, unfilled   closed_at (kept if set); access_grant_encrypted
                                                               emptied and access_expires_at pulled back to now,
                                                               whatever the patch says
     into confirmed                                            confirmed_at
     into needs_attention                                      closed_at emptied (the sealed note is kept; it is
                                                               not readable in this status)
     into cancelled or refunded                                invites sent or quoted -> released
     into unfilled                                             invites sent or quoted -> expired
     scheduled | changed -> routing (an item only)             the deal is undone: the accepted invite -> released
                                                               (in invites_closed), fulfiller, terms_digest,
                                                               payment_id, deposit_payment_id, quote link, window
                                                               and every access column emptied; price_cents and
                                                               deposit_cents are the patch's, else 0
     any call                                                  the sealed note is emptied once access_expires_at
                                                               has passed; updated_at

   Answers { ok: true, replayed, from, dispatch, invite?, unapproved?, invites_added?, invites_closed? }.
   replayed true (nothing written): the dispatch is already at p_to_status and that is not one of p_from_statuses.
   invites_closed is for notices only and must never reach the requester.
   Or { ok: false, error, ... } and writes nothing:
     DISPATCH_NOT_FOUND
     STATUS_MISMATCH { status }           it is in none of p_from_statuses
     ILLEGAL_TRANSITION { status, to }    nobody may make this move
     ACTOR_NOT_ALLOWED                    this role may not, or actor_id is not that person
     TERMS_CHANGED { terms_digest }
     NOT_APPROVED                         offers_ready -> scheduled before approve_dispatch_quote
     ALREADY_APPROVED                     offers_ready -> routing while an approval stands
     QUOTED_INVITES_REMAIN                offers_ready -> routing while a quote stands
     NO_OPEN_INVITES                      a service -> routing with nobody invited (an item may wait for offers)
     TOO_MANY_INVITES                     more than 5 open at once
     ROUTING_EXPIRY_REQUIRED              -> routing without a routing_expires_at in the future
     ROUTING_EXPIRED                      a first quote after routing_expires_at
     CANDIDATE_NOT_FOUND, CANDIDATE_TYPE_NOT_ALLOWED (fleet, or a type the route mode does not take),
     LICENSE_REQUIRED (a person on a dispatch that needs a licence), BLOCKED (a block either way)
     INVITE_NOT_FOUND, INVITE_NOT_OPEN { invite_status }, INVITE_EXPIRED, QUOTE_NOT_LINKABLE, QUOTE_MISMATCH
     ALREADY_CONFIRMED, NOT_CONFIRMED     leaving needs_attention the wrong way
   Bad arguments (a null id, an unknown status, patch key, actor or candidate type, a value of the wrong type)
   raise. */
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
  c_keys constant text[] := ARRAY['actor', 'actor_id', 'expected_terms_digest', 'invites', 'invite',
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
  IF (v_patch ? 'invite') IS DISTINCT FROM (p_to_status = 'offers_ready') THEN
    RAISE EXCEPTION 'transition_dispatch: invite goes with a move to offers_ready, and only with it' USING ERRCODE = '22023'; END IF;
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

  IF p_to_status = 'offers_ready' THEN
    UPDATE "DispatchInvite" x SET status = 'quoted', quote_id = v_quote_id, quote_cents = v_quote_cents,
      deposit_cents = v_quote_deposit, quote_scope_notes = v_quote->>'quote_scope_notes',
      proposed_window = nullif(v_quote->'proposed_window', 'null'::jsonb), terms_digest = v_quote_digest,
      responded_at = v_now,
      expires_at = CASE WHEN v_quote ? 'expires_at' THEN (v_quote->>'expires_at')::timestamptz ELSE x.expires_at END
     WHERE x.id = i.id RETURNING * INTO i;
    v_invite := to_jsonb(i);
    IF v_unapproved THEN
      d.accepted_fulfiller_type := NULL; d.accepted_fulfiller_id := NULL; d.terms_digest := NULL;
      d.price_cents := 0; d.deposit_cents := 0; d.linked_quote_id := NULL;
      d.scheduled_start_at := NULL; d.scheduled_end_at := NULL;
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
  RETURN v_answer;
END $function$;

-- ── 6. approve_dispatch_quote ───────────────────────────────────────────────

/* The requester picks one quote. Under the dispatch's row lock: the invite must be quoted with exactly the terms
   the requester saw (p_expected_terms_digest); it becomes accepted, every other invite still sent or quoted is
   released, and the dispatch takes the fulfiller, the terms, the price, the deposit, the quote link and the
   proposed window. The status does not move: the dispatch stays offers_ready, approved, until the server moves it
   to scheduled (transition_dispatch) once any deposit has cleared, so nothing unlocks before payment.

   Answers { ok: true, replayed, dispatch, invite, notify_released }. replayed true (nothing written): this invite
   is already the approved one, with these terms, whatever the status is by now. notify_released is for notices
   only and must never reach the requester.
   Or { ok: false, error, ... } and writes nothing:
     DISPATCH_NOT_FOUND                no such dispatch, or p_origin_user_id is not its requester
     NOT_APPROVABLE { status }         it is not routing or offers_ready
     ALREADY_APPROVED                  another invite was approved
     INVITE_NOT_FOUND                  no such invite on this dispatch, or it is not a quote (sent, declined,
                                       expired and released all answer this, the same as an unknown id: a decline
                                       is never told apart)
     INVITE_EXPIRED                    the quote ran out
     TERMS_CHANGED { terms_digest }    the quote is not the one the requester saw; or its Wave C quote was
                                       replaced or no longer has these amounts
     QUOTE_NOT_OPEN                    its Wave C quote was withdrawn, declined or ran out
     LICENSE_REQUIRED                  a person's quote on a dispatch that needs a licence
     CANDIDATE_TYPE_NOT_ALLOWED        a fleet
     BLOCKED                           a block either way between the two
   Bad arguments raise. */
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

  IF v_found AND i.status = 'accepted' AND d.accepted_fulfiller_id = i.candidate_id
     AND d.accepted_fulfiller_type = i.candidate_type THEN
    IF d.terms_digest IS DISTINCT FROM v_expected THEN
      RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', d.terms_digest); END IF;
    RETURN jsonb_build_object('ok', true, 'replayed', true, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
      'notify_released', '[]'::jsonb);
  END IF;
  IF d.status NOT IN ('routing', 'offers_ready') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_APPROVABLE', 'status', d.status); END IF;
  IF d.accepted_fulfiller_id IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_APPROVED'); END IF;
  -- One answer for every invite that is not a standing quote: a decline is never told apart from an unknown id.
  IF NOT v_found OR i.status <> 'quoted' THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_NOT_FOUND'); END IF;

  IF i.candidate_type = 'fleet' THEN RETURN jsonb_build_object('ok', false, 'error', 'CANDIDATE_TYPE_NOT_ALLOWED'); END IF;
  IF i.candidate_type = 'person' AND d.license_required THEN RETURN jsonb_build_object('ok', false, 'error', 'LICENSE_REQUIRED'); END IF;
  IF public.dispatch_blocked(d.origin_user_id, i.candidate_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'BLOCKED'); END IF;
  IF i.expires_at IS NOT NULL AND i.expires_at <= v_now THEN RETURN jsonb_build_object('ok', false, 'error', 'INVITE_EXPIRED'); END IF;
  IF i.terms_digest IS DISTINCT FROM v_expected THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TERMS_CHANGED', 'terms_digest', i.terms_digest); END IF;
  IF i.quote_id IS NOT NULL THEN
    SELECT * INTO q FROM "BusinessQuote" b WHERE b.id = i.quote_id;
    IF NOT FOUND OR q.status = 'replaced' OR q.total_cents <> i.quote_cents OR q.deposit_cents <> coalesce(i.deposit_cents, 0) THEN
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

  PERFORM set_config('pantopus.dispatch_txn', 'on', true);
  UPDATE "DispatchInvite" x SET status = 'accepted' WHERE x.id = i.id RETURNING * INTO i;
  v_released := public.dispatch_close_open_invites(d.id, i.id, 'released');
  UPDATE "Dispatch" x SET
    accepted_fulfiller_type = i.candidate_type, accepted_fulfiller_id = i.candidate_id,
    terms_digest = i.terms_digest, price_cents = i.quote_cents, deposit_cents = coalesce(i.deposit_cents, 0),
    linked_quote_id = i.quote_id,
    scheduled_start_at = coalesce(v_start, x.scheduled_start_at), scheduled_end_at = coalesce(v_end, x.scheduled_end_at),
    updated_at = v_now
  WHERE x.id = d.id RETURNING * INTO d;
  PERFORM set_config('pantopus.dispatch_txn', 'off', true);

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'dispatch', to_jsonb(d), 'invite', to_jsonb(i),
    'notify_released', v_released);
END $function$;

-- ── 7. claim_first_accept_invite ────────────────────────────────────────────

/* First accept wins (favors, lending and paid individual help). Under the dispatch's row lock, then the invite's,
   then the helper's own "HelperPreference" row: the dispatch must still be routing, the invite this person's and
   still sent, the helper opted in to this pool, not paused and under this month's cap. Then the month's count goes
   up by one (a new month starts it at 0; the month is UTC's), the invite is accepted, every other invite still
   sent or quoted is released, and the dispatch is scheduled with this fulfiller. Two accepts of one dispatch wait
   on its row: the second answers ALREADY_CLAIMED and counts nothing.

   Answers { ok: true, replayed, dispatch, invite, notify_released, helper: { pool, month_key, month_count,
   monthly_cap, cap_reached } }. replayed true (nothing written or counted): this person already holds it.
   notify_released is for notices only and must never reach the requester.
   Or { ok: false, error, ... } and writes nothing:
     DISPATCH_NOT_FOUND
     INVITE_NOT_FOUND                  no such invite of this candidate on this dispatch
     ALREADY_CLAIMED                   someone else accepted first
     NOT_ROUTING { status }
     ROUTING_EXPIRED                   routing_expires_at has passed
     INVITE_NOT_OPEN { invite_status } the candidate declined it, or it ran out
     INVITE_EXPIRED
     WRONG_ROUTE_MODE                  not favor, individual_paid, item_free or item_borrow
     LICENSE_REQUIRED                  the dispatch needs a licence: never a person
     CANDIDATE_TYPE_NOT_ALLOWED        the invite is not a person's
     BLOCKED                           a block either way between the two
     HELPER_NOT_OPTED_IN               no preferences, or this pool is off
     HELPER_PAUSED
     MONTHLY_CAP_REACHED { month_key, month_count, monthly_cap }
   Bad arguments raise. */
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

-- ── 8. Home deletion: the new Home dependency, reviewed ─────────────────────
-- home_delete_eligibility names every table that references "Home" (the home-delete-transaction contract holds it to
-- that). Two conditions are added to the function as it stands (the one from 20261213010100), each marked
-- "Dispatch Stage 2"; nothing else in it changes, and none of its lines is written again here: the two blocks are
-- set into its stored text at two places that must each be found exactly once, or this migration stops.
-- No home has a dispatch until the flag is on, so no deletion that is allowed today is refused. A home with a
-- dispatch under way is not deleted until that is finished or called off (the code clients already know,
-- HOME_DELETE_LINKED_DATA); a draft or a closed dispatch never stops an established home's owner and only loses its
-- home reference (ON DELETE SET NULL).
DO $do$
DECLARE
  v_def text := pg_get_functiondef('public.home_delete_eligibility(uuid,uuid)'::regprocedure);
  -- Before the private-setup fence: a dispatch under way holds its home.
  c_at_fence constant text := E'\n  IF v_private THEN\n';
  c_under_way constant text := $block$
  -- Dispatch Stage 2. A job or a handoff that is under way at this home is finished or called off first: deleting
  -- the home would take its address from the person who is due there (the dispatch only loses its home reference).
  IF EXISTS (SELECT FROM public."Dispatch" WHERE home_id = p_home_id
    AND status IN ('routing','offers_ready','scheduled','changed','in_motion','reported_done','needs_attention')) THEN
    RETURN jsonb_build_object('allowed',false,'code','HOME_DELETE_LINKED_DATA','deleted',false);
  END IF;
$block$;
  -- The last condition of the private-setup fence: any dispatch means an established household.
  c_at_last constant text := E'        AND updated_by IS DISTINCT FROM p_user_id) THEN\n';
  c_established constant text := $block$        AND updated_by IS DISTINCT FROM p_user_id)
      -- Dispatch Stage 2. Only a verified resident asks for help at a home, so any dispatch of this home, a draft
      -- or a closed one included, means an established household.
      OR EXISTS (SELECT FROM public."Dispatch" WHERE home_id = p_home_id) THEN
$block$;
BEGIN
  IF position('public."Dispatch"' IN v_def) > 0 THEN RETURN; END IF; -- already set in
  IF (length(v_def) - length(replace(v_def, c_at_fence, ''))) / length(c_at_fence) <> 1
     OR (length(v_def) - length(replace(v_def, c_at_last, ''))) / length(c_at_last) <> 1 THEN
    RAISE EXCEPTION 'home_delete_eligibility is not the function this migration was written for';
  END IF;
  v_def := replace(v_def, c_at_fence, c_under_way || substr(c_at_fence, 2));
  v_def := replace(v_def, c_at_last, c_established);
  EXECUTE v_def;
END
$do$;
REVOKE ALL ON FUNCTION public.home_delete_eligibility(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_delete_eligibility(uuid, uuid) TO service_role;

-- ── 9. Only the server calls these ──────────────────────────────────────────

REVOKE ALL ON FUNCTION public.dispatch_transition_actors(text, text, text), public.dispatch_blocked(uuid, uuid),
  public.dispatch_close_open_invites(uuid, uuid, text),
  public.transition_dispatch(uuid, text[], text, jsonb),
  public.approve_dispatch_quote(uuid, uuid, uuid, text),
  public.claim_first_accept_invite(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_transition_actors(text, text, text), public.dispatch_blocked(uuid, uuid),
  public.transition_dispatch(uuid, text[], text, jsonb),
  public.approve_dispatch_quote(uuid, uuid, uuid, text),
  public.claim_first_accept_invite(uuid, uuid, uuid)
  TO service_role;
-- A step of the three functions, never called by itself.
REVOKE ALL ON FUNCTION public.dispatch_close_open_invites(uuid, uuid, text) FROM service_role;

COMMIT;
