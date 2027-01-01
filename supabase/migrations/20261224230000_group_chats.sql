-- Backwards compatible: yes. Adds columns with defaults, server-only functions and one switch, off. Functions that already
-- exist keep their names, arguments and answers; the two that gain an argument give it a default, so an API that is still
-- running calls them as before. No table is added and no existing row changes.
--
-- Group chats people start themselves (founder, December 24, 2026): name and rename one, add and remove people, leave it,
-- close it. The rooms, members and messages are the ones chats already use (ChatRoom type 'group'). Each step here locks
-- the room first, so two people acting at once can't pass the size limit or leave a group without an owner.
--
-- With it, what a group of 200 needs:
--   * one person reading a group no longer signals everyone in it, only that person's own devices;
--   * phone notifications for direct and task chats go before those for groups, and a group's go out many at a time.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('group_chats', false, false, ARRAY[]::uuid[],
    'Group chats people start themselves: starting one, naming it and adding people. Leaving, removing and closing work whatever this says. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."ChatParticipant"
  ADD COLUMN history_from timestamptz,
  ADD COLUMN was_removed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public."ChatParticipant".history_from IS
  'The first moment of the room this person may read; null for all of it. Someone added to a group later sees only what comes after.';
COMMENT ON COLUMN public."ChatParticipant".was_removed IS
  'The group''s owner removed them (they did not leave), so only the owner adds them back.';

-- ─── Who may be in a group ─────────────────────────────────────────────────

-- The people someone may add: their connections and the people in their homes, own accounts only, nobody across a block.
CREATE FUNCTION public.group_chat_people(p_user uuid, p_only uuid[] DEFAULT NULL) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH known AS (
    SELECT CASE WHEN r.requester_id = p_user THEN r.addressee_id ELSE r.requester_id END AS id
      FROM public."Relationship" r
     WHERE r.status = 'accepted' AND (r.requester_id = p_user OR r.addressee_id = p_user)
    UNION
    SELECT theirs.user_id FROM public."HomeOccupancy" mine
      JOIN public."HomeOccupancy" theirs ON theirs.home_id = mine.home_id AND theirs.is_active AND theirs.end_at IS NULL
     WHERE mine.user_id = p_user AND mine.is_active AND mine.end_at IS NULL
  )
  SELECT coalesce(array_agg(u.id), '{}') FROM known JOIN public."User" u ON u.id = known.id
   WHERE u.id <> p_user AND u.account_type = 'individual' AND (p_only IS NULL OR u.id = ANY(p_only))
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = p_user AND b.blocked_user_id = u.id)
          OR (b.blocker_user_id = u.id AND b.blocked_user_id = p_user));
$$;

-- Of the people to add, in the order given: those with a block, either way, between them and someone already in or
-- someone before them.
CREATE FUNCTION public.group_chat_blocked(p_in uuid[], p_new uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(n.id ORDER BY n.pos), '{}') FROM unnest(p_new) WITH ORDINALITY n(id, pos)
   WHERE EXISTS (
     SELECT 1 FROM public."UserBlock" b
       CROSS JOIN LATERAL (SELECT CASE WHEN b.blocker_user_id = n.id THEN b.blocked_user_id ELSE b.blocker_user_id END AS id) other
      WHERE (b.blocker_user_id = n.id OR b.blocked_user_id = n.id)
        AND (other.id = ANY(p_in) OR array_position(p_new, other.id) < n.pos));
$$;

-- A group always has an owner while anyone is in it: when the last one goes, whoever has been in it longest.
-- Answers the new owner, or null when nothing changed. The caller holds the room's lock.
CREATE FUNCTION public.settle_group_chat_owner(p_room uuid) RETURNS uuid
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
    VALUES (p_room, v_owner, 'is now the group''s owner', 'system', '{"group_event":"owner"}');
  END IF;
  RETURN v_owner;
END $$;

-- ─── What people do with a group ───────────────────────────────────────────
-- Each answers {"ok": true, …} or, having changed nothing, {"ok": false, "reason": …, "user_ids": […]}.

