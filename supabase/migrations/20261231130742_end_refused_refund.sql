-- Backwards compatible: yes. One new function; nothing that is there changes, and a server from before this never calls it.
--
-- A refund that Stripe refused for certain stays open and is tried again, once a day after five tries, and the payment waits with it:
-- "refund pending", and nobody is paid out. Where it isn't wanted any more (a visit whose price was lowered after an extra was paid,
-- and the extra stays instead), nothing could end it. This ends it, by its id and only while it is certain that nothing of it went
-- back: still open, its last try refused (never "unsure"), nothing begun since, nobody at work on it, and no refund of it on record.
-- The payment then reads what it read before the refund was asked for, as after a refund that failed at the bank.
--
-- p_refused is the last try as the server saw it when it asked Stripe for the whole list: another try since then is another answer.
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.end_refused_refund(p_request_id uuid, p_refused text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE p public."Payment"; r public."PaymentRefundRequest"; v_payment_id uuid;
BEGIN
 SELECT payment_id INTO v_payment_id FROM public."PaymentRefundRequest" WHERE id = p_request_id;
 IF NOT FOUND THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 -- The task first, then its payment, then the request: as everything that stops a task or records its refund does.
 PERFORM 1 FROM public."Gig" WHERE id = (SELECT gig_id FROM public."Payment" WHERE id = v_payment_id) FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id = v_payment_id FOR UPDATE;
 SELECT * INTO r FROM public."PaymentRefundRequest" WHERE id = p_request_id FOR UPDATE;
 IF r.status IN ('failed', 'canceled') THEN RETURN jsonb_build_object('request', to_jsonb(r), 'payment', to_jsonb(p), 'already', true); END IF;
 IF r.status = 'succeeded' OR r.provider_refund_id IS NOT NULL
  OR EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE request_id = r.id) THEN RETURN jsonb_build_object('error', 'MADE'); END IF;
 IF r.status <> 'pending' OR r.operation <> 'refund' THEN RETURN jsonb_build_object('error', 'NOT_A_REFUND'); END IF;
 -- A task that is being called off ends with this very refund.
 IF EXISTS (SELECT FROM public."GigStopRequest" WHERE payment_id = p.id AND state <> 'completed') THEN
  RETURN jsonb_build_object('error', 'PART_OF_A_STOP'); END IF;
 IF r.provider_started_at IS NOT NULL OR r.lease_until > clock_timestamp() THEN RETURN jsonb_build_object('error', 'AT_WORK'); END IF;
 IF r.provider_status IS DISTINCT FROM p_refused OR coalesce(r.provider_status, '') !~ '^refused:[0-9]+ [^ ]+$' THEN
  RETURN jsonb_build_object('error', 'NOT_REFUSED'); END IF;
 IF EXISTS (SELECT FROM public."PaymentRefundReceipt" WHERE payment_id = p.id AND status IN ('pending', 'requires_action')) THEN
  RETURN jsonb_build_object('error', 'ANOTHER_ON_ITS_WAY'); END IF;
 -- A dispute has its own word on the payment, and stays.
 IF p.payment_status NOT IN ('refund_pending', 'disputed') THEN RETURN jsonb_build_object('error', 'PAYMENT_STATE'); END IF;
 UPDATE public."PaymentRefundRequest" SET status = 'canceled', reversal_status = 'not_required', lease_token = NULL, lease_until = NULL,
  updated_at = clock_timestamp() WHERE id = r.id RETURNING * INTO r;
 IF p.payment_status = 'refund_pending' THEN
  -- Somebody may have given a part back at Stripe since it was asked for.
  UPDATE public."Payment" SET payment_status = CASE WHEN coalesce(refunded_amount, 0) > 0 THEN 'refunded_partial' ELSE r.previous_status END, updated_at = clock_timestamp() WHERE id = p.id RETURNING * INTO p;
  UPDATE public."Gig" SET payment_status = p.payment_status, updated_at = clock_timestamp() WHERE id = p.gig_id AND payment_id = p.id;
 END IF;
 RETURN jsonb_build_object('request', to_jsonb(r), 'payment', to_jsonb(p), 'already', false);
END $function$;

REVOKE ALL ON FUNCTION public.end_refused_refund(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.end_refused_refund(uuid, text) TO service_role;
