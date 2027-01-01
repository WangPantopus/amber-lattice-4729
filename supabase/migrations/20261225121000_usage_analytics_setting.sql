-- Backwards compatible: yes. Adds one column with a constant default to public."UserPrivacySettings"; nothing reads it yet.
--
-- "Share how I use Pantopus" (Settings, Privacy; the founder, December 25, 2026). Both phone apps have long said that
-- analytics is opt-in in Settings, and there was no such setting. Off is the default for everyone, also for the people who
-- are here already: nobody has been asked. While it is off, what an app reports about its own use is counted without the
-- account (backend/services/usageAnalytics.js) and nothing goes to an analytics service.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."UserPrivacySettings"
  ADD COLUMN IF NOT EXISTS usage_analytics boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public."UserPrivacySettings".usage_analytics IS
  'The person lets us link how they use the apps to their account. Off unless they turned it on.';

COMMIT;