-- p_room is chosen by the app, so a request sent again after a lost answer finds the group it already made.
CREATE FUNCTION public.create_group_chat(
  p_room uuid, p_actor uuid, p_name text, p_description text, p_members uuid[], p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_members uuid[]; v_refused uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('group_chat:' || p_room, 0));
  IF EXISTS (SELECT 1 FROM public."ChatRoom" WHERE id = p_room) THEN
    IF EXISTS (SELECT 1 FROM public."ChatRoom" r JOIN public."ChatParticipant" p ON p.room_id = r.id
      WHERE r.id = p_room AND r.type = 'group' AND p.user_id = p_actor AND p.role = 'owner' AND p.is_active) THEN
      RETURN jsonb_build_object('ok', true, 'again', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'reason', 'TAKEN');
  END IF;

  SELECT coalesce(array_agg(id ORDER BY pos), '{}') INTO v_members FROM (
    SELECT id, min(pos) AS pos FROM unnest(p_members) WITH ORDINALITY x(id, pos) WHERE id <> p_actor GROUP BY id) one;
  IF cardinality(v_members) = 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOBODY'); END IF;
  IF cardinality(v_members) + 1 > p_limit THEN RETURN jsonb_build_object('ok', false, 'reason', 'FULL'); END IF;
  v_refused := ARRAY(SELECT unnest(v_members) EXCEPT SELECT unnest(public.group_chat_people(p_actor, v_members)));
  IF cardinality(v_refused) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_ALLOWED', 'user_ids', to_jsonb(v_refused));
  END IF;
  v_refused := public.group_chat_blocked(ARRAY[p_actor], v_members);
  IF cardinality(v_refused) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'BLOCKED', 'user_ids', to_jsonb(v_refused));
  END IF;

  INSERT INTO public."ChatRoom" (id, type, name, description, max_participants)
  VALUES (p_room, 'group', p_name, p_description, p_limit);
  INSERT INTO public."ChatParticipant" (room_id, user_id, role)
  SELECT p_room, id, CASE WHEN id = p_actor THEN 'owner' ELSE 'member' END FROM unnest(v_members || p_actor) x(id) ORDER BY id;
  INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata)
  VALUES (p_room, p_actor, 'started the group', 'system', '{"group_event":"created"}');
  RETURN jsonb_build_object('ok', true, 'member_count', cardinality(v_members) + 1);
END $$;

-- p_line is what the group reads ("added Priya and Sam"): the API knows how the chat names people.
CREATE FUNCTION public.add_group_chat_members(
  p_room uuid, p_actor uuid, p_members uuid[], p_limit integer, p_line text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room public."ChatRoom"%ROWTYPE; v_role text; v_in uuid[]; v_new uuid[]; v_refused uuid[]; v_at timestamptz;
BEGIN
  SELECT * INTO v_room FROM public."ChatRoom" WHERE id = p_room AND type = 'group' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_A_GROUP'); END IF;
  v_at := clock_timestamp();  -- with the room locked: every message before this moment is already written
  SELECT role INTO v_role FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = p_actor AND is_active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_MEMBER'); END IF;
  IF v_room.is_active IS FALSE THEN RETURN jsonb_build_object('ok', false, 'reason', 'CLOSED'); END IF;

  v_in := ARRAY(SELECT user_id FROM public."ChatParticipant" WHERE room_id = p_room AND is_active);
  SELECT coalesce(array_agg(id ORDER BY pos), '{}') INTO v_new FROM (
    SELECT id, min(pos) AS pos FROM unnest(p_members) WITH ORDINALITY x(id, pos) WHERE NOT id = ANY(v_in) GROUP BY id) one;
  -- Everyone asked for is in already (a second tap, or someone else was quicker): that is the state asked for.
  IF cardinality(v_new) = 0 THEN RETURN jsonb_build_object('ok', true, 'added', '[]'::jsonb, 'member_count', cardinality(v_in)); END IF;

  v_refused := ARRAY(SELECT unnest(v_new) EXCEPT SELECT unnest(public.group_chat_people(p_actor, v_new)));
  IF cardinality(v_refused) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_ALLOWED', 'user_ids', to_jsonb(v_refused));
  END IF;
  IF v_role <> 'owner' THEN
    v_refused := ARRAY(SELECT user_id FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = ANY(v_new) AND was_removed);
    IF cardinality(v_refused) > 0 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'REMOVED', 'user_ids', to_jsonb(v_refused));
    END IF;
  END IF;
  v_refused := public.group_chat_blocked(v_in, v_new);
  IF cardinality(v_refused) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'BLOCKED', 'user_ids', to_jsonb(v_refused));
  END IF;
  IF cardinality(v_in) + cardinality(v_new) > p_limit THEN RETURN jsonb_build_object('ok', false, 'reason', 'FULL'); END IF;

  -- Someone new reads from this moment on, and last_read_at keeps older messages out of their unread count too. Someone
  -- coming back keeps the history they had.
  INSERT INTO public."ChatParticipant" (room_id, user_id, role, joined_at, history_from, last_read_at)
  SELECT p_room, id, 'member', v_at, v_at, v_at FROM unnest(v_new) x(id) ORDER BY id
  ON CONFLICT (room_id, user_id) DO UPDATE
    SET is_active = true, left_at = NULL, role = 'member', was_removed = false, joined_at = v_at;
  INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata, created_at)
  VALUES (p_room, p_actor, p_line, 'system', jsonb_build_object('group_event', 'added', 'user_ids', to_jsonb(v_new)),
    v_at + interval '1 microsecond');
  RETURN jsonb_build_object('ok', true, 'added', to_jsonb(v_new), 'member_count', cardinality(v_in) + cardinality(v_new));
END $$;

