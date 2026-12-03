-- Backwards compatible: yes. Two new server-only functions; no table, column or existing function changes. Deployed
-- code never calls them.
--
-- Wave A, a business's refund of a session package (spec section 5A, guard 6): the sessions a refund pays for are taken
-- back before the money moves, and a refund and its sessions must never end up out of step (the customer refunded and
-- still holding the sessions, or the sessions gone and no refund). Taking the sessions (lock_package_credit_for_refund)
-- and noting them on the payment were two separate writes, and giving them back was decided by the backend from what
-- it had heard; a reply lost between them, or a crash, could leave either wrong. These two functions make each step one
-- transaction under the payment's row lock (the lock every refund reservation takes first):
--
--   hold_package_sessions_for_refund   takes the sessions back under the credit's row lock and writes the hold on the
--                                      payment (metadata.package_refund_holds[<refund request id>]) together. The same
--                                      request id answers the same hold again, never a second.
--   settle_package_refund_hold         decides the hold from the refund request's own row, the only proof of what
--                                      happened: succeeded keeps the sessions taken (and stamps
--                                      package_revoked_for_refunded, which lets the pack's other sessions be used);
--                                      failed or cancelled gives them back; pending leaves it held. With no request
--                                      row, they are given back only when the caller knows none was made
--                                      (p_give_back_now) or after p_orphan_minutes.
--
-- A hold may be for zero sessions (a refund worth less than half a session), so every package refund is settled the
-- same way. Deploy this migration before the backend that calls these functions.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.hold_package_sessions_for_refund(p_payment_id uuid, p_request_id uuid, p_credit_id uuid, p_sessions integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; c public."PackageCredit"; h jsonb;
BEGIN
 IF p_payment_id IS NULL OR p_request_id IS NULL OR p_credit_id IS NULL THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 h := p.metadata->'package_refund_holds'->(p_request_id::text);
 IF h IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'hold', h, 'reused', true); END IF;
 SELECT * INTO c FROM public."PackageCredit" WHERE id = p_credit_id FOR UPDATE;
 IF NOT FOUND OR c.payment_id IS DISTINCT FROM p.id THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 IF p_sessions IS NULL OR p_sessions < 0 OR p_sessions > c.total THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
 IF c.remaining < p_sessions THEN
  RETURN jsonb_build_object('error', 'sessions_used', 'remaining', c.remaining, 'total', c.total); END IF;
 IF p_sessions > 0 THEN
  UPDATE public."PackageCredit" SET remaining = remaining - p_sessions WHERE id = c.id RETURNING * INTO c;
 END IF;
 h := jsonb_build_object('credit_id', c.id, 'sessions', p_sessions, 'state', 'held',
  'at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 UPDATE public."Payment" SET metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{package_refund_holds}',
   coalesce(metadata->'package_refund_holds', '{}'::jsonb) || jsonb_build_object(p_request_id::text, h))
  WHERE id = p.id;
 RETURN jsonb_build_object('ok', true, 'hold', h, 'credit', to_jsonb(c), 'reused', false);
END $function$;

COMMENT ON FUNCTION public.hold_package_sessions_for_refund(uuid, uuid, uuid, integer) IS
  'Wave A: takes back the sessions a package refund pays for and writes the hold on the payment, in one transaction; the same refund request id answers the same hold.';

CREATE OR REPLACE FUNCTION public.settle_package_refund_hold(p_payment_id uuid, p_request_id uuid,
 p_give_back_now boolean DEFAULT false, p_orphan_minutes integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; h jsonb; r public."PaymentRefundRequest"; found_request boolean; give_back boolean := false;
 sessions integer; holds jsonb; meta jsonb;
BEGIN
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 h := p.metadata->'package_refund_holds'->(p_request_id::text);
 IF h IS NULL THEN RETURN jsonb_build_object('error', 'no_hold'); END IF;
 IF h->>'state' IS DISTINCT FROM 'held' THEN RETURN jsonb_build_object('ok', true, 'hold', h, 'changed', false); END IF;
 SELECT * INTO r FROM public."PaymentRefundRequest" WHERE id = p_request_id;
 found_request := FOUND;
 IF found_request AND r.payment_id IS DISTINCT FROM p.id THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
 holds := p.metadata->'package_refund_holds';
 IF found_request AND r.status = 'succeeded' THEN
  -- The money came back: the sessions stay taken, and the pack is good for the rest.
  h := h || jsonb_build_object('state', 'done', 'refunded_after', coalesce(p.refunded_amount, 0));
  meta := jsonb_set(p.metadata, '{package_refund_holds}', holds || jsonb_build_object(p_request_id::text, h))
   || jsonb_build_object('package_revoked_for_refunded', coalesce(p.refunded_amount, 0));
  UPDATE public."Payment" SET metadata = meta WHERE id = p.id;
  RETURN jsonb_build_object('ok', true, 'hold', h, 'changed', true);
 END IF;
 IF found_request THEN
  give_back := r.status IN ('failed', 'canceled');
 ELSE
  give_back := coalesce(p_give_back_now, false)
   OR (h->>'at')::timestamptz < clock_timestamp() - make_interval(mins => greatest(coalesce(p_orphan_minutes, 10), 1));
 END IF;
 IF NOT give_back THEN RETURN jsonb_build_object('ok', true, 'hold', h, 'changed', false); END IF;
 -- Nothing was refunded for this request, and nothing will be: its sessions go back (never above the pack's total).
 sessions := coalesce((h->>'sessions')::integer, 0);
 IF sessions > 0 THEN
  UPDATE public."PackageCredit" SET remaining = least(total, remaining + sessions)
   WHERE id = (h->>'credit_id')::uuid AND payment_id = p.id;
 END IF;
 h := h || jsonb_build_object('state', 'restored');
 UPDATE public."Payment" SET metadata = jsonb_set(metadata, '{package_refund_holds}', holds || jsonb_build_object(p_request_id::text, h))
  WHERE id = p.id;
 RETURN jsonb_build_object('ok', true, 'hold', h, 'changed', true);
END $function$;

COMMENT ON FUNCTION public.settle_package_refund_hold(uuid, uuid, boolean, integer) IS
  'Wave A: settles a package refund''s held sessions from the refund request''s own status: succeeded keeps them taken, failed or cancelled gives them back, pending leaves them held; with no request, given back only on the caller''s word or after the orphan time.';

REVOKE ALL ON FUNCTION public.hold_package_sessions_for_refund(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_package_refund_hold(uuid, uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_package_sessions_for_refund(uuid, uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_package_refund_hold(uuid, uuid, boolean, integer) TO service_role;

COMMIT;
