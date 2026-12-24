-- Backwards compatible: yes. Voice calls between two people (started from their one-to-one chat). No new table: a call is
-- one "ChatMessage" of type 'system' in the pair's direct room, whose metadata holds the call's state. Apps that don't
-- know calls show its text ("Voice call, 4 min", "Missed voice call"). Adds one small partial index, one column on
-- "PushToken" (false for every existing row) and server-only functions. Nothing existing changes.
--
-- metadata: { kind: 'voice_call', v: 1, media: 'audio', state: ringing | active | ended,
--             outcome: answered | missed | cancelled | declined | busy | failed (once ended),
--             caller_id, callee_id, caller_endpoint, callee_endpoint, started_at, answered_at, ended_at, seconds }
-- An endpoint is one device's id for one call. Call descriptions (SDP, ICE) and audio are never stored.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only calls going on now: a handful of rows, whatever the size of the table.
CREATE INDEX chat_message_live_voice_call ON public."ChatMessage" (created_at)
  WHERE type = 'system' AND metadata ->> 'kind' = 'voice_call' AND metadata ->> 'state' IN ('ringing', 'active');

-- This installation can take a call (services/calls/callPush.js). An iPhone's PushKit token is a row of its own, with
-- provider 'apns_voip', which ordinary notices never use.
ALTER TABLE public."PushToken" ADD COLUMN voice_calls boolean NOT NULL DEFAULT false;

