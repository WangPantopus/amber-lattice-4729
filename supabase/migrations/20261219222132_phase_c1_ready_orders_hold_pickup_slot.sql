-- Backwards compatible: yes. Additive only: a new body for two service_role-only functions of
-- 20261219081719_phase_c1_scheduled_pickup.sql (that file is not edited), with the same names, arguments, answers
-- and privileges, plus one partial index on "BusinessOrder" matching their updated WHERE predicate. No table,
-- column, policy or client privilege changes. A backend from before this file calls them exactly as it did.
--
-- Review fix for PR #6174 (pickup at a chosen later time): an order made ready before its pickup time stopped
-- counting toward the limit of orders a pickup time takes (commerce_settings.max_orders_per_slot), so a shop that
-- packed a 3:00 PM order at 1:00 PM could be sent one order more than it takes at 3:00 PM. Both functions now count
-- 'ready' as well: the order holds its place until it is picked up (completed), or ends another way.
--
--   * place_scheduled_business_order: the count under the slot's lock that refuses a full pickup time.
--   * business_pickup_slot_counts: the count that greys a full pickup time out in the list a buyer chooses from.
--   * idx_business_order_slot_counts_ready: partial index covering the five counted statuses (including 'ready'),
--     since 20261219221500's idx_business_order_slot_counts omits 'ready' and cannot satisfy the updated predicate.
--
-- Everything else in both bodies is as it was. Nothing here raises SQLSTATE 40001.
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
   (pending_payment) counts: its place is kept while its buyer pays, and is free again when that checkout ends. So
   does one made ready early (ready): its place is held until it is picked up.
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
       AND b.scheduled_for_at = v_scheduled AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready');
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
   counts (still at the card, waiting for the business, accepted, being prepared, ready and not yet picked up). One
   row per time that has any. */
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
     AND b.status IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready')
   GROUP BY b.scheduled_for_at
$function$;

-- Partial index aligned with the five counted statuses above (20261219221500's idx_business_order_slot_counts
-- omits 'ready', so Postgres cannot use it once 'ready' is in the WHERE clause). The location is last because it is
-- compared with IS NOT DISTINCT FROM. Reads "BusinessOrder" once under lock_timeout.
CREATE INDEX IF NOT EXISTS idx_business_order_slot_counts_ready
  ON public."BusinessOrder" (business_user_id, scheduled_for_at, location_id)
  WHERE scheduled_for_at IS NOT NULL AND status IN ('pending_payment', 'placed', 'accepted', 'preparing', 'ready');

-- CREATE OR REPLACE keeps the privileges; said again so this file stands on its own. Only the server calls these.
REVOKE ALL ON FUNCTION public.place_scheduled_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_scheduled_business_order(jsonb, jsonb),
  public.business_pickup_slot_counts(uuid, uuid, timestamptz, timestamptz) TO service_role;

COMMIT;
