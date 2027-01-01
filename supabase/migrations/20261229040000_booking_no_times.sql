-- Backwards compatible: yes. One more event type beside whichever are allowed when this runs, an index over that type
-- alone, and one function for the server. Nothing that runs today reads or writes any of it.
--
-- Times people wanted and couldn't have (docs/product/insights-2026-12-25, part 4b). A business's booking page that had
-- nothing free, or a day somebody tapped that had nothing, is noted with the service and the day asked for, never who:
-- no person, browser, name or address.
--   meta: business_id, event_type_id, day (YYYY-MM-DD, when they asked for one), again (true for another day asked for in
--         the same visit: it says which days are wanted, and isn't counted as one more person asking)

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  v_check text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT v_check FROM pg_constraint
   WHERE conrelid = 'public."FunnelEvent"'::regclass AND conname = 'funnelevent_type_check';
  IF position('''booking_no_times''' IN v_check) = 0 THEN
    v_check := regexp_replace(regexp_replace(v_check, 'ARRAY\[', 'ARRAY[''booking_no_times''::text, '), '\s+NOT VALID$', '');
    EXECUTE 'ALTER TABLE public."FunnelEvent" DROP CONSTRAINT funnelevent_type_check';
    EXECUTE 'ALTER TABLE public."FunnelEvent" ADD CONSTRAINT funnelevent_type_check ' || v_check || ' NOT VALID';
    EXECUTE 'ALTER TABLE public."FunnelEvent" VALIDATE CONSTRAINT funnelevent_type_check';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_funnelevent_booking_no_times
  ON public."FunnelEvent" ((meta->>'business_id'), created_at) WHERE event_type = 'booking_no_times';

-- How many times people asked in [p_from, p_to), and what they wanted most: a service on a weekday (0 is Sunday) where a
-- day was asked for, else a service. One of the business's own services, by its name today.
CREATE OR REPLACE FUNCTION public.business_insights_no_times(p_business_user_id uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH asked AS MATERIALIZED (
    SELECT f.meta->>'event_type_id' AS service, f.meta->>'again' IS NULL AS first,
           CASE WHEN f.meta->>'day' ~ '^\d{4}-\d{2}-\d{2}$' THEN extract(dow FROM (f.meta->>'day')::date)::int END AS weekday
      FROM "FunnelEvent" f
     WHERE f.event_type = 'booking_no_times' AND f.meta->>'business_id' = p_business_user_id::text
       AND f.created_at >= p_from AND f.created_at < p_to
  )
  SELECT jsonb_build_object(
    'asked', (SELECT count(*) FROM asked WHERE first),
    'top', (SELECT jsonb_build_object('name', e.name, 'weekday', a.weekday)
              FROM asked a JOIN "EventType" e ON e.id::text = a.service AND e.owner_type = 'business' AND e.owner_id = p_business_user_id
             GROUP BY e.id, e.name, a.weekday
             ORDER BY a.weekday IS NULL, count(*) DESC, e.name, a.weekday LIMIT 1)
  );
$$;
REVOKE ALL ON FUNCTION public.business_insights_no_times(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_insights_no_times(uuid, timestamptz, timestamptz) TO service_role;

COMMIT;
