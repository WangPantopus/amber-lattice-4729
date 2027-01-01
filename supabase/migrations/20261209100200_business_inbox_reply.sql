-- Backwards compatible: yes. Adds one server-only function and replaces the bodies of two others (same signatures,
-- triggers, owners and grants). No table, column, index or data changes. Until an owner sets inbox.reply for someone,
-- both answer exactly as before, so the deployed backend keeps working either side of this migration.
--
-- inbox.reply (20261207100000) is who answers a business's customers. The API now asks it
-- (backend/utils/businessPermissions.js canReplyInInbox); two database checks repeat the API's rule and asked only for
-- gigs.manage or gigs.post. With the API changed alone, someone given the inbox without those would have every message
-- refused as DIRECT_MESSAGE_ACTOR_INVALID and get no push, and someone the owner took the inbox from would still get
-- pushes with customers' messages.
--
-- The rule, the same in all three: an owner may. Otherwise inbox.reply set for this person decides, either way.
-- Otherwise gigs.manage or gigs.post, as today. (The role default of inbox.reply isn't read: it would open customers'
-- messages to people whose gigs.post an owner took away to keep them out.)
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.business_can_reply(p_business_user_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
SELECT EXISTS (
 SELECT 1 FROM public."BusinessTeam" t
 WHERE t.business_user_id = p_business_user_id AND t.user_id = p_user_id AND t.is_active
 AND (t.role_base = 'owner' OR coalesce(
   (SELECT o.allowed FROM public."BusinessPermissionOverride" o
    WHERE o.business_user_id = t.business_user_id AND o.user_id = t.user_id
    AND o.permission = 'inbox.reply'::public.business_permission LIMIT 1),
   public.business_has_permission(t.business_user_id, 'gigs.manage'::public.business_permission, t.user_id)
   OR public.business_has_permission(t.business_user_id, 'gigs.post'::public.business_permission, t.user_id)))
);
$$;
REVOKE ALL ON FUNCTION public.business_can_reply(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_can_reply(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.business_can_reply(uuid, uuid) IS
  'May this person answer in the business''s conversations: inbox.reply set for them, otherwise gigs.manage or gigs.post. Server only.';

-- The send gate (20261020053000): the human actor of a business's message may answer for it.
CREATE OR REPLACE FUNCTION public.direct_message_block_admission() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_room_type text; v_actor uuid; v_key bigint;
BEGIN
  SELECT r.type INTO v_room_type FROM public."ChatRoom" r WHERE r.id = NEW.room_id;
  IF v_room_type IS DISTINCT FROM 'direct' THEN RETURN NEW; END IF;

  -- ChatMessage.user_id is the SENDER and may be a business identity;
  -- actor_user_id is the HUMAN actor and is NULL when the human is the user_id.
  -- user_id is NOT NULL, so v_actor is never NULL and the STRICT key function can
  -- never silently skip a lock.
  v_actor := coalesce(NEW.actor_user_id, NEW.user_id);

  -- Defence in depth against a spoofed actor. Unreachable through
  -- backend/routes/chats.js, which never takes actor_user_id from the client and
  -- sets it only when the sender identity differs from the authenticated user.
  -- The human is an active member of the room, or acts for the sending business:
  -- its owner and staff write for it without joining its rooms.
  IF NEW.actor_user_id IS NOT NULL AND (
       NEW.actor_user_id = NEW.user_id
    OR NOT (
         EXISTS (SELECT FROM public."ChatParticipant" p
                 WHERE p.room_id = NEW.room_id AND p.user_id = NEW.actor_user_id AND p.is_active IS NOT FALSE)
      OR (EXISTS (SELECT FROM public."ChatParticipant" p JOIN public."User" u ON u.id = p.user_id
                  WHERE p.room_id = NEW.room_id AND p.user_id = NEW.user_id AND p.is_active IS NOT FALSE
                    AND u.account_type = 'business')
          AND public.business_can_reply(NEW.user_id, NEW.actor_user_id))))
  THEN
    RAISE EXCEPTION 'DIRECT_MESSAGE_ACTOR_INVALID' USING ERRCODE='PT403',
      DETAIL='Direct message names a human who is not an active member of this room or of its sending business';
  END IF;

  -- Ascending key order over a total, sender-independent ordering of the shared
  -- key space is the deadlock-freedom argument for multi-counterparty rooms.
  FOR v_key IN
    SELECT DISTINCT public.direct_message_block_lock_key(v_actor, p.user_id) AS k
    FROM public."ChatParticipant" p
    WHERE p.room_id = NEW.room_id AND p.is_active IS NOT FALSE AND p.user_id <> v_actor
    ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(v_key);
  END LOOP;

  IF EXISTS (SELECT FROM public."ChatParticipant" p
             JOIN public."UserBlock" b
               ON (b.blocker_user_id = v_actor AND b.blocked_user_id = p.user_id)
               OR (b.blocker_user_id = p.user_id AND b.blocked_user_id = v_actor)
             WHERE p.room_id = NEW.room_id AND p.is_active IS NOT FALSE AND p.user_id <> v_actor)
  THEN
    RAISE EXCEPTION 'DIRECT_MESSAGE_BLOCKED' USING ERRCODE='PT403',
      DETAIL='Direct message refused; this conversation has an active block';
  END IF;

  -- An empty counterparty set denies nothing, preserving the existing
  -- no-counterparty behaviour of a single-participant direct room.
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.direct_message_block_admission() FROM PUBLIC, anon, authenticated;

-- Who a chat push may reach (20261023210000): the business's people who answer for it, in its customers' conversations
-- and in its tasks' chats (backend/services/chatGigRoomAccess.js getGigOwnerMessagingContext asks the same).
CREATE OR REPLACE FUNCTION public.chat_push_recipient_allowed(p_room uuid, p_recipient uuid, p_identity uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
SELECT EXISTS (
 SELECT 1 FROM public."ChatParticipant" cp JOIN public."ChatRoom" r ON r.id = cp.room_id
 LEFT JOIN public."Gig" g ON g.id = r.gig_id
 WHERE cp.room_id = p_room AND cp.user_id = p_identity AND cp.is_active
 AND (p_recipient = p_identity OR EXISTS (
   SELECT 1 FROM public."BusinessTeam" t JOIN public."User" b ON b.id = t.business_user_id
   WHERE t.business_user_id = p_identity AND t.user_id = p_recipient AND t.is_active AND b.account_type = 'business'
   AND public.business_can_reply(p_identity, p_recipient)))
 AND (r.type <> 'gig' OR g.accepted_by IS NULL OR p_identity IN (g.user_id, g.accepted_by)
   OR public.business_can_reply(g.user_id, p_recipient))
);
$$;
REVOKE ALL ON FUNCTION public.chat_push_recipient_allowed(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_push_recipient_allowed(uuid,uuid,uuid) TO service_role;

COMMIT;
