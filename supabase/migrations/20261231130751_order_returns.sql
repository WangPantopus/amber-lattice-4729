-- Sending something back to a shop because the customer changed their mind (docs/product/buying-journey/returns/README.md).
--   1. An order and its lines keep the rules about returns they were sold under. Filled as they are made, never changed after. An older order has none.
--   2. restock_order_return puts what came back into stock again: once for a return, and only what the shop marked.
--   3. begin_order_return_refund: "I have it back" stands under the order's lock, and never beside a refund asked for under "Something was wrong".
--   4. finish_order_return: what was refunded for it stands on the order ("returns"), once, and stays there without a name or a word when the account goes.
--      Also for one that staff settled by hand (`p_hand`): then with what was given back since, which can be nothing.
--   5. A photo of what came back is written down as due to be deleted until it is kept, and again when its return is deleted.
-- The return itself is one "AgentRequest" for each order, kind `order_return` (services/businessCommerce/orderReturns.js). No new table, no backfill.
-- Backwards compatible: yes. Three nullable columns, and functions nothing calls yet.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."BusinessOrder" ADD COLUMN IF NOT EXISTS return_terms jsonb, ADD COLUMN IF NOT EXISTS returns jsonb;
ALTER TABLE public."BusinessOrderItem" ADD COLUMN IF NOT EXISTS returnable boolean;

-- Settings that can't be read, or aren't right, never stop an order: it then has no rules, and nothing is promised.
CREATE OR REPLACE FUNCTION public.order_return_terms() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'order_returns: an order keeps the rules it was sold under' USING ERRCODE = 'PT409'; END IF;
  NEW.return_terms := NULL;
  BEGIN
    SELECT commerce_settings->'returns' INTO r FROM public."BusinessProfile" WHERE business_user_id = NEW.business_user_id;
    IF jsonb_typeof(r) = 'object' AND r->>'days' IN ('0', '14', '30') AND jsonb_typeof(r->'days') = 'number' THEN
      IF r->>'days' = '0' THEN NEW.return_terms := '{"version": 1, "days": 0}'::jsonb;
      ELSIF r->>'postage' IN ('customer', 'shop') AND jsonb_typeof(r->'by_mail') = 'boolean' AND jsonb_typeof(r->'in_person') = 'boolean'
        AND (r->'by_mail' = 'true'::jsonb OR r->'in_person' = 'true'::jsonb) THEN
        NEW.return_terms := jsonb_build_object('version', 1, 'days', r->'days', 'postage', r->'postage', 'by_mail', r->'by_mail', 'in_person', r->'in_person');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN NEW.return_terms := NULL;
  END;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.order_item_returnable() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE c record;
BEGIN
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'order_returns: a line keeps the rules it was sold under' USING ERRCODE = 'PT409'; END IF;
  NEW.returnable := NULL;
  BEGIN
    IF (SELECT (o.return_terms->>'days')::integer FROM public."BusinessOrder" o WHERE o.id = NEW.order_id) > 0 THEN
      SELECT i.kind, i.details INTO c FROM public."BusinessCatalogItem" i WHERE i.id = NEW.catalog_item_id;
      NEW.returnable := FOUND AND NOT coalesce(jsonb_typeof(c.details->'batch') = 'object', false)
        AND CASE WHEN jsonb_typeof(c.details->'returnable') = 'boolean' THEN (c.details->>'returnable')::boolean ELSE c.kind = 'product' END;
    END IF;
  EXCEPTION WHEN OTHERS THEN NEW.returnable := NULL;
  END;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS order_return_terms_kept ON public."BusinessOrder";
CREATE TRIGGER order_return_terms_kept BEFORE INSERT ON public."BusinessOrder" FOR EACH ROW EXECUTE FUNCTION public.order_return_terms();
DROP TRIGGER IF EXISTS order_return_terms_fixed ON public."BusinessOrder";
CREATE TRIGGER order_return_terms_fixed BEFORE UPDATE ON public."BusinessOrder" FOR EACH ROW
  WHEN (OLD.return_terms IS DISTINCT FROM NEW.return_terms) EXECUTE FUNCTION public.order_return_terms();