-- Leaving (the actor is the member) or being removed by the owner. Leaving works in a closed group too: it takes the
-- group off that person's list.
CREATE FUNCTION public.remove_group_chat_member(p_room uuid, p_actor uuid, p_member uuid, p_line text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room public."ChatRoom"%ROWTYPE; v_actor_role text; v_member_role text; v_at timestamptz;
BEGIN
  SELECT * INTO v_room FROM public."ChatRoom" WHERE id = p_room AND type = 'group' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_A_GROUP'); END IF;
  v_at := clock_timestamp();
  IF p_actor <> p_member THEN
    SELECT role INTO v_actor_role FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = p_actor AND is_active;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_MEMBER'); END IF;
  END IF;
  SELECT role INTO v_member_role FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = p_member AND is_active FOR UPDATE;
  -- 'admin' is never given out here, but older rooms may hold one; an owner is removed by an owner only.
  IF p_actor <> p_member AND (v_actor_role NOT IN ('owner', 'admin') OR (v_member_role = 'owner' AND v_actor_role <> 'owner')) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_OWNER');
  END IF;
  IF v_member_role IS NULL THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;

  UPDATE public."ChatParticipant"
     SET is_active = false, left_at = v_at, role = 'member', was_removed = (p_actor <> p_member)
   WHERE room_id = p_room AND user_id = p_member;
  IF v_room.is_active IS NOT FALSE AND EXISTS (SELECT 1 FROM public."ChatParticipant" WHERE room_id = p_room AND is_active) THEN
    -- After left_at, so whoever went doesn't read it.
    INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata, created_at)
    VALUES (p_room, p_actor, p_line, 'system',
      jsonb_build_object('group_event', CASE WHEN p_actor = p_member THEN 'left' ELSE 'removed' END, 'user_ids', jsonb_build_array(p_member)),
      v_at + interval '1 microsecond');
    PERFORM public.settle_group_chat_owner(p_room);
  END IF;
  RETURN jsonb_build_object('ok', true, 'changed', true);
END $$;

-- p_description null keeps the one it has.
CREATE FUNCTION public.rename_group_chat(p_room uuid, p_actor uuid, p_name text, p_description text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room public."ChatRoom"%ROWTYPE;
BEGIN
  SELECT * INTO v_room FROM public."ChatRoom" WHERE id = p_room AND type = 'group' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_A_GROUP'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = p_actor AND is_active) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_MEMBER');
  END IF;
  IF v_room.is_active IS FALSE THEN RETURN jsonb_build_object('ok', false, 'reason', 'CLOSED'); END IF;
  UPDATE public."ChatRoom" SET name = coalesce(p_name, name), description = coalesce(p_description, description), updated_at = now()
   WHERE id = p_room;
  IF p_name IS DISTINCT FROM v_room.name AND p_name IS NOT NULL THEN
    INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata)
    VALUES (p_room, p_actor, 'named the group “' || p_name || '”', 'system', jsonb_build_object('group_event', 'renamed', 'name', p_name));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Closed for everyone: nobody writes in it any more. Its people can still read it, and take it off their lists.
