-- Backwards compatible: yes. Replaces the body of one server-only function (same arguments, answer, owner and grants).
-- No table, column, index or data changes. The backend deployed before this calls it the same way.
--
-- Quotes in chat (Wave C, after 20261209125000). Changing a quote (send_business_quote with replaces_quote_id) wrote
-- the new quote's card into the conversation first, which locks the conversation's row, and only then marked the old
-- quote replaced, which touches the old card's message: conversation, then message. A reaction to that old card takes
-- them the other way (its message, then the conversation: advance_chat_reaction_revision, 20261023140000). The two at
-- the same moment waited on each other until the database ended one: the reaction failed, or the old card wasn't woken.
--
-- Now the old quote is marked first, so everything that touches a card's message takes its message, then the
-- conversation. Nothing else about the function changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.send_business_quote(p_quote jsonb, p_message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  q public."BusinessQuote" := jsonb_populate_record(NULL::public."BusinessQuote", p_quote);
  old public."BusinessQuote";
  v_voided jsonb := '[]'::jsonb;
BEGIN
  IF q.business_user_id IS NULL OR q.customer_user_id IS NULL OR q.client_request_id IS NULL THEN
    RAISE EXCEPTION 'send_business_quote: incomplete quote' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('business-quote:' || q.business_user_id::text || ':' || q.client_request_id::text, 0));
  SELECT * INTO old FROM public."BusinessQuote"
   WHERE business_user_id = q.business_user_id AND client_request_id = q.client_request_id;
  IF FOUND THEN RETURN jsonb_build_object('ok', true, 'made', false, 'quote', to_jsonb(old)); END IF;

  q.version := 1;
  IF q.replaces_quote_id IS NOT NULL THEN
    SELECT * INTO old FROM public."BusinessQuote" WHERE id = q.replaces_quote_id
       AND business_user_id = q.business_user_id AND customer_user_id = q.customer_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
    IF old.status <> 'sent' THEN RETURN jsonb_build_object('ok', false, 'code', old.status, 'quote', to_jsonb(old)); END IF;
    v_voided := public.void_quote_invoices(old.id);
    IF v_voided IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'accepted', 'quote', to_jsonb(old)); END IF;
    q.version := old.version + 1;
  END IF;

  INSERT INTO public."BusinessQuote" (id, business_user_id, customer_user_id, room_id, created_by_user_id, title, line_items,
    note, subtotal_cents, tax_cents, total_cents, deposit_cents, start_at, duration_min, expires_at, version,
    replaces_quote_id, catalog_item_id, client_request_id)
  VALUES (coalesce(q.id, gen_random_uuid()), q.business_user_id, q.customer_user_id,
    public.get_or_create_direct_chat(q.business_user_id, q.customer_user_id), q.created_by_user_id, q.title, q.line_items,
    q.note, q.subtotal_cents, coalesce(q.tax_cents, 0), q.total_cents, coalesce(q.deposit_cents, 0), q.start_at,
    q.duration_min, q.expires_at, q.version, q.replaces_quote_id, q.catalog_item_id, q.client_request_id)
  RETURNING * INTO q;
  -- The old quote before the new card: marking it touches its card's message, and a message is locked before its
  -- conversation everywhere else (see the top).
  IF q.replaces_quote_id IS NOT NULL THEN
    UPDATE public."BusinessQuote" SET status = 'replaced', replaced_by_quote_id = q.id, closed_at = now(), updated_at = now()
     WHERE id = q.replaces_quote_id;
  END IF;
  -- No chat push (push_delivery_requested): the customer hears of a quote once, from its notice.
  INSERT INTO public."ChatMessage" (id, room_id, user_id, type, message, metadata)
  VALUES (q.id, q.room_id, q.business_user_id, 'system', p_message, jsonb_build_object('kind', 'quote', 'quote_id', q.id, 'v', 1));
  RETURN jsonb_build_object('ok', true, 'made', true, 'quote', to_jsonb(q), 'voided', v_voided);
END;
$$;

REVOKE ALL ON FUNCTION public.send_business_quote(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_business_quote(jsonb, text) TO service_role;

COMMIT;
