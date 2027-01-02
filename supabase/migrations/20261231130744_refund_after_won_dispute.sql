-- Backwards compatible: yes. Five functions keep their arguments, answers, owner, grants and lock order (Gig, Payment, PaymentRefundRequest); one
-- test in each of them changes. For a payment that never had a dispute they answer as before. No table, column or row changes.
--
-- A dispute that is over keeps its number on the payment (dispute_id) for ever. These functions refused every payment with such a number, also one
-- whose dispute we had won: a refund that was still open was never sent again, staff couldn't refund, and the task couldn't be called off.
-- Now they refuse while the payment is disputed, or its dispute isn't 'won'. 'won' stands there only once every dispute of the charge is over and
-- the bank kept nothing (apply_payment_dispute, 20261231130737). 'lost', an open one, and one whose state nobody knows are refused as before.
--
-- One refund stays refused after a win as well: while it was open the bank gave the customer a part of it, and that came back later. Its mark at the
-- end of provider_status (settle_payment_dispute, 20261231130737) says that a person decides, so claim_payment_refund never lets it go out.

BEGIN;
SET LOCAL lock_timeout = '5s';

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
      'p.dispute_id IS NULL AND p.payment_status<>''disputed''', '(p.dispute_id IS NULL OR p.dispute_status IS NOT DISTINCT FROM ''won'') AND p.payment_status<>''disputed''')
  ) AS list(fn, old_test, new_test) LOOP
    body := pg_get_functiondef(one.fn::regprocedure);
    places := (length(body) - length(replace(body, one.old_test, ''))) / length(one.old_test);
    IF places <> 1 THEN
      RAISE EXCEPTION '% is not the one this file knows: its test for a dispute is there % times, not once', one.fn, places;
    END IF;
    EXECUTE replace(body, one.old_test, one.new_test);
  END LOOP;
END $do$;

REVOKE ALL ON FUNCTION public.reserve_payment_refund_before_stop_fence(uuid, text, uuid, text, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_payment_refund_before_stop_fence(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_gig_stop_current(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_gig_stop_preview(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_gig_stop_request(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_payment_refund_before_stop_fence(uuid, text, uuid, text, integer, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_payment_refund_before_stop_fence(uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_gig_stop_current(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_gig_stop_preview(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.read_gig_stop_request(uuid, uuid, uuid) TO service_role;

COMMIT;
