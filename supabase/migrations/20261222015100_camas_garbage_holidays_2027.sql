-- Backwards compatible: yes. Data only (no schema change).
--
-- Camas garbage around the 2027 holidays, from the City of Camas 2027 garbage
-- calendar (read 2026-12-21; the city's news page says the same):
--   * New Year's Day, Friday January 1: collected Saturday, January 2.
--   * Thanksgiving, Thursday November 25: collected Friday, November 26.
--   * The day after, Friday November 26: collected Saturday, November 27.
-- From 2027 the city moves garbage only for New Year's Day, Thanksgiving and
-- Christmas. Veterans Day is a normal day, and Christmas 2027 is a Saturday,
-- so neither gets a row.
--
-- 20261006084259 drafted the January 1 row as Monday, January 4, and
-- 20261006185443 left it 'unverified' until the city published this calendar.
-- It is corrected here and marked 'official', so the pickup moves and the
-- evening reminder follows it.
--
-- The Waste Connections rows (Vancouver, Washougal, and Camas recycling and
-- yard debris) stay as they are: its own calendar also has January 1
-- collections one day late.
BEGIN;
SET LOCAL lock_timeout='5s';

UPDATE public."AddressCalendarRule"
SET title = 'New Year''s Day: Friday garbage moves to Saturday',
    detail = 'The City of Camas collects Friday garbage on Saturday, January 2. Other days don''t change.',
    source = 'City of Camas 2027 garbage calendar',
    source_url = 'https://www.cityofcamas.us/sites/default/files/fileattachments/public_works/page/8520/2027_sanitation_calendar_brochure_style.pdf',
    confidence = 'official',
    params = '{"holiday":"New Year''s Day","kinds":["garbage"],"shift_days":1,"through":"holiday"}',
    updated_at = now()
WHERE kind = 'pickup_holiday'
  AND scope_type = 'city'
  AND scope_key = 'WA:Camas'
  AND dtstart = '2027-01-01'
  AND params->'kinds' = '["garbage"]'::jsonb;

INSERT INTO public."AddressCalendarRule"
  (scope_type, scope_key, kind, title, detail, rrule, dtstart, source, source_url, confidence, params)
VALUES
  ('city', 'WA:Camas', 'pickup_holiday', 'Thanksgiving: Thursday garbage moves to Friday',
   'The City of Camas collects Thursday garbage on Friday, November 26.',
   'FREQ=DAILY;COUNT=1', '2027-11-25', 'City of Camas 2027 garbage calendar',
   'https://www.cityofcamas.us/sites/default/files/fileattachments/public_works/page/8520/2027_sanitation_calendar_brochure_style.pdf', 'official',
   '{"holiday":"Thanksgiving","kinds":["garbage"],"shift_days":1,"through":"holiday"}'),
  ('city', 'WA:Camas', 'pickup_holiday', 'Day after Thanksgiving: Friday garbage moves to Saturday',
   'The City of Camas collects Friday garbage on Saturday, November 27.',
   'FREQ=DAILY;COUNT=1', '2027-11-26', 'City of Camas 2027 garbage calendar',
   'https://www.cityofcamas.us/sites/default/files/fileattachments/public_works/page/8520/2027_sanitation_calendar_brochure_style.pdf', 'official',
   '{"holiday":"Thanksgiving","kinds":["garbage"],"shift_days":1,"through":"holiday"}')
ON CONFLICT DO NOTHING;

COMMIT;
