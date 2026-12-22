-- Backwards compatible: yes. Data only (no schema change).
--
-- Waste Connections' Thanksgiving 2027 pickup moves, the same three rows as
-- Thanksgiving 2026 in 20261006084259. Read again on 2026-12-21:
--   * The hauler's rule (wcnorthwest.com/faqs): its garbage, recycling and
--     yard debris drivers don't work on Thanksgiving, Christmas Day or New
--     Year's Day, and pickups on or after the holiday are a day late.
--   * The City of Vancouver says the same for garbage, recycling and organics
--     when the holiday falls Monday through Friday.
--   * The hauler's schedule tool (wcnorthwest.com/my-schedule) marks Thursday,
--     November 25, 2027 "Closed, Collection Delayed 1 Day". Looked up at public
--     buildings with Friday pickups in Vancouver, Washougal and Camas, it lists
--     those pickups on Saturday, November 27.
--
-- Camas garbage is the city's own and has its rows in 20261222015100, so the
-- Camas row here moves only recycling and yard debris.
--
-- Christmas 2027 and New Year's Day 2028 are Saturdays and get no row. The tool
-- marks December 25, 2027 closed, but no official page shows a Saturday route
-- to move, and the Friday pickups before both holidays stay on their Friday.
BEGIN;
SET LOCAL lock_timeout='5s';

INSERT INTO public."AddressCalendarRule"
  (scope_type, scope_key, kind, title, detail, rrule, dtstart, source, source_url, confidence, params)
VALUES
  ('city', 'WA:Vancouver', 'pickup_holiday', 'Thanksgiving: pickup moves one day later',
   'Waste Connections collects garbage, recycling and organics a day late for pickups on or after Thanksgiving, through Saturday.',
   'FREQ=DAILY;COUNT=1', '2027-11-25', 'City of Vancouver · Waste Connections',
   'https://www.cityofvancouver.us/services/garbage-recycling/residential/', 'official',
   '{"holiday":"Thanksgiving","kinds":["garbage","recycling","yard_waste"],"shift_days":1}'),
  ('city', 'WA:Washougal', 'pickup_holiday', 'Thanksgiving: pickup moves one day later',
   'Waste Connections collects garbage, recycling and yard debris a day late for pickups on or after Thanksgiving, through Saturday.',
   'FREQ=DAILY;COUNT=1', '2027-11-25', 'Waste Connections of Washington',
   'https://wcnorthwest.com/faqs', 'official',
   '{"holiday":"Thanksgiving","kinds":["garbage","recycling","yard_waste"],"shift_days":1}'),
  ('city', 'WA:Camas', 'pickup_holiday', 'Thanksgiving: recycling and yard debris move one day later',
   'Waste Connections collects Camas recycling and yard debris a day late for pickups on or after Thanksgiving, through Saturday.',
   'FREQ=DAILY;COUNT=1', '2027-11-25', 'Waste Connections of Washington',
   'https://wcnorthwest.com/faqs', 'official',
   '{"holiday":"Thanksgiving","kinds":["recycling","yard_waste"],"shift_days":1}')
ON CONFLICT DO NOTHING;

COMMIT;
