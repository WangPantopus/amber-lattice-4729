-- Backwards compatible: yes. gig_id may be empty for one new type only, one nullable column and one index on it are added, and no stored row changes:
-- every row there is has a task, so both checks hold for it. Row-level security stays on without a policy, and only the service role has rights on the
-- table, so nobody but the server reads these rows.
--
-- Money whose owner or outcome nobody knows: who on staff has it, and how it ended (backend/services/moneyCases.js). What is unresolved is read from the
-- payments, refunds and withdrawals themselves each time; only what a person did about it, and what Stripe told us about a payment that we don't know,
-- is kept here. It can't be kept on the payment: several money paths write its whole metadata. An invoice, a shop payment or a withdrawal has no task.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigIncident"
  ALTER COLUMN gig_id DROP NOT NULL,
  ADD COLUMN subject text,
  ADD CONSTRAINT "GigIncident_gig_or_money_check" CHECK (gig_id IS NOT NULL OR type = 'money_case') NOT VALID,
  ADD CONSTRAINT "GigIncident_subject_check" CHECK ((type = 'money_case') = (subject IS NOT NULL)) NOT VALID;
ALTER TABLE public."GigIncident" VALIDATE CONSTRAINT "GigIncident_gig_or_money_check";
ALTER TABLE public."GigIncident" VALIDATE CONSTRAINT "GigIncident_subject_check";

COMMENT ON COLUMN public."GigIncident".subject IS 'What a money_case is about: payment:<id>, withdrawal:<wallet entry>, refund:<request>, event:<webhook row> or intent:<Stripe payment>. Empty for every other type.';

-- One row for each, also when two people press at once.
CREATE UNIQUE INDEX gig_incident_money_subject ON public."GigIncident" (subject) WHERE subject IS NOT NULL;

COMMIT;