DROP TRIGGER IF EXISTS order_item_returnable_kept ON public."BusinessOrderItem";
CREATE TRIGGER order_item_returnable_kept BEFORE INSERT ON public."BusinessOrderItem" FOR EACH ROW EXECUTE FUNCTION public.order_item_returnable();
DROP TRIGGER IF EXISTS order_item_returnable_fixed ON public."BusinessOrderItem";
CREATE TRIGGER order_item_returnable_fixed BEFORE UPDATE ON public."BusinessOrderItem" FOR EACH ROW
  WHEN (OLD.returnable IS DISTINCT FROM NEW.returnable) EXECUTE FUNCTION public.order_item_returnable();

-- The shop has it back: from here the return's money goes, and nothing else of this order's does. `p_seen`: the request as that person's screen read it.
CREATE OR REPLACE FUNCTION public.begin_order_return_refund(p_order_id uuid, p_request_id uuid, p_seen timestamptz, p_back jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE o public."BusinessOrder"; q public."AgentRequest"; v_given integer;
BEGIN
  SELECT * INTO o FROM public."BusinessOrder" WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR o.status <> 'completed' THEN RETURN jsonb_build_object('ok', false, 'error', 'MOVED_ON'); END IF;
  SELECT * INTO q FROM public."AgentRequest" WHERE id = p_request_id AND kind = 'order_return' AND outcome->>'order_id' = o.id::text FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'MOVED_ON'); END IF;
  -- The same press again, or its answer was lost.
  IF q.outcome->'back'->>'key' = p_back->>'key' THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  IF q.status <> 'waiting' OR q.outcome->>'state' NOT IN ('accepted', 'sent') OR q.updated_at IS DISTINCT FROM p_seen THEN
    RETURN jsonb_build_object('ok', false, 'error', 'MOVED_ON'); END IF;
  -- Not locked: order_refund_ask_alone waits for the order's lock, so one of the two always sees the other.
  PERFORM 1 FROM public."AgentRequest" r WHERE r.user_id = q.user_id AND r.kind = 'refund_ask' AND r.status = 'waiting' AND r.outcome->>'order_id' = o.id::text;
  IF FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ASKED_FIRST'); END IF;
  -- What had gone back when they pressed stays with the return: every try of its refund says it again, so that one made by hand since is never
  -- paid a second time. More went back while they looked: they look again.
  SELECT coalesce((SELECT p.refunded_amount FROM public."Payment" p WHERE p.id = o.payment_id), 0)
       + coalesce((SELECT sum(l.amount_cents) FROM public."BusinessGiftCardLedger" l WHERE l.order_id = o.id AND l.entry_kind = 'refund_credit'), 0) INTO v_given;
  IF v_given IS DISTINCT FROM (p_back->>'seen')::integer THEN RETURN jsonb_build_object('ok', false, 'error', 'MOVED_ON'); END IF;
  UPDATE public."AgentRequest" SET outcome = outcome || jsonb_build_object('state', 'refunding', 'back', p_back - 'restocked_at'), due_at = now() + interval '3 days', updated_at = clock_timestamp() WHERE id = q.id;
  RETURN jsonb_build_object('ok', true, 'changed', true);
END $$;

-- And the other way round: nobody asks for a refund of an order while its return is being refunded.
CREATE OR REPLACE FUNCTION public.order_refund_ask_alone() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.outcome->>'order_id' !~ '^[0-9a-f-]{36}$' THEN RETURN NEW; END IF;
  PERFORM 1 FROM public."BusinessOrder" o WHERE o.id = (NEW.outcome->>'order_id')::uuid FOR SHARE;
  IF EXISTS (SELECT FROM public."AgentRequest" q WHERE q.user_id = NEW.user_id AND q.kind = 'order_return' AND q.status = 'waiting'
      AND q.outcome->>'order_id' = NEW.outcome->>'order_id' AND q.outcome->>'state' = 'refunding') THEN
    RAISE EXCEPTION 'order_returns: a return of this order is being refunded' USING ERRCODE = 'PT409'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS order_refund_ask_alone ON public."AgentRequest";
CREATE TRIGGER order_refund_ask_alone BEFORE INSERT OR UPDATE ON public."AgentRequest" FOR EACH ROW
  WHEN (NEW.kind = 'refund_ask' AND NEW.status = 'waiting') EXECUTE FUNCTION public.order_refund_ask_alone();

