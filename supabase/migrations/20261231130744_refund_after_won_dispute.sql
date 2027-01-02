-- Backwards compatible: yes. Eight functions keep their arguments, answers, owner and grants; one place in each of them changes, and one small
-- function is new. For a payment that never had a dispute they answer as before. No table, column or row changes.
--
-- A dispute that is over keeps its number on the payment (dispute_id) for ever. These functions refused every payment with such a number, also one
-- whose dispute we had won: a refund that was still open was never sent again, staff couldn't refund, and the task couldn't be called off.
-- Now they refuse while the payment is disputed, or its dispute isn't 'won'. 'won' stands there only once every dispute of the charge is over and
-- the bank kept nothing (apply_payment_dispute, 20261231130737). 'lost', an open one, and one whose state nobody knows are refused as before.
--
-- One refund stays refused after a win as well: while it was open the bank gave the customer a part of it, and that came back later. Its mark at the
-- end of provider_status (settle_payment_dispute, 20261231130737) says that a person decides, so claim_payment_refund never lets it go out.
--
-- And one lock order: the task, then its payment, then the refund, as settle_payment_dispute has it. reserve_payment_refund and
-- record_payment_refund_receipts locked the payment first and wrote to the task later, so a refund and a dispute of one task in the same moment could
-- wait for each other. Both lock the task here, before the functions inside them lock the payment.
--
-- And a counter order: order_app_payments counts an open refund as money on its way back. Of one that the bank paid a part of, only what is still
-- missing counts (refund_still_missing), or an order of which money stays would look as if all of it went back.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- What of an open refund still has to go back. The whole of it, but for one that the bank paid a part of in a dispute: less what the bank took since it
-- was asked for and what was given back in Stripe's own pages since, and never more than is left of the charge. Won since, the bank has taken nothing.
-- The same sum as missingByRequest in paymentRefundService.js. Times are whole seconds, as Stripe's are. It locks nothing.
CREATE OR REPLACE FUNCTION public.refund_still_missing(p public."Payment", q public."PaymentRefundRequest")
RETURNS bigint LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN q.status = 'pending' AND q.provider_status LIKE '%the bank took a part in a dispute, person' THEN
    (SELECT greatest(0, greatest(0, least(q.amount_cents - bank.since,
              public.payment_captured_amount(p) - bank.in_all - (greatest(back.given, back.in_all, (p.dispute->>'refunded_before')::bigint) - back.given))) - back.given)
       FROM (SELECT coalesce(sum(d.amount_cents), 0) AS in_all,
                    coalesce(sum(d.amount_cents) FILTER (WHERE coalesce(d.closed_at::timestamptz, 'infinity') >= date_trunc('second', q.created_at)), 0) AS since
               FROM public.bank_disputes_in(p.dispute) d WHERE d.status = 'lost') bank,
            (SELECT coalesce(sum(r.amount_cents), 0) AS in_all,
                    coalesce(sum(r.amount_cents) FILTER (WHERE r.request_id IS NULL AND r.provider_created_at >= date_trunc('second', q.created_at)), 0) AS given
               FROM public."PaymentRefundReceipt" r WHERE r.payment_id = p.id AND r.status = 'succeeded') back)::bigint
    ELSE q.amount_cents END
$$;
REVOKE ALL ON FUNCTION public.refund_still_missing(public."Payment", public."PaymentRefundRequest") FROM PUBLIC, anon, authenticated;
-- order_app_payments reads with the rights of who asks.
GRANT EXECUTE ON FUNCTION public.refund_still_missing(public."Payment", public."PaymentRefundRequest") TO service_role;

DO $do$
DECLARE
  one record;
  body text;
  places integer;
BEGIN
  IF to_regprocedure('public.settle_payment_dispute(uuid,integer,jsonb)') IS NULL
    OR position('''the bank took a part in a dispute, person''' IN pg_get_functiondef('public.settle_payment_dispute(uuid,integer,jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'This file comes after 20261231130737 (bank dispute note): before it, ''won'' doesn''t say that every dispute of the charge is over, and no refund has the mark for a person';
  END IF;
  FOR one IN SELECT * FROM (VALUES
    ('public.reserve_payment_refund_before_stop_fence(uuid,text,uuid,text,integer,text,text,jsonb,text)',
      'p.dispute_id IS NOT NULL OR p.payment_status=''disputed''', '(p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM ''won'') OR p.payment_status=''disputed'''),
    ('public.claim_payment_refund_before_stop_fence(uuid,uuid,text,uuid)',
      'p.dispute_id IS NOT NULL OR p.payment_status=''disputed''', '(p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM ''won'') OR p.payment_status=''disputed''
  OR (r.status=''pending'' AND r.provider_status LIKE ''%the bank took a part in a dispute, person'')'),
    ('public.check_gig_stop_current(uuid,uuid)',
      'p.dispute_id IS NOT NULL OR p.payment_status=''disputed''', '(p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM ''won'') OR p.payment_status=''disputed'''),
    ('public.read_gig_stop_preview(uuid,uuid,text,text)',
      'p.dispute_id IS NOT NULL OR p.payment_status=''disputed''', '(p.dispute_id IS NOT NULL AND p.dispute_status IS DISTINCT FROM ''won'') OR p.payment_status=''disputed'''),
    ('public.read_gig_stop_request(uuid,uuid,uuid)',
      'p.dispute_id IS NULL AND p.payment_status<>''disputed''', '(p.dispute_id IS NULL OR p.dispute_status IS NOT DISTINCT FROM ''won'') AND p.payment_status<>''disputed'''),
    ('public.reserve_payment_refund(uuid,text,uuid,text,integer,text,text,jsonb,text)',
      '  PERFORM 1 FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;', '  PERFORM 1 FROM public."Gig" WHERE id=(SELECT gig_id FROM public."Payment" WHERE id=p_payment_id) FOR UPDATE;
  PERFORM 1 FROM public."Payment" WHERE id=p_payment_id FOR UPDATE;'),
    ('public.record_payment_refund_receipts(uuid,jsonb,jsonb)',
      'PERFORM 1 FROM public."Gig" WHERE id=target_gig FOR UPDATE; END IF;', 'PERFORM 1 FROM public."Gig" WHERE id=target_gig FOR UPDATE;
 ELSE PERFORM 1 FROM public."Gig" WHERE id=(SELECT gig_id FROM public."Payment" WHERE id=p_payment_id) FOR UPDATE; END IF;'),
    ('public.order_app_payments(uuid[])',
      'sum(q.amount_cents)', 'sum(public.refund_still_missing(p, q))')
  ) AS list(fn, old_text, new_text) LOOP
    body := pg_get_functiondef(one.fn::regprocedure);
    places := (length(body) - length(replace(body, one.old_text, ''))) / length(one.old_text);
    IF places <> 1 THEN
      RAISE EXCEPTION '% is not the one this file knows: what changes here is there % times, not once', one.fn, places;
    END IF;
    EXECUTE replace(body, one.old_text, one.new_text);
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION public.order_app_payments(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_payment_refund_receipts(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_payment_refund_before_stop_fence(uuid, text, uuid, text, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_payment_refund_before_stop_fence(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_gig_stop_current(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_gig_stop_preview(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_gig_stop_request(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_app_payments(uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_payment_refund(uuid, text, uuid, text, integer, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_payment_refund_receipts(uuid, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_payment_refund_before_stop_fence(uuid, text, uuid, text, integer, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_payment_refund_before_stop_fence(uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_gig_stop_current(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_gig_stop_preview(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_gig_stop_request(uuid, uuid, uuid) TO service_role;

COMMIT;
