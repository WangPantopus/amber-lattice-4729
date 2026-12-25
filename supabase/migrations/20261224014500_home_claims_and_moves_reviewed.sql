-- Backwards compatible: yes. Eleven functions and one index are added, and eight functions keep their answers for every call
-- the deployed backend makes today, except the refusals named below, which become answers. mutate_home_claim_review gains
-- one optional argument that is off when left out. One update, for claims that are open now: a claim to own a home that got
-- its owner after it was filed is marked the way one filed today is. Deploy order doesn't matter.
--
-- Four places where someone with a real right to a home had no way forward:
--
-- * A new owner's claim while the last owner is still listed. It was saved, and then nobody could add a document to it,
--   withdraw it or decide it. The claimant can now add documents and withdraw, and Pantopus decides. The people already at
--   the home don't: they hear that a claim was made, and see neither the documents nor a decision to make. Approving still
--   adds a co-owner. Only with the explicit choice p_home_sold does it also end the current ownership, in the same
--   transaction, after every check an approval already makes.
-- * A resident who proved the address by mail and was then turned down by someone in the household. Their case goes to
--   Pantopus, as it already did for people on probation. A request declined before any proof can be proved by mail, and
--   goes to Pantopus too. Nothing here restores access by itself.
-- * A past tenant who never left the app. Someone who proved the address can tell Pantopus they moved out. The person is
--   told and can answer, and only Pantopus ends the membership.
SET LOCAL lock_timeout='5s';

-- A claim against the people already at the home: filed while it had an owner, contested, or flagged by the household.
CREATE OR REPLACE FUNCTION public.home_claim_against_household(c public."HomeOwnershipClaim") RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
  SELECT coalesce(c.routing_classification='challenge_claim' OR c.claim_phase_v2='challenged' OR c.challenge_state='challenged',false)
$$;

-- Who may review one: a Pantopus admin, asking as one, who isn't an owner of that home.
CREATE OR REPLACE FUNCTION public.home_claim_pantopus_reviewer(p_home_id uuid,p_actor_id uuid,p_platform_admin boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT coalesce(p_platform_admin,false) AND EXISTS(SELECT FROM public."User" WHERE id=p_actor_id AND role='admin')
    AND NOT EXISTS(SELECT FROM public."Home" WHERE id=p_home_id AND owner_id=p_actor_id)
    AND NOT EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user' AND subject_id=p_actor_id
      AND owner_status='verified')
$$;