-- Its money went back: the return is over, and the order keeps what and how much. Once, however often it is said.
CREATE OR REPLACE FUNCTION public.finish_order_return(p_order_id uuid, p_request_id uuid, p_refund_id uuid, p_cents integer, p_hand boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE o public."BusinessOrder"; q public."AgentRequest"; v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO o FROM public."BusinessOrder" WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  SELECT * INTO q FROM public."AgentRequest" WHERE id = p_request_id AND kind = 'order_return' AND outcome->>'order_id' = o.id::text FOR UPDATE;
  IF o.returns @> jsonb_build_array(jsonb_build_object('refund', p_refund_id)) THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  IF q.id IS NULL OR q.outcome->>'state' IS DISTINCT FROM 'refunding' OR p_cents IS NULL OR p_cents < (CASE WHEN p_hand THEN 0 ELSE 1 END)
    OR p_hand IS DISTINCT FROM (q.outcome ? 'hand') THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_BACK'); END IF;
  UPDATE public."BusinessOrder" SET returns = coalesce(returns, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('refund', p_refund_id, 'state', CASE WHEN p_cents > 0 THEN 'refunded' ELSE 'returned' END,
      'items', q.outcome->'items', 'cents', p_cents, 'at', v_now)) WHERE id = o.id;
  UPDATE public."AgentRequest" SET status = 'done', closed_at = v_now, updated_at = v_now,
      outcome = (outcome - 'wait') || CASE WHEN p_cents > 0 THEN jsonb_build_object('state', 'refunded', 'refunded', jsonb_build_object('cents', p_cents, 'at', v_now))
        ELSE jsonb_build_object('state', 'ended') END WHERE id = q.id;
  RETURN jsonb_build_object('ok', true, 'changed', true);
END $$;

-- The order first and the items by id, as place_business_order and transition_business_order do. What goes back is the return's own list, so never more
-- than was asked for; the mark on the request makes it once. An item that is gone, isn't counted, or is counted by a register is left alone.
CREATE OR REPLACE FUNCTION public.restock_order_return(p_order_id uuid, p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE o public."BusinessOrder"; q public."AgentRequest"; v_back jsonb; v_given jsonb;
BEGIN
  SELECT * INTO o FROM public."BusinessOrder" WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND'); END IF;
  SELECT * INTO q FROM public."AgentRequest" WHERE id = p_request_id AND kind = 'order_return' AND outcome->>'order_id' = o.id::text FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'RETURN_NOT_FOUND'); END IF;
  IF q.outcome->'back' ? 'restocked_at' THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  IF q.outcome->>'state' NOT IN ('refunding', 'refunded', 'ended') OR (q.outcome->'back'->'restock') IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_BACK'); END IF;
  PERFORM 1 FROM public."BusinessCatalogItem" c WHERE c.id IN (SELECT i.catalog_item_id FROM public."BusinessOrderItem" i WHERE i.order_id = o.id) ORDER BY c.id FOR UPDATE;
  SELECT jsonb_agg(jsonb_build_object('catalog_item_id', i.catalog_item_id, 'quantity', least(l.quantity, i.quantity), 'selected_modifiers', i.selected_modifiers))
    INTO v_back FROM jsonb_to_recordset(q.outcome->'items') AS l(line uuid, quantity integer)
    JOIN public."BusinessOrderItem" i ON i.id = l.line AND i.order_id = o.id AND i.stock_decremented AND i.catalog_item_id IS NOT NULL
   WHERE l.quantity > 0;
  WITH back AS (
    SELECT l.catalog_item_id AS item_id, sum(l.quantity) FILTER (WHERE s.split IS NULL OR w.cell IS NOT NULL)::integer AS quantity,
        public.catalog_stock_moved(s.split, v_back, l.catalog_item_id, o.location_id, 1) AS split
      FROM jsonb_to_recordset(v_back) AS l(catalog_item_id uuid, quantity integer, selected_modifiers jsonb)
      JOIN public."BusinessCatalogItem" c ON c.id = l.catalog_item_id AND c.business_user_id = o.business_user_id
      CROSS JOIN LATERAL (SELECT public.catalog_stock_split(c) AS split) s
      CROSS JOIN LATERAL public.catalog_stock_cell(s.split, l.selected_modifiers, o.location_id) w
     GROUP BY l.catalog_item_id, s.split),
  given AS (
    UPDATE public."BusinessCatalogItem" c
       SET stock_quantity = c.stock_quantity + b.quantity, updated_at = now(),
           details = CASE WHEN b.split IS NULL THEN c.details ELSE jsonb_set(c.details, '{stock_split}', b.split) END,
           in_stock = c.in_stock OR (b.split IS NULL AND c.stock_quantity = 0)
             OR (b.split IS NOT NULL AND NOT public.catalog_stock_sellable(c.details->'stock_split', c.modifiers) AND public.catalog_stock_sellable(b.split, c.modifiers))
      FROM back b WHERE b.quantity > 0 AND c.id = b.item_id AND c.track_inventory AND c.stock_quantity IS NOT NULL AND c.external_provider IS NULL
        AND NOT coalesce(jsonb_typeof(c.details->'batch') = 'object', false)
    RETURNING c.id, b.quantity)
  SELECT coalesce(jsonb_agg(jsonb_build_object('catalog_item_id', g.id, 'quantity', g.quantity) ORDER BY g.id), '[]'::jsonb) INTO v_given FROM given g;
  UPDATE public."AgentRequest" SET outcome = jsonb_set(outcome, '{back,restocked_at}', to_jsonb(clock_timestamp())), updated_at = clock_timestamp() WHERE id = q.id;
  RETURN jsonb_build_object('ok', true, 'changed', true, 'restored_items', v_given);
END $$;

-- Before a photo of what came back is stored it is written down as due, so that whatever goes wrong from there it goes (deliveryProof.sweep).
CREATE OR REPLACE FUNCTION public.note_return_photo(p_order_id uuid, p_path text) RETURNS boolean LANGUAGE sql SET search_path = public, pg_temp AS $$
  UPDATE public."BusinessOrder" o SET delivery_photos_due = coalesce(o.delivery_photos_due, '{}'::jsonb) || jsonb_build_object(p_path, to_jsonb(clock_timestamp()))
   WHERE o.id = p_order_id AND o.status = 'completed' AND p_path LIKE 'returned/%'
     AND EXISTS (SELECT FROM public."AgentRequest" q WHERE q.kind = 'order_return' AND q.status = 'waiting' AND q.outcome->>'order_id' = o.id::text AND q.user_id = o.customer_user_id)
  RETURNING true;
$$;

-- Kept: the photo is the return's own. Another one, or a return that is deleted (its account was, or its time is over), makes the photo due at once.
CREATE OR REPLACE FUNCTION public.order_return_photo_due() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE was text := OLD.outcome->>'photo'; is_now text := CASE WHEN TG_OP = 'UPDATE' THEN NEW.outcome->>'photo' END;
BEGIN
  IF was IS DISTINCT FROM is_now THEN
    UPDATE public."BusinessOrder" o SET delivery_photos_due = nullif(
        (CASE WHEN was IS NULL THEN coalesce(o.delivery_photos_due, '{}'::jsonb) ELSE coalesce(o.delivery_photos_due, '{}'::jsonb) || jsonb_build_object(was, to_jsonb('epoch'::timestamptz)) END)
        - coalesce(is_now, ''), '{}'::jsonb)
     WHERE o.id = CASE WHEN OLD.outcome->>'order_id' ~ '^[0-9a-f-]{36}$' THEN (OLD.outcome->>'order_id')::uuid END;
  END IF;
  -- The account went while it was open: nobody waits for it any more, and the order says no more than that.
  IF TG_OP = 'DELETE' AND OLD.status = 'waiting' AND OLD.outcome->>'order_id' ~ '^[0-9a-f-]{36}$' THEN
    UPDATE public."BusinessOrder" o SET returns = coalesce(o.returns, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('state', 'canceled', 'at', clock_timestamp()))
     WHERE o.id = (OLD.outcome->>'order_id')::uuid;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS order_return_photo_due ON public."AgentRequest";
CREATE TRIGGER order_return_photo_due AFTER UPDATE OR DELETE ON public."AgentRequest" FOR EACH ROW
  WHEN (OLD.kind = 'order_return') EXECUTE FUNCTION public.order_return_photo_due();

-- The requests that wait at a business, as for a refund or a table.
CREATE INDEX IF NOT EXISTS agent_request_order_return_idx ON public."AgentRequest" ((subject->>'id'), due_at) WHERE kind = 'order_return';

REVOKE ALL ON FUNCTION public.begin_order_return_refund(uuid, uuid, timestamptz, jsonb), public.restock_order_return(uuid, uuid), public.finish_order_return(uuid, uuid, uuid, integer, boolean), public.note_return_photo(uuid, text), public.order_return_terms(), public.order_item_returnable(),
  public.order_return_photo_due(), public.order_refund_ask_alone() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_order_return_refund(uuid, uuid, timestamptz, jsonb), public.restock_order_return(uuid, uuid), public.finish_order_return(uuid, uuid, uuid, integer, boolean), public.note_return_photo(uuid, text) TO service_role;
COMMIT;
