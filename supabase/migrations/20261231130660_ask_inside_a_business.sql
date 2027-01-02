-- Backwards compatible: yes. Three nullable columns on "AIConversation" without a default, two indexes that hold only the
-- new rows, and two functions. No existing row, policy or grant changes: every conversation there is now stays personal.
--
-- A conversation with Pantopus begun inside a business has no "user_id"; its person is "asked_by". Every server before this
-- one finds conversations by "user_id" alone (the list, the history, going on, deleting, suggestions), so after a rollback
-- it can't show one, go on with one or write to one. That is why "user_id" may be empty now: older servers always write it.
-- anon and authenticated have no grant on the table, so no client reads or writes "business_seat".
--
-- "business_user_id": the one business it was begun in; it goes with the business. What hangs on a conversation goes too
-- ("AgentRequest" and its steps, CASCADE) or lets go of it ("AIRequestLog", SET NULL).
-- "asked_by": whose it is; it goes with the person.
-- "business_seat": the person's place on the team when they last asked: {"seat_id", "role", "permissions"}. The server
-- closes the conversation when they have lost that place or one of those rights (services/ai/businessAsk.js).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."AIConversation"
  ADD COLUMN business_user_id uuid REFERENCES public."User"(id) ON DELETE CASCADE,
  ADD COLUMN asked_by uuid REFERENCES public."User"(id) ON DELETE CASCADE,
  ADD COLUMN business_seat jsonb,
  ALTER COLUMN user_id DROP NOT NULL;

-- Either the person's own, or begun in a business: never both, never neither.
ALTER TABLE public."AIConversation"
  ADD CONSTRAINT "AIConversation_whose_check" CHECK (
    (user_id IS NOT NULL AND num_nonnulls(business_user_id, asked_by, business_seat) = 0)
    OR (user_id IS NULL AND num_nulls(business_user_id, asked_by, business_seat) = 0 AND jsonb_typeof(business_seat) = 'object')
  );

-- The list of one person's conversations in one business; the business first, so that deleting it finds them too.
CREATE INDEX idx_ai_conversation_business
  ON public."AIConversation" (business_user_id, asked_by, updated_at DESC) WHERE business_user_id IS NOT NULL;
CREATE INDEX idx_ai_conversation_asked_by ON public."AIConversation" (asked_by) WHERE asked_by IS NOT NULL;

COMMENT ON COLUMN public."AIConversation".user_id IS
  'Whose own conversation this is. NULL for one begun inside a business, which older servers must not find; see asked_by.';
COMMENT ON COLUMN public."AIConversation".business_user_id IS
  'The business this conversation with Pantopus was begun in. NULL: the person''s own. Never changed afterwards.';
COMMENT ON COLUMN public."AIConversation".asked_by IS
  'The team member who asked inside the business. Only they see it. NULL for a person''s own conversation.';
COMMENT ON COLUMN public."AIConversation".business_seat IS
  'The server''s alone: seat_id, role and permissions the person had in the business at their last message. Written and checked by services/ai/businessAsk.js.';