CREATE FUNCTION public.close_group_chat(p_room uuid, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room public."ChatRoom"%ROWTYPE; v_role text;
BEGIN
  SELECT * INTO v_room FROM public."ChatRoom" WHERE id = p_room AND type = 'group' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_A_GROUP'); END IF;
  SELECT role INTO v_role FROM public."ChatParticipant" WHERE room_id = p_room AND user_id = p_actor AND is_active;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_MEMBER'); END IF;
  IF v_role <> 'owner' THEN RETURN jsonb_build_object('ok', false, 'reason', 'NOT_OWNER'); END IF;
  IF v_room.is_active IS FALSE THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  INSERT INTO public."ChatMessage" (room_id, user_id, message, type, metadata)
  VALUES (p_room, p_actor, 'closed the group', 'system', '{"group_event":"closed"}');
  UPDATE public."ChatRoom" SET is_active = false, updated_at = now() WHERE id = p_room;
  RETURN jsonb_build_object('ok', true, 'changed', true);
END $$;

-- An owner whose account is deleted: the group passes on as when an owner leaves.
CREATE FUNCTION public.keep_group_chat_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room uuid;
BEGIN
  FOR v_room IN SELECT DISTINCT g.room_id FROM gone g JOIN public."ChatRoom" r ON r.id = g.room_id
    WHERE g.role = 'owner' AND g.is_active AND r.type = 'group' AND r.is_active IS NOT FALSE ORDER BY 1 LOOP
    PERFORM 1 FROM public."ChatRoom" WHERE id = v_room FOR UPDATE;
    PERFORM public.settle_group_chat_owner(v_room);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER keep_group_chat_owner AFTER DELETE ON public."ChatParticipant"
  REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION public.keep_group_chat_owner();

-- ─── Reading from the moment someone joined ────────────────────────────────
-- The readers below are as they were but for history_from.

CREATE OR REPLACE FUNCTION public.search_chat_messages(p_user_id uuid, p_room_ids uuid[], p_query text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 51)
 RETURNS SETOF "ChatMessage"
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.* FROM public."ChatMessage" m
  JOIN public."ChatParticipant" p ON p.room_id = m.room_id AND p.user_id = p_user_id
  WHERE m.room_id = ANY(p_room_ids) AND m.deleted = false
    AND (p.is_active = true OR (p.left_at IS NOT NULL AND m.created_at <= p.left_at))
     AND (p.history_from IS NULL OR m.created_at >= p.history_from)
    AND length(trim(p_query)) BETWEEN 1 AND 200
    AND m.message ILIKE '%' || translate(
      replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_'), U&'''\2018\2019\02BC', '____') || '%'
    AND (p_before_at IS NULL OR m.created_at < p_before_at
      OR (m.created_at = p_before_at AND p_before_id IS NOT NULL AND m.id < p_before_id))
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT LEAST(GREATEST(p_limit, 1), 101);
$function$;

CREATE OR REPLACE FUNCTION public.get_chat_message_context(p_user_id uuid, p_room_ids uuid[], p_message_id uuid, p_limit_each_side integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH visible AS NOT MATERIALIZED (
    SELECT m.* FROM public."ChatMessage" m
    JOIN public."ChatParticipant" p ON p.room_id = m.room_id AND p.user_id = p_user_id
    WHERE m.room_id = ANY(p_room_ids) AND m.deleted = false
      AND (p.is_active = true OR (p.left_at IS NOT NULL AND m.created_at <= p.left_at))
     AND (p.history_from IS NULL OR m.created_at >= p.history_from)
  ), anchor AS (SELECT * FROM visible WHERE id = p_message_id),
  older AS (
    SELECT m.* FROM visible m, anchor a
    WHERE (m.created_at, m.id) < (a.created_at, a.id)
    ORDER BY m.created_at DESC, m.id DESC LIMIT LEAST(GREATEST(p_limit_each_side, 1), 100) + 1
  ), newer AS (
    SELECT m.* FROM visible m, anchor a
    WHERE (m.created_at, m.id) > (a.created_at, a.id)
    ORDER BY m.created_at, m.id LIMIT LEAST(GREATEST(p_limit_each_side, 1), 100) + 1
  )
  SELECT jsonb_build_object(
    'anchor', (SELECT to_jsonb(a) FROM anchor a),
    'older', COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC, o.id DESC) FROM older o), '[]'::jsonb),
    'newer', COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at, n.id) FROM newer n), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_chat_message_changes(p_user_id uuid, p_room_ids uuid[], p_after jsonb, p_until jsonb, p_limit integer DEFAULT 201)
 RETURNS SETOF "ChatMessage"
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.*
    FROM public."ChatMessage" m
    JOIN public."ChatParticipant" p ON p.room_id = m.room_id AND p.user_id = p_user_id
   WHERE m.room_id = ANY(p_room_ids)
     AND (p.is_active = true OR (p.left_at IS NOT NULL AND m.created_at <= p.left_at))
     AND (p.history_from IS NULL OR m.created_at >= p.history_from)
     AND m.sync_version > (p_after ->> m.room_id::text)::bigint
     AND m.sync_version <= (p_until ->> m.room_id::text)::bigint
   ORDER BY m.room_id, m.sync_version, m.id
   LIMIT LEAST(GREATEST(p_limit, 1), 201);
$function$;

