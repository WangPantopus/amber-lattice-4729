-- Backwards compatible: yes. Adds one "FeatureFlag" row (off), one nullable column to "HomeOccupancy", six nullable columns to
-- "HomeOwnershipClaim" and seven functions; widens two checks; and restates two functions. home_claim_review_verified_evidence
-- answers as before for every row there is today. mutate_home_claim_review gains one optional argument that is off when left out.
-- The deployed backend never writes any of it, and with the switch off neither does the new one. The new backend reads the new
-- columns, so this runs first, as every release does.
--
-- Confirm a home without documents (VERIFY2; the founder approved it on 2026-12-24, switched off until they say so):
-- * home_verify_v2 is the one switch. Every function here that acts reads it for the person it acts for, at that moment.
-- * HomeOccupancy.verify_checks: which checks passed here and when (phone, id, location, document), the open ID session, and the
--   question asked after a recorded sale. Results, dates and the keyed hash of a phone number; never a name, number, address,
--   coordinate or ID detail.
-- * HomeOwnershipClaim.owner_check_*: an owner whose ID and the county's owner of record match gets the owner's tools after a wait
--   in which nobody at the home objects. The approval at the end is the reviewer's own (mutate_home_claim_review), with every check
--   it makes, recorded as automatic.
SET LOCAL lock_timeout='5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('home_verify_v2', false, false, ARRAY[]::uuid[],
  'Confirm a home without documents: the new verify sheet, the ID check, the owner check with its 7-day wait, night readings and the question after a sale. Only the founder turns it on, on staging too. Needs home_fast_verify and home_instant_claim. Off by default.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."HomeOccupancy" ADD COLUMN IF NOT EXISTS verify_checks jsonb;
ALTER TABLE public."HomeOccupancy" DROP CONSTRAINT IF EXISTS "HomeOccupancy_fast_check_kind_check";
ALTER TABLE public."HomeOccupancy" ADD CONSTRAINT "HomeOccupancy_fast_check_kind_check"
  CHECK (fast_check_kind IS NULL OR fast_check_kind IN ('phone','location','document','id')) NOT VALID;
ALTER TABLE public."HomeOccupancy" VALIDATE CONSTRAINT "HomeOccupancy_fast_check_kind_check";
COMMENT ON COLUMN public."HomeOccupancy".verify_checks IS
  'VERIFY2: checks passed here and when, the open ID session and the question after a sale. Results and dates only.';

ALTER TABLE public."HomeOwnershipClaim"
  ADD COLUMN IF NOT EXISTS owner_check_state text,
  ADD COLUMN IF NOT EXISTS owner_check_title text,
  ADD COLUMN IF NOT EXISTS owner_check_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_check_opens_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_check_told_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_check_objected_at timestamptz;
ALTER TABLE public."HomeOwnershipClaim" ADD CONSTRAINT "HomeOwnershipClaim_owner_check_state_chk"
  CHECK (owner_check_state IS NULL OR owner_check_state IN ('waiting','person_review','confirmed')) NOT VALID;
ALTER TABLE public."HomeOwnershipClaim" VALIDATE CONSTRAINT "HomeOwnershipClaim_owner_check_state_chk";
ALTER TABLE public."HomeOwnershipClaim" ADD CONSTRAINT "HomeOwnershipClaim_owner_check_title_chk"
  CHECK (owner_check_title IS NULL OR owner_check_title IN ('matched','no_match','unavailable')) NOT VALID;
ALTER TABLE public."HomeOwnershipClaim" VALIDATE CONSTRAINT "HomeOwnershipClaim_owner_check_title_chk";
CREATE INDEX IF NOT EXISTS idx_home_ownership_claim_owner_check_due
  ON public."HomeOwnershipClaim"(owner_check_opens_at) WHERE owner_check_state='waiting';

-- The property services a title match may come from.
ALTER TABLE public."HomeVerificationEvidence" DROP CONSTRAINT IF EXISTS "HomeVerificationEvidence_provider_chk";
ALTER TABLE public."HomeVerificationEvidence" ADD CONSTRAINT "HomeVerificationEvidence_provider_chk"
  CHECK (provider IN ('manual','stripe_identity','attom','corelogic','other','rentcast','realie')) NOT VALID;
ALTER TABLE public."HomeVerificationEvidence" VALIDATE CONSTRAINT "HomeVerificationEvidence_provider_chk";

CREATE OR REPLACE FUNCTION public.home_claim_review_verified_evidence(e public."HomeVerificationEvidence") RETURNS boolean
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
  SELECT coalesce(CASE
    WHEN e.status IS DISTINCT FROM 'verified' OR e.storage_ref IS NOT NULL THEN false
    WHEN e.private_upload_id IS NOT NULL THEN e.provider='manual' AND EXISTS(
      SELECT FROM public."HomeClaimEvidenceIntent" i JOIN public."File" f ON f.id=i.file_id
      WHERE i.id=e.private_upload_id AND i.id=e.id AND i.original_claim_id=e.claim_id
        AND i.state='ready' AND i.verified_at IS NOT NULL AND i.evidence_type=e.evidence_type AND NOT f.is_deleted
        AND e.metadata=jsonb_build_object('storage_contract','home_claim_evidence_v1','upload_id',i.id))
    ELSE NOT coalesce(e.metadata ?| ARRAY['file_url','storage_ref','storage_path','storage_contract'],false)
      AND ((e.provider='stripe_identity' AND e.evidence_type='idv')
        OR (e.provider IN ('attom','corelogic','rentcast','realie') AND e.evidence_type='title_match' AND e.metadata->>'matched'='true'
          AND CASE WHEN jsonb_typeof(e.metadata->'confidence')='number'
            THEN (e.metadata->>'confidence')::numeric BETWEEN 70 AND 100 ELSE false END))
  END,false);
$$;

