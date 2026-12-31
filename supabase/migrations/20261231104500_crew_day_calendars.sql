-- Crew Day: Google and Outlook calendars for a team (docs/product/crew-day/README.md, D30).
-- Backwards compatible: yes. One server-only table beside "ConnectedCalendar", which has existed since migration 161 and is empty: the connection
-- and its sealed keys stay there. No code reads or writes it while the switch "calendar_sync" is off. After 20261231101900 (CrewDayTeam).
-- Way back: delete the "ConnectedCalendar" rows that are named here, then drop the trigger, its function and the table.
--
-- What is kept of a calendar is from when to when somebody is busy, and nothing else: there is no column for a title, a place, a reason or a guest.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."CrewDayCalendar" (
  calendar_id uuid PRIMARY KEY REFERENCES public."ConnectedCalendar"(id) ON DELETE CASCADE,
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  -- Whose time it is: this team's, or without one that of whoever connected it ("ConnectedCalendar".user_id).
  team_id uuid REFERENCES public."CrewDayTeam"(id) ON DELETE CASCADE,
  -- [[from, to], …] in UTC, as last read.
  busy jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(busy) = 'array'),
  -- When the reading began that `busy` is from. A slower, older one never writes over it.
  read_at timestamptz,
  tried_at timestamptz,
  token_expires_at timestamptz,
  -- The connecting that was finished last: the same answer when it comes twice.
  finished uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crew_day_calendar_business_idx ON public."CrewDayCalendar" (business_user_id);
CREATE INDEX crew_day_calendar_team_idx ON public."CrewDayCalendar" (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX crew_day_calendar_tried_idx ON public."CrewDayCalendar" (tried_at NULLS FIRST);

ALTER TABLE public."CrewDayCalendar" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayCalendar" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDayCalendar" TO service_role;

-- When the business or the team is deleted, the connection goes too, with its keys.
CREATE FUNCTION public.crew_day_calendar_gone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  DELETE FROM public."ConnectedCalendar" WHERE id = OLD.calendar_id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_calendar_gone() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER crew_day_calendar_gone
  AFTER DELETE ON public."CrewDayCalendar"
  FOR EACH ROW EXECUTE FUNCTION public.crew_day_calendar_gone();

COMMIT;
