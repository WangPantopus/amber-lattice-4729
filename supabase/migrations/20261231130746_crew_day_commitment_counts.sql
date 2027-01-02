-- Backwards compatible: yes. Replaces the two functions of 20261229400750 in place: same names, arguments and rights. No table and no column.
-- Nothing calls them in this release yet, and the backend that was written for the earlier ones keeps refusing what it refused before.
--
--  - A hold that no visit points at any more, and that its bank hasn't answered for, no longer closes every other home by itself. The service
--    gets a list of them, and refuses only for one that its own count leaves out.
--  - The revision moves with everything the count reads: also what a bank said it took (hold_unknown), losses settled in writing (money_cause,
--    money_settled) and the kept comparison of the money (money_check; a server may use its own last look at that one for ten seconds more).
--  - A hold made through a crew's own link stands in this list too. It closes the paid days
--    until the service counts it as well, by a line of its own.
--  - And with nothing else. Opening a chat writes a read mark on a visit, which changes no sum. A column that is added later counts by itself.
--
-- A hold without an answer is never free: its whole sum stays in what the service counts (crewDay/paidRoutes.standing, as late:<payment>) for as long
-- as its bank says nothing, however long that is. Only its answer ends it, when Crew Day's settler reads it or staff write it down: the payment is
-- then canceled, failed or captured. No time limit gives it back. Losses are counted there too, each once, and money that is only expected back never.
--
-- Locking, the same way round for everybody: first the one advisory lock of all commitments, for at most 4 seconds, then the one CrewDayBooking row.
-- Every other writer of a visit takes only its row and never the advisory lock afterwards, so two can't wait for each other. The inputs are read
-- without a lock: the revision is compared again under it.
BEGIN;

