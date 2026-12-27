-- Backwards compatible: yes. One function replaced, nothing else changed in it: when a membership ends, because the
-- person left or was removed, an open report that they moved out closes with it instead of waiting for a decision that
-- can no longer be made. The rest is apply_home_member_removal from 20261027213000. No new tables, and no data changes.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.apply_home_member_removal(p_home_id uuid,p_actor_id uuid,p_target_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE r jsonb; o public."HomeOccupancy"%ROWTYPE; t timestamptz; terminal boolean;
  changed boolean:=false; n integer; notify_ids uuid[]:='{}'::uuid[];
BEGIN
  r:=public.home_member_removal_context(p_home_id,p_actor_id,p_target_id);
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
  SELECT * INTO STRICT o FROM public."HomeOccupancy" WHERE id=(r->>'occupancy_id')::uuid;
  terminal:=(r->>'terminal')::boolean;t:=clock_timestamp();
  -- This marker concerns the completed membership removal, not the absence of
  -- later separately issued access. A retry must never sweep those later rows.
  IF NOT terminal THEN
    UPDATE public."HomeOccupancy" SET is_active=false,end_at=CASE WHEN end_at IS NULL OR NOT isfinite(end_at) THEN t ELSE least(end_at,t) END,
      verification_status=CASE WHEN p_actor_id=p_target_id THEN 'moved_out' ELSE 'inactive' END,
      can_manage_home=false,can_manage_access=false,can_manage_finance=false,
      can_manage_tasks=false,can_view_sensitive=false,updated_at=t WHERE id=o.id;
    changed:=true;
    -- A pending invitation from the previous membership must not admit the removed
    -- person again. All invitation writes use the same Home lock held by the
    -- removal context. A later invitation survives retries of this removal.
    UPDATE public."HomeInvite" i SET status='revoked'
      WHERE i.home_id=p_home_id AND i.status='pending' AND (
        i.invitee_user_id=p_target_id OR (i.invitee_user_id IS NULL AND EXISTS (
          SELECT FROM auth.users u WHERE u.id=p_target_id AND u.email_confirmed_at IS NOT NULL
            AND lower(btrim(u.email))=lower(btrim(i.invitee_email)))));
    DELETE FROM public."HomePermissionOverride" WHERE home_id=p_home_id AND user_id=p_target_id;
    UPDATE public."HomeScopedGrant" SET end_at=t,updated_at=t
      WHERE home_id=p_home_id AND grantee_user_id=p_target_id AND (end_at IS NULL OR end_at>t);
    UPDATE public."ResidencyLetter" SET status='revoked',revoked_at=t,revoke_reason='residency_ended'
      WHERE home_id=p_home_id AND user_id=p_target_id AND status='issued';
    -- A report that they moved out (20261224014500) has nothing left to decide.
    UPDATE public."AddressReviewCase" SET status='dismissed',resolved_at=t,updated_at=t,
      resolution_note=CASE WHEN p_actor_id=p_target_id THEN 'They left the home themselves.' ELSE 'Their membership ended before a decision.' END
      WHERE home_id=p_home_id AND user_id=p_target_id AND trigger='moved_out_report' AND status IN ('open','in_review');
  END IF;
  IF p_actor_id=p_target_id AND (r->>'ownership_cleanup')::boolean THEN
    IF (r->>'stale_pointer')::boolean THEN
      UPDATE public."Home" SET owner_id=NULL,updated_at=t WHERE id=p_home_id AND owner_id=p_target_id;
      GET DIAGNOSTICS n=ROW_COUNT;changed:=changed OR n>0;
    END IF;
    UPDATE public."HomeOwner" SET owner_status='revoked',updated_at=t
      WHERE home_id=p_home_id AND subject_type='user' AND subject_id=p_target_id
        AND NOT is_primary_owner AND owner_status IS DISTINCT FROM 'revoked';
    GET DIAGNOSTICS n=ROW_COUNT;changed:=changed OR n>0;
    IF NOT EXISTS(SELECT FROM (
      SELECT user_id FROM public."HomeOccupancy" WHERE home_id=p_home_id
      UNION SELECT subject_id FROM public."HomeOwner" WHERE home_id=p_home_id AND subject_type='user' AND owner_status='verified'
      UNION SELECT owner_id FROM public."Home" WHERE id=p_home_id AND owner_id IS NOT NULL
    ) remaining WHERE public.home_has_role_at_least(p_home_id,'manager',remaining.user_id)
      AND NOT EXISTS(SELECT FROM public."HomeOccupancy" x WHERE x.home_id=p_home_id AND x.user_id=remaining.user_id
        AND (x.start_at>t OR x.end_at<=t OR x.access_start_at>t OR x.access_end_at<=t))) THEN
      UPDATE public."Home" SET vacancy_at=t,updated_at=t WHERE id=p_home_id AND vacancy_at IS NULL;
      GET DIAGNOSTICS n=ROW_COUNT;changed:=changed OR n>0;
    END IF;
  END IF;
  IF changed THEN
    INSERT INTO public."HomeAuditLog"(home_id,actor_user_id,action,target_type,target_id,metadata)
      VALUES(p_home_id,p_actor_id,'member_remove','HomeOccupancy',o.id,
        jsonb_build_object('user_id',p_target_id,'role_base',NULL,'preset_key',NULL,'permission',NULL,'allowed',NULL));
    IF NOT terminal AND p_actor_id=p_target_id AND o.is_active THEN
      SELECT coalesce(array_agg(user_id),'{}'::uuid[]) INTO notify_ids FROM public."HomeOccupancy"
        WHERE home_id=p_home_id AND user_id<>p_target_id AND public.home_is_active_member(p_home_id,user_id)
          AND (start_at IS NULL OR start_at<=t) AND (end_at IS NULL OR end_at>t)
          AND (access_start_at IS NULL OR access_start_at<=t) AND (access_end_at IS NULL OR access_end_at>t);
    END IF;
  END IF;
  RETURN jsonb_build_object('ok',true,'code','MEMBER_UPDATED','role_base',NULL,'preset_key',NULL,'permission',NULL,'allowed',NULL,
    'changed',changed,'completed_at',CASE WHEN changed THEN t ELSE NULL END,'occupancy_id',o.id,
    'notify_user_ids',notify_ids,'reconciled_stale_occupancy',p_actor_id=p_target_id AND NOT o.is_active);
END $$;

REVOKE ALL ON FUNCTION public.apply_home_member_removal(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_home_member_removal(uuid,uuid,uuid) TO service_role;

COMMIT;
