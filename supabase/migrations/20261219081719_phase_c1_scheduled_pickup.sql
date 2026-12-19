-- Backwards compatible: yes. Additive only: two new service_role-only functions. No existing function, table, column,
-- index, policy or client privilege changes: place_business_order is called, not replaced, so every order placed
-- today, by any backend, is placed exactly as it was. (The three "BusinessOrder" columns read and written here are
-- 20261219080114_phase_c1_schema_and_rpcs.sql's.)
--
-- Phase C1, pickup at a chosen later time (Track B spec 3.2 and 4.2; follow-up to the Phase C1 schema migration):
--
--   * place_scheduled_business_order: places an order for a pickup window. It takes the lock place_business_order
--     takes first, answers a repeat of the same request by that function's own rules, counts the pickup time under a
--     lock where the business set a limit of orders per pickup time (commerce_settings.max_orders_per_slot, 1 to
--     100) and refuses a full one, then calls place_business_order as it stands and writes the window on the order
--     it made: all in the caller's one transaction. It is a function of its own, and not a new body for
--     place_business_order, so that it holds whatever body that function has (another change to it is open).
--   * business_pickup_slot_counts: how many orders hold each pickup time of a location in a range, in one grouped
--     read, for the list of times a buyer chooses from.
--
-- Nothing here raises SQLSTATE 40001.
BEGIN;
SET LOCAL lock_timeout = '5s';

/* Places one order for a later pickup time. p_order and p_items are place_business_order's own, and p_order also
   holds scheduled_for_at and pickup_window_end_at (both required here; an order for now goes to place_business_order).
   Answers what place_business_order answers, the order with its pickup window, or { ok: false, error } with that
   function's refusals and
     SLOT_FULL { scheduled_for_at, limit }  the pickup time already holds as many orders as the business takes
     ORDER_REQUEST_REUSED { order_id }      the request id already made an order for another pickup time (or for now)
   and writes nothing when it refuses. A payload that cannot be such an order (no window, its end before its start, a
   pickup time in the past) raises. That the time is one of the business's own slots is the caller's to prove (the
   server reads its hours just before it calls); that the slot is not full is proved here, under its lock, which is
   held until the caller's transaction ends, so two buyers cannot both take its last place. An order still at its card
   (pending_payment) counts: its place is kept while its buyer pays, and is free again when that checkout ends.
   Locks, always in this order: the request, the slot, then place_business_order's own (catalog rows, the day's number). */
CREATE OR REPLACE FUNCTION public.place_scheduled_business_order(p_order jsonb, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_business uuid := (p_order->>'business_user_id')::uuid;
  v_request uuid := (p_order->>'client_request_id')::uuid;
  v_location uuid := (p_order->>'location_id')::uuid;
  v_scheduled timestamptz := (p_order->>'scheduled_for_at')::timestamptz;
  v_window_end timestamptz := (p_order->>'pickup_window_end_at')::timestamptz;
  v_slot_limit integer; v_slot_orders integer; v_answer jsonb;
  earlier "BusinessOrder"; o "BusinessOrder";
BEGIN
  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' OR v_business IS NULL OR v_request IS NULL THEN
    RAISE EXCEPTION 'place_scheduled_business_order: business_user_id and client_request_id are required'; END IF;
  IF v_scheduled IS NULL OR v_window_end IS NULL OR v_window_end < v_scheduled THEN
    RAISE EXCEPTION 'place_scheduled_business_order: scheduled_for_at and pickup_window_end_at are required, the end not before the start'; END IF;

  -- The lock place_business_order takes first (a transaction may take it twice): one answer for a request id.
  PERFORM pg_advisory_xact_lock(hashtextextended('business-order:' || v_business::text || ':' || v_request::text, 0));
  SELECT * INTO earlier FROM "BusinessOrder" b WHERE b.business_user_id = v_business AND b.client_request_id = v_request;
  IF FOUND THEN
    -- A repeat: answered by place_business_order's own rules (it writes nothing for a request it has seen), and
    -- refused here too when it is the same order in all but its pickup time.
    v_answer := public.place_business_order(p_order, p_items);
    IF coalesce((v_answer->>'ok')::boolean, false) AND (earlier.scheduled_for_at IS DISTINCT FROM v_scheduled
        OR earlier.pickup_window_end_at IS DISTINCT FROM v_window_end) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ORDER_REQUEST_REUSED', 'order_id', earlier.id);
    END IF;
    RETURN v_answer;
  END IF;

  IF v_scheduled <= now() THEN RAISE EXCEPTION 'place_scheduled_business_order: scheduled_for_at must be in the future'; END IF;

  -- A pickup time takes only as many orders as the business set (none set: no limit).
  SELECT CASE WHEN bp.commerce_settings->>'max_orders_per_slot' ~ '^[0-9]{1,3}$'
              THEN (bp.commerce_settings->>'max_orders_per_slot')::integer END
    INTO v_slot_limit FROM "BusinessProfile" bp WHERE bp.business_user_id = v_business;
  IF v_slot_limit BETWEEN 1 AND 100 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('business-order-slot:' || v_business::text || ':'
      || coalesce(v_location::text, '') || ':' || (extract(epoch FROM v_scheduled) * 1000)::bigint::text, 0));
    SELECT count(*)::integer INTO v_slot_orders FROM "BusinessOrder" b
     WHERE b.business_user_id = v_business AND b.location_id IS NOT DISTINCT FROM v_location
       AND b.scheduled_for_at = v_scheduled AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing');
    IF v_slot_orders >= v_slot_limit THEN
      RETURN jsonb_build_object('ok', false, 'error', 'SLOT_FULL', 'scheduled_for_at', v_scheduled, 'limit', v_slot_limit);
    END IF;
  END IF;

  v_answer := public.place_business_order(p_order, p_items);
  IF NOT coalesce((v_answer->>'ok')::boolean, false) THEN RETURN v_answer; END IF;

  -- The order it just made (no other could hold this request id: its lock has been held since before the look above).
  UPDATE "BusinessOrder" b SET scheduled_for_at = v_scheduled, pickup_window_end_at = v_window_end
   WHERE b.id = (v_answer->'order'->>'id')::uuid AND b.business_user_id = v_business AND b.client_request_id = v_request
  RETURNING * INTO o;
  IF NOT FOUND THEN RAISE EXCEPTION 'place_scheduled_business_order: the order just placed was not found'; END IF;
  RETURN jsonb_set(v_answer, '{order}', to_jsonb(o));
END $function$;

/* How many orders hold each pickup time of one location, for times in [p_from, p_to]: the orders a slot's limit
   counts (still at the card, waiting for the business, accepted, being prepared). One row per time that has any. */
CREATE OR REPLACE FUNCTION public.business_pickup_slot_counts(p_business_user_id uuid, p_location_id uuid,
  p_from timestamptz, p_to timestamptz)
 RETURNS TABLE (scheduled_for_at timestamptz, orders integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT b.scheduled_for_at, count(*)::integer
    FROM "BusinessOrder" b
   WHERE b.business_user_id = p_business_user_id AND b.location_id IS NOT DISTINCT FROM p_location_id
     AND b.scheduled_for_at >= p_from AND b.scheduled_for_at <= p_to
     AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing')
   GROUP BY b.scheduled_for_at
$function$;

-- Only the server calls these.
REVOKE ALL ON FUNCTION public.place_scheduled_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_scheduled_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) TO service_role;

COMMIT;
