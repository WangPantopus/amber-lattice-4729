-- Backwards compatible: yes. Takes back everything 20261224040000_autopilot_v2_foundation.sql added, at the
-- founder's direction (PR 6969 is reverted). No app or server code ever read or wrote any of it.
--
-- That file stays because databases that already ran it have it in their history, and a release refuses to run
-- when a migration it knows about is missing. A new database runs both and ends where it was before them.
--
-- It stops, and changes nothing, if one of the six tables holds a row: nothing was ever built that writes there.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  v_table text;
  v_rows bigint;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['AgentPermissionKey', 'AgentSpendMandate', 'AgentWatch', 'AgentAttempt',
    'DeliveryOutcome', 'MerchantInquiry']
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', v_table) INTO v_rows;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'Autopilot undo stopped: % holds % row(s)', v_table, v_rows;
    END IF;
  END LOOP;
END;
$$;

-- The links from the assistant's own tables, and the rule columns that came with them.
ALTER TABLE public."AgentRequest"
  DROP COLUMN watch_id,
  DROP COLUMN attempt_id;
ALTER TABLE public."AgentRule"
  DROP COLUMN mandate_id,
  DROP COLUMN requires_review_before_resume,
  DROP COLUMN paused_missing_keys,
  DROP COLUMN practice_summary;

-- The functions, the six tables (their indexes, trigger and grants go with them) and the trigger's function.
DROP FUNCTION public.reserve_mandate_spend(uuid, uuid, integer, uuid, boolean);
DROP FUNCTION public.release_mandate_spend(uuid);
DROP TABLE public."MerchantInquiry", public."DeliveryOutcome", public."AgentAttempt", public."AgentWatch",
  public."AgentSpendMandate", public."AgentPermissionKey";
DROP FUNCTION public.merchant_inquiry_guard();

-- The columns on the notification choices and on what the assistant remembers.
ALTER TABLE public."UserNotificationPreferences"
  DROP COLUMN week_plan_enabled,
  DROP COLUMN week_plan_day,
  DROP COLUMN week_plan_time,
  DROP COLUMN week_plan_kinds,
  DROP COLUMN week_plan_email_enabled,
  DROP COLUMN morning_brief_push_mode,
  DROP COLUMN time_value_cents_per_hour,
  DROP COLUMN priority_weights,
  DROP COLUMN autopilot_paused_at;
ALTER TABLE public."AgentMemoryItem"
  DROP CONSTRAINT agent_memory_suggested_not_sensitive,
  DROP COLUMN pillar,
  DROP COLUMN provenance;

-- The allowed values as 20261022200000_assistant_agent_rules.sql left them.
ALTER TABLE public."AgentRequest" DROP CONSTRAINT "AgentRequest_origin_check";
ALTER TABLE public."AgentRequest" ADD CONSTRAINT "AgentRequest_origin_check"
  CHECK (origin IN ('chat', 'nudge', 'follow_up', 'rule'));
ALTER TABLE public."AgentStep" DROP CONSTRAINT "AgentStep_type_check";
ALTER TABLE public."AgentStep" ADD CONSTRAINT "AgentStep_type_check"
  CHECK (type IN ('tool', 'proposal', 'notify', 'action'));
ALTER TABLE public."AgentStep" DROP CONSTRAINT "AgentStep_check";
ALTER TABLE public."AgentStep" ADD CONSTRAINT "AgentStep_check" CHECK (
  (type = 'tool' AND status IN ('ok', 'error'))
  OR (type = 'proposal' AND status IN ('open', 'done', 'dismissed'))
  OR (type = 'notify' AND status IN ('sent', 'held', 'dropped'))
  OR (type = 'action' AND status IN ('done', 'error'))
);
ALTER TABLE public."AgentRule" DROP CONSTRAINT "AgentRule_paused_reason_check";
ALTER TABLE public."AgentRule" ADD CONSTRAINT "AgentRule_paused_reason_check"
  CHECK (paused_reason IS NULL OR paused_reason IN ('nobody_came', 'cannot_post', 'ended', 'member_left'));

DELETE FROM public."FeatureFlag"
WHERE flag_name IN ('autopilot_week_plan', 'autopilot_keys', 'autopilot_merchant_inquiry', 'autopilot_spend_mandate');

COMMIT;
