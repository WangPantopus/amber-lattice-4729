-- Backwards compatible: yes. One more table on the existing change signal, ids only; an API that doesn't know it
-- ignores it. Every API process remembers for a minute whether two people are across a block. A block made through
-- another process now clears that at once, so reactions, edits, typing and uploads stop with it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TRIGGER sync_changed AFTER INSERT OR UPDATE OR DELETE ON public."UserBlock"
  FOR EACH ROW EXECUTE FUNCTION public.notify_sync_changed('u=blocker_user_id', 'b=blocked_user_id');

COMMIT;