CREATE OR REPLACE FUNCTION public.get_chat_inbox_page(p_user_id uuid, p_limit integer, p_before_at timestamp with time zone, p_before_key text, p_since timestamp with time zone, p_query text, p_matching_people uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
WITH rooms AS MATERIALIZED (
  SELECT r.*, p.unread_count, p.history_from,
    (p.notifications_enabled IS DISTINCT FROM false
      AND NOT coalesce(other.user_id = ANY(np.chat_muted_user_ids),false)) AS notifications_enabled,
    greatest(r.updated_at, r.created_at, p.last_read_at, p.preferences_updated_at) AS changed_at,
    other.user_id AS other_id
  FROM public."ChatParticipant" p
  JOIN public."ChatRoom" r ON r.id = p.room_id
  LEFT JOIN public."Gig" g ON r.type = 'gig' AND g.id = r.gig_id
  LEFT JOIN LATERAL (
    SELECT cp.user_id FROM public."ChatParticipant" cp
    WHERE cp.room_id = r.id AND cp.is_active AND cp.user_id <> p_user_id
      AND (r.type <> 'gig' OR g.accepted_by IS NULL OR cp.user_id IN (g.user_id, g.accepted_by))
    ORDER BY cp.user_id LIMIT 1
  ) other ON r.type IN ('direct', 'gig')
  LEFT JOIN public."UserNotificationPreferences" np ON np.user_id = p_user_id
  WHERE p.user_id = p_user_id AND p.is_active
    AND r.type IN ('direct', 'gig', 'group', 'home', 'plan', 'support_train')
    AND (r.type <> 'gig' OR g.accepted_by IS NULL OR p_user_id IN (g.user_id, g.accepted_by)
      OR EXISTS (SELECT 1 FROM public."User" owner WHERE owner.id = g.user_id AND owner.account_type = 'business'
        AND public.business_can_reply(g.user_id, p_user_id)))
), previews AS MATERIALIZED (
  -- One index seek per room, instead of DISTINCT ON scanning every message.
  SELECT r.*, m.id AS message_id, m.created_at AS message_at,
    jsonb_build_object('message', left(m.message, 100), 'type', m.type, 'attachments', m.attachments) AS preview,
    CASE WHEN r.type IN ('direct', 'gig') THEN 'conversation:' || r.other_id::text ELSE 'room:' || r.id::text END AS entry_key,
    CASE WHEN r.type IN ('direct', 'gig') THEN coalesce(m.created_at, 'epoch'::timestamptz)
      ELSE coalesce(m.created_at, r.updated_at, r.created_at, 'epoch'::timestamptz) END AS sort_at
  FROM rooms r
  LEFT JOIN LATERAL (
    SELECT id, message, type, attachments, created_at FROM public."ChatMessage"
    WHERE room_id = r.id AND deleted = false AND (r.history_from IS NULL OR created_at >= r.history_from) ORDER BY created_at DESC, id DESC LIMIT 1
  ) m ON true
  WHERE r.type NOT IN ('direct', 'gig') OR r.other_id IS NOT NULL
), grouped AS MATERIALIZED (
  SELECT entry_key, max(other_id::text)::uuid AS other_id,
    array_agg(id ORDER BY id) AS room_ids,
    sum(coalesce(unread_count, 0)) AS total_unread,
    coalesce(sum(unread_count) FILTER (WHERE notifications_enabled),0) AS unmuted_unread,
    bool_or(notifications_enabled IS DISTINCT FROM false) AS notifications_enabled,
    max(message_at) AS last_message_at, max(sort_at) AS sort_at, max(changed_at) AS changed_at
  FROM previews GROUP BY entry_key
), matching AS (
  SELECT * FROM grouped c WHERE (p_since IS NULL OR c.changed_at > p_since
    OR (c.other_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public."ConversationTopic" t WHERE t.status = 'active'
        AND t.conversation_user_id_1 = least(p_user_id, c.other_id)
        AND t.conversation_user_id_2 = greatest(p_user_id, c.other_id)
        AND t.last_activity_at > p_since)))
    AND (p_query IS NULL OR c.other_id = ANY(p_matching_people)
      OR (c.other_id IS NULL AND EXISTS (
        SELECT 1 FROM rooms r
        LEFT JOIN public."SupportTrain" train ON train.id = r.support_train_id
        LEFT JOIN public."Activity" activity ON activity.id = train.activity_id
        WHERE r.id = ANY(c.room_ids)
          AND strpos(lower(coalesce(activity.title, r.name, '')), lower(p_query)) > 0))
      OR (c.other_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public."ConversationTopic" t WHERE t.status = 'active'
          AND t.conversation_user_id_1 = least(p_user_id, c.other_id)
          AND t.conversation_user_id_2 = greatest(p_user_id, c.other_id)
          AND strpos(lower(t.title), lower(p_query)) > 0)))
    AND (p_before_at IS NULL OR (c.sort_at, c.entry_key) < (p_before_at, p_before_key))
  ORDER BY sort_at DESC, entry_key DESC LIMIT least(greatest(p_limit, 1), 500) + 1
), page AS (
  SELECT * FROM matching ORDER BY sort_at DESC, entry_key DESC LIMIT least(greatest(p_limit, 1), 500)
), latest AS (
  SELECT DISTINCT ON (entry_key) entry_key, preview FROM previews
  WHERE message_id IS NOT NULL
  ORDER BY entry_key, message_at DESC, message_id DESC
), decorated AS (
  SELECT c.*, latest.preview AS last_message,
    CASE WHEN c.other_id IS NULL THEN to_jsonb(r) - ARRAY['unread_count','notifications_enabled','changed_at','other_id','history_from'] END AS room,
    coalesce(topics.items, '[]'::jsonb) AS topics
  FROM page c
  LEFT JOIN rooms r ON c.other_id IS NULL AND r.id = c.room_ids[1]
  LEFT JOIN latest ON latest.entry_key = c.entry_key
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.last_activity_at DESC, t.id DESC) AS items FROM (
      SELECT id, topic_type, topic_ref_id, title, status, last_activity_at, conversation_user_id_1, conversation_user_id_2
      FROM public."ConversationTopic" WHERE c.other_id IS NOT NULL AND status = 'active'
        AND conversation_user_id_1 = least(p_user_id, c.other_id)
        AND conversation_user_id_2 = greatest(p_user_id, c.other_id)
      ORDER BY last_activity_at DESC, id DESC LIMIT 5
    ) t
  ) topics ON true
)
SELECT jsonb_build_object(
  'entries', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.sort_at DESC, d.entry_key DESC) FROM decorated d), '[]'::jsonb),
  'total', (SELECT count(*) FROM grouped),
  'totalUnread', coalesce((SELECT sum(total_unread) FROM grouped), 0),
  'totalUnmutedUnread', coalesce((SELECT sum(unmuted_unread) FROM grouped), 0),
  'hasMore', (SELECT count(*) > least(greatest(p_limit, 1), 500) FROM matching)
);
$function$;

