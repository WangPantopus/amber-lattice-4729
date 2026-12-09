-- Backwards compatible: yes. Replaces the body of one server-only function (same arguments, answer, owner and grants).
-- No table, column, index or data changes. The backend deployed before this calls it the same way: it never sends the
-- new value of p_from.
--
-- Quotes in chat (Wave C, after 20261209125000). Calling off an accepted job voids its final bill when one is out, and
-- taking a bill back needs finance.manage. The backend checked that from a read made before the quote was locked, so a
-- bill a colleague sent in between was voided by someone who may not.
--
-- p_from gains 'accepted_unbilled': what someone without finance.manage saw, an accepted job with no bill out. Under
-- the quote's lock, an unpaid final bill then refuses the call with code 'billed'. A bill being sent this moment either
-- is already saved (refused here; it goes out) or isn't (the job is called off, and the send finds the quote closed and
-- voids its own bill unsent): either way one of the two went first.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.close_business_quote(p_quote_id uuid, p_status text, p_from text, p_business_id uuid, p_customer_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE q public."BusinessQuote"; v_voided jsonb; v_was text;
BEGIN
  SELECT * INTO q FROM public."BusinessQuote" WHERE id = p_quote_id
    AND ((p_status = 'withdrawn' AND business_user_id = p_business_id) OR (p_status = 'declined' AND customer_user_id = p_customer_id))
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  IF q.status = p_status THEN RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'voided', '[]'::jsonb); END IF;
  IF q.status <> 'sent' AND NOT (q.status = 'accepted' AND p_status = 'withdrawn' AND p_from IN ('accepted', 'accepted_unbilled')) THEN
    RETURN jsonb_build_object('ok', false, 'code', q.status, 'quote', to_jsonb(q));
  END IF;
  IF q.status = 'accepted' AND p_from = 'accepted_unbilled' AND EXISTS (SELECT 1 FROM public."BusinessInvoice"
      WHERE quote_id = q.id AND quote_part = 'balance' AND status IN ('sent', 'viewed', 'overdue')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'billed', 'quote', to_jsonb(q));
  END IF;
  v_was := q.status;
  v_voided := public.void_quote_invoices(q.id);
  IF v_voided IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_was = 'accepted' THEN 'paid' ELSE 'accepted' END, 'quote', to_jsonb(q));
  END IF;
  UPDATE public."BusinessQuote" SET status = p_status, closed_at = now(), updated_at = now(),
    declined_at = CASE WHEN p_status = 'declined' THEN now() END,
    decline_reason = CASE WHEN p_status = 'declined' THEN p_reason END
   WHERE id = q.id RETURNING * INTO q;
  RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'voided', v_voided, 'closed', v_was);
END;
$$;

REVOKE ALL ON FUNCTION public.close_business_quote(uuid, text, text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_business_quote(uuid, text, text, uuid, uuid, text) TO service_role;

COMMIT;
