-- Backwards compatible: yes. One new table (founder's approval needed: AGENTS.md), two nullable columns on
-- "BusinessInvoice" with their check and indexes, server-only functions, and a trigger on the new table. Deployed
-- backends never read or write any of it, and the new invoice columns stay null on everything they make.
--
-- Quotes in chat (Wave C): a business sends a customer a price in their conversation; the customer accepts it, with or
-- without a deposit by card; the business sends the final bill.
--
--   "BusinessQuote"               one quote. It never changes once sent: changing one makes a new row that replaces it
--   "BusinessInvoice".quote_id    the quote an invoice belongs to
--   "BusinessInvoice".quote_part  'deposit' or 'balance'
--
-- The deposit and the final bill are ordinary invoices, so paying, refunds, disputes, payouts and statements are the
-- invoice rail's own, unchanged. A quote has at most one standing invoice of each part.
--
-- A quote and its card are one thing: the card is the chat message with the quote's own id, written in the same
-- transaction (send_business_quote). So neither exists without the other, a retry finds both, and an open conversation
-- is woken by touching that message when the quote changes (the trigger, as reactions do). Nothing here hangs on an
-- invoice being paid: no chat failure can undo a payment.
--
-- Who wins a race is decided here, under the quote's row lock:
--   - an accept (accept_business_quote), a change (send_business_quote) and a withdraw or decline
--     (close_business_quote) of one quote go one at a time;
--   - a quote is closed only together with its unpaid invoices, and a deposit is made only while the quote is open, so
--     no closed quote has anything anyone can pay. A deposit paid first means it was accepted: closing is refused;
--   - an accepted quote can still be cancelled by the business while no payment on it stands.
-- A payment that still lands on an invoice voided here is given back by the invoice rail (a voided invoice's payment is
-- refunded in full).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."BusinessQuote" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  customer_user_id uuid NOT NULL REFERENCES public."User"(id) ON DELETE CASCADE,
  room_id uuid REFERENCES public."ChatRoom"(id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  line_items jsonb NOT NULL CHECK (CASE WHEN jsonb_typeof(line_items) = 'array' THEN jsonb_array_length(line_items) BETWEEN 1 AND 20 ELSE false END),
  note text CHECK (char_length(note) <= 1000),
  subtotal_cents integer NOT NULL CHECK (subtotal_cents > 0),
  tax_cents integer NOT NULL DEFAULT 0 CHECK (tax_cents BETWEEN 0 AND subtotal_cents),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + tax_cents AND total_cents BETWEEN 100 AND 2500000),
  -- None; the whole total; or a part that leaves a final bill a card can pay. The tax is on that bill, whose lines must
  -- come to at least the tax and at least the card minimum.
  deposit_cents integer NOT NULL DEFAULT 0 CHECK (
    deposit_cents = 0 OR deposit_cents = total_cents
    OR (deposit_cents >= 50 AND deposit_cents <= subtotal_cents - greatest(tax_cents, 50))),
  start_at timestamptz,
  duration_min integer CHECK (duration_min IS NULL OR (start_at IS NOT NULL AND duration_min BETWEEN 15 AND 10080)),
  expires_at timestamptz NOT NULL,
  -- 'expired' is never stored: a quote still 'sent' past expires_at reads as expired everywhere.
  status text NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'accepted', 'declined', 'expired', 'withdrawn', 'replaced', 'done')),
  version integer NOT NULL DEFAULT 1,
  replaces_quote_id uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL,
  replaced_by_quote_id uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL,
  catalog_item_id uuid REFERENCES public."BusinessCatalogItem"(id) ON DELETE SET NULL,
  deposit_invoice_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL,
  balance_invoice_id uuid REFERENCES public."BusinessInvoice"(id) ON DELETE SET NULL,
  fee_basis text CHECK (fee_basis IN ('pantopus', 'own')),
  booking_id uuid REFERENCES public."Booking"(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  declined_at timestamptz,
  decline_reason text CHECK (char_length(decline_reason) <= 300),
  closed_at timestamptz,
  client_request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT business_quote_two_people CHECK (business_user_id <> customer_user_id),
  CONSTRAINT business_quote_request_once UNIQUE (business_user_id, client_request_id)
);
ALTER TABLE public."BusinessQuote" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."BusinessQuote" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."BusinessQuote" TO service_role;

