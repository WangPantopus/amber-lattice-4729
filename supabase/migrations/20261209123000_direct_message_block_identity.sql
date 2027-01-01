-- Backwards compatible: yes. Replaces the body of public.direct_message_block_admission() (same trigger, signature, owner
-- and grants). No table, column, index or data changes. A message it now refuses is one written as a business to someone
-- with a block between them and that business; the deployed backend already answers that refusal (PT403
-- DIRECT_MESSAGE_BLOCKED) as "Unable to message this user".
--
-- The send gate read blocks between the human who writes and everyone else in a direct conversation. When a team
-- member writes as their business (user_id the business, actor_user_id the person), nobody read the business's own
-- blocks: a customer who had blocked the business still got what its team wrote to them as the business, and a
-- business that had blocked someone could still write to them. It now reads both: the writer's blocks, as before, and
-- the blocks of the identity the message is written as. A message with no separate writer is checked as before.
--
-- The locks follow: one key for each pair that is read, taken in ascending order as before, so a block being made
-- between the business and the customer and a message written as the business wait for each other.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.direct_message_block_admission() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE v_room_type text; v_actor uuid; v_parties uuid[]; v_key bigint;
BEGIN
  SELECT r.type INTO v_room_type FROM public."ChatRoom" r WHERE r.id = NEW.room_id;
  IF v_room_type IS DISTINCT FROM 'direct' THEN RETURN NEW; END IF;

  -- ChatMessage.user_id is the SENDER and may be a business identity;
  -- actor_user_id is the HUMAN actor and is NULL when the human is the user_id.
  -- user_id is NOT NULL, so v_actor is never NULL and the STRICT key function can
  -- never silently skip a lock.
  v_actor := coalesce(NEW.actor_user_id, NEW.user_id);
  -- Whose blocks decide: the human who writes, and the identity it is written as when that is someone else.
  v_parties := CASE WHEN v_actor = NEW.user_id THEN ARRAY[v_actor] ELSE ARRAY[v_actor, NEW.user_id] END;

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
    SELECT DISTINCT public.direct_message_block_lock_key(party, p.user_id) AS k
    FROM unnest(v_parties) AS party
    JOIN public."ChatParticipant" p ON p.room_id = NEW.room_id AND p.is_active IS NOT FALSE AND p.user_id <> party
    ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(v_key);
  END LOOP;

  IF EXISTS (SELECT FROM unnest(v_parties) AS party
             JOIN public."ChatParticipant" p ON p.room_id = NEW.room_id AND p.is_active IS NOT FALSE AND p.user_id <> party
             JOIN public."UserBlock" b
               ON (b.blocker_user_id = party AND b.blocked_user_id = p.user_id)
               OR (b.blocker_user_id = p.user_id AND b.blocked_user_id = party))
  THEN
    RAISE EXCEPTION 'DIRECT_MESSAGE_BLOCKED' USING ERRCODE='PT403',
      DETAIL='Direct message refused; this conversation has an active block';
  END IF;

  -- An empty counterparty set denies nothing, preserving the existing
  -- no-counterparty behaviour of a single-participant direct room.
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.direct_message_block_admission() FROM PUBLIC, anon, authenticated;

COMMIT;
