-- Backwards compatible: yes. One additive nullable column; existing rows read NULL (never asked). Older apps neither
-- read nor write it, so their Today is unchanged.
-- The long brief on Today's At home (founder, December 4, 2026): what the household wants its brief to watch for,
-- asked once per account in context, as the morning-briefing opt-in is (162_daily_briefing_prompt.sql).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."UserNotificationPreferences"
  ADD COLUMN IF NOT EXISTS brief_interests jsonb;

ALTER TABLE public."UserNotificationPreferences"
  ADD CONSTRAINT user_notification_preferences_brief_interests_object
  CHECK (brief_interests IS NULL OR jsonb_typeof(brief_interests) = 'object');

COMMENT ON COLUMN public."UserNotificationPreferences".brief_interests IS
  'What Today''s brief watches for: { "kids": ["under_5"|"school_age"|"teens"], "roads": [road names], "outdoors": bool, "pets": bool, "government": bool, "asked_at": ISO time }. NULL means never asked; "Not now" saves only asked_at, so the question is asked once per account.';

COMMIT;
