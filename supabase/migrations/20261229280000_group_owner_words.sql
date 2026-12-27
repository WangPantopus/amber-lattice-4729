-- Backwards compatible: yes. One server-only function keeps its name, arguments and answer; no table and no row changes.
--
-- The line a group's chat gets when it passes to somebody else. The apps put who it is about in front of it, "Maria" or
-- "You", so it has to read right after both: "You became the group's owner", not "You is now the group's owner".
BEGIN;
SET LOCAL lock_timeout = '5s';

-- As in 20261224230000_group_chats.sql but for the words of the line. Only the server calls it, as before.
CREATE OR REPLACE FUNCTION public.settle_group_chat_owner(p_room uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public."ChatParticipant" WHERE room_id = p_room AND is_active AND role = 'owner') THEN RETURN NULL; END IF;
  UPDATE public."ChatParticipant" SET role = 'owner' WHERE id = (
    SELECT id FROM public."ChatParticipant" WHERE room_id = p_room AND is_active
     ORDER BY (role = 'admin') DESC, joined_at, user_id LIMIT 1)
  RETURNING user_id INTO v_owner;
  IF v_owner IS NOT NULL THEN
    INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata)
    VALUES (p_room, v_owner, 'became the group''s owner', 'system', '{"group_event":"owner"}');
  END IF;
  RETURN v_owner;
END $$;
REVOKE ALL ON FUNCTION public.settle_group_chat_owner(uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
