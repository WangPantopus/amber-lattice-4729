-- Backwards compatible: yes. Replaces one trigger function, widens its trigger
-- on "Gig" and retires the rooms of tasks nobody has been picked for in which
-- others than the poster are members; no table or column changes. The deployed
-- backend and apps already handle a retired task room (a 'group' room that is
-- not active), since 20260930101500. Messages stay where they are.
--
-- A task's chat room is the conversation of its poster and the helper who has
-- the task. 20260930101500 gives the next helper a room of their own when the
-- helper changes. This does the same at the first pick: when somebody else has
-- been in the task's room before (while the task was open), that room is
-- retired and the poster and the helper begin in a new one. The poster keeps
-- the earlier room to read. A room that only the two of them have used is kept.
--
-- Before the pick, whoever asks about a task writes to its poster directly
-- (GET /api/gigs/:gigId/chat-room), so the task has no room with others in it.
-- The ones from before that are retired here, once: the poster keeps them to
-- read. Running it again changes nothing.
--
-- The paid acceptance (materialize_paid_gig_acceptance), the free one and the
-- "Need now" one all set accepted_by before they look for the room, so the pick
-- finds the new one. For a business's task, the business is the poster.
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.retire_gig_chat_room_on_worker_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
BEGIN
 WITH retired AS (
  UPDATE public."ChatRoom" AS r SET type='group',is_active=false,name=left(coalesce(r.name,'Gig chat'),246)||' (closed)',updated_at=now()
   WHERE r.gig_id=OLD.id AND r.type='gig'
    AND (OLD.accepted_by IS NOT NULL
     OR EXISTS(SELECT FROM public."ChatParticipant" p WHERE p.room_id=r.id AND p.user_id<>OLD.user_id AND p.user_id<>NEW.accepted_by)
     OR EXISTS(SELECT FROM public."ChatMessage" m WHERE m.room_id=r.id AND m.user_id<>OLD.user_id AND m.user_id<>NEW.accepted_by))
  RETURNING r.id
 )
 DELETE FROM public."ChatParticipant" AS p USING retired
  WHERE p.room_id=retired.id AND p.user_id<>OLD.user_id AND p.user_id IS DISTINCT FROM OLD.accepted_by;
 RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.retire_gig_chat_room_on_worker_change() FROM PUBLIC,anon,authenticated;

DROP TRIGGER retire_gig_chat_room_on_worker_change ON public."Gig";
CREATE TRIGGER retire_gig_chat_room_on_worker_change
 AFTER UPDATE OF accepted_by ON public."Gig"
 FOR EACH ROW
 WHEN (NEW.accepted_by IS DISTINCT FROM OLD.accepted_by)
 EXECUTE FUNCTION public.retire_gig_chat_room_on_worker_change();

WITH retired AS (
 UPDATE public."ChatRoom" AS r SET type='group',is_active=false,name=left(coalesce(r.name,'Gig chat'),246)||' (closed)',updated_at=now()
  FROM public."Gig" AS g
  WHERE r.type='gig' AND g.id=r.gig_id AND g.accepted_by IS NULL
   AND EXISTS(SELECT FROM public."ChatParticipant" p WHERE p.room_id=r.id AND p.user_id<>g.user_id)
 RETURNING r.id,g.user_id AS owner_id
)
DELETE FROM public."ChatParticipant" AS p USING retired
 WHERE p.room_id=retired.id AND p.user_id<>retired.owner_id;
