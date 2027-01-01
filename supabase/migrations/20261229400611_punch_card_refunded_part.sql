-- After a refund of a part, a punch card that counts dollars counts only what is left of the sale (V2.1 M12, the founder, December 29, 2026).
--
-- lower_loyalty_credit says what one sale still counts for:
--   * p_sale_left_cents is what the sale is worth now, never a difference, and it only ever lowers the credit: told twice, out of order or by two
--     refunds at once, the lowest stands (what was refunded on a payment never goes down).
--   * One row, one lock, one update: there is no moment between "taken back" and "credited again".
--   * last_earned_at stays: a refund never lengthens a reward's life. A card the business turned off is lowered too.
--   * Below the program's smallest order the sale counts nothing, unless the whole sale was below it already (the owner raised it since).
--   * Rewards already used are not chased: progress and rewards stop at zero. Rewards that ran out stay gone.
--   * A card that counts orders isn't touched. A sale not on the card (not credited yet, or older than its newest 200 events) changes nothing.
--     A full refund stays reverse_loyalty_credit's, which takes what is left of the credit.
--
-- Backwards compatible: yes. One new function, for service_role alone. No table, column or existing function changes, and nothing calls it yet:
-- the backend that does comes in a change of its own.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.lower_loyalty_credit(p_business_user_id uuid, p_user_id uuid, p_source_ref text, p_sale_left_cents integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_ref text := btrim(p_source_ref);
  v_now timestamptz := now();
  p "BusinessLoyaltyProgram"; c "CustomerLoyaltyCard";
  v_idx integer; v_event jsonb; v_had integer; v_was integer; v_left integer;
  v_total bigint; v_removed integer := 0; v_expired integer := 0; v_unit integer;
BEGIN
  IF p_business_user_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'lower_loyalty_credit: p_business_user_id and p_user_id are required'; END IF;
  IF v_ref IS NULL OR char_length(v_ref) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'lower_loyalty_credit: p_source_ref must be 1 to 120 characters'; END IF;
  IF p_sale_left_cents IS NULL OR p_sale_left_cents < 0 THEN
    RAISE EXCEPTION 'lower_loyalty_credit: p_sale_left_cents must be 0 or more'; END IF;

  SELECT * INTO p FROM "BusinessLoyaltyProgram" b WHERE b.business_user_id = p_business_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'NO_PROGRAM'); END IF;
  SELECT * INTO c FROM "CustomerLoyaltyCard" k WHERE k.business_user_id = p_business_user_id AND k.user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'NOT_CREDITED'); END IF;

  SELECT (t.ord - 1)::integer, t.e INTO v_idx, v_event
    FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'credit' AND t.e->>'ref' = v_ref
   ORDER BY t.ord DESC LIMIT 1;
  IF v_event IS NULL THEN RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'NOT_CREDITED'); END IF;
  IF v_event ? 'reversed_at' THEN RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'ALREADY_REVERSED'); END IF;
  IF v_event->>'unit' IS DISTINCT FROM 'spend' OR p.program_kind <> 'spend' THEN
    RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'COUNTS_ORDERS'); END IF;

  v_had := coalesce((v_event->>'amount')::integer, 0);
  v_was := coalesce((v_event->>'was')::integer, v_had);
  -- Right already. Asked before the smallest order is looked at: the owner may have raised that since, and no money moved.
  IF p_sale_left_cents >= v_had THEN RETURN jsonb_build_object('ok', true, 'lowered', false, 'reason', 'UNCHANGED'); END IF;
  v_left := CASE WHEN p_sale_left_cents < p.min_order_cents AND v_was >= p.min_order_cents THEN 0 ELSE p_sale_left_cents END;

  -- From here as reverse_loyalty_credit does it, for the part that went back.
  IF p.reward_expires_days IS NOT NULL AND c.rewards_available > 0 AND c.last_earned_at IS NOT NULL
     AND c.last_earned_at + make_interval(days => p.reward_expires_days) <= v_now THEN
    v_expired := c.rewards_available;
  END IF;
  SELECT (t.e->>'target')::integer INTO v_unit
    FROM jsonb_array_elements(c.recent_events) WITH ORDINALITY AS t(e, ord)
   WHERE t.e->>'kind' = 'credit' AND NOT (t.e ? 'reversed_at') AND t.e->>'unit' = p.program_kind
     AND t.e->>'rewards' ~ '^[1-9][0-9]{0,8}$' AND t.e->>'target' ~ '^[1-9][0-9]{0,8}$'
   ORDER BY t.ord DESC LIMIT 1;
  v_unit := coalesce(v_unit, p.target_value);
  v_total := c.progress_value::bigint - (v_had - v_left);
  WHILE v_total < 0 AND c.rewards_available - v_expired - v_removed > 0 LOOP
    v_removed := v_removed + 1;
    v_total := v_total + v_unit;
  END LOOP;

  UPDATE "CustomerLoyaltyCard" k SET
    -- Only what went back comes off, also where the owner has lowered the target since: the next sale counts the rest into rewards.
    -- A reward turned back into progress is worth its old target, but never a reward of today's again.
    progress_value = (CASE WHEN v_removed > 0 THEN least(greatest(v_total, 0), p.target_value - 1) ELSE greatest(v_total, 0) END)::integer,
    rewards_available = k.rewards_available - v_expired - v_removed,
    lifetime_earned = greatest(k.lifetime_earned - v_removed, 0),
    recent_events = jsonb_set(k.recent_events, ARRAY[v_idx::text],
      v_event || jsonb_build_object('amount', v_left, 'was', v_was, 'lowered_at', v_now)),
    updated_at = v_now
  WHERE k.id = c.id;
  RETURN jsonb_build_object('ok', true, 'lowered', true, 'reason', NULL, 'rewards_removed', v_removed, 'rewards_expired', v_expired,
    'card', public.loyalty_card_json(c.id));
END $function$;

REVOKE ALL ON FUNCTION public.lower_loyalty_credit(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lower_loyalty_credit(uuid, uuid, text, integer) TO service_role;

COMMIT;
