-- Crew Day: the rain date a crew usually offers, kept with its saved template (docs/product/crew-day/README.md).
--
-- { days_after, window_start?, window_end? }: so many days after the visit, never a date. Without hours it is at the hours of the visit. NULL, as in every
-- template there is now, means that none was kept. The server checks the shape and the number each time it reads or writes one (services/crewDay/days.js,
-- keptRain and parseTemplateRain), and whoever opens a day from a template sends a real date, which passes the same checks as one typed by hand.
--
-- Backwards compatible: yes. One new column with no default, so nothing is rewritten. No other column, table, function, index or policy changes, and the table
-- stays closed to anon and authenticated. An older server neither reads nor writes it; a newer one works without it. An app that leaves it out keeps what
-- stands; only an explicit null takes it out.
-- The way back: ALTER TABLE public."CrewDayTemplate" DROP COLUMN rain; it loses only what crews kept here.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."CrewDayTemplate" ADD COLUMN IF NOT EXISTS rain jsonb;
COMMENT ON COLUMN public."CrewDayTemplate".rain IS
  'The rain date this crew usually offers: { days_after (1 to 14), window_start?, window_end? }. NULL: none. Checked by the server when it is used.';

COMMIT;
