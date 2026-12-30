-- An order placed without an account opens in full only to someone who can read its email (V2.1 M41, the founder, December 28, 2026).
-- Until now the link alone opened everything, and saved the order to whoever held it.
--
-- "BusinessOrder".guest_proof keeps where that check stands: { epoch, code_hash, code_at, tries, sends: [when], proven_at }. The six digits are
-- never here, only a hash keyed with the server's secret. `epoch` goes up to end every check made before (a corrected email).
-- guest_order_proof moves it under the order's row lock, so two tries at once count as two.
--
-- Backwards compatible: yes. One new column with no default (nothing is rewritten) and one new function. Nothing that exists changes, and the
-- table stays closed to anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS guest_proof jsonb;
COMMENT ON COLUMN public."BusinessOrder".guest_proof IS
  'An order without an account: the check that whoever opens it reads its email. Hash of the six digits, tries and sends; never the digits.';

-- p_action: 'issue' (new digits, p_code_hash, for the address p_email they are about to go to: refused when the order's is another by now), 'unsent' (their email couldn't go out), 'check' (p_code_hash of what was typed), 'revoke', and
-- 'correct' (p_email takes a mistyped address's place, and every check made with the old one ends with it, in one change).
-- Ten minutes, five tries, a minute between sends and six sends in a day.
CREATE OR REPLACE FUNCTION public.guest_order_proof(p_order_id uuid, p_token_hash text, p_action text, p_code_hash text DEFAULT NULL, p_email text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  o "BusinessOrder"; g jsonb; v_now timestamptz; v_sends jsonb; v_last timestamptz; v_tries integer;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('issue', 'unsent', 'check', 'revoke', 'correct') THEN RAISE EXCEPTION 'guest_order_proof: % is not an action', p_action; END IF;
  IF p_action IN ('issue', 'check') AND nullif(p_code_hash, '') IS NULL THEN RAISE EXCEPTION 'guest_order_proof: % needs p_code_hash', p_action; END IF;
  IF (p_action IN ('issue', 'correct')) <> (nullif(p_email, '') IS NOT NULL) THEN RAISE EXCEPTION 'guest_order_proof: p_email goes with issue and correct, and only with them'; END IF;
  SELECT * INTO o FROM "BusinessOrder" b WHERE b.id = p_order_id FOR UPDATE;
  -- Read after the lock, so a try that waited for another is timed when it counts.
  v_now := clock_timestamp();
  IF NOT FOUND OR o.guest_token_hash IS NULL OR o.guest_token_hash IS DISTINCT FROM p_token_hash THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
  -- Saved to an account: that account opens it now, and no email does.
  IF o.customer_user_id IS NOT NULL OR o.guest_email IS NULL THEN RETURN jsonb_build_object('error', 'CLAIMED'); END IF;
  g := coalesce(o.guest_proof, '{}'::jsonb);
  SELECT coalesce(jsonb_agg(s.v ORDER BY s.v), '[]'::jsonb), max(s.v::timestamptz) INTO v_sends, v_last
    FROM jsonb_array_elements_text(coalesce(g->'sends', '[]'::jsonb)) AS s(v) WHERE s.v::timestamptz > v_now - interval '24 hours';

  IF p_action = 'issue' THEN
    -- The address was put right since it was read: these digits would open the order to whoever reads the old one.
    IF p_email IS DISTINCT FROM o.guest_email THEN RETURN jsonb_build_object('error', 'CHANGED'); END IF;
    IF v_last > v_now - interval '60 seconds' THEN
      RETURN jsonb_build_object('error', 'TOO_SOON', 'retry_at', to_jsonb(v_last + interval '60 seconds')); END IF;
    IF jsonb_array_length(v_sends) >= 6 THEN
      RETURN jsonb_build_object('error', 'TOO_MANY', 'retry_at', to_jsonb((v_sends->>0)::timestamptz + interval '24 hours')); END IF;
    g := g || jsonb_build_object('code_hash', p_code_hash, 'code_at', to_jsonb(v_now), 'tries', 0, 'sends', v_sends || to_jsonb(v_now));
  ELSIF p_action = 'unsent' THEN
    -- Only its own send: another that followed keeps its digits.
    IF g->>'code_hash' IS DISTINCT FROM p_code_hash THEN RETURN jsonb_build_object('ok', true); END IF;
    g := (g - 'code_hash' - 'code_at') || jsonb_build_object('sends', v_sends - (-1));
  ELSIF p_action = 'check' THEN
    v_tries := coalesce((g->>'tries')::integer, 0);
    IF g->>'code_hash' IS NULL OR (g->>'code_at')::timestamptz <= v_now - interval '10 minutes' THEN RETURN jsonb_build_object('error', 'EXPIRED'); END IF;
    IF v_tries >= 5 THEN RETURN jsonb_build_object('error', 'NO_TRIES'); END IF;
    IF g->>'code_hash' <> p_code_hash THEN
      UPDATE "BusinessOrder" SET guest_proof = g || jsonb_build_object('tries', v_tries + 1) WHERE id = o.id;
      RETURN jsonb_build_object('error', CASE WHEN v_tries + 1 >= 5 THEN 'NO_TRIES' ELSE 'WRONG' END, 'tries_left', 4 - v_tries);
    END IF;
    -- Digits work once.
    g := (g - 'code_hash' - 'code_at') || jsonb_build_object('tries', 0, 'proven_at', to_jsonb(v_now));
  ELSE
    g := (g - 'code_hash' - 'code_at' - 'proven_at') || jsonb_build_object('tries', 0, 'epoch', coalesce((g->>'epoch')::integer, 0) + 1);
  END IF;
  UPDATE "BusinessOrder" SET guest_proof = g, guest_email = CASE WHEN p_action = 'correct' THEN p_email ELSE guest_email END WHERE id = o.id;
  RETURN jsonb_build_object('ok', true, 'epoch', coalesce((g->>'epoch')::integer, 0));
END $function$;
COMMENT ON FUNCTION public.guest_order_proof(uuid, text, text, text, text) IS
  'The six emailed digits that open an order placed without an account: issue, unsent, check, revoke, correct, under the order''s row lock.';
REVOKE ALL ON FUNCTION public.guest_order_proof(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_order_proof(uuid, text, text, text, text) TO service_role;

-- An order claim carries the epoch and expiry from the signed email proof. Recheck both
-- after acquiring the order and payment locks, then reuse the existing one-time transfer.
-- Other purchase types keep the original four-argument call.
CREATE OR REPLACE FUNCTION public.claim_proved_guest_order(
  p_id uuid, p_user_id uuid, p_token_hash text, p_proof_epoch integer, p_proof_exp bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  o public."BusinessOrder";
  pay public."Payment";
  v_now timestamptz;
BEGIN
  SELECT * INTO o FROM public."BusinessOrder" WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR p_token_hash IS NULL OR p_user_id IS NULL OR o.guest_token_hash IS DISTINCT FROM p_token_hash THEN
    RETURN jsonb_build_object('error','INVALID');
  END IF;

  -- Follow claim_guest_purchase's order of locks. Time under contention counts.
  SELECT * INTO pay FROM public."Payment" WHERE id = o.payment_id FOR UPDATE;
  v_now := clock_timestamp();
  IF p_proof_epoch IS DISTINCT FROM coalesce((o.guest_proof->>'epoch')::integer, 0)
     OR p_proof_exp IS NULL OR p_proof_exp <= extract(epoch FROM v_now)
     OR o.guest_proof->>'proven_at' IS NULL
     OR (o.guest_proof->>'proven_at')::timestamptz <= v_now - interval '12 hours' THEN
    RETURN jsonb_build_object('error','PROVE_EMAIL');
  END IF;
  IF pay.id IS NULL OR pay.captured_at IS NULL THEN
    RETURN jsonb_build_object('error','PAYMENT_NOT_COMPLETE');
  END IF;
  IF pay.sold_type IS DISTINCT FROM 'catalog_order' OR pay.sold_id IS DISTINCT FROM o.id
     OR pay.payee_id IS DISTINCT FROM o.business_user_id OR pay.is_guest IS NOT TRUE
     OR pay.metadata->>'order_id' IS DISTINCT FROM o.id::text
     OR pay.metadata->>'type' IS DISTINCT FROM 'catalog_order'
     OR pay.metadata->>'business_user_id' IS DISTINCT FROM o.business_user_id::text THEN
    RETURN jsonb_build_object('error','INVALID');
  END IF;
  RETURN public.claim_guest_purchase('order', p_id, p_user_id, p_token_hash);
END $$;
REVOKE ALL ON FUNCTION public.claim_proved_guest_order(uuid, uuid, text, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_proved_guest_order(uuid, uuid, text, integer, bigint) TO service_role;

COMMIT;