-- Ends one person's membership with what goes with it, as apply_home_member_removal does. The caller holds the home's
-- locks and has decided that it ends. Returns the membership, or null when there was none left to end.
CREATE OR REPLACE FUNCTION public.end_home_membership(p_home_id uuid,p_user_id uuid,p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."HomeOccupancy"%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND OR public.home_member_removal_terminal(o,p_at) THEN RETURN NULL; END IF;
  UPDATE public."HomeOccupancy" SET is_active=false,end_at=CASE WHEN end_at IS NULL OR NOT isfinite(end_at) THEN p_at ELSE least(end_at,p_at) END,
    verification_status='moved_out',can_manage_home=false,can_manage_access=false,can_manage_finance=false,
    can_manage_tasks=false,can_view_sensitive=false,updated_at=p_at WHERE id=o.id;
  -- An invitation from the membership that just ended must not bring them back in.
  UPDATE public."HomeInvite" i SET status='revoked'
    WHERE i.home_id=p_home_id AND i.status='pending' AND (
      i.invitee_user_id=p_user_id OR (i.invitee_user_id IS NULL AND EXISTS (
        SELECT FROM auth.users u WHERE u.id=p_user_id AND u.email_confirmed_at IS NOT NULL
          AND lower(btrim(u.email))=lower(btrim(i.invitee_email)))));
  DELETE FROM public."HomePermissionOverride" WHERE home_id=p_home_id AND user_id=p_user_id;
  UPDATE public."HomeScopedGrant" SET end_at=p_at,updated_at=p_at
    WHERE home_id=p_home_id AND grantee_user_id=p_user_id AND (end_at IS NULL OR end_at>p_at);
  UPDATE public."ResidencyLetter" SET status='revoked',revoked_at=p_at,revoke_reason='residency_ended'
    WHERE home_id=p_home_id AND user_id=p_user_id AND status='issued';
  RETURN o.id;
END $$;

-- The home was sold: everyone who owned it stops owning it and leaves the household, except the new owner. Anyone else who
-- lives there (family, a tenant) stays, and is the new owner's to decide about. Only mutate_home_claim_review calls this,
-- under the home's claim lock. Returns the people whose ownership ended.
CREATE OR REPLACE FUNCTION public.end_home_ownership_for_sale(p_home_id uuid,p_new_owner_id uuid,p_actor_id uuid,
  p_claim_id uuid,p_at timestamptz) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_people uuid[]; v_other integer; v_person uuid;
BEGIN
  SELECT coalesce(array_agg(DISTINCT person ORDER BY person),'{}'::uuid[]) INTO v_people FROM (
    SELECT subject_id AS person FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user' AND owner_status='verified'
    UNION SELECT owner_id FROM public."Home" WHERE id=p_home_id
    -- A membership with the owner role is an owner everywhere in the app, with or without an owner record.
    UNION SELECT user_id FROM public."HomeOccupancy" WHERE home_id=p_home_id AND is_active IS TRUE AND verification_status='verified'
      AND coalesce(role_base,public.home_invite_role(role))='owner'
  ) x WHERE person IS NOT NULL AND person<>p_new_owner_id;
  -- An ended ownership also gives up the primary place, which the new owner's record takes (homeowner_primary_unique).
  UPDATE public."HomeOwner" SET owner_status='revoked',is_primary_owner=false,updated_at=p_at
    WHERE home_id=p_home_id AND NOT (subject_type='user' AND subject_id=p_new_owner_id) AND owner_status='verified';
  GET DIAGNOSTICS v_other=ROW_COUNT;
  IF v_other=0 AND cardinality(v_people)=0 THEN RETURN v_people; END IF;
  UPDATE public."HomeOwner" SET is_primary_owner=false,updated_at=p_at
    WHERE home_id=p_home_id AND owner_status='revoked' AND is_primary_owner;
  UPDATE public."Home" SET owner_id=NULL,updated_at=p_at WHERE id=p_home_id AND owner_id<>p_new_owner_id;
  FOREACH v_person IN ARRAY v_people LOOP
    PERFORM public.end_home_membership(p_home_id,v_person,p_at);
  END LOOP;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(p_home_id,p_actor_id,'OWNERSHIP_ENDED_BY_SALE','HomeOwnershipClaim',p_claim_id,
      jsonb_build_object('ended_owner_ids',to_jsonb(v_people),'ended_owner_records',v_other,'new_owner_id',p_new_owner_id));
  -- A home held only by a business or a trust has nobody to tell, and its ownership ended all the same.
  RETURN CASE WHEN cardinality(v_people)=0 THEN ARRAY[NULL]::uuid[] ELSE v_people END;
END $$;

-- The household said this person doesn't live here, and proof of the address is their way back: they were suspended while on
-- probation or after proving the address, or their request was declined and they have no access yet.
CREATE OR REPLACE FUNCTION public.home_residency_turned_down(o public."HomeOccupancy",p_request_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
  SELECT coalesce((o.is_active IS FALSE AND o.verification_status='suspended_challenged' AND o.verification_source IN ('probation','address'))
    OR (p_request_status='rejected' AND o.is_active IS TRUE AND o.verification_status IN
      ('unverified','pending','pending_approval','pending_doc','pending_postcard','provisional_bootstrap','provisional')),false)
$$;

-- Opens Pantopus's review of a proof the person already gave (verify_home_postcard_current opens one for a proof given
-- after the no). One at a time. Null when there is no proof of this address from this membership to review.
CREATE OR REPLACE FUNCTION public.open_home_residency_dispute(p_home_id uuid,p_user_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."HomeOccupancy"%ROWTYPE; v_postcard uuid; v_case uuid; v_claim uuid;
BEGIN
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_user_id;
  IF NOT FOUND OR o.is_active IS DISTINCT FROM false OR o.verification_status IS DISTINCT FROM 'suspended_challenged'
    OR o.verification_source IS DISTINCT FROM 'address' OR o.challenge_window_started_at IS NULL THEN RETURN NULL; END IF;
  IF EXISTS(SELECT FROM public."AddressReviewCase" WHERE home_id=p_home_id AND user_id=p_user_id AND trigger='probation_dispute'
    AND status IN ('open','in_review')) THEN RETURN NULL; END IF;
  SELECT p.id INTO v_postcard FROM public."HomePostcardCode" p JOIN public."Home" h ON h.id=p.home_id
    WHERE p.home_id=p_home_id AND p.user_id=p_user_id AND p.status='verified' AND p.verified_at>=o.challenge_window_started_at
      AND p.destination=jsonb_build_object('address',h.address,'address2',h.address2,'city',h.city,'state',h.state,'zipcode',h.zipcode)
    ORDER BY p.verified_at DESC,p.id DESC LIMIT 1;
  IF v_postcard IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO v_claim FROM public."HomeResidencyClaim" WHERE home_id=p_home_id AND user_id=p_user_id;
  INSERT INTO public."AddressReviewCase"(home_id,user_id,verdict_status,reasons,trigger,status)
    VALUES(p_home_id,p_user_id,'RESIDENCY_DISPUTED',jsonb_build_array(jsonb_build_object('code','PROBATION_DISPUTED',
      'claim_id',v_claim,'postcard_id',v_postcard)),'probation_dispute','open') RETURNING id INTO v_case;
  RETURN v_case;
END $$;

CREATE OR REPLACE FUNCTION public.authorize_home_claim_evidence(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,
  p_operation text,p_platform_admin boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."HomeOwnershipClaim"%ROWTYPE; h public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
  v_now timestamptz; v_reviewer boolean;
BEGIN
  IF p_actor_id IS NULL OR p_platform_admin IS NULL OR p_operation IS NULL OR p_operation NOT IN ('upload','read','verify','retire') THEN
    RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_INVALID","status":400}'::jsonb; END IF;
  IF NOT public.lock_home_claim_scope(p_home_id) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=p_home_id;
  IF NOT FOUND THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO h FROM public."Home" WHERE id=p_home_id;
  IF h.home_status IN ('merged','archived') OR h.security_state IN ('frozen','frozen_silent','disputed') THEN
    RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_DENIED","status":403}'::jsonb; END IF;
  -- A claim against the people already here: the claimant adds and reads their own documents, and only Pantopus reviews.
  IF c.state='disputed' OR (public.home_claim_against_household(c) AND p_actor_id<>c.claimant_user_id
    AND NOT public.home_claim_pantopus_reviewer(p_home_id,p_actor_id,p_platform_admin)) THEN
    RETURN '{"ok":false,"code":"CLAIM_CHALLENGE_REVIEW_REQUIRED","status":409}'::jsonb; END IF;
  v_now:=clock_timestamp();
  IF NOT public.home_claim_is_active(c) OR c.expires_at<=v_now THEN
    IF p_operation='read' THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
    RETURN '{"ok":false,"code":"CLAIM_NOT_ELIGIBLE","status":409}'::jsonb;
  END IF;
  v_reviewer:=c.claimant_user_id<>p_actor_id AND public.home_claim_review_authority(p_home_id,p_actor_id,p_platform_admin);
  IF (p_operation IN ('upload','retire') AND (p_actor_id<>c.claimant_user_id OR p_platform_admin))
    OR (p_operation='verify' AND NOT coalesce(v_reviewer,false))
    OR (p_operation='read' AND p_actor_id<>c.claimant_user_id AND NOT coalesce(v_reviewer,false)) THEN
    RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_DENIED","status":403}'::jsonb; END IF;
  IF p_actor_id=c.claimant_user_id THEN
    -- Existing explicit membership/history restrictions cannot be restored by
    -- a personal upload. No occupancy is required for a genuine first claim.
    SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_actor_id;
    v_now:=clock_timestamp();
    IF o.id IS NOT NULL AND (o.is_active IS DISTINCT FROM true OR coalesce(o.role_base,public.home_invite_role(o.role)) IS NULL
      OR o.verification_status IS NULL OR o.verification_status NOT IN ('verified','unverified','pending','pending_doc','pending_postcard','pending_approval','provisional_bootstrap')
      OR (o.verification_status<>'verified' AND o.verified_at IS NOT NULL) OR o.start_at>v_now OR o.end_at<=v_now
      OR o.access_start_at>v_now OR o.access_end_at<=v_now) THEN
      RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_DENIED","status":403}'::jsonb; END IF;
    IF EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user' AND subject_id=p_actor_id
      AND owner_status IN ('revoked','disputed')) THEN RETURN '{"ok":false,"code":"CLAIM_EVIDENCE_DENIED","status":403}'::jsonb; END IF;
  END IF;
  RETURN jsonb_build_object('ok',true,'home_id',p_home_id,'claim_id',p_claim_id,'claimant_id',c.claimant_user_id,
    'review_token',public.home_claim_review_snapshot(c),'can_verify',coalesce(v_reviewer,false));
END $$;

CREATE OR REPLACE FUNCTION public.get_home_claim_review(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,p_platform_admin boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."HomeOwnershipClaim"%ROWTYPE; h uuid; v_evidence jsonb; v_home jsonb; v_user jsonb; v_kept_out boolean; v_token text;
BEGIN
  SELECT home_id INTO h FROM public."HomeOwnershipClaim" WHERE id=p_claim_id;
  IF h IS NULL OR (p_home_id IS NOT NULL AND p_home_id<>h) THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  IF NOT public.lock_home_claim_scope(h) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND","status":404}'::jsonb; END IF;
  SELECT * INTO c FROM public."HomeOwnershipClaim" WHERE id=p_claim_id AND home_id=h;
  v_token:=public.home_claim_review_snapshot(c);
  IF NOT FOUND THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
  IF public.home_claim_review_authority(h,p_actor_id,p_platform_admin) IS DISTINCT FROM true THEN
    RETURN '{"ok":false,"code":"CLAIM_REVIEW_DENIED","status":403}'::jsonb; END IF;
  -- The household hears that someone claimed their home, never which documents they sent or what Pantopus asked them.
  v_kept_out:=public.home_claim_against_household(c) AND NOT public.home_claim_pantopus_reviewer(h,p_actor_id,p_platform_admin);
  IF v_kept_out AND p_platform_admin THEN RETURN '{"ok":false,"code":"CLAIM_REVIEW_DENIED","status":403}'::jsonb; END IF;
  IF v_kept_out THEN c.review_note:=NULL; END IF;
  IF NOT public.home_claim_is_active(c) OR c.expires_at<=clock_timestamp() THEN
    IF NOT p_platform_admin THEN RETURN '{"ok":false,"code":"CLAIM_NOT_FOUND","status":404}'::jsonb; END IF;
    v_evidence:='[]'::jsonb;
  ELSIF v_kept_out THEN v_evidence:='[]'::jsonb;
  ELSE
    SELECT coalesce(jsonb_agg(CASE WHEN i.id IS NOT NULL THEN public.home_claim_evidence_projection(i) ELSE jsonb_build_object('id',e.id,'evidence_type',e.evidence_type,'provider',e.provider,
      'status',e.status,'created_at',e.created_at,'storage_ref',NULL,'file_url',NULL,'file_name',NULL,
      'file_size',NULL,'mime_type',NULL,'available',false,'availability_code',
        CASE WHEN e.storage_ref IS NOT NULL OR e.metadata ? 'file_url' THEN 'CLAIM_EVIDENCE_PRIVATE_REUPLOAD_REQUIRED'
          ELSE 'CLAIM_EVIDENCE_METADATA_ONLY' END,
      'eligible_for_review',public.home_claim_review_verified_evidence(e)) END ORDER BY e.created_at DESC,e.id),'[]')
      INTO v_evidence FROM public."HomeVerificationEvidence" e LEFT JOIN public."HomeClaimEvidenceIntent" i
        ON i.id=e.private_upload_id AND i.id=e.id AND i.original_claim_id=e.claim_id WHERE e.claim_id=p_claim_id;
  END IF;
  SELECT jsonb_build_object('id',id,'address',address,'city',city,'state',state,'zipcode',zipcode,'name',name,
    'home_type',home_type,'security_state',security_state,'tenure_mode',tenure_mode) INTO v_home FROM public."Home" WHERE id=h;
  SELECT jsonb_build_object('id',id,'username',username,'name',name,'email',email,'created_at',created_at,
    'profile_picture_url',profile_picture_url) INTO v_user FROM public."User" WHERE id=c.claimant_user_id;
  RETURN jsonb_build_object('ok',true,'homeId',h,'claimId',p_claim_id,
    'claim',to_jsonb(c)||jsonb_build_object('review_token',v_token,'evidence',v_evidence),
    'home',v_home,'claimant',v_user,'evidence',v_evidence);
END $$;

-- One more optional choice, so the function is replaced under its new list of arguments. A call that leaves it out
-- behaves as before.
DROP FUNCTION public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean);

CREATE OR REPLACE FUNCTION public.mutate_home_claim_review(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,p_action text,
  p_review_token text DEFAULT NULL,p_note text DEFAULT NULL,p_platform_admin boolean DEFAULT false,p_validity_days integer DEFAULT 365,
  p_role public.home_role_base DEFAULT NULL,p_identity_confirmed boolean DEFAULT false,
  p_home_sold boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE h uuid; c public."HomeOwnershipClaim"%ROWTYPE; v_home public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
  v_owner public."HomeOwner"%ROWTYPE; v_role public.home_role_base; v_legacy text; v_target jsonb;
  v_now timestamptz; v_state public.ownership_claim_state; v_phase public.claim_phase_v2;
  v_receipt public."HomeClaimReviewReceipt"%ROWTYPE; v_result jsonb; v_ownership jsonb; v_before_snapshot text;
  v_strength public.claim_strength; v_proof boolean; v_identity boolean; v_primary boolean:=false; v_private boolean:=false;
  v_resident_proof boolean; v_pending_owner public."HomeOwner"%ROWTYPE; v_retired_owner jsonb;
  v_held_primary public."HomeOwner"%ROWTYPE; v_retired_primary jsonb; v_against boolean; v_ended uuid[];
BEGIN
  IF p_actor_id IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','reject','flag','request_more_info','withdraw','authorize_evidence')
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
    IF public.home_claim_review_authority(h,p_actor_id,p_platform_admin) IS DISTINCT FROM true THEN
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
    VALUES(h,p_claim_id,p_actor_id,p_action,p_platform_admin,p_review_token,p_note,public.home_claim_review_snapshot(c),
      CASE WHEN o.id IS NOT NULL THEN to_jsonb(o) END,CASE WHEN p_action='approve' THEN v_target->'permissions' END,v_ownership,v_result);
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(h,p_actor_id,'OWNERSHIP_CLAIM_REVIEWED','HomeOwnershipClaim',p_claim_id,
      jsonb_build_object('action',p_action,'new_state',v_state,'review_token',p_review_token,'platform_admin',p_platform_admin,
        'claim_type',c.claim_type,'occupancy_id',o.id,'retained_evidence',true)
      ||CASE WHEN p_action='approve' THEN jsonb_build_object('role_base',v_role,'role_chosen_by_admin',p_role IS NOT NULL,
        'identity_confirmed_by_admin',p_identity_confirmed,'home_sold',p_home_sold) ELSE '{}'::jsonb END
      ||CASE WHEN v_retired_owner IS NOT NULL THEN jsonb_build_object('removed_pending_owner',v_retired_owner) ELSE '{}'::jsonb END
      ||CASE WHEN v_retired_primary IS NOT NULL THEN jsonb_build_object('removed_leftover_primary_owner',v_retired_primary) ELSE '{}'::jsonb END);
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.home_postcard_current_context(p_home_id uuid,p_actor_id uuid,p_confirmation boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  h public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
  r public."HomeResidencyClaim"%ROWTYPE; u public."User"%ROWTYPE;
  t timestamptz:=clock_timestamp(); v_role text; v_age public.home_age_band;
  v_authorities boolean; v_dispute boolean;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_confirmation IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_REQUEST_INVALID','status',400); END IF;
  SELECT * INTO h FROM public."Home" WHERE id=p_home_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
  SELECT * INTO u FROM public."User" WHERE id=p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCOUNT_UNAVAILABLE','status',403); END IF;
  IF h.security_state IN ('frozen','frozen_silent','disputed') OR h.home_status IN ('archived','merged') THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_HOME_UNAVAILABLE','status',403); END IF;
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','POSTCARD_RESIDENCY_REQUEST_REQUIRED','status',409); END IF;
  SELECT * INTO r FROM public."HomeResidencyClaim" WHERE home_id=p_home_id AND user_id=p_actor_id;
  v_role:=coalesce(o.role_base::text,CASE o.role
    WHEN 'tenant' THEN 'lease_resident' WHEN 'renter' THEN 'lease_resident'
    WHEN 'roommate' THEN 'member' WHEN 'family' THEN 'member' WHEN 'member' THEN 'member'
    WHEN 'caregiver' THEN 'restricted_member' ELSE o.role END);
  -- A pending ownership claim no longer blocks address proof (founder decision,
  -- 2026-10-06): the claimant can verify they live here while the claim waits.
  -- Verified, disputed and revoked ownership still uses the ownership flow.
  IF h.owner_id=p_actor_id OR v_role IN ('owner','admin','manager','property_manager')
    OR EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user' AND subject_id=p_actor_id
      AND owner_status IS DISTINCT FROM 'pending') THEN
    RETURN jsonb_build_object('ok',false,'code','OWNERSHIP_FLOW_REQUIRED','status',409); END IF;
  -- Home claims PR 4: a probationer the household turned down (a reviewer's no, or a challenge in the window) can't
  -- come back by asking again. Proof of the address is their way back, and it becomes a dispute in the Pantopus
  -- review queue (verify_home_postcard_current) instead of restoring access, one open dispute at a time.
  -- The same goes for someone who had proved the address when a reviewer turned them down, and for a request the
  -- household declined before any proof (home_residency_turned_down).
  v_dispute:=public.home_residency_turned_down(o,r.status::text);
  IF v_role IS NULL OR v_role NOT IN ('member','lease_resident','restricted_member')
    OR (o.is_active IS DISTINCT FROM true AND NOT v_dispute) OR o.end_at IS NOT NULL
    OR o.start_at>t OR o.access_start_at>t OR o.access_end_at<=t
    OR o.verification_status IS NULL OR (o.verification_status NOT IN
      ('verified','unverified','pending','pending_approval','pending_doc','pending_postcard','provisional_bootstrap','provisional')
      AND NOT v_dispute)
    OR (r.status='rejected' AND NOT v_dispute) THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
  -- Only this probation's disputes count (its challenge window started when it began). After Pantopus decides one,
  -- they can send proof again (founder decision 2026-10-26).
  IF v_dispute AND EXISTS(SELECT FROM public."AddressReviewCase" WHERE home_id=p_home_id AND user_id=p_actor_id
      AND trigger='probation_dispute' AND status IN ('open','in_review')
      AND created_at>=coalesce(o.challenge_window_started_at,'-infinity')) THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_DISPUTE_IN_REVIEW','status',409); END IF;
  -- Household consent (an accepted invitation or a household-reviewed claim)
  -- is not address proof (F3b), so it must not block the postcard that adds it.
  -- Neither is an instant claim at an address with no household ('claim'), nor probation (home claims PR 4):
  -- proving the address is one of the ways out of it.
  IF NOT p_confirmation AND NOT v_dispute AND o.verification_source NOT IN ('household','claim','probation')
    AND (o.verification_status IN ('verified','provisional') OR r.status='verified') THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_ALREADY_RECORDED','status',409); END IF;
  IF o.verification_status NOT IN ('verified','provisional') AND
    (o.verified_at IS NOT NULL OR o.verification_expires_at IS NOT NULL OR r.status='verified') THEN
    RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
  -- Preserve a stricter saved band and tighten it for a currently known minor.
  -- Physical-address proof cannot loosen an existing age restriction.
  v_age:=o.age_band;
  IF u.date_of_birth>(t AT TIME ZONE 'UTC')::date-interval '13 years' THEN v_age:='child';
  ELSIF u.date_of_birth>(t AT TIME ZONE 'UTC')::date-interval '18 years' AND v_age IS DISTINCT FROM 'child' THEN v_age:='teen'; END IF;
  SELECT EXISTS(SELECT FROM (
    SELECT user_id AS candidate FROM public."HomeOccupancy" WHERE home_id=p_home_id
    UNION SELECT subject_id FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
    UNION SELECT h.owner_id
  ) candidates WHERE candidate IS NOT NULL AND candidate<>p_actor_id
    AND public.home_residency_review_authority(p_home_id,candidate)) INTO v_authorities;
  RETURN jsonb_build_object('ok',true,'age_band',v_age,'has_authorities',v_authorities,
    'already_verified',o.verification_status='verified','occupancy_id',o.id,'claim_id',r.id,'dispute',v_dispute);
END;
$$;

CREATE OR REPLACE FUNCTION public.promote_home_postcard_review(p_home_id uuid,p_actor_id uuid,p_occupancy_id uuid,p_validity_days integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."HomeOccupancy"%ROWTYPE; h public."Home"%ROWTYPE; p public."HomePostcardCode"%ROWTYPE;
 context jsonb; policy jsonb; age public.home_age_band; t timestamptz;
BEGIN
 IF p_home_id IS NULL OR p_actor_id IS NULL OR p_occupancy_id IS NULL OR p_validity_days IS NULL OR p_validity_days NOT BETWEEN 1 AND 3650 THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_VERIFICATION_INVALID','status',400); END IF;
 IF NOT public.lock_home_postcard_current_scope(p_home_id,p_actor_id) THEN
   RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
 t:=clock_timestamp();
 SELECT * INTO o FROM public."HomeOccupancy" WHERE id=p_occupancy_id AND home_id=p_home_id AND user_id=p_actor_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
 IF o.verification_status<>'provisional' THEN RETURN jsonb_build_object('ok',true,'promoted',false); END IF;
 context:=public.home_postcard_current_context(p_home_id,p_actor_id,true);
 IF context->>'ok' IS DISTINCT FROM 'true' THEN RETURN context; END IF;
 -- The household turned them down: only Pantopus's review brings them back, never the end of the window.
 IF context->>'dispute'='true' THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
 IF o.verified_at IS NOT NULL OR o.verification_expires_at IS NOT NULL
   OR o.challenge_window_started_at IS NULL OR o.challenge_window_ends_at IS NULL
   OR o.challenge_window_ends_at<o.challenge_window_started_at+interval '7 days' THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
 IF o.challenge_window_ends_at>t THEN RETURN jsonb_build_object('ok',true,'promoted',false); END IF;
 SELECT * INTO h FROM public."Home" WHERE id=p_home_id;
 SELECT * INTO p FROM public."HomePostcardCode" WHERE home_id=p_home_id AND user_id=p_actor_id AND status='verified'
   AND verified_at>=o.challenge_window_started_at AND verified_at<=o.challenge_window_ends_at
   ORDER BY verified_at DESC,id DESC LIMIT 1;
 IF NOT FOUND OR p.destination IS DISTINCT FROM jsonb_build_object('address',h.address,'address2',h.address2,
   'city',h.city,'state',h.state,'zipcode',h.zipcode) OR coalesce(h.country,'US')<>'US' THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_ACCESS_REVIEW_REQUIRED','status',409); END IF;
 age:=(context->>'age_band')::public.home_age_band;
 policy:=public.home_postcard_verified_policy(p_home_id,p_actor_id,age);
 IF policy->>'ok' IS DISTINCT FROM 'true' THEN RETURN policy; END IF;
 UPDATE public."HomeOccupancy" SET role=policy->>'role_base',role_base=(policy->>'role_base')::public.home_role_base,
   age_band=age,verification_status='verified',verification_source='address',verified_at=t,verification_expires_at=t+make_interval(days=>p_validity_days),
   can_manage_home=policy->'permissions' ? 'home.edit',can_manage_access=policy->'permissions' ?| ARRAY['access.manage','members.manage'],
   can_manage_finance=policy->'permissions' ? 'finance.manage',can_manage_tasks=policy->'permissions' ?| ARRAY['tasks.edit','tasks.manage'],
   can_view_sensitive=policy->'permissions' ? 'sensitive.view',updated_at=t WHERE id=o.id;
 UPDATE public."HomeResidencyClaim" SET status='verified',review_note='Postcard review window completed',reviewed_at=t,updated_at=t
   WHERE home_id=p_home_id AND user_id=p_actor_id AND status='pending';
 UPDATE public."Home" SET vacancy_at=NULL,updated_at=t WHERE id=p_home_id AND vacancy_at IS NOT NULL;
 INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
   VALUES(p_home_id,p_actor_id,'CHALLENGE_WINDOW_EXPIRED_PROMOTED','HomeOccupancy',o.id,
     jsonb_build_object('postcard_id',p.id,'verification_status','verified','role_base',policy->>'role_base'));
 RETURN jsonb_build_object('ok',true,'promoted',true,'home_id',p_home_id,'user_id',p_actor_id,'occupancy_id',p_occupancy_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.challenge_home_postcard_review(p_home_id uuid,p_actor_id uuid,p_occupancy_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."HomeOccupancy"%ROWTYPE; t timestamptz; v_case uuid;
BEGIN
 IF p_home_id IS NULL OR p_actor_id IS NULL OR p_occupancy_id IS NULL THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_INVALID','status',400); END IF;
 IF NOT public.lock_home_residency_review_scope(p_home_id) THEN
   RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
 t:=clock_timestamp();
 IF NOT public.home_residency_review_authority(p_home_id,p_actor_id) THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_AUTHORITY_REQUIRED','status',403); END IF;
 SELECT * INTO o FROM public."HomeOccupancy" WHERE id=p_occupancy_id AND home_id=p_home_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_NOT_FOUND','status',404); END IF;
 IF o.user_id=p_actor_id THEN RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_SELF_FORBIDDEN','status',403); END IF;
 IF o.verification_status='suspended_challenged' AND NOT o.is_active AND EXISTS(
   SELECT FROM public."HomeAuditLog" WHERE home_id=p_home_id AND actor_user_id=p_actor_id
     AND action='MEMBER_CHALLENGED' AND target_id=o.id AND metadata->>'suspended_at'=to_jsonb(o.updated_at)#>>'{}') THEN
   RETURN jsonb_build_object('ok',true,'challenged',false,'home_id',p_home_id,'occupancy_id',p_occupancy_id,'target_id',o.user_id); END IF;
 IF o.verification_status<>'provisional' OR o.is_active IS DISTINCT FROM true
   OR o.start_at>t OR o.end_at IS NOT NULL OR o.access_start_at>t OR o.access_end_at<=t
   OR o.challenge_window_started_at IS NULL OR o.challenge_window_started_at>t
   OR o.challenge_window_ends_at IS NULL OR o.challenge_window_ends_at<=t THEN
   RETURN jsonb_build_object('ok',false,'code','POSTCARD_REVIEW_CHANGED','status',409); END IF;
 UPDATE public."HomeOccupancy" SET is_active=false,verification_status='suspended_challenged',updated_at=t WHERE id=o.id RETURNING * INTO o;
 INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
   VALUES(p_home_id,p_actor_id,'MEMBER_CHALLENGED','HomeOccupancy',o.id,
     jsonb_build_object('challenged_user_id',o.user_id,'role_base',o.role_base,'suspended_at',o.updated_at));
 -- They already proved the address, so Pantopus reviews it now. Their access stays off until then.
 v_case:=public.open_home_residency_dispute(p_home_id,o.user_id);
 RETURN jsonb_build_object('ok',true,'challenged',true,'home_id',p_home_id,'occupancy_id',p_occupancy_id,'target_id',o.user_id,
   'review_case_id',v_case,'notify_user_ids',(SELECT coalesce(jsonb_agg(candidate ORDER BY candidate),'[]'::jsonb) FROM (
     SELECT user_id AS candidate FROM public."HomeOccupancy" WHERE home_id=p_home_id
     UNION SELECT subject_id FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
     UNION SELECT owner_id FROM public."Home" WHERE id=p_home_id
   ) candidates WHERE candidate IS NOT NULL AND candidate<>p_actor_id AND candidate<>o.user_id
     AND public.home_residency_review_authority(p_home_id,candidate)));
END;
$$;

CREATE OR REPLACE FUNCTION public.review_home_residency(
  p_home_id uuid, p_actor_id uuid, p_action text, p_payload jsonb DEFAULT '{}',
  p_validity_days integer DEFAULT 365)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
SET lock_timeout = '5s' AS $$
DECLARE
  v_home public."Home"%ROWTYPE; v_claim public."HomeResidencyClaim"%ROWTYPE;
  v_target public."HomeOccupancy"%ROWTYPE; v_user public."User"%ROWTYPE;
  v_actor jsonb; v_access jsonb; v_actor_role public.home_role_base;
  v_role public.home_role_base; v_old_role public.home_role_base;
  v_actor_permissions text[]; v_permissions text[];
  v_target_id uuid; v_claim_id uuid; v_has_target boolean;
  v_now timestamptz; v_replay boolean := false; v_existing_verified boolean := false; v_suspended boolean; v_case uuid;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_action IS NULL
    OR p_action NOT IN ('attach','approve','reject')
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR p_validity_days IS NULL OR p_validity_days NOT BETWEEN 1 AND 3650
    OR EXISTS (SELECT FROM jsonb_object_keys(p_payload) k
      WHERE k NOT IN ('target_id','claim_id','role','reason'))
    OR (p_action='attach' AND (NOT p_payload ? 'target_id'
      OR p_payload ?| ARRAY['claim_id','role','reason']))
    OR (p_action<>'attach' AND (NOT p_payload ? 'claim_id' OR p_payload ? 'target_id'))
    OR (p_action='approve' AND p_payload ? 'reason')
    OR (p_action='reject' AND p_payload ? 'role') THEN
    RETURN jsonb_build_object('ok',false,'code','INVALID_ADMISSION_REQUEST','status',400);
  END IF;
  SELECT * INTO v_home FROM public."Home" WHERE id=p_home_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','HOME_NOT_FOUND','status',404); END IF;
  -- Match member-authority lock order. Admission cannot race a removal, a role
  -- change, an explicit deny, a preset change or an ownership transition.
  LOCK TABLE public."HomeRolePermission", public."HomeRolePreset" IN SHARE MODE;
  PERFORM id FROM public."HomeOccupancy" WHERE home_id=p_home_id ORDER BY id FOR UPDATE;
  PERFORM id FROM public."HomeOwner" WHERE home_id=p_home_id ORDER BY id FOR UPDATE;
  PERFORM user_id FROM public."HomePermissionOverride" WHERE home_id=p_home_id ORDER BY user_id,permission FOR UPDATE;
  IF p_action='attach' THEN
    v_target_id := (p_payload->>'target_id')::uuid;
  ELSE
    v_claim_id := (p_payload->>'claim_id')::uuid;
    SELECT * INTO v_claim FROM public."HomeResidencyClaim"
      WHERE id=v_claim_id AND home_id=p_home_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','CLAIM_NOT_FOUND','status',404); END IF;
    v_target_id := v_claim.user_id;
  END IF;
  -- Recalculate after every potentially blocking lock, rather than admitting
  -- an actor whose access expired while this transaction waited.
  v_now := clock_timestamp();
  v_actor := public.home_effective_access(p_home_id,p_actor_id);
  IF v_home.security_state IN ('frozen','frozen_silent') OR v_home.home_status IN ('merged','archived')
    OR NOT (v_actor->'permissions') ? 'members.manage'
    OR EXISTS (SELECT FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_actor_id
      AND (start_at>v_now OR end_at<=v_now OR access_start_at>v_now OR access_end_at<=v_now))
    OR (v_actor->>'is_owner'='true'
      AND EXISTS (SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
        AND subject_id=p_actor_id AND owner_status IN ('revoked','disputed'))
      AND NOT EXISTS (SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
        AND subject_id=p_actor_id AND owner_status='verified')) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERS_MANAGE_REQUIRED','status',403);
  END IF;
  -- Home claims PR 3 (2026-10-26 review): adding someone directly makes them a household-verified member at once, so
  -- it takes the authority to answer a request to join (approve and reject check it in decide_home_residency_review).
  -- A claim can't vouch for anyone: a claimer with members.manage could otherwise add any account, or admit a
  -- pending newcomer the household never reviewed.
  IF p_action='attach' AND NOT public.home_residency_review_authority(p_home_id,p_actor_id) THEN
    RETURN jsonb_build_object('ok',false,'code','RESIDENCY_REVIEW_AUTHORITY_REQUIRED','status',403);
  END IF;
  IF v_target_id IS NULL OR v_target_id=p_actor_id THEN
    RETURN jsonb_build_object('ok',false,'code','SELF_ADMISSION_FORBIDDEN','status',403);
  END IF;
  SELECT * INTO v_user FROM public."User" WHERE id=v_target_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','USER_NOT_FOUND','status',404); END IF;
  IF p_action='reject' THEN
    IF v_claim.status='rejected' AND v_claim.reviewed_by=p_actor_id THEN
      RETURN jsonb_build_object('ok',true,'code','CLAIM_REJECTED','replayed',true,'target_id',v_target_id);
    END IF;
    IF v_claim.status IS DISTINCT FROM 'pending' THEN
      RETURN jsonb_build_object('ok',false,'code','CLAIM_NOT_PENDING','status',409);
    END IF;
    IF length(p_payload->>'reason')>2000 THEN
      RETURN jsonb_build_object('ok',false,'code','INVALID_ADMISSION_REQUEST','status',400);
    END IF;
    UPDATE public."HomeResidencyClaim" SET status='rejected',reviewed_by=p_actor_id,
      reviewed_at=v_now,review_note=nullif(p_payload->>'reason',''),updated_at=v_now WHERE id=v_claim_id;
    -- Home claims PR 4: a reviewer's no ends probation. The probationer is suspended the way a challenge
    -- suspends someone; proof of the address is their way back. A no to someone who proved the address and was
    -- waiting out the review window is the same as a challenge, and Pantopus reviews the proof they already gave.
    UPDATE public."HomeOccupancy" SET is_active=false,verification_status='suspended_challenged',updated_at=v_now
      WHERE home_id=p_home_id AND user_id=v_target_id AND is_active AND verification_status='provisional'
        AND verification_source IN ('probation','address');
    v_suspended:=FOUND;
    v_case:=public.open_home_residency_dispute(p_home_id,v_target_id);
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(p_home_id,p_actor_id,'residency_claim_rejected','HomeResidencyClaim',v_claim_id,
        jsonb_build_object('user_id',v_target_id,'probation_suspended',v_suspended)
          ||CASE WHEN v_case IS NOT NULL THEN jsonb_build_object('review_case_id',v_case) ELSE '{}'::jsonb END);
    RETURN jsonb_build_object('ok',true,'code','CLAIM_REJECTED','replayed',false,'target_id',v_target_id);
  END IF;
  SELECT * INTO v_target FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=v_target_id;
  v_has_target := FOUND;
  v_old_role := v_target.role_base;
  IF v_old_role IS NULL THEN
    v_old_role := CASE v_target.role
      WHEN 'owner' THEN 'owner' WHEN 'admin' THEN 'admin' WHEN 'manager' THEN 'manager'
      WHEN 'property_manager' THEN 'manager' WHEN 'tenant' THEN 'lease_resident'
      WHEN 'renter' THEN 'lease_resident' WHEN 'lease_resident' THEN 'lease_resident'
      WHEN 'member' THEN 'member' WHEN 'family' THEN 'member' WHEN 'roommate' THEN 'member'
      WHEN 'restricted_member' THEN 'restricted_member' WHEN 'caregiver' THEN 'restricted_member'
      WHEN 'guest' THEN 'guest' WHEN 'service_provider' THEN 'service_provider' ELSE NULL END::public.home_role_base;
  END IF;
  IF v_home.owner_id=v_target_id OR v_old_role='owner'
    OR EXISTS (SELECT FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user'
      AND subject_id=v_target_id) THEN
    RETURN jsonb_build_object('ok',false,'code','OWNERSHIP_FLOW_REQUIRED','status',409);
  END IF;
  IF v_has_target AND (v_target.is_active IS DISTINCT FROM true OR v_old_role IS NULL
    OR v_target.end_at<=v_now OR v_target.access_end_at<=v_now
    OR (v_target.start_at IS NOT NULL AND v_target.end_at<=v_target.start_at)
    OR (v_target.access_start_at IS NOT NULL AND v_target.access_end_at<=v_target.access_start_at)
    OR greatest(v_target.start_at,v_target.access_start_at)>=least(v_target.end_at,v_target.access_end_at)
    OR v_target.verification_status IS NULL
    OR v_target.verification_status NOT IN ('verified','unverified','pending','pending_approval',
      'pending_doc','pending_postcard','provisional_bootstrap','provisional')
    OR (v_target.verification_status<>'verified' AND v_target.verified_at IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_RENEWAL_REQUIRED','status',409);
  END IF;
  -- A recorded postal code leaves the claim pending during household review.
  -- Admit only that coherent provisional window, never a stale/partial grant.
  -- Home claims PR 4: probation has no postcard. A reviewer's yes is one way out of it, so a coherent probation
  -- (a challenge window and no verification dates) is admitted like a pending request.
  IF v_has_target AND v_target.verification_status='provisional' AND v_target.verification_source='probation'
    AND (v_target.verification_expires_at IS NOT NULL OR v_target.challenge_window_started_at IS NULL
      OR v_target.challenge_window_ends_at IS NULL) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_RENEWAL_REQUIRED','status',409);
  END IF;
  IF v_has_target AND v_target.verification_status='provisional' AND v_target.verification_source<>'probation' AND (
    v_target.verification_expires_at IS NOT NULL
    OR v_target.challenge_window_started_at IS NULL OR v_target.challenge_window_started_at>v_now
    OR v_target.challenge_window_ends_at IS NULL
    OR v_target.challenge_window_ends_at<v_target.challenge_window_started_at+interval '7 days'
    OR coalesce(v_home.country,'US')<>'US'
    OR NOT EXISTS(SELECT FROM public."HomePostcardCode" p WHERE p.home_id=p_home_id AND p.user_id=v_target_id
      AND p.status='verified' AND p.verified_at>=v_target.challenge_window_started_at AND p.verified_at<=v_target.challenge_window_ends_at
      AND p.destination=jsonb_build_object('address',v_home.address,'address2',v_home.address2,
        'city',v_home.city,'state',v_home.state,'zipcode',v_home.zipcode))) THEN
    RETURN jsonb_build_object('ok',false,'code','MEMBERSHIP_RENEWAL_REQUIRED','status',409);
  END IF;
  v_existing_verified := v_has_target AND v_target.verification_status='verified';
  IF p_action='approve' AND v_claim.status IS DISTINCT FROM 'pending' THEN
    -- Exact retry returns current membership only. It cannot reapply an old
    -- role, renew dates or reactivate someone removed after the first approval.
    IF v_claim.status='verified' AND v_claim.reviewed_by=p_actor_id AND v_existing_verified THEN
      v_replay := true;
    ELSE
      RETURN jsonb_build_object('ok',false,'code','CLAIM_NOT_PENDING','status',409);
    END IF;
  END IF;
  IF v_existing_verified THEN
    -- Existing verified members keep their role, age, dates, denies, metadata
    -- and legacy projections. Use the separate authority endpoint to edit them.
    v_role := v_old_role;
    v_replay := v_replay OR p_action='attach';
  ELSE
    IF p_action='attach' THEN
      v_role := coalesce(v_old_role,'member');
    ELSE
      v_role := CASE coalesce(p_payload->>'role',v_claim.claimed_role,'member')
        WHEN 'tenant' THEN 'lease_resident' WHEN 'renter' THEN 'lease_resident'
        WHEN 'lease_resident' THEN 'lease_resident' WHEN 'member' THEN 'member'
        WHEN 'household' THEN 'member' WHEN 'family' THEN 'member' WHEN 'roommate' THEN 'member'
        WHEN 'caregiver' THEN 'restricted_member' WHEN 'restricted_member' THEN 'restricted_member'
        WHEN 'guest' THEN 'guest' WHEN 'service_provider' THEN 'service_provider' ELSE NULL END::public.home_role_base;
    END IF;
    IF v_role IS NULL OR v_role IN ('owner','admin','manager') THEN
      RETURN jsonb_build_object('ok',false,'code','RESIDENCY_ROLE_FORBIDDEN','status',403);
    END IF;
    v_actor_role := (v_actor->>'effective_role_base')::public.home_role_base;
    IF (v_actor_role<>'owner' AND (public.home_role_rank(v_role)>=public.home_role_rank(v_actor_role)
      OR (v_has_target AND public.home_role_rank(v_old_role)>=public.home_role_rank(v_actor_role))))
      OR (v_target.age_band='child' AND public.home_role_rank(v_role)>20)
      OR (v_target.age_band='teen' AND public.home_role_rank(v_role)>30) THEN
      RETURN jsonb_build_object('ok',false,'code','PROPOSED_ROLE_FORBIDDEN','status',403);
    END IF;
    SELECT ARRAY(SELECT jsonb_array_elements_text(v_actor->'permissions')) INTO v_actor_permissions;
    -- Activation makes all existing grants effective, so compare the complete
    -- future permission set, not only a role-change delta. Denies are retained.
    v_permissions := public.home_member_policy_permissions(p_home_id,v_target_id,v_role,v_target.age_band);
    IF EXISTS (SELECT FROM unnest(v_permissions) permission WHERE NOT permission=ANY(v_actor_permissions)) THEN
      RETURN jsonb_build_object('ok',false,'code','PERMISSION_DELEGATION_FORBIDDEN','status',403);
    END IF;
    IF v_has_target THEN
      UPDATE public."HomeOccupancy" SET role=v_role::text,role_base=v_role,
        verification_status='verified',verification_source=CASE WHEN verification_source='address' OR (verification_status='verified' AND verification_source='legacy') THEN verification_source ELSE 'household' END,verified_at=v_now,
        verification_expires_at=v_now+make_interval(days=>p_validity_days),updated_at=v_now
        WHERE id=v_target.id RETURNING * INTO v_target;
    ELSE
      INSERT INTO public."HomeOccupancy"(home_id,user_id,role,role_base,age_band,is_active,
        start_at,added_by_user_id,verification_status,verification_source,verified_at,verification_expires_at,
        can_manage_home,can_manage_access,can_manage_finance,can_manage_tasks,can_view_sensitive)
      VALUES(p_home_id,v_target_id,v_role::text,v_role,NULL,true,now(),p_actor_id,'verified','household',v_now,
        v_now+make_interval(days=>p_validity_days),false,false,false,false,false)
      RETURNING * INTO v_target;
    END IF;
    -- The permission resolver uses transaction time for reads. Project flags
    -- with the decision clock so a schedule reached during a lock wait does
    -- not leave stale flags; future access still projects no capability.
    v_access := jsonb_build_object('permissions',CASE
      WHEN (v_target.start_at IS NULL OR v_target.start_at<=v_now)
        AND (v_target.access_start_at IS NULL OR v_target.access_start_at<=v_now)
      THEN to_jsonb(v_permissions) ELSE '[]'::jsonb END);
    UPDATE public."HomeOccupancy" SET
      can_manage_home=(v_access->'permissions') ? 'home.edit',
      can_manage_access=(v_access->'permissions') ?| ARRAY['access.manage','members.manage'],
      can_manage_finance=(v_access->'permissions') ? 'finance.manage',
      can_manage_tasks=(v_access->'permissions') ?| ARRAY['tasks.edit','tasks.manage'],
      can_view_sensitive=(v_access->'permissions') ? 'sensitive.view'
      WHERE id=v_target.id RETURNING * INTO v_target;
    UPDATE public."Home" SET vacancy_at=NULL,updated_at=v_now WHERE id=p_home_id AND vacancy_at IS NOT NULL;
  END IF;
  IF p_action='approve' AND NOT v_replay THEN
    UPDATE public."HomeResidencyClaim" SET status='verified',reviewed_by=p_actor_id,
      reviewed_at=v_now,updated_at=v_now WHERE id=v_claim_id;
  END IF;
  IF NOT v_replay THEN
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(p_home_id,p_actor_id,CASE WHEN p_action='approve' THEN 'residency_claim_approved' ELSE 'member_attached' END,
        'HomeOccupancy',v_target.id,jsonb_build_object('user_id',v_target_id,'claim_id',v_claim_id,
          'role_base',v_role,'existing_verified',v_existing_verified));
  END IF;
  RETURN jsonb_build_object('ok',true,'code','MEMBERSHIP_CONFIRMED','replayed',v_replay,
    'occupancy',to_jsonb(v_target),'target_id',v_target_id,
    'user',jsonb_build_object('id',v_target_id,'username',v_user.username,'name',v_user.name),
    'home_label',coalesce(v_home.name,v_home.address,'your home'));
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_home_probation_dispute(p_case_id uuid,p_reviewer_id uuid,p_outcome text,p_note text,
  p_validity_days integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."AddressReviewCase"%ROWTYPE; h public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
  r public."HomeResidencyClaim"%ROWTYPE; p public."HomePostcardCode"%ROWTYPE; u public."User"%ROWTYPE; t timestamptz; v_disputed boolean;
  v_postcard uuid; v_age public.home_age_band; policy jsonb; v_reviewers uuid[];
BEGIN
  IF p_case_id IS NULL OR p_reviewer_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('approved','rejected','dismissed')
    OR p_validity_days IS NULL OR p_validity_days NOT BETWEEN 1 AND 3650 THEN
    RETURN '{"ok":false,"code":"PROBATION_DISPUTE_INVALID","status":400}'::jsonb; END IF;
  SELECT * INTO c FROM public."AddressReviewCase" WHERE id=p_case_id;
  IF NOT FOUND OR c.trigger IS DISTINCT FROM 'probation_dispute' OR c.home_id IS NULL OR c.user_id IS NULL THEN
    RETURN '{"ok":true,"handled":false}'::jsonb; END IF;
  -- The membership lock order every residency decision takes, then the case.
  IF NOT public.lock_home_residency_review_scope(c.home_id) THEN
    RETURN '{"ok":false,"code":"PROBATION_DISPUTE_CHANGED","status":409}'::jsonb; END IF;
  SELECT * INTO c FROM public."AddressReviewCase" WHERE id=p_case_id FOR UPDATE;
  IF c.status NOT IN ('open','in_review') THEN
    RETURN '{"ok":false,"code":"REVIEW_CASE_RESOLVED","status":409}'::jsonb; END IF;
  t:=clock_timestamp();
  SELECT * INTO h FROM public."Home" WHERE id=c.home_id;
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=c.home_id AND user_id=c.user_id;
  SELECT * INTO u FROM public."User" WHERE id=c.user_id;
  SELECT * INTO r FROM public."HomeResidencyClaim" WHERE home_id=c.home_id AND user_id=c.user_id;
  v_disputed:=public.home_residency_turned_down(o,r.status::text) AND o.end_at IS NULL;
  IF p_outcome='approved' THEN
    SELECT (e->>'postcard_id')::uuid INTO v_postcard FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.reasons)='array'
      THEN c.reasons ELSE '[]'::jsonb END) e WHERE e->>'code'='PROBATION_DISPUTED' AND e->>'postcard_id' ~ '^[0-9a-f-]{36}$' LIMIT 1;
    SELECT * INTO p FROM public."HomePostcardCode" WHERE id=v_postcard AND home_id=c.home_id AND user_id=c.user_id;
    IF NOT v_disputed OR u.id IS NULL OR o.start_at>t OR o.access_start_at>t OR o.access_end_at<=t
      OR coalesce(o.role_base::text,'') NOT IN ('member','lease_resident','restricted_member')
      OR h.security_state IN ('frozen','frozen_silent','disputed') OR h.home_status IN ('archived','merged')
      OR h.owner_id=c.user_id OR EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=c.home_id AND subject_type='user'
        AND subject_id=c.user_id AND owner_status IS DISTINCT FROM 'pending')
      OR p.id IS NULL OR p.status IS DISTINCT FROM 'verified' OR coalesce(h.country,'US')<>'US'
      OR p.destination IS DISTINCT FROM jsonb_build_object('address',h.address,'address2',h.address2,'city',h.city,
        'state',h.state,'zipcode',h.zipcode) THEN
      RETURN '{"ok":false,"code":"PROBATION_DISPUTE_CHANGED","status":409}'::jsonb; END IF;
    -- The age band a postcard proof would set (home_postcard_current_context): a stricter saved band stays.
    v_age:=o.age_band;
    IF u.date_of_birth>(t AT TIME ZONE 'UTC')::date-interval '13 years' THEN v_age:='child';
    ELSIF u.date_of_birth>(t AT TIME ZONE 'UTC')::date-interval '18 years' AND v_age IS DISTINCT FROM 'child' THEN v_age:='teen'; END IF;
    policy:=public.home_postcard_verified_policy(c.home_id,c.user_id,v_age);
    IF policy->>'ok' IS DISTINCT FROM 'true' THEN
      RETURN '{"ok":false,"code":"PROBATION_DISPUTE_CHANGED","status":409}'::jsonb; END IF;
  END IF;
  UPDATE public."AddressReviewCase" SET status=p_outcome,resolved_by=p_reviewer_id,resolved_at=t,resolution_note=p_note,
    updated_at=t WHERE id=c.id;
  IF p_outcome='approved' THEN
    UPDATE public."HomeOccupancy" SET is_active=true,role=policy->>'role_base',role_base=(policy->>'role_base')::public.home_role_base,
      age_band=v_age,verification_status='verified',verification_source='address',verified_at=t,
      verification_expires_at=t+make_interval(days=>p_validity_days),
      can_manage_home=policy->'permissions' ? 'home.edit',can_manage_access=policy->'permissions' ?| ARRAY['access.manage','members.manage'],
      can_manage_finance=policy->'permissions' ? 'finance.manage',can_manage_tasks=policy->'permissions' ?| ARRAY['tasks.edit','tasks.manage'],
      can_view_sensitive=policy->'permissions' ? 'sensitive.view',updated_at=t WHERE id=o.id;
    UPDATE public."HomeResidencyClaim" SET status='verified',reviewed_by=NULL,reviewed_at=t,
      review_note='Verified by mail; Pantopus review restored this membership',updated_at=t
      WHERE home_id=c.home_id AND user_id=c.user_id;
    UPDATE public."Home" SET vacancy_at=NULL,updated_at=t WHERE id=c.home_id AND vacancy_at IS NOT NULL;
    SELECT coalesce(array_agg(candidate ORDER BY candidate),'{}'::uuid[]) INTO v_reviewers FROM (
      SELECT user_id AS candidate FROM public."HomeOccupancy" WHERE home_id=c.home_id
      UNION SELECT subject_id FROM public."HomeOwner" WHERE home_id=c.home_id AND subject_type='user'
      UNION SELECT h.owner_id
    ) x WHERE candidate IS NOT NULL AND candidate<>c.user_id AND public.home_residency_review_authority(c.home_id,candidate);
  END IF;
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(c.home_id,NULL,CASE p_outcome WHEN 'approved' THEN 'RESIDENCY_PROBATION_DISPUTE_UPHELD'
      WHEN 'rejected' THEN 'RESIDENCY_PROBATION_DISPUTE_DECLINED' ELSE 'RESIDENCY_PROBATION_DISPUTE_DISMISSED' END,
      'AddressReviewCase',c.id,jsonb_build_object('user_id',c.user_id,'reviewed',true,
        'role_base',CASE WHEN p_outcome='approved' THEN policy->>'role_base' END));
  RETURN jsonb_build_object('ok',true,'handled',true,'home_id',c.home_id,'user_id',c.user_id,
    'was_member',coalesce(o.verification_status='suspended_challenged',false),
    'outcome',CASE WHEN p_outcome='approved' THEN 'restored' WHEN p_outcome='rejected' AND v_disputed THEN 'declined'
      WHEN p_outcome='rejected' THEN 'moot' ELSE 'dismissed' END,
    'home_label',coalesce(h.name,h.address,'your home'),'reviewer_ids',to_jsonb(coalesce(v_reviewers,'{}'::uuid[])));
END $$;

-- Claims to own a home that got its owner after they were filed are Pantopus's to decide, like those filed since.
UPDATE public."HomeOwnershipClaim" x SET routing_classification='challenge_claim' WHERE x.claim_type='owner'
  AND x.method NOT IN ('invite','vouch') AND x.routing_classification IS DISTINCT FROM 'challenge_claim'
  AND x.routing_classification IS DISTINCT FROM 'merge_candidate' AND public.home_claim_is_active(x)
  AND EXISTS(SELECT FROM public."HomeOwner" o WHERE o.home_id=x.home_id AND o.owner_status='verified'
    AND NOT (o.subject_type='user' AND o.subject_id=x.claimant_user_id));

-- One open report about a person at a home, whoever makes it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_address_review_case_one_open_moved_out ON public."AddressReviewCase" (home_id,user_id)
  WHERE trigger='moved_out_report' AND status IN ('open','in_review');

-- Whether p_actor_id may tell Pantopus that p_target_id moved out of this home; null when they may, or the reason not.
CREATE OR REPLACE FUNCTION public.home_moved_out_report_refusal(p_home_id uuid,p_actor_id uuid,p_target_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE h public."Home"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE;
BEGIN
  SELECT * INTO h FROM public."Home" WHERE id=p_home_id;
  IF NOT FOUND THEN RETURN 'HOME_NOT_FOUND'; END IF;
  IF h.security_state IN ('frozen','frozen_silent','disputed') OR h.home_status IN ('archived','merged') THEN RETURN 'MOVED_OUT_UNAVAILABLE'; END IF;
  IF p_actor_id=p_target_id THEN RETURN 'MOVED_OUT_SELF'; END IF;
  IF NOT public.home_proof_holder(p_home_id,p_actor_id) THEN RETURN 'MOVED_OUT_PROOF_REQUIRED'; END IF;
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_target_id;
  IF NOT FOUND OR o.is_active IS DISTINCT FROM true OR o.verification_status IS DISTINCT FROM 'verified'
    OR o.end_at<=now() THEN RETURN 'MOVED_OUT_TARGET_UNAVAILABLE'; END IF;
  -- Ownership ends through its own flow, never through this.
  IF h.owner_id=p_target_id OR coalesce(o.role_base,public.home_invite_role(o.role))='owner' OR EXISTS(SELECT FROM public."HomeOwner"
    WHERE home_id=p_home_id AND subject_type='user' AND subject_id=p_target_id AND owner_status='verified') THEN
    RETURN 'MOVED_OUT_TARGET_OWNER'; END IF;
  IF EXISTS(SELECT FROM public."AddressReviewCase" WHERE home_id=p_home_id AND user_id=p_target_id AND trigger='moved_out_report'
    AND status IN ('open','in_review')) THEN RETURN 'MOVED_OUT_IN_REVIEW'; END IF;
  -- Pantopus said they stay: asking again right away doesn't change that.
  IF EXISTS(SELECT FROM public."AddressReviewCase" WHERE home_id=p_home_id AND user_id=p_target_id AND trigger='moved_out_report'
    AND status='rejected' AND resolved_at>now()-interval '30 days') THEN RETURN 'MOVED_OUT_RECENTLY_REVIEWED'; END IF;
  RETURN NULL;
END $$;

-- "This person moved out", from someone who proved the address. It opens a case and changes nobody's access.
CREATE OR REPLACE FUNCTION public.report_home_moved_out(p_home_id uuid,p_actor_id uuid,p_target_id uuid,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_code text; o public."HomeOccupancy"%ROWTYPE; a public."HomeOccupancy"%ROWTYPE; v_case uuid;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_target_id IS NULL OR length(p_note)>500 THEN
    RETURN '{"ok":false,"code":"MOVED_OUT_INVALID"}'::jsonb; END IF;
  IF NOT public.lock_home_residency_review_scope(p_home_id) THEN RETURN '{"ok":false,"code":"HOME_NOT_FOUND"}'::jsonb; END IF;
  -- The same person repeating their own open report gets it back.
  SELECT id INTO v_case FROM public."AddressReviewCase" WHERE home_id=p_home_id AND user_id=p_target_id AND trigger='moved_out_report'
    AND status IN ('open','in_review') AND reasons->0->>'reporter_id'=p_actor_id::text;
  IF FOUND THEN RETURN jsonb_build_object('ok',true,'case_id',v_case,'replayed',true); END IF;
  v_code:=public.home_moved_out_report_refusal(p_home_id,p_actor_id,p_target_id);
  IF v_code IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code',v_code); END IF;
  SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_target_id;
  SELECT * INTO a FROM public."HomeOccupancy" WHERE home_id=p_home_id AND user_id=p_actor_id;
  INSERT INTO public."AddressReviewCase"(home_id,user_id,verdict_status,reasons,trigger,status)
    VALUES(p_home_id,p_target_id,'MOVED_OUT_REPORTED',jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('code','MOVED_OUT_REPORTED',
      'reporter_id',p_actor_id,'note',nullif(btrim(p_note),''),'occupancy_id',o.id,
      'reported_verified_by',o.verification_source,'reported_verified_at',o.verified_at,'reported_role',o.role_base,
      'reporter_verified_by',a.verification_source,'reporter_verified_at',a.verified_at))),'moved_out_report','open') RETURNING id INTO v_case;
  RETURN jsonb_build_object('ok',true,'case_id',v_case,'replayed',false,'target_id',p_target_id);
END $$;

-- The person a report is about says they still live there. Pantopus reads it with the case.
CREATE OR REPLACE FUNCTION public.answer_home_moved_out_report(p_home_id uuid,p_actor_id uuid,p_case_id uuid,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."AddressReviewCase"%ROWTYPE;
BEGIN
  IF p_home_id IS NULL OR p_actor_id IS NULL OR p_case_id IS NULL OR length(p_note)>500 THEN
    RETURN '{"ok":false,"code":"MOVED_OUT_INVALID"}'::jsonb; END IF;
  SELECT * INTO c FROM public."AddressReviewCase" WHERE id=p_case_id AND home_id=p_home_id AND user_id=p_actor_id
    AND trigger='moved_out_report' FOR UPDATE;
  IF NOT FOUND OR c.status NOT IN ('open','in_review') THEN RETURN '{"ok":false,"code":"MOVED_OUT_REPORT_CLOSED"}'::jsonb; END IF;
  UPDATE public."AddressReviewCase" SET updated_at=clock_timestamp(),reasons=(SELECT jsonb_agg(e) FROM jsonb_array_elements(c.reasons) e
      WHERE e->>'code' IS DISTINCT FROM 'STILL_LIVES_HERE')||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('code','STILL_LIVES_HERE',
        'note',nullif(btrim(p_note),''),'at',clock_timestamp()))) WHERE id=c.id;
  RETURN jsonb_build_object('ok',true,'case_id',c.id,'replayed',EXISTS(SELECT FROM jsonb_array_elements(c.reasons) e
    WHERE e->>'code'='STILL_LIVES_HERE'));
END $$;

-- What one person sees on the members page: a report about them, the people they reported, and who they could report now.
CREATE OR REPLACE FUNCTION public.list_home_moved_out_reports(p_home_id uuid,p_viewer_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_access jsonb; v_about jsonb; v_mine jsonb; v_can jsonb:='[]'::jsonb;
BEGIN
  v_access:=public.home_effective_access(p_home_id,p_viewer_id);
  IF v_access->>'has_access' IS DISTINCT FROM 'true' THEN RETURN '{"ok":true,"about_you":null,"reported":[],"can_report":[]}'::jsonb; END IF;
  SELECT jsonb_build_object('id',id,'reported_at',created_at,'answered',EXISTS(SELECT FROM jsonb_array_elements(reasons) e
      WHERE e->>'code'='STILL_LIVES_HERE')) INTO v_about FROM public."AddressReviewCase"
    WHERE home_id=p_home_id AND user_id=p_viewer_id AND trigger='moved_out_report' AND status IN ('open','in_review');
  SELECT coalesce(jsonb_agg(user_id ORDER BY user_id),'[]'::jsonb) INTO v_mine FROM public."AddressReviewCase"
    WHERE home_id=p_home_id AND trigger='moved_out_report' AND status IN ('open','in_review') AND reasons->0->>'reporter_id'=p_viewer_id::text;
  -- Someone who can already remove members does that instead, as anyone who proved the address does with a claim.
  IF NOT (v_access->'permissions') ? 'members.manage' AND public.home_proof_holder(p_home_id,p_viewer_id) THEN
    SELECT coalesce(jsonb_agg(o.user_id ORDER BY o.user_id),'[]'::jsonb) INTO v_can FROM public."HomeOccupancy" o
      WHERE o.home_id=p_home_id AND o.is_active AND o.verification_status='verified' AND o.verification_source<>'claim'
        AND public.home_moved_out_report_refusal(p_home_id,p_viewer_id,o.user_id) IS NULL;
  END IF;
  RETURN jsonb_build_object('ok',true,'about_you',v_about,'reported',v_mine,'can_report',v_can);
END $$;

-- Pantopus decides: approved ends the membership, rejected keeps it, dismissed closes the case without a decision.
CREATE OR REPLACE FUNCTION public.resolve_home_moved_out_report(p_case_id uuid,p_reviewer_id uuid,p_outcome text,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE c public."AddressReviewCase"%ROWTYPE; o public."HomeOccupancy"%ROWTYPE; t timestamptz; v_reporter uuid; v_ended uuid;
BEGIN
  IF p_case_id IS NULL OR p_reviewer_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('approved','rejected','dismissed') THEN
    RETURN '{"ok":false,"code":"MOVED_OUT_INVALID"}'::jsonb; END IF;
  SELECT * INTO c FROM public."AddressReviewCase" WHERE id=p_case_id;
  IF NOT FOUND OR c.trigger IS DISTINCT FROM 'moved_out_report' OR c.home_id IS NULL OR c.user_id IS NULL THEN
    RETURN '{"ok":true,"handled":false}'::jsonb; END IF;
  IF NOT public.lock_home_residency_review_scope(c.home_id) THEN RETURN '{"ok":false,"code":"MOVED_OUT_CHANGED"}'::jsonb; END IF;
  SELECT * INTO c FROM public."AddressReviewCase" WHERE id=p_case_id FOR UPDATE;
  IF c.status NOT IN ('open','in_review') THEN RETURN '{"ok":false,"code":"REVIEW_CASE_RESOLVED"}'::jsonb; END IF;
  v_reporter:=(c.reasons->0->>'reporter_id')::uuid;
  -- Nobody decides a case they are part of.
  IF p_reviewer_id IN (v_reporter,c.user_id) OR NOT EXISTS(SELECT FROM public."User" WHERE id=p_reviewer_id AND role='admin') THEN
    RETURN '{"ok":false,"code":"MOVED_OUT_REVIEW_DENIED"}'::jsonb; END IF;
  t:=clock_timestamp();
  IF p_outcome='approved' THEN
    SELECT * INTO o FROM public."HomeOccupancy" WHERE home_id=c.home_id AND user_id=c.user_id;
    IF o.id IS NULL OR o.id::text IS DISTINCT FROM c.reasons->0->>'occupancy_id' OR o.verification_status IS DISTINCT FROM 'verified'
      OR coalesce(o.role_base,public.home_invite_role(o.role))='owner'
      OR EXISTS(SELECT FROM public."Home" WHERE id=c.home_id AND owner_id=c.user_id)
      OR EXISTS(SELECT FROM public."HomeOwner" WHERE home_id=c.home_id AND subject_type='user' AND subject_id=c.user_id AND owner_status='verified') THEN
      RETURN '{"ok":false,"code":"MOVED_OUT_CHANGED"}'::jsonb; END IF;
    v_ended:=public.end_home_membership(c.home_id,c.user_id,t);
    IF v_ended IS NULL THEN RETURN '{"ok":false,"code":"MOVED_OUT_CHANGED"}'::jsonb; END IF;
  END IF;
  UPDATE public."AddressReviewCase" SET status=p_outcome,resolved_by=p_reviewer_id,resolved_at=t,resolution_note=p_note,updated_at=t WHERE id=c.id;
  -- The household's history says what Pantopus decided, not who told it.
  INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
    VALUES(c.home_id,NULL,CASE p_outcome WHEN 'approved' THEN 'MEMBER_MOVED_OUT_CONFIRMED' WHEN 'rejected' THEN 'MEMBER_MOVED_OUT_DECLINED'
      ELSE 'MEMBER_MOVED_OUT_DISMISSED' END,'AddressReviewCase',c.id,jsonb_build_object('user_id',c.user_id,'reviewed',true));
  RETURN jsonb_build_object('ok',true,'handled',true,'home_id',c.home_id,'user_id',c.user_id,'reporter_id',v_reporter,'outcome',p_outcome,
    'occupancy_id',v_ended,'completed_at',CASE WHEN v_ended IS NOT NULL THEN t END);
END $$;

REVOKE ALL ON FUNCTION public.home_claim_against_household(public."HomeOwnershipClaim"),
  public.home_claim_pantopus_reviewer(uuid,uuid,boolean),public.end_home_membership(uuid,uuid,timestamptz),
  public.end_home_ownership_for_sale(uuid,uuid,uuid,uuid,timestamptz),public.home_residency_turned_down(public."HomeOccupancy",text),
  public.open_home_residency_dispute(uuid,uuid),public.home_moved_out_report_refusal(uuid,uuid,uuid),
  public.report_home_moved_out(uuid,uuid,uuid,text),public.answer_home_moved_out_report(uuid,uuid,uuid,text),
  public.list_home_moved_out_reports(uuid,uuid),public.resolve_home_moved_out_report(uuid,uuid,text,text),
  public.authorize_home_claim_evidence(uuid,uuid,uuid,text,boolean),public.get_home_claim_review(uuid,uuid,uuid,boolean),
  public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean),
  public.home_postcard_current_context(uuid,uuid,boolean),public.promote_home_postcard_review(uuid,uuid,uuid,integer),
  public.challenge_home_postcard_review(uuid,uuid,uuid),public.review_home_residency(uuid,uuid,text,jsonb,integer),
  public.resolve_home_probation_dispute(uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.home_claim_against_household(public."HomeOwnershipClaim"),
  public.home_claim_pantopus_reviewer(uuid,uuid,boolean),public.end_home_membership(uuid,uuid,timestamptz),
  public.end_home_ownership_for_sale(uuid,uuid,uuid,uuid,timestamptz),public.home_residency_turned_down(public."HomeOccupancy",text),
  public.open_home_residency_dispute(uuid,uuid),public.home_moved_out_report_refusal(uuid,uuid,uuid),
  public.report_home_moved_out(uuid,uuid,uuid,text),public.answer_home_moved_out_report(uuid,uuid,uuid,text),
  public.list_home_moved_out_reports(uuid,uuid),public.resolve_home_moved_out_report(uuid,uuid,text,text),
  public.authorize_home_claim_evidence(uuid,uuid,uuid,text,boolean),public.get_home_claim_review(uuid,uuid,uuid,boolean),
  public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean),
  public.home_postcard_current_context(uuid,uuid,boolean),public.promote_home_postcard_review(uuid,uuid,uuid,integer),
  public.challenge_home_postcard_review(uuid,uuid,uuid),public.review_home_residency(uuid,uuid,text,jsonb,integer),
  public.resolve_home_probation_dispute(uuid,uuid,text,text,integer) TO service_role;
