-- Backwards compatible: yes. Existing check-backs and edits keep working.
-- No backfill. Paused order reminders keep their place until ended.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Serialize admissions to this person's five places. The count runs as a
-- separate statement after the lock, so it sees the preceding writer's commit.
-- AFTER also sees the other rows in a multi-row insert or reopen. A refusal
-- rolls back the entire statement, even if the caller loses the response.
CREATE FUNCTION public.guard_order_reminder_limit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
SET lock_timeout = '5s'
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.user_id = NEW.user_id
     AND OLD.kind = 'order_reminder' AND OLD.status = 'waiting' THEN
    RETURN NEW;
  END IF;
  -- A transaction-wide snapshot cannot refresh its count after a lock wait.
  IF current_setting('transaction_isolation') IN ('repeatable read', 'serializable') THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'Order reminder admission needs a fresh snapshot';
  END IF;
  PERFORM 1 FROM public."User" WHERE id = NEW.user_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'Order reminder owner unavailable';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public."AgentRequest"
    WHERE user_id = NEW.user_id AND kind = 'order_reminder'
      AND status = 'waiting' AND id <> NEW.id
    OFFSET 4
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'REMINDER_LIMIT';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_order_reminder_limit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_order_reminder_limit
AFTER INSERT OR UPDATE OF status, kind, user_id ON public."AgentRequest"
FOR EACH ROW WHEN (NEW.kind = 'order_reminder' AND NEW.status = 'waiting')
EXECUTE FUNCTION public.guard_order_reminder_limit();
COMMIT;