-- Both are replaced whole below. On any other body than the one of 20261229400750 (or this file's own) something would be lost.
DO $guard$
DECLARE inputs text:=pg_get_functiondef('public.crew_day_commitment_inputs()'::regprocedure);
 answer text:=pg_get_functiondef('public.check_crew_day_commitment(uuid,timestamptz,integer,uuid,integer,uuid,jsonb,date,bigint,integer,bigint)'::regprocedure);
BEGIN
 IF position('unmatched_holds' IN inputs)=0
    AND (position($t$kind IN ('exposure_review','alarm','loss_limit')$t$ IN inputs)=0 OR position($t$latest->>'unmatched' IS DISTINCT FROM '0'$t$ IN answer)=0) THEN
  RAISE EXCEPTION 'This file comes after 20261229400750 (crew_day_commitment): its two functions have another body here';
 END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.crew_day_commitment_inputs()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
  WITH charges AS MATERIALIZED (
    SELECT p.id, p.xmin AS version, p.amount_total, p.payment_status, p.captured_at,
           p.metadata->>'crew_day_booking_id' AS booking,
           CASE WHEN p.sold_type = 'dispatch' THEN p.sold_id END AS dispatch
      FROM public."Payment" p
     WHERE p.metadata->>'crew_day_booking_id' IS NOT NULL OR p.metadata->>'crew_day_link_id' IS NOT NULL
        -- Requested days also use the older Dispatch payment path. The
        -- dispatch alone does not change when a payment or recovery changes.
        OR (p.sold_type = 'dispatch' AND EXISTS (
          SELECT 1 FROM public."Dispatch" d
           WHERE d.id = p.sold_id AND d.route_mode = 'crew_day' AND d.price_cents > 0
        ))
  ), bills AS MATERIALIZED (
    SELECT i.id, i.xmin AS version, i.payment_id, i.crew_day_booking_id
      FROM public."BusinessInvoice" i WHERE i.crew_day_booking_id IS NOT NULL
  ), versions AS (
    SELECT 'home' AS source, b.id, md5((to_jsonb(b) - ARRAY['updated_at', 'crew_read_at', 'household_read_at',
             'last_crew_message_at', 'last_household_message_at'])::text) AS version FROM public."CrewDayBooking" b
    UNION ALL SELECT 'day', d.id, md5((to_jsonb(d) - ARRAY['updated_at', 'confirm_notified_at'])::text) FROM public."CrewDay" d
    UNION ALL SELECT 'dispatch', id, xmin::text FROM public."Dispatch" WHERE route_mode = 'crew_day'
    UNION ALL SELECT 'review', id, xmin::text FROM public."CrewDayEvent"
     WHERE kind IN ('exposure_review', 'alarm', 'loss_limit', 'hold_unknown', 'money_cause', 'money_settled', 'money_check')
    UNION ALL SELECT 'payment', id, version::text FROM charges
    UNION ALL SELECT 'bill', id, version::text FROM bills
    UNION ALL SELECT 'recovery', r.payment_id, r.xmin::text FROM public."PaymentRefundRecovery" r JOIN charges c ON c.id = r.payment_id
  ), unsettled AS (
    -- A current hold for a reserved visit or one of its extras is already in
    -- standing(). A second hold, an orphan or a pending capture with no match
    -- is named, and the service looks for each one in what it counted. Never
    -- free room solely on the passage of time.
    SELECT c.id, c.booking, c.dispatch, c.amount_total FROM charges c
     WHERE c.captured_at IS NULL
       AND c.payment_status IS DISTINCT FROM 'canceled'
       AND c.payment_status IS DISTINCT FROM 'authorization_failed'
       AND c.payment_status IS DISTINCT FROM 'failed'
       AND NOT EXISTS (
         SELECT 1 FROM bills i JOIN public."CrewDayBooking" b ON b.id = i.crew_day_booking_id
          WHERE i.payment_id = c.id AND b.id::text = c.booking
            AND c.payment_status IN ('authorized', 'capture_pending')
            AND b.status IN ('booked','new_dates','on_the_way','done','payment_failed')
            AND ((b.invoice_id = i.id AND c.amount_total = b.price_cents - COALESCE((
                  SELECT sum((h->>'amount_cents')::integer) FROM jsonb_array_elements(b.extra->'holds') h), 0))
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(b.extra->'holds') h
                          WHERE h->>'invoice_id' = i.id::text AND (h->>'amount_cents')::integer = c.amount_total))
       )
  )
  SELECT jsonb_build_object(
    'at', statement_timestamp(),
    'revision', encode(sha256(convert_to(coalesce(string_agg(source || ':' || id::text || ':' || version,
                         ',' ORDER BY source, id), ''), 'UTF8')), 'hex'),
    'unmatched', (SELECT count(*) FROM unsettled),
    'unmatched_cents', (SELECT coalesce(sum(amount_total), 0) FROM unsettled),
    'unmatched_holds', (SELECT coalesce(jsonb_agg(jsonb_build_object('payment', id, 'booking', booking, 'dispatch', dispatch,
                         'cents', amount_total) ORDER BY id), '[]'::jsonb) FROM unsettled)
  ) FROM versions
$$;

