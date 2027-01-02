-- Backwards compatible: yes. One existing function is replaced, with the same name, arguments, answers, locks and rights: no table, column, index,
-- trigger or row changes. An older backend calls it as before. It can only count fewer homes than it did, and then answers 'fewer', which every
-- backend that calls it already understands. It may be applied before or after the backend that changes cards (backend/services/crewDay/money.js).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A crew that goes ahead early confirms for the homes its page said are sure. A home that is changing its card isn't one of them while its bank
-- hasn't answered (rules.sure in the backend), but this count, in the step that confirms, still took it for one: a crew that was shown two homes
-- could be confirmed with one of them and a home whose card may never hold. Now both count the same. Only the count changed.
-- Body: 20261231123935_crew_day_confirm_sure.sql, which also says what each answer means.
CREATE OR REPLACE FUNCTION public.crew_day_confirm_early(p_day_id uuid, p_homes integer)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  day public."CrewDay";
  sure integer;
  refused integer;
BEGIN
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day_id FOR UPDATE;
  IF NOT FOUND OR day.kind <> 'offer' THEN
    RETURN 'closed';
  END IF;
  IF day.confirmed_at IS NOT NULL THEN
    RETURN 'already';
  END IF;
  -- The day lock may have taken us past the deadline. now() still reports the transaction start.
  IF day.status <> 'open' OR day.decide_by IS NULL OR day.decide_by <= clock_timestamp() THEN
    RETURN 'closed';
  END IF;
  -- NO KEY: a new row that only points at the visit, such as the invoice of a card being asked, is no change of it.
  PERFORM 1 FROM public."CrewDayBooking" WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')
    ORDER BY id FOR NO KEY UPDATE NOWAIT;
  -- The same as rules.sure in the backend.
  SELECT count(*) FILTER (WHERE NOT off), count(*) FILTER (WHERE off) INTO sure, refused FROM (
    SELECT status IN ('booked', 'on_the_way') AND (
        -- Its card was refused.
        hold_state IS NOT DISTINCT FROM 'failed'
        -- Another card waits until the bank has let the first hold go.
        OR (hold_state IS NOT DISTINCT FROM 'placed' AND COALESCE(jsonb_typeof(proposal -> 'letting_go'), 'null') <> 'null' AND COALESCE(jsonb_typeof(proposal -> 'new_card'), 'null') <> 'null')
        -- The earlier hold ended for another card, and nobody knows yet whether that one holds.
        OR (hold_state IS NULL AND started_at IS NULL AND hold_fix_by IS NOT NULL AND COALESCE(proposal -> 'swap' ->> to_char(service_date, 'YYYY-MM-DD'), '') <> '')
      ) AS off FROM public."CrewDayBooking"
      WHERE crew_day_id = p_day_id AND status IN ('booked', 'new_dates', 'on_the_way', 'done', 'paid', 'payment_failed')) homes;
  IF sure = 0 OR sure < p_homes OR (p_homes IS NULL AND refused > 0) THEN
    RETURN 'fewer';
  END IF;
  -- Check again after locking and counting the homes. Record the same instant we checked.
  WITH decision AS (SELECT clock_timestamp() AS decided_at)
  UPDATE public."CrewDay" SET confirmed_at = decision.decided_at, confirmed_by = 'crew', updated_at = decision.decided_at
    FROM decision WHERE id = day.id AND decide_by > decision.decided_at;
  IF NOT FOUND THEN
    RETURN 'closed';
  END IF;
  RETURN 'confirmed';
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_confirm_early(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_confirm_early(uuid, integer) TO service_role;

COMMIT;