-- The business's list, with and without a status; one customer's quotes; a quote is replaced once; the invoice links.
CREATE INDEX business_quote_business_idx ON public."BusinessQuote" (business_user_id, created_at DESC, id DESC);
CREATE INDEX business_quote_status_idx ON public."BusinessQuote" (business_user_id, status, created_at DESC);
CREATE INDEX business_quote_customer_idx ON public."BusinessQuote" (customer_user_id, created_at DESC);
CREATE UNIQUE INDEX business_quote_replaced_once_idx ON public."BusinessQuote" (replaces_quote_id) WHERE replaces_quote_id IS NOT NULL;
CREATE INDEX business_quote_deposit_invoice_idx ON public."BusinessQuote" (deposit_invoice_id) WHERE deposit_invoice_id IS NOT NULL;
CREATE INDEX business_quote_balance_invoice_idx ON public."BusinessQuote" (balance_invoice_id) WHERE balance_invoice_id IS NOT NULL;

COMMENT ON TABLE public."BusinessQuote" IS 'Wave C: a price a business sent a customer in chat. Server only. Its card is the ChatMessage with the same id.';
COMMENT ON COLUMN public."BusinessQuote".created_by_user_id IS 'The team member who sent it. Never sent to the customer.';
COMMENT ON COLUMN public."BusinessQuote".fee_basis IS 'Who brought the customer (pantopus | own), fixed by the deposit''s payment and used again for the final bill.';

-- ── The invoices of a quote ──────────────────────────────────
ALTER TABLE public."BusinessInvoice"
  ADD COLUMN quote_id uuid REFERENCES public."BusinessQuote"(id) ON DELETE SET NULL,
  ADD COLUMN quote_part text;
-- A quote that goes (with its business's or customer's account) leaves quote_part behind: asking for both or neither
-- would make that deletion fail.
ALTER TABLE public."BusinessInvoice" ADD CONSTRAINT business_invoice_quote_part CHECK (
  (quote_part IS NULL AND quote_id IS NULL) OR (quote_part IS NOT NULL AND quote_part IN ('deposit', 'balance')));
CREATE INDEX business_invoice_quote_idx ON public."BusinessInvoice" (quote_id) WHERE quote_id IS NOT NULL;
CREATE UNIQUE INDEX business_invoice_quote_part_once_idx ON public."BusinessInvoice" (quote_id, quote_part)
  WHERE quote_id IS NOT NULL AND status <> 'void';

COMMENT ON COLUMN public."BusinessInvoice".quote_id IS 'Wave C: the quote this invoice is the deposit or the final bill of.';
COMMENT ON COLUMN public."BusinessInvoice".quote_part IS 'Wave C: deposit | balance. An unpaid deposit is only a step of accepting: never listed, never owed.';

-- ── Waking open conversations ────────────────────────────────
CREATE FUNCTION public.touch_business_quote_card() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  -- Only the message's revision moves: its text, its edited mark and everyone's unread counts stay as they are.
  UPDATE public."ChatMessage" SET sync_version = sync_version WHERE id = NEW.id;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- A card that isn't woken is read fresh the next time it is shown. It never undoes an answer.
  RAISE WARNING 'quote card not touched: %', SQLERRM;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.touch_business_quote_card() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER touch_business_quote_card AFTER UPDATE ON public."BusinessQuote" FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status OR NEW.balance_invoice_id IS DISTINCT FROM OLD.balance_invoice_id)
  EXECUTE FUNCTION public.touch_business_quote_card();

-- ── The quote's unpaid invoices, voided (the caller holds the quote's lock) ───
-- Null when one was paid (and not given back in full): that payment stands. Otherwise those voided, [{ id, part,
-- payment_id }], whose started payments the caller lets go at Stripe.
CREATE FUNCTION public.void_quote_invoices(p_quote_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_voided jsonb;
BEGIN
  PERFORM 1 FROM public."BusinessInvoice" WHERE quote_id = p_quote_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public."BusinessInvoice" WHERE quote_id = p_quote_id AND status = 'paid') THEN
    RETURN NULL;
  END IF;
  WITH voided AS (
    UPDATE public."BusinessInvoice" SET status = 'void', checkout_hold_until = NULL
     WHERE quote_id = p_quote_id AND status IN ('sent', 'viewed', 'overdue')
     RETURNING id, quote_part, payment_id
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'part', quote_part, 'payment_id', payment_id)), '[]'::jsonb) INTO v_voided FROM voided;
  RETURN v_voided;
END;
$$;

