-- Backwards compatible: yes. Additive only: one defaulted column on "MailPreferences". No existing column, row,
-- policy or privilege changes; a backend from before this change never reads or writes the new column, and every
-- existing row takes the default.
--
-- Wave E tier E3 (spec section 2, surface 4): the resident's own switch, "Earn from verified local mailers". It is on
-- by default and only means something where mailbox_earn_rewards is open for the person's area. Turned off, the
-- person still gets, reads, clips and redeems local offers; their reads just create no reward.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."MailPreferences"
  ADD COLUMN IF NOT EXISTS earn_from_local_mail boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public."MailPreferences".earn_from_local_mail IS
  'Wave E Earn opt-in: false = this person''s verified reads of local mail create no reward. Default true.';

COMMIT;
