BEGIN;

-- Backwards compatible: yes. "Hide this chat" (founder, December 26, 2026): a person takes a chat with one person out of
-- their own list. It comes back by itself, with everything in it, when a new message arrives. Nobody else is told, and
-- the other person's side doesn't change.
--
-- One column says since when; the chat list leaves the chat out while nothing newer is in it. Hiding also clears its
-- unread count, without a read receipt, and a second column keeps it for Undo. The released apps keep working: they get
-- a list without the hidden chats, and their search finds them.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."ChatParticipant" ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
ALTER TABLE public."ChatParticipant" ADD COLUMN IF NOT EXISTS hidden_unread integer;
COMMENT ON COLUMN public."ChatParticipant".hidden_unread IS 'The unread count hiding the chat cleared, for Undo.';
COMMENT ON COLUMN public."ChatParticipant".hidden_at IS 'When this person hid the chat from their own list; it shows again once a newer message is in it.';

-- As 20261224233000 left it (nothing on dev has changed it since), with the chats this person hid left out.
CREATE OR REPLACE FUNCTION public.get_chat_inbox_page(p_user_id uuid, p_limit integer, p_before_at timestamp with time zone, p_before_key text, p_since timestamp with time zone, p_query text, p_matching_people uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
WITH rooms AS MATERIALIZED (
  SELECT r.*, p.unread_count, p.history_from, p.hidden_at,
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
    jsonb_build_object('message', left(m.message, 100), 'type', m.type, 'attachments', m.attachments, 'user_id', m.user_id) AS preview,
    CASE WHEN r.type IN ('direct', 'gig') THEN 'conversation:' || r.other_id::text ELSE 'room:' || r.id::text END AS entry_key,
    CASE WHEN r.type IN ('direct', 'gig') THEN coalesce(m.created_at, 'epoch'::timestamptz)
      ELSE coalesce(m.created_at, r.updated_at, r.created_at, 'epoch'::timestamptz) END AS sort_at
  FROM rooms r
  LEFT JOIN LATERAL (
    SELECT id, user_id, message, type, attachments, created_at FROM public."ChatMessage"
    WHERE room_id = r.id AND deleted = false AND (r.history_from IS NULL OR created_at >= r.history_from) ORDER BY created_at DESC, id DESC LIMIT 1
  ) m ON true
  WHERE r.type NOT IN ('direct', 'gig') OR r.other_id IS NOT NULL
), grouped AS MATERIALIZED (
  SELECT entry_key, max(other_id::text)::uuid AS other_id,
    array_agg(id ORDER BY id) AS room_ids,
    sum(coalesce(unread_count, 0)) AS total_unread,
    coalesce(sum(unread_count) FILTER (WHERE notifications_enabled),0) AS unmuted_unread,
    bool_or(notifications_enabled IS DISTINCT FROM false) AS notifications_enabled,
    max(message_at) AS last_message_at, max(sort_at) AS sort_at, max(changed_at) AS changed_at,
    -- Hidden by this person, and nothing came since. Never one with something unread in it: a message that came in just as
    -- it was hidden is counted, so its chat shows.
    coalesce(max(hidden_at) >= coalesce(max(message_at), 'epoch'::timestamptz), false)
      AND coalesce(sum(unread_count), 0) = 0 AS hidden
  FROM previews GROUP BY entry_key
), matching AS (
  -- A search still finds a hidden chat, and a list that asks what changed is told that it was hidden.
  SELECT * FROM grouped c WHERE (p_query IS NOT NULL OR p_since IS NOT NULL OR NOT c.hidden) AND (p_since IS NULL OR c.changed_at > p_since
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
    CASE WHEN c.other_id IS NULL THEN to_jsonb(r) - ARRAY['unread_count','notifications_enabled','changed_at','other_id','history_from','hidden_at'] END AS room,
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
  'total', (SELECT count(*) FROM grouped WHERE NOT hidden),
  'totalUnread', coalesce((SELECT sum(total_unread) FROM grouped), 0),
  'totalUnmutedUnread', coalesce((SELECT sum(unmuted_unread) FROM grouped), 0),
  'hasMore', (SELECT count(*) > least(greatest(p_limit, 1), 500) FROM matching)
);
$function$;

REVOKE ALL ON FUNCTION public.get_chat_inbox_page(uuid, integer, timestamptz, text, timestamptz, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_chat_inbox_page(uuid, integer, timestamptz, text, timestamptz, text, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
