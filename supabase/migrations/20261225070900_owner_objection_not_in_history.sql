-- Backwards compatible: yes. Same function name, arguments and answer; the deployed backend works before and after it.
-- An objection to an owner check leaves no line in the home's history. The person who claimed the home can read that history, and
-- "Owner check stopped" told them that somebody at the home had objected. The objection stays where a reviewer reads it: the review
-- case (who, why and when) and the claim's own time. Nothing else in the function changes. home_verify_v2 is off everywhere, so there
-- are no such lines to take out.
CREATE OR REPLACE FUNCTION public.object_home_owner_check(p_home_id uuid,p_claim_id uuid,p_actor_id uuid,p_reason text,p_note text DEFAULT NULL)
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
  RETURN jsonb_build_object('ok',true,'claimId',c.id,'stopped',true,'caseId',v_case,'claimantId',c.claimant_user_id);
END $$;
REVOKE ALL ON FUNCTION public.object_home_owner_check(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.object_home_owner_check(uuid,uuid,uuid,text,text) TO service_role;
