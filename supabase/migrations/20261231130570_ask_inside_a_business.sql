-- Backwards compatible: yes. Two nullable columns on "AIConversation" without a default, and one index that holds only
-- the new rows. No existing row, column, policy or grant changes: every conversation there is now stays personal (NULL).
-- Deployed servers and apps don't name the columns. They read the table through the API alone: anon and authenticated
-- have no grant on it, so no client reads or writes "business_seat".
--
-- "business_user_id": the one business a conversation with Pantopus was begun in. NULL is the person's own. It goes with
-- the business (CASCADE, never SET NULL: what was said inside a business must not turn up among personal conversations).
-- What hangs on a conversation goes too ("AgentRequest" and its steps, CASCADE) or lets go of it ("AIRequestLog", SET NULL).
-- "business_seat": the person's place on the team when they last asked: {"seat_id", "role", "permissions"}. The server
-- closes the conversation when they have lost that place or one of those rights (services/ai/businessAsk.js).
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."AIConversation"
  ADD COLUMN IF NOT EXISTS business_user_id uuid REFERENCES public."User"(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS business_seat jsonb;

ALTER TABLE public."AIConversation"
  ADD CONSTRAINT "AIConversation_business_seat_check" CHECK (
    (business_user_id IS NULL) = (business_seat IS NULL)
    AND (business_seat IS NULL OR jsonb_typeof(business_seat) = 'object')
  );

-- The list of one person's conversations in one business; the business first, so that deleting it finds them too.
CREATE INDEX IF NOT EXISTS idx_ai_conversation_business
  ON public."AIConversation" (business_user_id, user_id, updated_at DESC) WHERE business_user_id IS NOT NULL;

COMMENT ON COLUMN public."AIConversation".business_user_id IS
  'The business this conversation with Pantopus was begun in. NULL: the person''s own. Never changed afterwards.';
COMMENT ON COLUMN public."AIConversation".business_seat IS
  'The server''s alone: seat_id, role and permissions the person had in the business at their last message. Written and checked by services/ai/businessAsk.js.';
