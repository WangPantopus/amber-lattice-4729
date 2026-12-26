BEGIN;

-- Backwards compatible: yes. Who a person may add to a group chat: their connections, and the people of their household.
--
-- The household here is now the same as everywhere else (visibilityPolicy.isHomeMember): an active place in the home
-- whose status is verified, provisional or provisional_bootstrap, not on probation and not ended, on both sides.
-- Same signature, same answer, same grants. Groups that exist keep their people: this is asked only when somebody is
-- added.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.group_chat_people(p_user uuid, p_only uuid[] DEFAULT NULL) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH known AS (
    SELECT CASE WHEN r.requester_id = p_user THEN r.addressee_id ELSE r.requester_id END AS id
      FROM public."Relationship" r
     WHERE r.status = 'accepted' AND (r.requester_id = p_user OR r.addressee_id = p_user)
    UNION
    SELECT theirs.user_id FROM public."HomeOccupancy" mine
      JOIN public."HomeOccupancy" theirs ON theirs.home_id = mine.home_id AND theirs.is_active AND theirs.end_at IS NULL
       AND theirs.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND theirs.verification_source <> 'probation'
     WHERE mine.user_id = p_user AND mine.is_active AND mine.end_at IS NULL
       AND mine.verification_status IN ('verified', 'provisional', 'provisional_bootstrap')
       AND mine.verification_source <> 'probation'
  )
  SELECT coalesce(array_agg(u.id), '{}') FROM known JOIN public."User" u ON u.id = known.id
   WHERE u.id <> p_user AND u.account_type = 'individual' AND (p_only IS NULL OR u.id = ANY(p_only))
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = p_user AND b.blocked_user_id = u.id)
          OR (b.blocker_user_id = u.id AND b.blocked_user_id = p_user));
$$;

REVOKE ALL ON FUNCTION public.group_chat_people(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.group_chat_people(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