-- Is home_verify_v2 on for this person? The same three ways as featureFlagService.
CREATE FUNCTION public.home_verify_v2_on(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce((SELECT f.enabled_globally OR p_user_id=ANY(coalesce(f.beta_user_ids,ARRAY[]::uuid[]))
      OR (f.enabled_for_internal_team AND EXISTS(SELECT FROM public."User" u WHERE u.id=p_user_id AND lower(u.role::text) IN ('admin','staff')))
    FROM public."FeatureFlag" f WHERE f.flag_name='home_verify_v2'),false)
$$;

-- Set or clear one entry of verify_checks without reading the others, so two checks at once can't undo each other.
CREATE FUNCTION public.set_home_verify_check(p_occupancy_id uuid,p_user_id uuid,p_key text,p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v jsonb;
BEGIN
  IF p_key IS NULL OR p_key NOT IN ('phone','id','location','document','id_session','sale') OR pg_column_size(p_value)>4096 THEN
    RETURN '{"ok":false,"code":"VERIFY_CHECK_INVALID"}'::jsonb; END IF;
  UPDATE public."HomeOccupancy" SET verify_checks=nullif(CASE WHEN p_value IS NULL OR p_value='null'::jsonb
      THEN coalesce(verify_checks,'{}'::jsonb)-p_key ELSE coalesce(verify_checks,'{}'::jsonb)||jsonb_build_object(p_key,p_value) END,'{}'::jsonb)
    WHERE id=p_occupancy_id AND user_id=p_user_id RETURNING coalesce(verify_checks,'{}'::jsonb) INTO v;
  IF v IS NULL THEN RETURN '{"ok":false,"code":"VERIFY_CHECK_NOT_FOUND"}'::jsonb; END IF;
  RETURN jsonb_build_object('ok',true,'checks',v);
END $$;

-- What an owner check may never decide by itself: a home with an owner, someone else's open claim to own it, a claim the rules had
-- already sent to a person, a rented or managed home, a home that is frozen or in dispute, or someone whose earlier claim to own this
-- home was turned down or objected to: withdrawing and filing again doesn't start the days over.
CREATE FUNCTION public.home_owner_check_open(c public."HomeOwnershipClaim",t timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce(c.claim_type='owner' AND c.method IS DISTINCT FROM 'invite' AND c.method IS DISTINCT FROM 'vouch' AND c.state='submitted'
    AND public.home_claim_is_active(c) AND NOT public.home_claim_against_household(c) AND (c.expires_at IS NULL OR c.expires_at>t)
    AND c.identity_status<>'failed'
    AND EXISTS(SELECT FROM public."Home" h WHERE h.id=c.home_id AND h.home_status='active' AND h.security_state IN ('normal','claim_window')
      AND (h.owner_id IS NULL OR h.owner_id=c.claimant_user_id) AND (h.tenure_mode IS NULL OR h.tenure_mode::text NOT IN ('rental','managed_property')))
    AND NOT EXISTS(SELECT FROM public."HomeOwner" o WHERE o.home_id=c.home_id AND o.owner_status IN ('verified','disputed'))
    AND NOT EXISTS(SELECT FROM public."HomeOwnershipClaim" x WHERE x.home_id=c.home_id AND x.id<>c.id AND x.claimant_user_id<>c.claimant_user_id
      AND x.claim_type='owner' AND public.home_claim_is_active(x) AND (x.expires_at IS NULL OR x.expires_at>t))
    AND NOT EXISTS(SELECT FROM public."HomeOwnershipClaim" p WHERE p.home_id=c.home_id AND p.claimant_user_id=c.claimant_user_id AND p.claim_type='owner'
      AND (p.owner_check_objected_at IS NOT NULL OR (p.id<>c.id AND (p.state='rejected' OR p.terminal_reason='rejected_review'))))
    AND NOT EXISTS(SELECT FROM public."AddressReviewCase" a WHERE a.home_id=c.home_id AND a.user_id=c.claimant_user_id AND a.trigger='owner_objection'
      AND a.status IN ('open','in_review'))
    AND EXISTS(SELECT FROM public."HomeVerificationEvidence" e WHERE e.claim_id=c.id AND e.provider='stripe_identity' AND e.evidence_type='idv'
      AND e.status='verified'),false)
$$;
CREATE FUNCTION public.home_owner_check_ready(c public."HomeOwnershipClaim",t timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce(c.owner_check_state='waiting' AND c.owner_check_title='matched' AND c.owner_check_objected_at IS NULL
    AND c.owner_check_told_at IS NOT NULL AND c.owner_check_opens_at<=t AND public.home_verify_v2_on(c.claimant_user_id) AND public.home_owner_check_open(c,t)
    AND EXISTS(SELECT FROM public."HomeVerificationEvidence" e WHERE e.claim_id=c.id AND e.evidence_type='title_match'
      AND public.home_claim_review_verified_evidence(e)),false)
$$;

-- The county record was asked whether the name on the confirmed ID owns this home. Matched and nothing in the way: the wait starts.
-- p_hold sends it to a person whatever the record says (the address watch).
CREATE FUNCTION public.record_home_owner_check(p_claim_id uuid,p_user_id uuid,p_provider text,p_title text,p_wait_days integer,
  p_hold boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE h uuid; c public."HomeOwnershipClaim"%ROWTYPE; t timestamptz; v_waits boolean;
BEGIN
  IF p_claim_id IS NULL OR p_user_id IS NULL OR p_title IS NULL OR p_title NOT IN ('matched','no_match','unavailable') OR p_hold IS NULL
    OR p_wait_days IS NULL OR p_wait_days<1 OR p_wait_days>60 OR (p_title<>'unavailable' AND (p_provider IS NULL OR p_provider NOT IN ('rentcast','realie'))) THEN
    RETURN '{"ok":false,"code":"CLAIM_REVIEW_INVALID","status":400}'::jsonb; END IF;
  SELECT home_id INTO h FROM public."HomeOwnershipClaim" WHERE id=p_claim_id;
  IF h IS NULL OR NOT public.lock_home_claim_scope(h) THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=h;
  IF NOT FOUND THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  IF c.claimant_user_id<>p_user_id THEN RETURN '{"ok":false,"code":"CLAIM_RECIPIENT_MISMATCH","status":403}'::jsonb; END IF;
  t:=clock_timestamp();
  IF NOT public.home_verify_v2_on(p_user_id) OR c.claim_type<>'owner' OR NOT public.home_claim_is_active(c) OR c.expires_at<=t THEN
    RETURN '{"ok":false,"code":"CLAIM_NOT_ELIGIBLE","status":409}'::jsonb; END IF;
  -- Asked once. Only an answer the service couldn't give is asked again.
  IF c.owner_check_state IS NOT NULL AND c.owner_check_title IS DISTINCT FROM 'unavailable' THEN
    RETURN jsonb_build_object('ok',true,'homeId',h,'claimId',c.id,'state',c.owner_check_state,'title',c.owner_check_title,
      'opensAt',c.owner_check_opens_at,'started',false); END IF;
  v_waits:=p_title='matched' AND NOT p_hold AND public.home_owner_check_open(c,t);
  IF p_title='matched' THEN
    INSERT INTO public."HomeVerificationEvidence"(claim_id,evidence_type,provider,status,redaction_status,metadata)
      VALUES(c.id,'title_match',p_provider,'verified','ok','{"matched":true,"confidence":100}'::jsonb);
  END IF;
  UPDATE public."HomeOwnershipClaim" SET owner_check_state=CASE WHEN v_waits THEN 'waiting' ELSE 'person_review' END,owner_check_title=p_title,
    owner_check_at=t,owner_check_opens_at=CASE WHEN v_waits THEN t+make_interval(days=>p_wait_days) END,
    claim_phase_v2=CASE WHEN v_waits THEN 'under_review'::public.claim_phase_v2 ELSE claim_phase_v2 END,
    -- A claim filed weeks ago mustn't close while its wait runs.
    expires_at=CASE WHEN v_waits AND expires_at IS NOT NULL THEN greatest(expires_at,t+make_interval(days=>p_wait_days+30)) ELSE expires_at END,
    updated_at=t WHERE id=c.id RETURNING * INTO c;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(h,p_user_id,'OWNER_CHECK_RECORDED','HomeOwnershipClaim',c.id,jsonb_build_object('state',c.owner_check_state,'opens_at',c.owner_check_opens_at));
  RETURN jsonb_build_object('ok',true,'homeId',h,'claimId',c.id,'state',c.owner_check_state,'title',c.owner_check_title,
    'opensAt',c.owner_check_opens_at,'started',v_waits);
END $$;

-- The people at the home have been told. The first time, the days start: they count from here, so nobody gets a shorter time to object.
CREATE FUNCTION public.mark_home_owner_check_told(p_claim_id uuid,p_wait_days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."HomeOwnershipClaim"%ROWTYPE; t timestamptz:=clock_timestamp();
BEGIN
  IF p_wait_days IS NULL OR p_wait_days<1 OR p_wait_days>60 THEN RETURN '{"ok":false,"code":"CLAIM_REVIEW_INVALID","status":400}'::jsonb; END IF;
  UPDATE public."HomeOwnershipClaim" SET owner_check_told_at=t,owner_check_opens_at=greatest(owner_check_opens_at,t+make_interval(days=>p_wait_days)),updated_at=t
    WHERE id=p_claim_id AND owner_check_state='waiting' AND owner_check_told_at IS NULL AND public.home_claim_is_active("HomeOwnershipClaim") RETURNING * INTO c;
  IF NOT FOUND THEN SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id; END IF;
  RETURN jsonb_build_object('ok',true,'state',c.owner_check_state,'opensAt',c.owner_check_opens_at);
END $$;

-- Someone with access to the home says this isn't the owner. The wait stops and a person at Pantopus decides. The home's history says
-- that it stopped, never who stopped it; that is in the review case alone.
CREATE FUNCTION public.object_home_owner_check(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,p_reason text,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."HomeOwnershipClaim"%ROWTYPE; t timestamptz; v_case uuid;
BEGIN
  IF p_home_id IS NULL OR p_claim_id IS NULL OR p_actor_id IS NULL OR p_reason IS NULL OR p_reason NOT IN ('not_the_owner','dont_know','other')
    OR length(p_note)>500 THEN RETURN '{"ok":false,"code":"OWNER_NOTICE_INVALID","status":400}'::jsonb; END IF;
  IF NOT public.lock_home_claim_scope(p_home_id) THEN RETURN '{"ok":false,"code":"OWNER_NOTICE_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=p_home_id;
  t:=clock_timestamp();
  IF NOT FOUND OR c.owner_check_state IS NULL OR NOT public.home_claim_is_active(c) OR c.claimant_user_id=p_actor_id OR NOT EXISTS(SELECT FROM public."HomeOccupancy" o
      WHERE o.home_id=p_home_id AND o.user_id=p_actor_id AND o.is_active IS TRUE AND o.verification_status='verified'
        AND (o.age_band IS NULL OR o.age_band='adult') AND (o.start_at IS NULL OR o.start_at<=t) AND (o.end_at IS NULL OR o.end_at>t)
        AND (o.access_start_at IS NULL OR o.access_start_at<=t) AND (o.access_end_at IS NULL OR o.access_end_at>t)) THEN
    RETURN '{"ok":false,"code":"OWNER_NOTICE_NOT_FOUND","status":404}'::jsonb; END IF;
  IF c.owner_check_state<>'waiting' THEN RETURN jsonb_build_object('ok',true,'claimId',c.id,'stopped',false); END IF;
  UPDATE public."HomeOwnershipClaim" SET owner_check_state='person_review',owner_check_opens_at=NULL,owner_check_objected_at=t,updated_at=t WHERE id=c.id;
  INSERT INTO public."AddressReviewCase"(home_id,user_id,verdict_status,reasons,trigger,status)
    VALUES(p_home_id,c.claimant_user_id,'OWNER_OBJECTION',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('code','OWNER_OBJECTED','claim_id',c.id,
      'reporter_id',p_actor_id,'reason',p_reason,'note',nullif(btrim(p_note),''),'at',t))),'owner_objection','open') RETURNING id INTO v_case;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,NULL,'OWNER_CHECK_STOPPED','HomeOwnershipClaim',c.id,'{}'::jsonb);
  RETURN jsonb_build_object('ok',true,'claimId',c.id,'stopped',true,'caseId',v_case,'claimantId',c.claimant_user_id);
END $$;

-- The approval itself: the current function (20261224014500) with one more argument. An automatic approval has no reviewer, can choose
-- and attest nothing, and passes only while home_owner_check_ready says so.
DROP FUNCTION public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean);

CREATE OR REPLACE FUNCTION public.mutate_home_claim_review(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,p_action text,
  p_review_token text DEFAULT NULL,p_note text DEFAULT NULL,p_platform_admin boolean DEFAULT false,p_validity_days integer DEFAULT 365,
  p_role public.home_role_base DEFAULT NULL,p_identity_confirmed boolean DEFAULT false,
  p_home_sold boolean DEFAULT false,p_automatic boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE h uuid; c public."HomeOwnershipClaim"%ROWTYPE; v_home public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
  v_owner public."HomeOwner"%ROWTYPE; v_role public.home_role_base; v_legacy text; v_target jsonb;
  v_now timestamptz; v_state public.ownership_claim_state; v_phase public.claim_phase_v2;
  v_receipt public."HomeClaimReviewReceipt"%ROWTYPE; v_result jsonb; v_ownership jsonb; v_before_snapshot text;
  v_strength public.claim_strength; v_proof boolean; v_identity boolean; v_primary boolean:=false; v_private boolean:=false;
  v_resident_proof boolean; v_pending_owner public."HomeOwner"%ROWTYPE; v_retired_owner jsonb;
  v_held_primary public."HomeOwner"%ROWTYPE; v_retired_primary jsonb; v_against boolean; v_ended uuid[];
BEGIN
  -- The automatic approval (complete_home_owner_check) has no reviewer: it can only approve, as an owner, with nothing chosen or
  -- attested, and every other check below applies to it.
  IF p_automatic IS NULL OR p_automatic IS DISTINCT FROM (p_actor_id IS NULL) OR (p_automatic AND NOT (coalesce(p_platform_admin,false)
      AND p_action='approve' AND p_role IS NULL AND p_identity_confirmed IS FALSE AND p_home_sold IS FALSE))
    OR p_action IS NULL OR p_action NOT IN ('approve','reject','flag','request_more_info','withdraw','authorize_evidence')
    OR p_platform_admin IS NULL OR length(p_note)>1000 OR p_validity_days IS NULL OR p_validity_days<1 OR p_validity_days>3650
    OR p_identity_confirmed IS NULL
    -- Only a platform admin approving may choose the role or attest identity.
    OR ((p_role IS NOT NULL OR p_identity_confirmed) AND NOT (p_platform_admin AND p_action='approve'))
    -- Ending the current ownership is Pantopus's explicit choice while approving a new owner, never a side effect.
    OR p_home_sold IS NULL OR (p_home_sold AND NOT (p_platform_admin AND p_action='approve'))
    OR p_role NOT IN ('owner','admin','manager','member','lease_resident','restricted_member','guest') THEN
    RETURN '{"ok":false,"code":"CLAIM_REVIEW_INVALID","status":400}'::jsonb; END IF;
  SELECT home_id INTO h FROM public."HomeOwnershipClaim" WHERE id=p_claim_id;
  IF h IS NULL OR (p_home_id IS NOT NULL AND p_home_id<>h) THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  IF NOT public.lock_home_claim_scope(h) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=h;
  IF NOT FOUND THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO v_home FROM public."Home" WHERE id=h;
  v_now:=clock_timestamp();
  IF p_action IN ('withdraw','authorize_evidence') THEN
    IF c.claimant_user_id<>p_actor_id OR p_platform_admin THEN
      RETURN '{"ok":false,"code":"CLAIM_RECIPIENT_MISMATCH","status":403}'::jsonb; END IF;
    IF p_action='withdraw' AND c.state='revoked' AND c.claim_phase_v2='withdrawn' AND c.terminal_reason='withdrawn_by_user' THEN
      RETURN jsonb_build_object('ok',true,'homeId',h,'claimId',p_claim_id,'action',p_action,'state',c.state,
        'withdrawn',true,'deleted',false,'replayed',true); END IF;
  ELSE
    IF NOT p_automatic AND public.home_claim_review_authority(h,p_actor_id,p_platform_admin) IS DISTINCT FROM true THEN
      RETURN '{"ok":false,"code":"CLAIM_REVIEW_DENIED","status":403}'::jsonb; END IF;
    IF c.claimant_user_id=p_actor_id THEN RETURN '{"ok":false,"code":"CLAIM_SELF_REVIEW_FORBIDDEN","status":403}'::jsonb; END IF;
  END IF;
  v_now:=clock_timestamp();
  -- A lost response may acknowledge the exact same operation, but never
  -- reapply authority or accept a changed claim/evidence/member/proof result.
  IF p_action IN ('approve','reject','flag','request_more_info') AND p_review_token IS NOT NULL THEN
    SELECT * INTO v_receipt FROM public."HomeClaimReviewReceipt" WHERE home_id=h AND claim_id=p_claim_id
      AND actor_user_id=p_actor_id AND action=p_action AND platform_admin=p_platform_admin AND review_token=p_review_token;
    IF FOUND THEN
      IF v_home.home_status IN ('merged','archived') OR v_home.security_state IN ('frozen','frozen_silent','disputed')
        OR p_note IS DISTINCT FROM v_receipt.note
        OR p_home_sold IS DISTINCT FROM coalesce((v_receipt.result->>'home_sold')::boolean,false)
        OR public.home_claim_review_snapshot(c) IS DISTINCT FROM v_receipt.result_snapshot THEN
        RETURN '{"ok":false,"code":"CLAIM_REVIEW_CHANGED","status":409}'::jsonb; END IF;
      IF p_action='approve' THEN
        v_role:=coalesce(p_role,(CASE c.claim_type WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin' WHEN 'resident' THEN 'lease_resident' END)::public.home_role_base);
        v_target:=public.home_claim_review_target(h,p_actor_id,c.claimant_user_id,v_role,p_platform_admin);
        IF v_target->>'ok' IS DISTINCT FROM 'true' THEN RETURN v_target; END IF;
        SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=h AND user_id=c.claimant_user_id;
        SELECT jsonb_build_object('primary_user_id',v_home.owner_id,'proofs',coalesce(jsonb_agg(to_jsonb(owner_row) ORDER BY owner_row.id),'[]'))
          INTO v_ownership FROM public."HomeOwner" owner_row WHERE home_id=h AND subject_type='user' AND subject_id=c.claimant_user_id;
        IF c.state<>'approved' OR c.claim_phase_v2<>'verified' OR o.verification_status IS DISTINCT FROM 'verified'
          OR o.role_base IS DISTINCT FROM v_role
          OR to_jsonb(o) IS DISTINCT FROM (CASE WHEN v_receipt.occupancy_snapshot ? 'verification_source'
            THEN v_receipt.occupancy_snapshot ELSE v_receipt.occupancy_snapshot
              ||jsonb_build_object('verification_source',o.verification_source) END)
          OR v_target->'permissions' IS DISTINCT FROM v_receipt.permissions_snapshot
          OR v_ownership IS DISTINCT FROM v_receipt.ownership_snapshot
          OR (v_role='owner' AND NOT EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=h AND subject_type='user'
            AND subject_id=c.claimant_user_id AND owner_status='verified')) THEN
          RETURN '{"ok":false,"code":"CLAIM_REVIEW_CHANGED","status":409}'::jsonb; END IF;
      END IF;
      RETURN v_receipt.result||jsonb_build_object('replayed',true);
    END IF;
  END IF;
  -- A claim against the people already here is the claimant's to withdraw and Pantopus's to decide, never the
  -- household's. No review clears a freeze, and a home in a dispute still needs the dispute settled first.
  v_against:=public.home_claim_against_household(c);
  IF c.state='disputed' OR (v_against AND p_action NOT IN ('withdraw','authorize_evidence')
    AND NOT public.home_claim_pantopus_reviewer(h,p_actor_id,p_platform_admin)) THEN
    RETURN '{"ok":false,"code":"CLAIM_CHALLENGE_REVIEW_REQUIRED","status":409}'::jsonb; END IF;
  IF c.state='approved' OR c.claim_phase_v2 IN ('verified','merged_into_household') OR c.merged_into_claim_id IS NOT NULL
    OR (c.terminal_reason<>'none' AND NOT (p_action='withdraw' AND c.state='rejected' AND c.terminal_reason='rejected_review'))
    OR (p_action<>'withdraw' AND (NOT public.home_claim_is_active(c) OR c.expires_at<=v_now)) THEN
    RETURN '{"ok":false,"code":"CLAIM_NOT_ELIGIBLE","status":409}'::jsonb; END IF;
  IF p_action='authorize_evidence' THEN
    RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_PRIVATE_REUPLOAD_REQUIRED","status":409}'::jsonb;
  END IF;
  IF p_action='withdraw' THEN
    -- Retain claim/evidence/proof history. Never purge an untrusted object or
    -- revoke unrelated pending proof, occupancy or the primary Home pointer.
    v_private:=coalesce((public.home_secret_context(h,p_actor_id)->>'private')::boolean,false);
    v_before_snapshot:=public.home_claim_review_snapshot(c);
    UPDATE public."HomeOwnershipClaim" SET state='revoked',claim_phase_v2='withdrawn',terminal_reason='withdrawn_by_user',
      owner_check_state=NULL,owner_check_opens_at=NULL,
      challenge_state=CASE WHEN challenge_state='challenged' THEN 'resolved_upheld'::public.claim_challenge_state ELSE challenge_state END,
      updated_at=v_now WHERE id=p_claim_id RETURNING * INTO c;
    UPDATE public."HomeInvite" SET status='revoked' WHERE home_id=h AND proposed_preset_key='claim_merge:'||p_claim_id
      AND invitee_user_id=p_actor_id AND status='pending';
    PERFORM public.reconcile_home_claim_review(h);
    v_result:=jsonb_build_object('ok',true,'homeId',h,'claimId',p_claim_id,'action',p_action,'state',c.state,
      'withdrawn',true,'deleted',false,'replayed',false);
    INSERT INTO public."HomeClaimReviewReceipt"(home_id,claim_id,actor_user_id,action,platform_admin,private_setup,
      review_token,result_snapshot,result) VALUES(h,p_claim_id,p_actor_id,'withdraw',false,v_private,
        v_before_snapshot,public.home_claim_review_snapshot(c),v_result);
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(h,p_actor_id,'OWNERSHIP_CLAIM_WITHDRAWN','HomeOwnershipClaim',p_claim_id,
        jsonb_build_object('retained_evidence',true,'private_setup',v_private));
    RETURN v_result;
  END IF;
  IF v_home.home_status IN ('merged','archived') OR v_home.security_state IN ('frozen','frozen_silent','disputed') THEN
    RETURN '{"ok":false,"code":"CLAIM_REVIEW_DENIED","status":403}'::jsonb; END IF;
  IF p_automatic AND NOT public.home_owner_check_ready(c,v_now) THEN
    RETURN '{"ok":false,"code":"CLAIM_NOT_ELIGIBLE","status":409}'::jsonb; END IF;
  IF c.state NOT IN ('submitted','pending_review','pending_challenge_window','needs_more_info') THEN
    RETURN '{"ok":false,"code":"CLAIM_NOT_ELIGIBLE","status":409}'::jsonb; END IF;
  IF p_review_token IS NULL OR p_review_token !~ '^[a-f0-9]{64}$'
    OR p_review_token<>public.home_claim_review_snapshot(c) THEN
    RETURN '{"ok":false,"code":"CLAIM_REVIEW_CHANGED","status":409}'::jsonb; END IF;
  IF p_action='approve' THEN
    v_role:=coalesce(p_role,(CASE c.claim_type WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin' WHEN 'resident' THEN 'lease_resident' END)::public.home_role_base);
    -- An owner claim made while adding the Home left a pending owner row that a platform admin's non-owner approval
    -- replaces, whether the admin chose that role or the claim asked for it (a resident or admin claim from the same
    -- person). Check the role with that row out of the way, then put it back until every check has passed.
    IF p_platform_admin AND v_role<>'owner' AND v_home.owner_id IS DISTINCT FROM c.claimant_user_id THEN
      SELECT * INTO v_pending_owner FROM public."HomeOwner" WHERE home_id=h AND subject_type='user'
        AND subject_id=c.claimant_user_id AND owner_status='pending' AND added_via='claim';
      IF v_pending_owner.id IS NOT NULL AND NOT EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=h AND subject_type='user'
        AND subject_id=c.claimant_user_id AND id<>v_pending_owner.id) THEN
        BEGIN
          DELETE FROM public."HomeOwner" WHERE id=v_pending_owner.id;
          v_target:=public.home_claim_review_target(h,p_actor_id,c.claimant_user_id,v_role,p_platform_admin);
          RAISE EXCEPTION USING ERRCODE='PCR00';
        EXCEPTION WHEN SQLSTATE 'PCR00' THEN NULL;
        END;
      ELSE v_pending_owner:=NULL;
      END IF;
    END IF;
    IF p_home_sold THEN
      IF v_role<>'owner' THEN RETURN '{"ok":false,"code":"CLAIM_REVIEW_INVALID","status":400}'::jsonb; END IF;
      -- Check the approval with the old ownership out of the way, then put it back until every check has passed.
      BEGIN
        v_ended:=public.end_home_ownership_for_sale(h,c.claimant_user_id,p_actor_id,p_claim_id,v_now);
        v_target:=public.home_claim_review_target(h,p_actor_id,c.claimant_user_id,v_role,p_platform_admin);
        IF v_target->>'ok'='true' AND EXISTS(SELECT FROM public."HomeOwner" o2 WHERE o2.home_id=h AND o2.is_primary_owner
          AND (o2.subject_type<>'user' OR o2.subject_id<>c.claimant_user_id)
          AND (o2.subject_type<>'user' OR o2.owner_status<>'pending' OR o2.added_via<>'claim')) THEN
          v_target:='{"ok":false,"code":"OWNERSHIP_REVIEW_REQUIRED","status":409,"reason":"primary_place_held"}'::jsonb;
        ELSIF v_target->>'ok'='true' AND EXISTS(SELECT FROM public."HomeOwner" o2 JOIN public."HomeOwnershipClaim" x
          ON x.home_id=h AND x.claimant_user_id=o2.subject_id AND public.home_claim_is_active(x)
            AND (x.expires_at IS NULL OR x.expires_at>v_now)
          WHERE o2.home_id=h AND o2.is_primary_owner AND o2.subject_type='user' AND o2.subject_id<>c.claimant_user_id) THEN
          v_target:='{"ok":false,"code":"COMPETING_OWNER_CLAIM_OPEN","status":409}'::jsonb;
        END IF;
        RAISE EXCEPTION USING ERRCODE='PCR00';
      EXCEPTION WHEN SQLSTATE 'PCR00' THEN NULL;
      END;
      IF cardinality(v_ended)=0 THEN RETURN '{"ok":false,"code":"HOME_SALE_NO_OWNER","status":409}'::jsonb; END IF;
    ELSIF v_pending_owner.id IS NULL THEN
      v_target:=public.home_claim_review_target(h,p_actor_id,c.claimant_user_id,v_role,p_platform_admin);
    END IF;
    IF v_target->>'ok'<>'true' THEN RETURN v_target; END IF;
    -- A chosen owner or admin role needs ownership proof; any other chosen role, like a resident claim, also
    -- accepts a utility bill or lease.
    v_resident_proof:=CASE WHEN p_role IS NULL THEN c.claim_type='resident' ELSE v_role NOT IN ('owner','admin') END;
    SELECT coalesce(bool_or(e.evidence_type='idv'),false),coalesce(bool_or(e.evidence_type IN
      ('deed','closing_disclosure','tax_bill','escrow_attestation','title_match')
      OR (v_resident_proof AND e.evidence_type IN ('utility_bill','lease'))),false)
      INTO v_identity,v_proof FROM public."HomeVerificationEvidence" e WHERE claim_id=p_claim_id
        AND public.home_claim_review_verified_evidence(e);
    IF c.identity_status='failed' OR (c.identity_status<>'verified' AND NOT v_identity AND NOT p_identity_confirmed) THEN
      RETURN '{"ok":false,"code":"IDENTITY_CONFIRMATION_REQUIRED","status":409}'::jsonb; END IF;
    IF NOT v_proof THEN RETURN '{"ok":false,"code":"CLAIM_VERIFIED_EVIDENCE_REQUIRED","status":409}'::jsonb; END IF;
    IF v_pending_owner.id IS NOT NULL THEN
      v_retired_owner:=to_jsonb(v_pending_owner);
      DELETE FROM public."HomeOwner" WHERE id=v_pending_owner.id;
    END IF;
    v_strength:=(CASE WHEN v_resident_proof THEN 'resident_standard' WHEN EXISTS(SELECT FROM public."HomeVerificationEvidence" e
      WHERE claim_id=p_claim_id AND public.home_claim_review_verified_evidence(e) AND e.evidence_type IN ('title_match','escrow_attestation'))
      THEN 'owner_strong' ELSE 'owner_standard' END)::public.claim_strength;
    v_legacy:=CASE v_role WHEN 'lease_resident' THEN 'renter' ELSE v_role::text END;
    IF p_home_sold THEN
      v_ended:=public.end_home_ownership_for_sale(h,c.claimant_user_id,p_actor_id,p_claim_id,v_now);
      SELECT * INTO v_home FROM public."Home" WHERE id=h;
    END IF;
    IF v_role='owner' THEN
      SELECT * INTO v_owner FROM public."HomeOwner" WHERE home_id=h AND subject_type='user' AND subject_id=c.claimant_user_id AND owner_status<>'revoked';
      -- Only an unowned first Home may acquire a primary pointer. Existing
      -- primary proof/pointer is never replaced by approval of another claim.
      v_primary:=(v_home.owner_id IS NULL OR v_home.owner_id=c.claimant_user_id)
        AND NOT EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=h AND owner_status='verified' AND (subject_type<>'user' OR subject_id<>c.claimant_user_id));
      -- A Home has one primary row. Another person's never-verified one, left by an owner claim made while adding the
      -- Home, gives way once that person has no open claim here; while their claim is open, or for any other kind of
      -- row, this approval changes nothing.
      IF v_primary THEN
        SELECT * INTO v_held_primary FROM public."HomeOwner" WHERE home_id=h AND is_primary_owner
          AND (subject_type<>'user' OR subject_id<>c.claimant_user_id);
        IF v_held_primary.id IS NOT NULL THEN
          IF v_held_primary.subject_type<>'user' OR v_held_primary.owner_status<>'pending' OR v_held_primary.added_via<>'claim' THEN
            RETURN '{"ok":false,"code":"OWNERSHIP_REVIEW_REQUIRED","status":409,"reason":"primary_place_held"}'::jsonb; END IF;
          IF EXISTS(SELECT FROM public."HomeOwnershipClaim" x WHERE x.home_id=h AND x.claimant_user_id=v_held_primary.subject_id
            AND public.home_claim_is_active(x) AND (x.expires_at IS NULL OR x.expires_at>v_now)) THEN
            RETURN '{"ok":false,"code":"COMPETING_OWNER_CLAIM_OPEN","status":409}'::jsonb; END IF;
          v_retired_primary:=to_jsonb(v_held_primary);
          DELETE FROM public."HomeOwner" WHERE id=v_held_primary.id;
        END IF;
      END IF;
      IF v_owner.id IS NULL THEN
        INSERT INTO public."HomeOwner"(home_id,subject_type,subject_id,owner_status,is_primary_owner,added_via,verification_tier)
          VALUES(h,'user',c.claimant_user_id,'verified',v_primary,'claim',(CASE v_strength WHEN 'owner_strong' THEN 'strong' ELSE 'standard' END)::public.owner_verification_tier);
      ELSIF v_owner.owner_status='pending' THEN
        UPDATE public."HomeOwner" SET owner_status='verified',is_primary_owner=CASE WHEN v_primary THEN true ELSE is_primary_owner END,
          verification_tier=(CASE v_strength WHEN 'owner_strong' THEN 'strong' ELSE 'standard' END)::public.owner_verification_tier,updated_at=v_now WHERE id=v_owner.id;
      END IF;
      UPDATE public."Home" SET owner_id=CASE WHEN owner_id IS NULL AND v_primary THEN c.claimant_user_id ELSE owner_id END,
        ownership_state='owner_verified',security_state=CASE WHEN security_state='normal' AND v_primary THEN 'claim_window'::public.home_security_state ELSE security_state END,
        claim_window_ends_at=CASE WHEN security_state='normal' AND v_primary THEN v_now+interval '14 days' ELSE claim_window_ends_at END,updated_at=v_now WHERE id=h;
    END IF;
    SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=h AND user_id=c.claimant_user_id;
    IF FOUND THEN
      UPDATE public."HomeOccupancy" SET role=v_legacy,role_base=v_role,verification_status='verified',verification_source='address',
        verified_at=CASE WHEN verification_status='verified' THEN verified_at ELSE v_now END,
        verification_expires_at=CASE WHEN verification_status='verified' THEN verification_expires_at ELSE v_now+make_interval(days=>p_validity_days) END,
        updated_at=v_now WHERE id=o.id RETURNING * INTO o;
    ELSE
      INSERT INTO public."HomeOccupancy"(home_id,user_id,role,role_base,age_band,is_active,start_at,added_by_user_id,
        verification_status,verification_source,verified_at,verification_expires_at,can_manage_home,can_manage_finance,can_manage_access,can_manage_tasks,can_view_sensitive)
        VALUES(h,c.claimant_user_id,v_legacy,v_role,NULL,true,v_now,p_actor_id,'verified','address',v_now,v_now+make_interval(days=>p_validity_days),false,false,false,false,false)
        RETURNING * INTO o;
    END IF;
    UPDATE public."HomeOccupancy" SET can_manage_home=v_target->'permissions' ? 'home.edit',
      can_manage_finance=v_target->'permissions' ? 'finance.manage',can_manage_access=v_target->'permissions' ?| ARRAY['access.manage','members.manage'],
      can_manage_tasks=v_target->'permissions' ?| ARRAY['tasks.edit','tasks.manage'],can_view_sensitive=v_target->'permissions' ? 'sensitive.view'
      WHERE id=o.id RETURNING * INTO o;
    v_state:='approved'; v_phase:='verified';
  ELSIF p_action='reject' THEN v_state:='rejected'; v_phase:='rejected';
  ELSE v_state:=CASE WHEN p_action='flag' THEN 'pending_review'::public.ownership_claim_state ELSE 'needs_more_info'::public.ownership_claim_state END;
    v_phase:=CASE WHEN c.claim_phase_v2='challenged' THEN c.claim_phase_v2 ELSE 'under_review'::public.claim_phase_v2 END;
  END IF;
  UPDATE public."HomeOwnershipClaim" SET state=v_state,claim_phase_v2=v_phase,
    terminal_reason=CASE WHEN p_action='reject' THEN 'rejected_review'::public.claim_terminal_reason ELSE 'none'::public.claim_terminal_reason END,
    owner_check_state=CASE WHEN owner_check_state IS NULL THEN NULL WHEN p_action='approve' THEN 'confirmed' ELSE 'person_review' END,
    reviewed_by=p_actor_id,reviewed_at=v_now,review_note=p_note,claim_strength=coalesce(v_strength,claim_strength),
    identity_status=CASE WHEN p_identity_confirmed THEN 'verified'::public.identity_status ELSE identity_status END,
    challenge_state=CASE WHEN p_action IN ('approve','reject') AND challenge_state='challenged' THEN
      (CASE WHEN p_home_sold THEN 'resolved_revoked' ELSE 'resolved_upheld' END)::public.claim_challenge_state ELSE challenge_state END,
    updated_at=v_now WHERE id=p_claim_id;
  IF p_action IN ('approve','reject') THEN
    UPDATE public."HomeInvite" SET status='revoked' WHERE home_id=h AND proposed_preset_key='claim_merge:'||p_claim_id
      AND invitee_user_id=c.claimant_user_id AND status='pending';
  END IF;
  -- The home has an owner from now on, so anyone else's open claim to own it is against the household, as it would be if
  -- they filed it today (homeClaimRoutingService): the new owner doesn't see its documents or decide it.
  IF p_action='approve' AND v_primary THEN
    UPDATE public."HomeOwnershipClaim" x SET routing_classification='challenge_claim',updated_at=v_now WHERE x.home_id=h AND x.id<>p_claim_id
      AND x.claimant_user_id<>c.claimant_user_id AND x.claim_type='owner' AND x.method NOT IN ('invite','vouch')
      AND x.routing_classification IS DISTINCT FROM 'challenge_claim' AND x.routing_classification IS DISTINCT FROM 'merge_candidate'
      AND public.home_claim_is_active(x);
  END IF;
  PERFORM public.reconcile_home_claim_review(h);
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id;
  v_result:=jsonb_build_object('ok',true,'homeId',h,'claimId',p_claim_id,'claimantId',c.claimant_user_id,'action',p_action,
    'state',v_state,'newState',v_state,'replayed',false,'occupancy',CASE WHEN o.id IS NOT NULL THEN to_jsonb(o) ELSE NULL END,
    'evidence_purged',0);
  IF p_home_sold THEN v_result:=v_result||jsonb_build_object('home_sold',true,'ended_owner_ids',to_jsonb(v_ended)); END IF;
  IF p_action='approve' THEN
    SELECT jsonb_build_object('primary_user_id',(SELECT owner_id FROM public."Home" WHERE id=h),
      'proofs',coalesce(jsonb_agg(to_jsonb(owner_row) ORDER BY owner_row.id),'[]')) INTO v_ownership
      FROM public."HomeOwner" owner_row WHERE home_id=h AND subject_type='user' AND subject_id=c.claimant_user_id;
  END IF;
  INSERT INTO public."HomeClaimReviewReceipt"(home_id,claim_id,actor_user_id,action,platform_admin,review_token,note,
    result_snapshot,occupancy_snapshot,permissions_snapshot,ownership_snapshot,result)
    VALUES(h,p_claim_id,coalesce(p_actor_id,'00000000-0000-0000-0000-000000000000'::uuid),p_action,p_platform_admin,p_review_token,p_note,public.home_claim_review_snapshot(c),
      CASE WHEN o.id IS NOT NULL THEN to_jsonb(o) END,CASE WHEN p_action='approve' THEN v_target->'permissions' END,v_ownership,v_result);
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(h,p_actor_id,'OWNERSHIP_CLAIM_REVIEWED','HomeOwnershipClaim',p_claim_id,
      jsonb_build_object('action',p_action,'new_state',v_state,'review_token',p_review_token,'platform_admin',p_platform_admin,
        'claim_type',c.claim_type,'occupancy_id',o.id,'retained_evidence',true)
      ||CASE WHEN p_action='approve' THEN jsonb_build_object('role_base',v_role,'role_chosen_by_admin',p_role IS NOT NULL,
        'identity_confirmed_by_admin',p_identity_confirmed,'home_sold',p_home_sold)
        ||CASE WHEN p_automatic THEN '{"automatic":true}'::jsonb ELSE '{}'::jsonb END ELSE '{}'::jsonb END
      ||CASE WHEN v_retired_owner IS NOT NULL THEN jsonb_build_object('removed_pending_owner',v_retired_owner) ELSE '{}'::jsonb END
      ||CASE WHEN v_retired_primary IS NOT NULL THEN jsonb_build_object('removed_leftover_primary_owner',v_retired_primary) ELSE '{}'::jsonb END);
  RETURN v_result;
END $$;

-- A wait that ran out: approve it the way a reviewer would, or send it to a person when anything changed since it started. p_hold is the
-- address watch, asked again now.
CREATE FUNCTION public.complete_home_owner_check(p_claim_id uuid,p_validity_days integer DEFAULT 365,p_hold boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE h uuid; c public."HomeOwnershipClaim"%ROWTYPE; t timestamptz; r jsonb;
BEGIN
  SELECT home_id INTO h FROM public."HomeOwnershipClaim" WHERE id=p_claim_id;
  IF h IS NULL OR NOT public.lock_home_claim_scope(h) THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=h;
  t:=clock_timestamp();
  -- Switched off since: nothing happens, and the wait is still there if it is switched on again.
  IF NOT FOUND OR c.owner_check_state IS DISTINCT FROM 'waiting' OR NOT public.home_claim_is_active(c) OR c.owner_check_opens_at>t
    OR c.owner_check_told_at IS NULL OR NOT public.home_verify_v2_on(c.claimant_user_id) THEN
    RETURN jsonb_build_object('ok',true,'claimId',p_claim_id,'result','not_due'); END IF;
  IF p_hold IS FALSE AND public.home_owner_check_ready(c,t) THEN
    r:=public.mutate_home_claim_review(h,p_claim_id,NULL,'approve',public.home_claim_review_snapshot(c),NULL,true,p_validity_days,NULL,false,false,true);
    IF r->>'ok'='true' THEN
      RETURN jsonb_build_object('ok',true,'claimId',p_claim_id,'homeId',h,'claimantId',c.claimant_user_id,'result','approved'); END IF;
  END IF;
  UPDATE public."HomeOwnershipClaim" SET owner_check_state='person_review',owner_check_opens_at=NULL,updated_at=t WHERE id=p_claim_id;
  RETURN jsonb_build_object('ok',true,'claimId',p_claim_id,'homeId',h,'claimantId',c.claimant_user_id,'result','person_review','reason',CASE WHEN p_hold IS FALSE THEN r->>'code' ELSE 'held' END);
END $$;

REVOKE ALL ON FUNCTION public.home_verify_v2_on(uuid),public.set_home_verify_check(uuid,uuid,text,jsonb),
  public.home_owner_check_open(public."HomeOwnershipClaim",timestamptz),public.home_owner_check_ready(public."HomeOwnershipClaim",timestamptz),
  public.record_home_owner_check(uuid,uuid,text,text,integer,boolean),public.object_home_owner_check(uuid,uuid,uuid,text,text),
  public.complete_home_owner_check(uuid,integer,boolean),public.mark_home_owner_check_told(uuid,integer),
  public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.home_verify_v2_on(uuid),public.set_home_verify_check(uuid,uuid,text,jsonb),
  public.home_owner_check_open(public."HomeOwnershipClaim",timestamptz),public.home_owner_check_ready(public."HomeOwnershipClaim",timestamptz),
  public.record_home_owner_check(uuid,uuid,text,text,integer,boolean),public.object_home_owner_check(uuid,uuid,uuid,text,text),
  public.complete_home_owner_check(uuid,integer,boolean),public.mark_home_owner_check_told(uuid,integer),
  public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean,boolean) TO service_role;
