-- A support case for a task: who at Pantopus has it, by when they answer, and which stop it is about (services/gigCases.js). GigIncident already keeps who reported
-- what, and how it ended; until now only no-shows were written there. The number of a case is made from its id, so nothing is kept for it.
--
-- Backwards compatible: yes. Three nullable columns and one partial index are added, no stored row is changed, and nothing that exists is rewritten. type and status
-- have no CHECK, so none is widened: a case has the type 'support_case', which no stored row has, and the three states that the table already knows. Row-level
-- security stays on without a policy: only the server reads this table.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."GigIncident"
 ADD COLUMN leg text CONSTRAINT "GigIncident_leg_check" CHECK (leg IN ('pickup', 'dropoff')),
 ADD COLUMN owner_user_id uuid CONSTRAINT "GigIncident_owner_user_id_fkey" REFERENCES public."User"(id) ON DELETE SET NULL,
 ADD COLUMN due_at timestamptz;

COMMENT ON COLUMN public."GigIncident".leg IS 'The stop a support case is about; NULL: the whole task.';
COMMENT ON COLUMN public."GigIncident".owner_user_id IS 'Who at Pantopus has this case. For staff only: the two people of the task read "Pantopus support".';
COMMENT ON COLUMN public."GigIncident".due_at IS 'By when Pantopus answers. Nothing happens by itself when it passes.';

-- One open case for each task, stop and person, also when the same button is pressed twice in one moment.
CREATE UNIQUE INDEX gig_incident_one_open_case ON public."GigIncident" (gig_id, reported_by, (coalesce(leg, '')))
 WHERE type = 'support_case' AND status = 'open';

COMMIT;