-- ── Sending a quote, or changing one ─────────────────────────
-- p_quote: the new row's columns, and p_message the sentence apps without the card show. Answers { ok, made, quote,
-- voided } or { ok: false, code, quote? } with code 'not_found' or what the quote to replace is now ('accepted',
-- 'replaced', 'declined', 'withdrawn', 'done'). A retry with the same client_request_id answers the first one's row
-- (made false). A block between the two refuses the message and, with it, the whole quote (DIRECT_MESSAGE_BLOCKED).
CREATE FUNCTION public.send_business_quote(p_quote jsonb, p_message text) RETURNS jsonb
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
  -- No chat push (push_delivery_requested): the customer hears of a quote once, from its notice.
  INSERT INTO public."ChatMessage" (id, room_id, user_id, type, message, metadata)
  VALUES (q.id, q.room_id, q.business_user_id, 'system', p_message, jsonb_build_object('kind', 'quote', 'quote_id', q.id, 'v', 1));
  IF q.replaces_quote_id IS NOT NULL THEN
    UPDATE public."BusinessQuote" SET status = 'replaced', replaced_by_quote_id = q.id, closed_at = now(), updated_at = now()
     WHERE id = q.replaces_quote_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'made', true, 'quote', to_jsonb(q), 'voided', v_voided);
END;
$$;

-- ── Accepting ────────────────────────────────────────────────
-- No deposit: accepted now. With one: the deposit invoice to pay, made here once (the quote is accepted when it is
-- paid). Answers { ok: true, quote, accepted: true when this call accepted it, invoice_id: the deposit to pay, paid: true
-- when the deposit is paid and the quote only waits to be marked }, or { ok: false, code, quote } with 'not_found',
-- 'expired', 'changed' or what it is now.
CREATE FUNCTION public.accept_business_quote(p_quote_id uuid, p_customer_id uuid, p_expected_total_cents integer, p_fee_cents integer, p_fee_basis text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE q public."BusinessQuote"; v_invoice public."BusinessInvoice"; v_whole boolean;
BEGIN
  SELECT * INTO q FROM public."BusinessQuote" WHERE id = p_quote_id AND customer_user_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  IF q.status IN ('accepted', 'done') THEN RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q)); END IF;
  IF q.status <> 'sent' THEN RETURN jsonb_build_object('ok', false, 'code', q.status, 'quote', to_jsonb(q)); END IF;
  SELECT * INTO v_invoice FROM public."BusinessInvoice" WHERE quote_id = q.id AND quote_part = 'deposit' AND status <> 'void';
  IF FOUND AND v_invoice.status = 'paid' THEN
    RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'paid', true, 'invoice_id', v_invoice.id);
  END IF;
  IF q.expires_at <= now() THEN RETURN jsonb_build_object('ok', false, 'code', 'expired', 'quote', to_jsonb(q)); END IF;
  IF q.total_cents IS DISTINCT FROM p_expected_total_cents THEN RETURN jsonb_build_object('ok', false, 'code', 'changed', 'quote', to_jsonb(q)); END IF;

  IF q.deposit_cents = 0 THEN
    UPDATE public."BusinessQuote" SET status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = q.id RETURNING * INTO q;
    RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'accepted', true);
  END IF;
  IF v_invoice.id IS NULL THEN
    -- A deposit of the whole total carries the quote's tax; otherwise the tax is on the final bill.
    v_whole := q.deposit_cents = q.total_cents;
    INSERT INTO public."BusinessInvoice" (business_user_id, recipient_user_id, line_items, subtotal_cents, tax_cents, tips_on,
      fee_cents, fee_basis, total_cents, currency, status, way_in, started_by, quote_id, quote_part)
    VALUES (q.business_user_id, q.customer_user_id,
      jsonb_build_array(jsonb_build_object('description', CASE WHEN v_whole THEN q.title ELSE 'Deposit for ' || q.title END,
        'amount_cents', CASE WHEN v_whole THEN q.subtotal_cents ELSE q.deposit_cents END, 'quantity', 1)),
      CASE WHEN v_whole THEN q.subtotal_cents ELSE q.deposit_cents END, CASE WHEN v_whole THEN q.tax_cents ELSE 0 END, false,
      coalesce(p_fee_cents, 0), p_fee_basis, q.deposit_cents, 'usd', 'sent', 'invoice', 'business', q.id, 'deposit')
    RETURNING * INTO v_invoice;
    UPDATE public."BusinessQuote" SET deposit_invoice_id = v_invoice.id, updated_at = now() WHERE id = q.id RETURNING * INTO q;
  END IF;
  RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'invoice_id', v_invoice.id);
END;
$$;