-- Takes one turn inside a business before the model is asked: its row in "AIRequestLog", as 'reserved'. One at a time for a
-- person and for a business, so that several at once can't pass the limit together. Answered turns count, and those under
-- way; the turn's end writes its own status over 'reserved', and anything but 'ok' gives it back. One that never ended (a
-- server that stopped) counts for three minutes. Answers {"id"} or {"over": "person" | "business"}.
CREATE FUNCTION public.reserve_business_ask_turn(
  p_user_id uuid, p_business_id uuid, p_person_limit integer, p_business_limit integer, p_model text, p_prompt_version text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_endpoint text := 'business:' || p_business_id;
  v_since timestamptz := clock_timestamp() - interval '24 hours';
  v_under_way timestamptz := clock_timestamp() - interval '3 minutes';
  v_id uuid;
BEGIN
  -- Always the person first, then the business.
  PERFORM pg_advisory_xact_lock(hashtextextended('business_ask:person:' || p_user_id, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('business_ask:business:' || p_business_id, 0));
  IF (SELECT count(*) FROM "AIRequestLog" WHERE user_id = p_user_id AND endpoint LIKE 'business:%' AND created_at >= v_since
        AND (status = 'ok' OR (status = 'reserved' AND created_at >= v_under_way))) >= p_person_limit THEN
    RETURN jsonb_build_object('over', 'person');
  END IF;
  IF (SELECT count(*) FROM "AIRequestLog" WHERE endpoint = v_endpoint AND created_at >= v_since
        AND (status = 'ok' OR (status = 'reserved' AND created_at >= v_under_way))) >= p_business_limit THEN
    RETURN jsonb_build_object('over', 'business');
  END IF;
  INSERT INTO "AIRequestLog" (user_id, endpoint, model, prompt_version, status, created_at)
    VALUES (p_user_id, v_endpoint, p_model, p_prompt_version, 'reserved', clock_timestamp()) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id);
END $$;

-- The yes to a reply Pantopus got ready (a 'review_reply' card, "AgentStep"). The card is used once, for good: using it and
-- writing the reply are one step, so a second device, a second tap or a reply that was deleted since can't post it again.
-- `result.reply` holds what the card was made for: business_id, review_id, seat_id, text and `seen`, the review as it was.
-- Answers {"state"}: posted, same (this card's reply already stands), or why not: used, expired, changed, answered, gone.
CREATE FUNCTION public.post_review_reply_card(
  p_user_id uuid, p_card_id text, p_business_id uuid, p_review_id uuid, p_seat_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_card "AgentStep";
  v_review "Review";
  v_reply jsonb;
  v_now timestamptz := clock_timestamp();
  v_why text;
BEGIN
  SELECT * INTO v_card FROM "AgentStep"
    WHERE user_id = p_user_id AND idempotency_key = p_card_id AND type = 'proposal' AND name = 'review_reply' FOR UPDATE;
  v_reply := v_card.result -> 'reply';
  IF v_reply IS NULL OR v_reply ->> 'business_id' IS DISTINCT FROM p_business_id::text
     OR v_reply ->> 'review_id' IS DISTINCT FROM p_review_id::text OR v_reply ->> 'seat_id' IS DISTINCT FROM p_seat_id::text THEN
    RETURN jsonb_build_object('state', 'gone');
  END IF;
  SELECT * INTO v_review FROM "Review" WHERE id = p_review_id AND reviewee_id = p_business_id FOR UPDATE;
  IF v_card.status <> 'open' THEN
    IF v_card.status = 'done' AND v_review.owner_response = v_reply ->> 'text' THEN
      RETURN jsonb_build_object('state', 'same', 'owner_response', v_review.owner_response, 'owner_responded_at', v_review.owner_responded_at);
    END IF;
    RETURN jsonb_build_object('state', 'used');
  END IF;
  v_why := CASE
    WHEN v_review.id IS NULL THEN 'gone'
    WHEN v_card.expires_at <= v_now THEN 'expired'
    WHEN v_review.owner_response IS NOT NULL THEN 'answered'
    WHEN v_reply ->> 'seen' IS DISTINCT FROM
      md5(concat_ws(E'\n', v_review.rating, coalesce(v_review.comment, ''), coalesce(array_to_string(v_review.media_urls, E'\n'), ''))) THEN 'changed'
  END;
  IF v_why IS NOT NULL THEN
    UPDATE "AgentStep" SET status = 'dismissed', result = result || jsonb_build_object('closed', v_why), updated_at = v_now, done_at = v_now WHERE id = v_card.id;
    RETURN jsonb_build_object('state', v_why);
  END IF;
  UPDATE "Review" SET owner_response = v_reply ->> 'text', owner_responded_at = v_now, updated_at = v_now WHERE id = p_review_id;
  UPDATE "AgentStep" SET status = 'done', updated_at = v_now, done_at = v_now, result = result || jsonb_build_object('done',
    jsonb_build_array(jsonb_build_object('item_id', NULL, 'action_id', 'confirm', 'at', v_now, 'link', NULL))) WHERE id = v_card.id;
  RETURN jsonb_build_object('state', 'posted', 'owner_response', v_reply ->> 'text', 'owner_responded_at', v_now);
END $$;

REVOKE ALL ON FUNCTION public.reserve_business_ask_turn(uuid, uuid, integer, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.post_review_reply_card(uuid, text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_business_ask_turn(uuid, uuid, integer, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_review_reply_card(uuid, text, uuid, uuid, uuid) TO service_role;
COMMIT;
