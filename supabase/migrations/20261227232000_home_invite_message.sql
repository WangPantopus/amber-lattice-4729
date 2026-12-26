BEGIN;

-- Backwards compatible: yes. An invitation to a home keeps the inviter's own words.
--
-- Whoever invites somebody can add a few words. Only the email said them; the page the email leads to and the apps
-- did not. They are kept with the invitation, for the invited person's page, and go out again when it is sent again.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."HomeInvite"
  ADD COLUMN IF NOT EXISTS message text CHECK (message IS NULL OR length(message) <= 2000);

COMMENT ON COLUMN public."HomeInvite".message IS 'The inviter''s own words, shown to whoever holds the invitation''s link.';

COMMIT;
