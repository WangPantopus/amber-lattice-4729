-- Backwards compatible: yes. Existing clients and workers keep their original rows.
-- A one-time check-back worker claims every due follow_up, even if it cannot
-- handle a recurring order. Keep those requests invisible to older workers.
-- Retain every existing origin and the shared waiting-row index.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."AgentRequest"
  DROP CONSTRAINT "AgentRequest_origin_check",
  ADD CONSTRAINT "AgentRequest_origin_check" CHECK (
    origin IN ('chat', 'nudge', 'follow_up', 'rule', 'week_plan', 'watch', 'month_plan')
    OR (origin = 'order_reminder'
        AND kind IS NOT DISTINCT FROM 'order_reminder'
        AND due_at IS NOT NULL
        AND (subject ->> 'type') IS NOT DISTINCT FROM 'order')
  );

COMMIT;