-- Only the service computes the pilot totals and funding limits. Recheck every
-- input after waiting for another writer. No bank call happens under this lock.
CREATE OR REPLACE FUNCTION public.check_crew_day_commitment(
  p_booking uuid, p_updated_at timestamptz, p_quote integer, p_extra uuid, p_cents integer,
  p_mark uuid, p_inputs jsonb, p_valid_through date, p_outstanding bigint, p_overhead integer, p_ceiling bigint
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s' AS $$
DECLARE
  b public."CrewDayBooking"%ROWTYPE;
  now_at timestamptz;
  latest jsonb;
  claim jsonb;
  ended jsonb;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR p_booking IS NULL OR p_updated_at IS NULL OR p_mark IS NULL
     OR (p_quote IS NULL) = (p_extra IS NULL) OR NOT coalesce(p_cents > 0, false)
     OR NOT coalesce(p_overhead >= 0 AND p_outstanding >= 0 AND p_ceiling > 0, false)
     OR p_valid_through IS NULL OR p_inputs IS NULL THEN RETURN 'closed'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('pantopus:crew_day:commitment', 0));
  SELECT * INTO b FROM public."CrewDayBooking" WHERE id = p_booking FOR UPDATE;
  IF NOT FOUND OR b.updated_at IS DISTINCT FROM p_updated_at
     OR (b.proposal IS NOT NULL AND jsonb_typeof(b.proposal) <> 'object')
     OR (b.extra IS NOT NULL AND jsonb_typeof(b.extra) <> 'object')
     OR b.proposal->'claim' IS NOT NULL OR b.extra->'claim' IS NOT NULL
     OR b.proposal->'walk_unsure' IS NOT NULL THEN RETURN 'changed'; END IF;

  -- The settler keeps the marks of a released attempt for late replies.
  -- Only a new mark can take its place. Keep unrelated proposal and extra data.
  ended := (CASE WHEN p_extra IS NULL THEN b.proposal ELSE b.extra END)->'claim_ended';
  IF ended IS NOT NULL THEN
    IF ended->>'became' IS DISTINCT FROM 'given_back'
       OR jsonb_typeof(ended->'marks') IS DISTINCT FROM 'array'
       OR ended->'marks' = '[]'::jsonb THEN RETURN 'unknown'; END IF;
    IF (ended->'marks') ? p_mark::text THEN RETURN 'changed'; END IF;
  END IF;

  latest := public.crew_day_commitment_inputs();
  now_at := clock_timestamp();
  -- The holds the service looked for have to be the ones there are now.
  IF latest->>'revision' IS DISTINCT FROM p_inputs->>'revision'
     OR latest->'unmatched_holds' IS DISTINCT FROM p_inputs->'unmatched_holds' THEN RETURN 'changed'; END IF;
  IF NOT coalesce((p_inputs->>'at')::timestamptz BETWEEN now_at - interval '30 seconds' AND now_at, false)
     OR (now_at AT TIME ZONE 'America/Los_Angeles')::date > p_valid_through
     OR p_cents::bigint + p_overhead > p_ceiling - p_outstanding THEN RETURN 'closed'; END IF;

  claim := jsonb_build_object('mark', p_mark, 'state', 'written', 'since', now_at, 'moved_at', now_at);
  IF p_extra IS NULL THEN
    IF p_quote < 1 OR b.status IS DISTINCT FROM 'price_offered' OR b.quote_no IS DISTINCT FROM p_quote
       OR b.price_cents IS DISTINCT FROM p_cents OR b.quote_expires_at IS NULL OR b.quote_expires_at <= now_at
       OR coalesce(jsonb_array_length(b.extra->'holds'), 0) <> 0 THEN RETURN 'changed'; END IF;
    UPDATE public."CrewDayBooking"
       SET proposal = (coalesce(b.proposal, '{}'::jsonb) - 'claim_ended') || jsonb_build_object('claim', claim), updated_at = now_at
     WHERE id = b.id;
  ELSE
    IF b.status NOT IN ('booked','on_the_way') OR b.extra->>'status' IS DISTINCT FROM 'open'
       OR b.extra->>'id' IS DISTINCT FROM p_extra::text
       OR b.extra->'amount_cents' IS DISTINCT FROM to_jsonb(p_cents)
       OR b.extra->'total_cents' IS DISTINCT FROM to_jsonb(b.price_cents::bigint + p_cents)
       OR NOT coalesce((b.extra->>'expires_at')::timestamptz > now_at, false) THEN RETURN 'changed'; END IF;
    UPDATE public."CrewDayBooking"
       SET extra = (b.extra - 'claim_ended') || jsonb_build_object('claim', claim), updated_at = now_at
     WHERE id = b.id;
  END IF;
  RETURN 'claimed';
END
$$;

REVOKE ALL ON FUNCTION public.crew_day_commitment_inputs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_commitment_inputs() TO service_role;
REVOKE ALL ON FUNCTION public.check_crew_day_commitment(uuid, timestamptz, integer, uuid, integer, uuid, jsonb, date, bigint, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_crew_day_commitment(uuid, timestamptz, integer, uuid, integer, uuid, jsonb, date, bigint, integer, bigint) TO service_role;

COMMIT;