-- With p_user_id, as that person may read each room.
DROP FUNCTION public.get_room_previews(uuid[]);
CREATE FUNCTION public.get_room_previews(p_room_ids uuid[], p_user_id uuid DEFAULT NULL)
 RETURNS TABLE(room_id uuid, message text, created_at timestamp with time zone, deleted boolean, type text, attachments jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT m.room_id, m.message, m.created_at, m.deleted, m.type, m.attachments
    FROM (SELECT DISTINCT unnest(p_room_ids) AS id) rooms
    CROSS JOIN LATERAL (
      SELECT candidate.room_id, candidate.message, candidate.created_at,
             candidate.deleted, candidate.type, candidate.attachments
        FROM public."ChatMessage" candidate
       WHERE candidate.room_id = rooms.id AND candidate.deleted = false
         AND (p_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public."ChatParticipant" p
           WHERE p.room_id = rooms.id AND p.user_id = p_user_id AND p.history_from > candidate.created_at))
       ORDER BY candidate.created_at DESC, candidate.id DESC
       LIMIT 1
    ) m
   ORDER BY m.room_id;
$function$;
REVOKE ALL ON FUNCTION public.get_room_previews(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_room_previews(uuid[], uuid) TO service_role;

-- A line about the group itself (someone was added, it has a new name) is news only to the people it brings in; for the
-- other two hundred it would light up a badge each time.
CREATE OR REPLACE FUNCTION public.increment_unread_count()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.deleted = false THEN
    PERFORM 1 FROM public."ChatParticipant" p
      WHERE p.room_id = NEW.room_id AND p.user_id <> NEW.user_id AND p.is_active
      ORDER BY p.user_id FOR UPDATE;
    UPDATE public."ChatParticipant" p SET unread_count = coalesce(p.unread_count, 0) + 1
     WHERE p.room_id = NEW.room_id AND p.user_id <> NEW.user_id AND p.is_active
       AND (NEW.type <> 'system' OR NOT coalesce(NEW.metadata ? 'group_event', false) OR NEW.metadata ->> 'group_event' = 'created'
         OR (NEW.metadata ->> 'group_event' = 'added' AND NEW.metadata -> 'user_ids' ? p.user_id::text))
       AND ((p.last_read_message_at IS NULL AND (p.last_read_at IS NULL OR NEW.created_at > p.last_read_at))
         OR (NEW.created_at, NEW.id) >
           (p.last_read_message_at, coalesce(p.last_read_message_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
       AND NOT EXISTS (SELECT 1 FROM public."ChatTopicRead" tr
         WHERE tr.room_id = p.room_id AND tr.user_id = p.user_id
           AND tr.topic_id = coalesce(NEW.read_topic_id, NEW.topic_id)
           AND (NEW.created_at, NEW.id) <= (tr.last_read_message_at, tr.last_read_message_id));
  END IF;
  RETURN NEW;
END;
$function$;

-- As before, and nothing is written in a group once it is closed, not even by a send that waited for the closing.
CREATE OR REPLACE FUNCTION public.guard_chat_writer_binding()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
BEGIN
  -- Only trusted server callers can insert system notices; the REST schema and
  -- table grants do not let clients use this exception. Lifecycle notices may
  -- follow a departure or room closure and retain their existing admission.
  IF NEW.type = 'system' THEN RETURN NEW; END IF;

  IF EXISTS (SELECT 1 FROM public."ChatRoom" WHERE id = NEW.room_id AND type = 'group' AND is_active IS FALSE) THEN
    RAISE EXCEPTION 'GROUP_CHAT_CLOSED' USING ERRCODE = 'PT403';
  END IF;

  -- advance_chat_message_revision already holds the room lock. The topic guard
  -- (when present) takes its ordered participant locks before this trigger.
  -- Keep the displayed sender's membership locked through the insert commit;
  -- an API preflight cannot protect a send that waits behind another writer.
  PERFORM 1 FROM public."ChatParticipant" p
   WHERE p.room_id = NEW.room_id AND p.user_id = NEW.user_id
     AND p.is_active IS NOT FALSE AND p.left_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHAT_WRITER_NOT_MEMBER' USING ERRCODE = 'PT403';
  END IF;

  -- Every message mutation takes the same room revision lock, so this fresh
  -- snapshot observes a reply deletion that committed before this insert.
  -- Avoid reversing the existing message-row -> room lock order with another
  -- explicit reply-row lock. A later deletion may still retire the quote.
  IF NEW.reply_to_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."ChatMessage" m
     WHERE m.id = NEW.reply_to_id AND m.room_id = NEW.room_id
       AND m.deleted IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'CHAT_REPLY_SCOPE_INVALID' USING ERRCODE = 'PT400';
  END IF;
  RETURN NEW;
END;
$function$;

-- ─── Who hears that someone read a group ───────────────────────────────────

-- A read used to signal everyone in the room: 200 people reading one message made 40,000 updates, although a group shows
-- nobody who has read it. In a direct or task chat the other person sees "Read", so nothing changes there.
CREATE FUNCTION public.notify_chat_own_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."ChatRoom" WHERE id = NEW.room_id AND type IN ('direct', 'gig')) THEN
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'ChatParticipant', 'r', NEW.room_id)::text);
  ELSE
    PERFORM pg_notify('sync_changed', jsonb_build_object('t', 'ChatOwnState', 'r', NEW.room_id, 'u', NEW.user_id)::text);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER sync_changed_read ON public."ChatParticipant";
CREATE TRIGGER sync_changed_read AFTER UPDATE ON public."ChatParticipant"
  FOR EACH ROW WHEN (OLD.last_read_at IS DISTINCT FROM NEW.last_read_at
    OR OLD.notifications_enabled IS DISTINCT FROM NEW.notifications_enabled)
  EXECUTE FUNCTION public.notify_chat_own_state();
-- An unread count that moved without a read: a message came or went. One signal per room, as before.
CREATE TRIGGER sync_changed_unread AFTER UPDATE ON public."ChatParticipant"
  FOR EACH ROW WHEN (OLD.unread_count IS DISTINCT FROM NEW.unread_count
    AND OLD.last_read_at IS NOT DISTINCT FROM NEW.last_read_at
    AND OLD.notifications_enabled IS NOT DISTINCT FROM NEW.notifications_enabled)
  EXECUTE FUNCTION public.notify_sync_changed('r=room_id');

-- ─── Phone notifications: private ones first ───────────────────────────────

ALTER TABLE public."ChatPushDelivery" ADD COLUMN bulk boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public."ChatPushDelivery".bulk IS 'For a room of many (not a direct or task chat): it waits for the others.';
DROP INDEX public.chat_push_pending;
CREATE INDEX chat_push_pending ON public."ChatPushDelivery" (bulk, next_attempt_at, id) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.capture_chat_push_delivery()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF NOT NEW.push_delivery_requested OR NEW.deleted THEN RETURN NEW; END IF;
 WITH members AS MATERIALIZED (
   SELECT cp.user_id, cp.notifications_enabled, u.account_type FROM public."ChatParticipant" cp
   JOIN public."User" u ON u.id = cp.user_id WHERE cp.room_id = NEW.room_id AND cp.is_active
 ), targets AS (
   SELECT user_id AS recipient, user_id AS identity, false AS business_notice, notifications_enabled FROM members
   UNION ALL
   SELECT t.user_id, m.user_id, true, m.notifications_enabled FROM members m
   JOIN public."BusinessTeam" t ON t.business_user_id = m.user_id AND t.is_active
   WHERE m.account_type = 'business' AND NOT EXISTS (SELECT 1 FROM members WHERE user_id = t.user_id)
 ), eligible AS (
   SELECT DISTINCT ON (t.recipient) t.* FROM targets t
   WHERE t.recipient NOT IN (NEW.user_id, coalesce(NEW.actor_user_id, NEW.user_id))
     AND t.identity <> NEW.user_id
     -- Someone active in a room that isn't a task's may hear it: nothing to ask for each of two hundred people.
     AND ((NOT t.business_notice AND NOT EXISTS (SELECT 1 FROM public."ChatRoom" g WHERE g.id = NEW.room_id AND g.type = 'gig'))
       OR public.chat_push_recipient_allowed(NEW.room_id, t.recipient, t.identity))
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = NEW.user_id AND b.blocked_user_id IN (t.recipient,t.identity))
          OR (b.blocked_user_id = NEW.user_id AND b.blocker_user_id IN (t.recipient,t.identity)))
   ORDER BY t.recipient, t.business_notice, t.identity
 ), wanted AS (
   SELECT e.*, e.notifications_enabled IS DISTINCT FROM false AND mp.push_notifications IS DISTINCT FROM false
     AND NOT (r.type IN ('direct','gig') AND NEW.user_id = ANY(coalesce(np.chat_muted_user_ids,'{}'::uuid[]))) AS push_allowed,
     (r.type NOT IN ('direct','gig') AND NOT e.business_notice) AS bulk
   FROM eligible e JOIN public."ChatRoom" r ON r.id = NEW.room_id
   LEFT JOIN public."MailPreferences" mp ON mp.user_id = e.recipient
   LEFT JOIN public."UserNotificationPreferences" np ON np.user_id = e.identity
 )
 INSERT INTO public."ChatPushDelivery"(message_id,recipient_user_id,identity_user_id,business_notice,push_allowed_at_send,bulk)
 SELECT NEW.id, w.recipient, w.identity, w.business_notice, w.push_allowed, w.bulk FROM wanted w
 -- A business's notice is written whether or not a push goes with it. Anyone else's row is only a push: with no phone
 -- registered, or pushes off for this chat, there is nothing to deliver.
 WHERE w.business_notice OR (w.push_allowed
   AND EXISTS (SELECT 1 FROM public."PushToken" pt WHERE pt.user_id = w.recipient))
 ON CONFLICT (message_id,recipient_user_id) DO NOTHING;
 IF FOUND THEN PERFORM pg_notify('sync_changed','{"t":"ChatPushDelivery"}'); END IF;
 RETURN NEW;
