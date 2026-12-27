-- Backwards compatible: yes. Same table, same signatures; an API that still asks for four jobs at a time gets four.
-- A message to a group wrote one push job per member, then read and closed each one, even for people with no phone
-- registered or with pushes off. A busy room left the queue minutes behind, and everyone's pushes with it.
-- Now only a push that can be delivered (or a business's bell notice) is queued, and one claim may take sixteen.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
     AND public.chat_push_recipient_allowed(NEW.room_id, t.recipient, t.identity)
     AND NOT EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = NEW.user_id AND b.blocked_user_id IN (t.recipient,t.identity))
          OR (b.blocked_user_id = NEW.user_id AND b.blocker_user_id IN (t.recipient,t.identity)))
   ORDER BY t.recipient, t.business_notice, t.identity
 ), wanted AS (
   SELECT e.*, e.notifications_enabled IS DISTINCT FROM false AND mp.push_notifications IS DISTINCT FROM false
     AND NOT (r.type IN ('direct','gig') AND NEW.user_id = ANY(coalesce(np.chat_muted_user_ids,'{}'::uuid[]))) AS push_allowed
   FROM eligible e JOIN public."ChatRoom" r ON r.id = NEW.room_id
   LEFT JOIN public."MailPreferences" mp ON mp.user_id = e.recipient
   LEFT JOIN public."UserNotificationPreferences" np ON np.user_id = e.identity
 )
 INSERT INTO public."ChatPushDelivery"(message_id,recipient_user_id,identity_user_id,business_notice,push_allowed_at_send)
 SELECT NEW.id, w.recipient, w.identity, w.business_notice, w.push_allowed FROM wanted w
 -- A business's notice is written whether or not a push goes with it. Anyone else's row is only a push: with no phone
 -- registered, or pushes off for this chat, there is nothing to deliver.
 WHERE w.business_notice OR (w.push_allowed
   AND EXISTS (SELECT 1 FROM public."PushToken" pt WHERE pt.user_id = w.recipient))
 ON CONFLICT (message_id,recipient_user_id) DO NOTHING;
 IF FOUND THEN PERFORM pg_notify('sync_changed','{"t":"ChatPushDelivery"}'); END IF;
 RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_chat_push_delivery(p_limit integer DEFAULT 4)
 RETURNS SETOF "ChatPushDelivery"
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 -- Bounded retention; no full-table cleanup in the send transaction.
 DELETE FROM public."ChatPushDelivery" WHERE id IN (
   SELECT id FROM public."ChatPushDelivery" WHERE completed_at < now() - interval '7 days'
   ORDER BY completed_at LIMIT 200 FOR UPDATE SKIP LOCKED);
 UPDATE public."ChatPushDelivery" SET status = 'expired', completed_at = now(), lease_id = NULL, lease_until = NULL
 WHERE id IN (SELECT id FROM public."ChatPushDelivery"
   WHERE ((status = 'pending' AND next_attempt_at <= now()) OR (status = 'leased' AND lease_until <= now()))
   AND (expires_at <= now() OR attempts >= 12) LIMIT 200 FOR UPDATE SKIP LOCKED);
 RETURN QUERY WITH candidates AS (
   SELECT id FROM public."ChatPushDelivery"
   WHERE ((status = 'pending' AND next_attempt_at <= now()) OR (status = 'leased' AND lease_until <= now()))
   AND expires_at > now() AND attempts < 12 ORDER BY next_attempt_at, id
   LIMIT least(greatest(p_limit,1),16) FOR UPDATE SKIP LOCKED
 ) UPDATE public."ChatPushDelivery" j SET status = 'leased', attempts = attempts + 1,
   lease_id = gen_random_uuid(), lease_until = now() + interval '2 minutes'
 FROM candidates c WHERE j.id = c.id RETURNING j.*;
END;
$function$;

REVOKE ALL ON FUNCTION public.capture_chat_push_delivery() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_chat_push_delivery(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_chat_push_delivery(integer) TO service_role;

COMMIT;
