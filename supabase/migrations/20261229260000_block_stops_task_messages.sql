-- Blocking somebody stops their messages in a task's chat too. The founder decided this on December 27, 2026.
-- The guard that direct chats have had since September decides inside the write, so a block and a message in the same
-- moment can't pass each other. Everything written before stays readable for both.
-- Backwards compatible: yes. One function is replaced in place; no table, no column, no change to existing rows.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.direct_message_block_admission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE v_room_type text; v_actor uuid; v_parties uuid[]; v_key bigint;
BEGIN
  SELECT r.type INTO v_room_type FROM public."ChatRoom" r WHERE r.id = NEW.room_id;
  -- A task's chat has two sides, as a direct one: a block between them stops what either writes. What the server itself
  -- says there (a change that was agreed, a step of the task) isn't written by one to the other.
  IF v_room_type IS NULL OR v_room_type NOT IN ('direct','gig') OR (v_room_type='gig' AND NEW.type='system') THEN RETURN NEW; END IF;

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
  IF v_room_type='direct' AND NEW.actor_user_id IS NOT NULL AND (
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
END $function$;

REVOKE ALL ON FUNCTION public.direct_message_block_admission() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.direct_message_block_admission() TO service_role;

COMMIT;