END;
$function$;

-- Direct and task chats first, p_limit of them; when none is due, a group's, p_bulk_limit at once, which are delivered
-- together (below). p_private_only is for the lane that stays free while a large group is being told.
DROP FUNCTION public.claim_chat_push_delivery(integer);
CREATE FUNCTION public.claim_chat_push_delivery(
  p_limit integer DEFAULT 4, p_private_only boolean DEFAULT false, p_bulk_limit integer DEFAULT NULL
) RETURNS SETOF public."ChatPushDelivery" LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_bulk boolean;
BEGIN
 -- Bounded retention; no full-table cleanup in the send transaction.
 DELETE FROM public."ChatPushDelivery" WHERE id IN (
   SELECT id FROM public."ChatPushDelivery" WHERE completed_at < now() - interval '7 days'
   ORDER BY completed_at LIMIT 200 FOR UPDATE SKIP LOCKED);
 UPDATE public."ChatPushDelivery" SET status = 'expired', completed_at = now(), lease_id = NULL, lease_until = NULL
 WHERE id IN (SELECT id FROM public."ChatPushDelivery"
   WHERE ((status = 'pending' AND next_attempt_at <= now()) OR (status = 'leased' AND lease_until <= now()))
   AND (expires_at <= now() OR attempts >= 12) LIMIT 200 FOR UPDATE SKIP LOCKED);
 FOREACH v_bulk IN ARRAY CASE WHEN p_private_only THEN ARRAY[false] ELSE ARRAY[false, true] END LOOP
   RETURN QUERY WITH candidates AS (
     SELECT id FROM public."ChatPushDelivery"
     WHERE bulk = v_bulk
     AND ((status = 'pending' AND next_attempt_at <= now()) OR (status = 'leased' AND lease_until <= now()))
     AND expires_at > now() AND attempts < 12 ORDER BY next_attempt_at, id
     LIMIT CASE WHEN v_bulk THEN least(greatest(coalesce(p_bulk_limit, p_limit), 1), 50) ELSE least(greatest(p_limit, 1), 16) END
     FOR UPDATE SKIP LOCKED
   ) UPDATE public."ChatPushDelivery" j SET status = 'leased', attempts = attempts + 1,
     lease_id = gen_random_uuid(), lease_until = now() + interval '2 minutes'
   FROM candidates c WHERE j.id = c.id RETURNING j.*;
   IF FOUND THEN RETURN; END IF;
 END LOOP;