-- Every change to a call holds both people, in one order, so "busy", two people calling each other at once and two
-- devices answering each have a single winner. Always taken before any row or room lock.
CREATE FUNCTION public.voice_call_lock(p_a uuid, p_b uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('voice-call:' || least(p_a::text, p_b::text), 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('voice-call:' || greatest(p_a::text, p_b::text), 0));
END;
$$;

-- Calls going on now, of one person or of everyone (the sweep).
CREATE FUNCTION public.voice_calls_live(p_user uuid DEFAULT NULL) RETURNS SETOF public."ChatMessage"
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.* FROM public."ChatMessage" m
  WHERE m.type = 'system' AND m.metadata ->> 'kind' = 'voice_call' AND m.metadata ->> 'state' IN ('ringing', 'active')
    AND (p_user IS NULL OR p_user::text IN (m.metadata ->> 'caller_id', m.metadata ->> 'callee_id'))
  ORDER BY m.created_at;
$$;

-- What the person called chose about notices, as chat pushes read it (capture_chat_push_delivery): a muted conversation
-- doesn't ring at all, and with push off only an open app rings.
CREATE FUNCTION public.voice_call_choices(p_room uuid, p_caller uuid, p_callee uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('rings', rings, 'push', rings AND push) FROM (SELECT
    coalesce((SELECT cp.notifications_enabled FROM public."ChatParticipant" cp
      WHERE cp.room_id = p_room AND cp.user_id = p_callee), true)
    AND NOT coalesce((SELECT p_caller = ANY (np.chat_muted_user_ids) FROM public."UserNotificationPreferences" np
      WHERE np.user_id = p_callee), false) AS rings,
    coalesce((SELECT mp.push_notifications FROM public."MailPreferences" mp WHERE mp.user_id = p_callee), true) AS push) c;
$$;

-- A call this person muted: their devices stay quiet, so it doesn't make them busy either.
CREATE FUNCTION public.voice_call_rings_silently(p_row public."ChatMessage", p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p_row.metadata ->> 'state' = 'ringing' AND p_row.metadata ->> 'callee_id' = p_user::text
    AND NOT (public.voice_call_choices(p_row.room_id, p_row.user_id, p_user) ->> 'rings')::boolean;
$$;

-- Tells every API process, with the commit.
CREATE FUNCTION public.voice_call_announce(p_row public."ChatMessage") RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT pg_notify('sync_changed', jsonb_build_object('t', 'VoiceCall', 'c', p_row.id, 'r', p_row.room_id,
    'u', p_row.metadata ->> 'caller_id', 'q', p_row.metadata ->> 'callee_id', 's', p_row.metadata ->> 'state')::text);
$$;

-- A call counts as unread only once it was missed. The insert's own trigger counted the new row, so a call that starts
-- ringing takes that back, and a missed one puts it back unless the person has read past it.
CREATE FUNCTION public.voice_call_count_unread(p_row public."ChatMessage", p_change integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public."ChatParticipant" p SET unread_count = greatest(0, coalesce(p.unread_count, 0) + p_change)
  WHERE p.room_id = p_row.room_id AND p.user_id = (p_row.metadata ->> 'callee_id')::uuid AND p.is_active
    AND ((p.last_read_message_at IS NULL AND (p.last_read_at IS NULL OR p_row.created_at > p.last_read_at))
      OR (p_row.created_at, p_row.id) >
        (p.last_read_message_at, coalesce(p.last_read_message_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)));
$$;

-- "Missed voice call" goes out as a chat push, through the same durable queue and the same choices, and like one only
-- where there is a phone to take it (capture_chat_push_delivery).
CREATE FUNCTION public.voice_call_queue_missed_push(p_row public."ChatMessage") RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_callee uuid := (p_row.metadata ->> 'callee_id')::uuid;
BEGIN
  IF NOT public.chat_push_recipient_allowed(p_row.room_id, v_callee, v_callee)
    OR NOT (public.voice_call_choices(p_row.room_id, p_row.user_id, v_callee) ->> 'push')::boolean
    OR NOT EXISTS (SELECT 1 FROM public."PushToken" pt WHERE pt.user_id = v_callee AND pt.provider IS DISTINCT FROM 'apns_voip') THEN
    RETURN;
  END IF;
  INSERT INTO public."ChatPushDelivery" (message_id, recipient_user_id, identity_user_id, business_notice, push_allowed_at_send)
  VALUES (p_row.id, v_callee, v_callee, false, true)
  ON CONFLICT (message_id, recipient_user_id) DO NOTHING;
  IF FOUND THEN PERFORM pg_notify('sync_changed', '{"t":"ChatPushDelivery"}'); END IF;
END;
$$;

CREATE FUNCTION public.voice_call_length(p_seconds integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN p_seconds < 60 THEN p_seconds || ' sec'
    WHEN p_seconds < 3600 THEN p_seconds / 60 || ' min'
    WHEN (p_seconds % 3600) / 60 = 0 THEN p_seconds / 3600 || ' hr'
    ELSE p_seconds / 3600 || ' hr ' || (p_seconds % 3600) / 60 || ' min' END;
$$;

-- Ends a call its caller has locked. Internal: voice_call_start and voice_call_finish decide the outcome.
CREATE FUNCTION public.voice_call_close(p_row public."ChatMessage", p_outcome text, p_ended_at timestamptz DEFAULT NULL)
RETURNS public."ChatMessage" LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_row public."ChatMessage";
  v_answered timestamptz := (p_row.metadata ->> 'answered_at')::timestamptz;
  v_ended timestamptz := least(clock_timestamp(), coalesce(p_ended_at, clock_timestamp()));
  v_seconds integer;
BEGIN
  v_ended := greatest(v_ended, coalesce(v_answered, (p_row.metadata ->> 'started_at')::timestamptz));
  v_seconds := CASE WHEN v_answered IS NULL THEN NULL ELSE round(extract(epoch FROM v_ended - v_answered))::integer END;
  UPDATE public."ChatMessage" SET
    message = CASE p_outcome
      WHEN 'answered' THEN 'Voice call, ' || public.voice_call_length(v_seconds)
      WHEN 'declined' THEN 'Voice call, declined'
      WHEN 'failed' THEN 'Voice call, couldn''t connect'
      ELSE 'Missed voice call' END,
    metadata = jsonb_strip_nulls(metadata || jsonb_build_object('state', 'ended', 'outcome', p_outcome,
      'ended_at', to_jsonb(v_ended), 'seconds', CASE WHEN p_outcome = 'answered' THEN v_seconds END))
  WHERE id = p_row.id RETURNING * INTO v_row;
  IF p_outcome IN ('missed', 'cancelled', 'busy') THEN
    PERFORM public.voice_call_count_unread(v_row, 1);
    PERFORM public.voice_call_queue_missed_push(v_row);
  END IF;
  PERFORM public.voice_call_announce(v_row);
  RETURN v_row;
END;
$$;

-- Starts a call. Answers { result, call, rings, push }:
--   ringing    the call was written and the other person's devices should ring (as rings and push say)
--   theirs     the other person is calling this one right now: answer `call` instead
--   busy       the other person is on a call; a missed call was written
--   self_busy  this person is already on a call (`call`)
--   too_many   too many unanswered calls to this person in ten minutes; nothing was written
-- Who may call whom is services/calls/callAccess.js; a block that commits meanwhile is refused by the insert's own
-- trigger (direct_message_block_admission).
CREATE FUNCTION public.voice_call_start(p_room uuid, p_caller uuid, p_callee uuid, p_endpoint uuid,
  p_ring_seconds integer DEFAULT 45, p_unanswered_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  v_row public."ChatMessage";
  v_live public."ChatMessage";
  v_now timestamptz;
  v_busy boolean;
BEGIN
  PERFORM public.voice_call_lock(p_caller, p_callee);
  v_now := clock_timestamp();
  FOR v_live IN SELECT * FROM public.voice_calls_live(p_caller) LOOP
    IF v_live.metadata ->> 'state' = 'ringing'
      AND (v_live.metadata ->> 'started_at')::timestamptz < v_now - make_interval(secs => p_ring_seconds + 15) THEN
      CONTINUE; -- its time is over; the sweep closes it
    END IF;
    IF v_live.metadata ->> 'state' = 'ringing' AND v_live.metadata ->> 'caller_id' = p_callee::text THEN
      RETURN jsonb_build_object('result', 'theirs', 'call', to_jsonb(v_live));
    END IF;
    CONTINUE WHEN public.voice_call_rings_silently(v_live, p_caller);
    RETURN jsonb_build_object('result', 'self_busy', 'call', to_jsonb(v_live));
  END LOOP;

  IF (SELECT count(*) FROM public."ChatMessage" m WHERE m.room_id = p_room AND m.deleted = false
      AND m.created_at > v_now - interval '10 minutes' AND m.type = 'system' AND m.user_id = p_caller
      AND m.metadata ->> 'kind' = 'voice_call' AND m.metadata ->> 'answered_at' IS NULL) >= p_unanswered_limit THEN
    RETURN jsonb_build_object('result', 'too_many');
  END IF;

  v_busy := EXISTS (SELECT 1 FROM public.voice_calls_live(p_callee) l
    WHERE l.metadata ->> 'state' = 'active'
      OR ((l.metadata ->> 'started_at')::timestamptz >= v_now - make_interval(secs => p_ring_seconds + 15)
        AND NOT public.voice_call_rings_silently(l, p_callee)));

  INSERT INTO public."ChatMessage" (room_id, user_id, type, message, metadata)
  VALUES (p_room, p_caller, 'system', 'Voice call', jsonb_build_object('kind', 'voice_call', 'v', 1, 'media', 'audio',
    'state', 'ringing', 'caller_id', p_caller, 'callee_id', p_callee, 'caller_endpoint', p_endpoint, 'started_at', to_jsonb(v_now)))
  RETURNING * INTO v_row;
  -- The conversation moves up both people's lists.
  UPDATE public."ChatRoom" SET updated_at = v_now WHERE id = p_room;
  PERFORM public.voice_call_count_unread(v_row, -1);
  IF v_busy THEN
    v_row := public.voice_call_close(v_row, 'busy');
    RETURN jsonb_build_object('result', 'busy', 'call', to_jsonb(v_row));
  END IF;
  PERFORM public.voice_call_announce(v_row);
  RETURN jsonb_build_object('result', 'ringing', 'call', to_jsonb(v_row))
    || public.voice_call_choices(p_room, p_caller, p_callee);
END;
$$;

-- One device of the person called takes the call. Answers { result: answered | elsewhere | over, call }. The same device
-- asking again (a lost reply) gets the same answer.
CREATE FUNCTION public.voice_call_answer(p_call uuid, p_user uuid, p_endpoint uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE v_row public."ChatMessage";
BEGIN
  SELECT * INTO v_row FROM public."ChatMessage" WHERE id = p_call AND type = 'system' AND metadata ->> 'kind' = 'voice_call';
  IF NOT FOUND OR v_row.metadata ->> 'callee_id' <> p_user::text THEN RETURN NULL; END IF;
  PERFORM public.voice_call_lock((v_row.metadata ->> 'caller_id')::uuid, p_user);
  SELECT * INTO v_row FROM public."ChatMessage" WHERE id = p_call FOR UPDATE;
  IF v_row.metadata ->> 'state' = 'ringing' THEN
    UPDATE public."ChatMessage" SET metadata = metadata || jsonb_build_object('state', 'active',
      'callee_endpoint', p_endpoint, 'answered_at', to_jsonb(clock_timestamp()))
    WHERE id = p_call RETURNING * INTO v_row;
    PERFORM public.voice_call_announce(v_row);
    RETURN jsonb_build_object('result', 'answered', 'call', to_jsonb(v_row));
  END IF;
  RETURN jsonb_build_object('call', to_jsonb(v_row), 'result', CASE
    WHEN v_row.metadata ->> 'state' = 'active' AND v_row.metadata ->> 'callee_endpoint' = p_endpoint::text THEN 'answered'
    WHEN v_row.metadata ? 'callee_endpoint' THEN 'elsewhere' ELSE 'over' END);
END;
$$;

-- Ends a call. By a person: p_user with the device's p_endpoint, p_reason 'end' or 'failed' (it never connected).
-- By the server: p_user null. While it rings: p_reason 'timeout' (nobody answered), 'caller_gone' or 'refused' (they may no
-- longer call each other). Once answered: 'lost' (nobody is on it any more). Each acts only then: a timer that fires as the
-- call is answered changes nothing. Answers { result: ended | already | elsewhere, call }; null when it isn't this
-- person's call. Once it is answered, only the two devices on it can end it: another device that still rings can't.
CREATE FUNCTION public.voice_call_finish(p_call uuid, p_user uuid, p_endpoint uuid, p_reason text,
  p_ended_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE v_row public."ChatMessage"; v_is_caller boolean;
BEGIN
  SELECT * INTO v_row FROM public."ChatMessage" WHERE id = p_call AND type = 'system' AND metadata ->> 'kind' = 'voice_call';
  IF NOT FOUND OR (p_user IS NOT NULL AND p_user::text NOT IN (v_row.metadata ->> 'caller_id', v_row.metadata ->> 'callee_id')) THEN
    RETURN NULL;
  END IF;
  PERFORM public.voice_call_lock((v_row.metadata ->> 'caller_id')::uuid, (v_row.metadata ->> 'callee_id')::uuid);
  SELECT * INTO v_row FROM public."ChatMessage" WHERE id = p_call FOR UPDATE;
  v_is_caller := v_row.metadata ->> 'caller_id' = p_user::text;
  IF p_user IS NULL AND (p_reason = 'lost') IS DISTINCT FROM (v_row.metadata ->> 'state' = 'active') THEN
    RETURN jsonb_build_object('result', 'already', 'call', to_jsonb(v_row));
  END IF;

  IF v_row.metadata ->> 'state' = 'ringing' THEN
    v_row := public.voice_call_close(v_row, CASE
      WHEN p_reason = 'refused' THEN 'failed'
      WHEN p_user IS NULL AND p_reason = 'timeout' THEN 'missed'
      WHEN p_user IS NULL OR v_is_caller THEN 'cancelled'
      ELSE 'declined' END);
    RETURN jsonb_build_object('result', 'ended', 'call', to_jsonb(v_row));
  END IF;
  IF v_row.metadata ->> 'state' = 'ended' THEN
    RETURN jsonb_build_object('result', 'already', 'call', to_jsonb(v_row));
  END IF;
  IF p_user IS NOT NULL AND p_endpoint::text IS DISTINCT FROM
    (v_row.metadata ->> (CASE WHEN v_is_caller THEN 'caller_endpoint' ELSE 'callee_endpoint' END)) THEN
    RETURN jsonb_build_object('result', 'elsewhere', 'call', to_jsonb(v_row));
  END IF;
  v_row := public.voice_call_close(v_row, CASE WHEN p_reason IN ('failed', 'refused') THEN 'failed' ELSE 'answered' END, p_ended_at);
  RETURN jsonb_build_object('result', 'ended', 'call', to_jsonb(v_row));
END;
$$;

REVOKE ALL ON FUNCTION public.voice_call_lock(uuid, uuid), public.voice_calls_live(uuid),
  public.voice_call_choices(uuid, uuid, uuid), public.voice_call_rings_silently(public."ChatMessage", uuid),
  public.voice_call_announce(public."ChatMessage"),
  public.voice_call_count_unread(public."ChatMessage", integer), public.voice_call_queue_missed_push(public."ChatMessage"),
  public.voice_call_length(integer), public.voice_call_close(public."ChatMessage", text, timestamptz),
  public.voice_call_start(uuid, uuid, uuid, uuid, integer, integer), public.voice_call_answer(uuid, uuid, uuid),
  public.voice_call_finish(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voice_calls_live(uuid), public.voice_call_choices(uuid, uuid, uuid),
  public.voice_call_start(uuid, uuid, uuid, uuid, integer, integer), public.voice_call_answer(uuid, uuid, uuid),
  public.voice_call_finish(uuid, uuid, uuid, text, timestamptz) TO service_role;
COMMIT;
