-- Backwards compatible: yes. One new server-only function; no table, column or existing function changes. Deployed
-- code never calls it. It writes two existing columns of a person's own row (checkout_payer_id, checkout_hold_until),
-- which until now only a pay-link's checkout used; a person's row is never a pay-link.
--
-- Money between people (money loop, December 3) has totals: a person pays people at most so much in any 24 hours and
-- in any 30 days, and is paid by people at most so much in any 30 days. The server checks them when a payment is
-- started, by reading the rows; a check and a payment that are two steps can't hold a total exactly.
--
-- This function decides at the moment the money is taken. For one unpaid row it locks the payer and the receiver (one
-- at a time each, whichever of their rows is being paid), adds up what each has paid or been paid in the window plus
-- every other row reserved for capture right now, and either refuses or reserves this row for p_hold_minutes. The
-- server captures the card only after a reservation, and marking the row paid ends the reservation. The limits are
-- passed in (they live in backend/services/moneyRequests.js). Refused to PUBLIC, anon and authenticated.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.reserve_person_money_capture(p_invoice_id uuid, p_payer_day_cents bigint,
 p_payer_30_days_cents bigint, p_payee_30_days_cents bigint, p_hold_minutes integer DEFAULT 15)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE inv public."BusinessInvoice"; first_id uuid; second_id uuid;
 payer_day bigint; payer_month bigint; payee_month bigint;
BEGIN
 IF p_invoice_id IS NULL OR p_payer_day_cents IS NULL OR p_payer_30_days_cents IS NULL OR p_payee_30_days_cents IS NULL
  OR p_hold_minutes IS NULL OR p_hold_minutes < 1 OR p_hold_minutes > 60 THEN
  RETURN jsonb_build_object('error', 'invalid'); END IF;
 SELECT * INTO inv FROM public."BusinessInvoice" WHERE id = p_invoice_id;
 IF NOT FOUND OR inv.way_in IS NULL OR inv.way_in NOT IN ('person_request', 'person_pay')
  OR inv.recipient_user_id IS NULL OR inv.business_user_id IS NULL THEN
  RETURN jsonb_build_object('error', 'not_found'); END IF;
 -- One at a time for each of the two people, in a fixed order, so two captures can't both pass the same total.
 first_id := least(inv.recipient_user_id, inv.business_user_id);
 second_id := greatest(inv.recipient_user_id, inv.business_user_id);
 PERFORM pg_advisory_xact_lock(hashtextextended('person-money:' || first_id::text, 0));
 IF second_id <> first_id THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('person-money:' || second_id::text, 0));
 END IF;
 SELECT * INTO inv FROM public."BusinessInvoice" WHERE id = p_invoice_id FOR UPDATE;
 IF inv.status = 'paid' THEN RETURN jsonb_build_object('ok', true, 'already_paid', true); END IF;
 IF inv.status NOT IN ('sent', 'viewed', 'overdue') THEN RETURN jsonb_build_object('error', 'closed'); END IF;

 -- What the payer has paid people, and what is reserved for capture right now, leaving this row out.
 SELECT
  coalesce(sum(o.total_cents) FILTER (WHERE (o.status = 'paid' AND o.paid_at >= clock_timestamp() - interval '24 hours')
   OR (o.status IN ('sent', 'viewed', 'overdue') AND o.checkout_hold_until > clock_timestamp())), 0),
  coalesce(sum(o.total_cents), 0)
  INTO payer_day, payer_month
 FROM public."BusinessInvoice" o
 WHERE o.recipient_user_id = inv.recipient_user_id AND o.way_in IN ('person_request', 'person_pay') AND o.id <> inv.id
  AND ((o.status = 'paid' AND o.paid_at >= clock_timestamp() - interval '30 days')
   OR (o.status IN ('sent', 'viewed', 'overdue') AND o.checkout_hold_until > clock_timestamp()));
 IF payer_day + inv.total_cents > p_payer_day_cents THEN RETURN jsonb_build_object('error', 'PAYER_DAY_LIMIT'); END IF;
 IF payer_month + inv.total_cents > p_payer_30_days_cents THEN RETURN jsonb_build_object('error', 'PAYER_MONTH_LIMIT'); END IF;

 -- What the receiver has been paid by people, and what is reserved for them right now.
 SELECT coalesce(sum(o.total_cents), 0) INTO payee_month
 FROM public."BusinessInvoice" o
 WHERE o.business_user_id = inv.business_user_id AND o.way_in IN ('person_request', 'person_pay') AND o.id <> inv.id
  AND ((o.status = 'paid' AND o.paid_at >= clock_timestamp() - interval '30 days')
   OR (o.status IN ('sent', 'viewed', 'overdue') AND o.checkout_hold_until > clock_timestamp()));
 IF payee_month + inv.total_cents > p_payee_30_days_cents THEN RETURN jsonb_build_object('error', 'PAYEE_LIMIT'); END IF;

 UPDATE public."BusinessInvoice" SET checkout_payer_id = inv.recipient_user_id,
  checkout_hold_until = clock_timestamp() + make_interval(mins => p_hold_minutes)
  WHERE id = inv.id RETURNING * INTO inv;
 RETURN jsonb_build_object('ok', true, 'hold_until', inv.checkout_hold_until);
END $function$;

COMMENT ON FUNCTION public.reserve_person_money_capture(uuid, bigint, bigint, bigint, integer) IS
  'Money between people: reserves one unpaid row for capture when the payer''s and the receiver''s totals allow it, one at a time for each person.';
COMMENT ON COLUMN public."BusinessInvoice".checkout_payer_id IS 'Who holds the checkout: a pay-link''s 10-minute checkout (claim_pay_link_invoice), or the payer of a person''s row reserved for capture (reserve_person_money_capture).';
COMMENT ON COLUMN public."BusinessInvoice".checkout_hold_until IS 'Until when checkout_payer_id holds it.';

REVOKE ALL ON FUNCTION public.reserve_person_money_capture(uuid, bigint, bigint, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_person_money_capture(uuid, bigint, bigint, bigint, integer) TO service_role;

COMMIT;
