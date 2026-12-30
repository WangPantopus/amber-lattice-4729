-- Backwards compatible: yes. Two new service-only calls. No existing caller, table or switch changes.
-- The service reads this revision before running the existing pilot accounting
-- rules, then presents it under the shared lock. No row details leave PostgreSQL.
-- The version of each relevant row matters, including claims released while a
-- different household was being checked. This is a short-lived read, not a ledger.
CREATE FUNCTION public.crew_day_commitment_inputs()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
  WITH charges AS MATERIALIZED (
    SELECT p.id, p.xmin AS version, p.amount_total, p.payment_status, p.captured_at,
           p.metadata->>'crew_day_booking_id' AS booking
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
    SELECT 'home' AS source, id, xmin AS version FROM public."CrewDayBooking"
    UNION ALL SELECT 'day', id, xmin FROM public."CrewDay"
    UNION ALL SELECT 'dispatch', id, xmin FROM public."Dispatch" WHERE route_mode = 'crew_day'
    UNION ALL SELECT 'review', id, xmin FROM public."CrewDayEvent" WHERE kind IN ('exposure_review','alarm','loss_limit')
    UNION ALL SELECT 'payment', id, version FROM charges
    UNION ALL SELECT 'bill', id, version FROM bills
    UNION ALL SELECT 'recovery', r.payment_id, r.xmin FROM public."PaymentRefundRecovery" r JOIN charges c ON c.id = r.payment_id
  ), unsettled AS (
    -- A current hold for a reserved visit or one of its extras is already in
    -- standing(). A second hold, an orphan or a pending capture with no match
    -- needs reconciliation. Never free room solely on the passage of time.
    SELECT c.amount_total FROM charges c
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
    'revision', encode(sha256(convert_to(coalesce(string_agg(source || ':' || id::text || ':' || version::text,
                         ',' ORDER BY source, id), ''), 'UTF8')), 'hex'),
    'unmatched', (SELECT count(*) FROM unsettled),
    'unmatched_cents', (SELECT coalesce(sum(amount_total), 0) FROM unsettled)
  ) FROM versions
$$;
REVOKE ALL ON FUNCTION public.crew_day_commitment_inputs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_commitment_inputs() TO service_role;

-- Only the service computes the pilot totals and funding limits. Recheck every
-- input after waiting for another writer. No bank call happens under this lock.
CREATE FUNCTION public.check_crew_day_commitment(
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
  IF latest->>'revision' IS DISTINCT FROM p_inputs->>'revision' THEN RETURN 'changed'; END IF;
  IF latest->>'unmatched' IS DISTINCT FROM '0' THEN RETURN 'unknown'; END IF;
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
REVOKE ALL ON FUNCTION public.check_crew_day_commitment(uuid, timestamptz, integer, uuid, integer, uuid, jsonb, date, bigint, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_crew_day_commitment(uuid, timestamptz, integer, uuid, integer, uuid, jsonb, date, bigint, integer, bigint) TO service_role;
