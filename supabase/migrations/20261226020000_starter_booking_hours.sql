BEGIN;

-- Backwards compatible: yes. The booking hours everybody is given at first say so themselves.
--
-- Opening the availability screen makes a person weekdays nine to five. A business is never booked by hours nobody
-- chose, and that was told by guessing: Eastern, saved never, the five standard rules. Those hours now start in the
-- person's own time zone, so Eastern no longer tells them apart from hours a person made themselves in the same way.
--   starter     true for the schedule the server made, until its person saves anything on it.
--   zone_moved  a starter schedule made Eastern was moved to the zone of its person's home; shown to them until they
--               have seen it.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."AvailabilitySchedule"
  ADD COLUMN IF NOT EXISTS starter boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS zone_moved boolean NOT NULL DEFAULT false;

-- The ones that count as never set today (services/scheduling/availabilityService.isUntouchedSchedule).
UPDATE public."AvailabilitySchedule" s SET starter = true
 WHERE s.timezone = 'America/New_York' AND s.updated_at = s.created_at
   AND NOT EXISTS (SELECT FROM public."AvailabilityOverride" o WHERE o.schedule_id = s.id)
   AND (SELECT count(*) = 5 AND bool_and(r.weekday BETWEEN 1 AND 5 AND r.start_time = '09:00' AND r.end_time = '17:00'
          AND abs(extract(epoch FROM r.created_at - s.created_at)) < 60)
          FROM public."AvailabilityRule" r WHERE r.schedule_id = s.id);

COMMIT;
