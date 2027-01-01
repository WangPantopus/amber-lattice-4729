-- Backwards compatible: yes. One small index; no table, column, row, function or policy changes.
--
-- The assistant's jobs ask every few minutes whether anyone has paused everything (backend/services/ai/pauses.js), also
-- while nobody has. The index holds only the people who have, so the answer doesn't read everyone's preferences.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS user_notification_preferences_paused_idx
  ON public."UserNotificationPreferences" (autopilot_paused_at)
  WHERE autopilot_paused_at IS NOT NULL;

COMMIT;
