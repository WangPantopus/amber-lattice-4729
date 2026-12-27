-- Approving somebody as a home's owner closes their own residency claim on it (founder, December 26, 2026).
--
-- A person may have both open at once. Once they are the owner, the residency claim could only be refused (home_claim_review_target
-- gives no owner a lesser role), stayed in the reviewers' list, and could still remind them to add a document. It now closes in the same
-- transaction, with the reason superseded_by_stronger_claim and a line in the home's history. This is the current function
-- (20261225010000) with that one step added; its arguments, answer and rights stay. Claims already left open are not touched.
--
-- Backwards compatible: yes. The deployed app calls the same function with the same arguments and gets the same answer. It already leaves a revoked claim
-- out of every list of open ones, so it can run before or after this.
SET LOCAL lock_timeout='5s';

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
  -- They are the owner from now on, so a residency claim of theirs still open here has nothing left to decide: no review may give an
  -- owner a lesser role, so it could only be refused, and it would go on asking them for a document. It closes with this approval, as a
  -- withdrawn one does, and keeps its documents. A claim against the household is never closed here.
  IF p_action='approve' AND v_role='owner' THEN
    WITH open_ones AS (
      SELECT x.id,x.state FROM public."HomeOwnershipClaim" x WHERE x.home_id=h AND x.id<>p_claim_id
        AND x.claimant_user_id=c.claimant_user_id AND x.claim_type='resident' AND x.state<>'disputed'
        AND public.home_claim_is_active(x) AND public.home_claim_against_household(x) IS NOT TRUE
    ), closed AS (
      UPDATE public."HomeOwnershipClaim" x SET state='revoked',claim_phase_v2='withdrawn',
        terminal_reason='superseded_by_stronger_claim',updated_at=v_now
        FROM open_ones WHERE x.id=open_ones.id RETURNING x.id,open_ones.state AS previous_state
    ), invites AS (
      UPDATE public."HomeInvite" i SET status='revoked' FROM closed WHERE i.home_id=h AND i.status='pending'
        AND i.proposed_preset_key='claim_merge:'||closed.id AND i.invitee_user_id=c.claimant_user_id
    )
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      SELECT h,NULL,'RESIDENCY_CLAIM_CLOSED_FOR_OWNER','HomeOwnershipClaim',closed.id,
        jsonb_build_object('owner_claim_id',p_claim_id,'previous_state',closed.previous_state,'retained_evidence',true) FROM closed;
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

REVOKE ALL ON FUNCTION public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_home_claim_review(uuid,uuid,uuid,text,text,text,boolean,integer,public.home_role_base,boolean,boolean,boolean)
  TO service_role;