-- ── Withdrawing and declining ────────────────────────────────
-- p_status 'withdrawn' (the business takes it back: p_business_id) or 'declined' (the customer says no: p_customer_id).
-- p_from is what it was when they saw it: 'sent', or 'accepted' when the business calls off a job the customer accepted
-- (while no payment on it stands: code 'paid' when one does). So taking back a quote never undoes an accept that got in
-- just before. Answers { ok: true, quote, voided, closed: what it was before this call closed it }, or { ok: false, code, quote }.
CREATE FUNCTION public.close_business_quote(p_quote_id uuid, p_status text, p_from text, p_business_id uuid, p_customer_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE q public."BusinessQuote"; v_voided jsonb; v_was text;
BEGIN
  SELECT * INTO q FROM public."BusinessQuote" WHERE id = p_quote_id
    AND ((p_status = 'withdrawn' AND business_user_id = p_business_id) OR (p_status = 'declined' AND customer_user_id = p_customer_id))
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  IF q.status = p_status THEN RETURN jsonb_build_object('ok', true, 'quote', to_jsonb(q), 'voided', '[]'::jsonb); END IF;
  IF q.status <> 'sent' AND NOT (q.status = 'accepted' AND p_status = 'withdrawn' AND p_from = 'accepted') THEN
    RETURN jsonb_build_object('ok', false, 'code', q.status, 'quote', to_jsonb(q));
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

-- ── Reading cards ────────────────────────────────────────────
-- Everything the cards of these quotes show, in one read: a chat page with quotes costs one call however many there are.
-- p_actor_id is the signed-in person, for the buttons their role on the business's team allows.
CREATE FUNCTION public.business_quote_cards(p_quote_ids uuid[], p_actor_id uuid) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
SELECT jsonb_build_object(
  'quote', to_jsonb(q) - 'created_by_user_id' - 'client_request_id',
  'previous_total_cents', (SELECT p.total_cents FROM public."BusinessQuote" p WHERE p.id = q.replaces_quote_id),
  -- The standing invoice of each part; for the deposit also one refunded in full (void, with when it was paid).
  'deposit', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents)
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'deposit' AND (i.status <> 'void' OR i.paid_at IS NOT NULL)
     ORDER BY (i.status <> 'void') DESC, i.created_at DESC LIMIT 1),
  'balance', (SELECT jsonb_build_object('id', i.id, 'status', i.status, 'paid_at', i.paid_at, 'total_cents', i.total_cents, 'refunded_cents', i.refunded_cents)
     FROM public."BusinessInvoice" i WHERE i.quote_id = q.id AND i.quote_part = 'balance' AND i.status <> 'void' LIMIT 1),
  'users', (SELECT jsonb_agg(jsonb_build_object('id', u.id, 'username', u.username, 'name', u.name, 'first_name', u.first_name,
       'middle_name', u.middle_name, 'last_name', u.last_name, 'profile_picture_url', u.profile_picture_url, 'account_type', u.account_type))
     FROM public."User" u WHERE u.id IN (q.business_user_id, q.customer_user_id)),
  'profiles', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', l.user_id, 'handle', l.handle, 'display_name', l.display_name, 'avatar_url', l.avatar_url)), '[]'::jsonb)
     FROM public."LocalProfile" l WHERE l.user_id = q.customer_user_id),
  'time_zone', (SELECT b.timezone FROM public."BusinessLocation" b WHERE b.business_user_id = q.business_user_id AND b.is_active
     ORDER BY b.is_primary DESC NULLS LAST LIMIT 1),
  'blocked', EXISTS (SELECT 1 FROM public."UserBlock" k
     WHERE (k.blocker_user_id = q.business_user_id AND k.blocked_user_id = q.customer_user_id)
        OR (k.blocker_user_id = q.customer_user_id AND k.blocked_user_id = q.business_user_id)),
  'can_quote', public.business_has_permission(q.business_user_id, 'quotes.manage'::public.business_permission, p_actor_id),
  'can_bill', public.business_has_permission(q.business_user_id, 'finance.manage'::public.business_permission, p_actor_id))
FROM public."BusinessQuote" q WHERE q.id = ANY (p_quote_ids);
$$;

REVOKE ALL ON FUNCTION public.void_quote_invoices(uuid), public.send_business_quote(jsonb, text),
  public.accept_business_quote(uuid, uuid, integer, integer, text), public.close_business_quote(uuid, text, text, uuid, uuid, text),
  public.business_quote_cards(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_quote_invoices(uuid), public.send_business_quote(jsonb, text),
  public.accept_business_quote(uuid, uuid, integer, integer, text), public.close_business_quote(uuid, text, text, uuid, uuid, text),
  public.business_quote_cards(uuid[], uuid) TO service_role;

COMMIT;