END $$;

-- read_chat_push_delivery and the recipient's phones, for many at once.
CREATE FUNCTION public.read_chat_push_deliveries(p_ids uuid[], p_leases uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'delivery', public.read_chat_push_delivery(j.id, x.lease),
    'registrations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'token', t.token, 'platform', t.platform, 'provider', t.provider))
      FROM public."PushToken" t WHERE t.user_id = j.recipient_user_id), '[]'::jsonb))), '[]'::jsonb)
  FROM unnest(p_ids, p_leases) x(id, lease) JOIN public."ChatPushDelivery" j ON j.id = x.id;
$$;

-- finish_chat_push_delivery for many at once: [{ id, lease, status, accepted }].
CREATE FUNCTION public.finish_chat_push_deliveries(p_results jsonb) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.finish_chat_push_delivery((r ->> 'id')::uuid, (r ->> 'lease')::uuid, r ->> 'status',
    ARRAY(SELECT a::uuid FROM jsonb_array_elements_text(r -> 'accepted') a))
  FROM jsonb_array_elements(p_results) r;
$$;
REVOKE ALL ON FUNCTION public.claim_chat_push_delivery(integer, boolean, integer), public.read_chat_push_deliveries(uuid[], uuid[]),
  public.finish_chat_push_deliveries(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_chat_push_delivery(integer, boolean, integer), public.read_chat_push_deliveries(uuid[], uuid[]),
  public.finish_chat_push_deliveries(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.group_chat_people(uuid, uuid[]), public.group_chat_blocked(uuid[], uuid[]),
  public.settle_group_chat_owner(uuid), public.create_group_chat(uuid, uuid, text, text, uuid[], integer),
  public.add_group_chat_members(uuid, uuid, uuid[], integer, text), public.remove_group_chat_member(uuid, uuid, uuid, text),
  public.rename_group_chat(uuid, uuid, text, text), public.close_group_chat(uuid, uuid), public.keep_group_chat_owner(),
  public.notify_chat_own_state() FROM PUBLIC, anon, authenticated;
-- The functions replaced above, as they were.
REVOKE ALL ON FUNCTION public.search_chat_messages(uuid, uuid[], text, timestamptz, uuid, integer),
  public.get_chat_message_context(uuid, uuid[], uuid, integer), public.get_chat_message_changes(uuid, uuid[], jsonb, jsonb, integer),
  public.get_chat_inbox_page(uuid, integer, timestamptz, text, timestamptz, text, uuid[]), public.increment_unread_count(),
  public.guard_chat_writer_binding(), public.capture_chat_push_delivery() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.group_chat_people(uuid, uuid[]), public.create_group_chat(uuid, uuid, text, text, uuid[], integer),
  public.add_group_chat_members(uuid, uuid, uuid[], integer, text), public.remove_group_chat_member(uuid, uuid, uuid, text),
  public.rename_group_chat(uuid, uuid, text, text), public.close_group_chat(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
