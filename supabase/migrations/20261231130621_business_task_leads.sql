-- Local requests: a new public task is shown to a few businesses that asked for such work.
--
-- Backwards compatible: yes. One switch (off), two nullable columns without a default, two partial indexes, two new
-- functions, and send_business_quote written again with the two columns. A quote that names no task is saved exactly as
-- before, and the server that is running now never names one. No row changes.
--
-- * What a business chose is in its own "BusinessProfile".commerce_settings, under `local_requests`
--   (services/gig/localRequests.js): { on, kinds, radius_miles, per_day, min_job_cents, paused, paused_until, on_by, rev }.
-- * A task shown to a business is one "BusinessAuditLog" line, 'task.matched', without an actor. It names the task and
--   nothing about who posted it. The line is also the count: at most 12 businesses for a task, and at most 3 tasks for a
--   business in any 24 hours.
-- * A quote that answers such a task keeps the task (source_gig_id) and who brought the customer (fee_basis, which until
--   now was written when a deposit was paid) from the moment it is written. A newer quote that replaces it keeps the task.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('business_task_leads', false, false, ARRAY[]::uuid[],
  'Local requests: a business chooses kinds of work and an area, and a few new public tasks a day are shown to it to quote. Needs the switch for the person who posts and for the one who turned it on at the business. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

-- Once for a business and a task, and the count for a task.
CREATE UNIQUE INDEX IF NOT EXISTS business_audit_task_matched_idx
  ON public."BusinessAuditLog" (target_id, business_user_id) WHERE action = 'task.matched';

ALTER TABLE public."BusinessQuote" ADD COLUMN IF NOT EXISTS source_gig_id uuid REFERENCES public."Gig"(id) ON DELETE SET NULL;
COMMENT ON COLUMN public."BusinessQuote".source_gig_id IS
  'The public task this quote answers, for a business the task was shown to. Null for every other quote.';
CREATE INDEX IF NOT EXISTS business_quote_source_gig_idx
  ON public."BusinessQuote" (source_gig_id, business_user_id) WHERE source_gig_id IS NOT NULL;

-- ── Who could be shown a task ────────────────────────────────
-- Read only. Businesses that chose this kind of work, whose nearest place is within the distance they chose of the
-- task's shown point, in the order they would be picked: half miles, then who was shown the fewest lately, then a fixed
-- shuffle for this task. Nothing anybody pays changes the order.
CREATE OR REPLACE FUNCTION public.task_lead_candidates(p_gig_id uuid, p_kind text, p_lat double precision, p_lon double precision, p_limit integer DEFAULT 60)
RETURNS TABLE (business_user_id uuid, rev integer, on_by uuid, distance_m double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH wanting AS (
    SELECT p.business_user_id AS id, p.commerce_settings->'local_requests' AS s
      FROM public."BusinessProfile" p
     WHERE p.is_published IS TRUE AND p.commerce_settings->'local_requests'->>'on' = 'true'
       AND p.commerce_settings->'local_requests'->'kinds' ? p_kind
  ), near AS (
    SELECT w.id, w.s, min(ST_Distance(l.location, ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326)::geography)) AS metres
      FROM wanting w JOIN public."BusinessLocation" l ON l.business_user_id = w.id AND l.is_active AND l.location IS NOT NULL
     GROUP BY w.id, w.s
  )
  SELECT n.id, (n.s->>'rev')::integer, (n.s->>'on_by')::uuid, n.metres
    FROM near n
   WHERE n.metres <= (n.s->>'radius_miles')::numeric * 1609.344
     AND NOT (n.s->>'paused' = 'true' AND coalesce((n.s->>'paused_until')::timestamptz > now(), true))
     AND NOT EXISTS (SELECT 1 FROM public."BusinessAuditLog" a
                      WHERE a.action = 'task.matched' AND a.target_id = p_gig_id AND a.business_user_id = n.id)
   ORDER BY floor(n.metres / 804.672),
     (SELECT count(*) FROM public."BusinessAuditLog" a
       WHERE a.business_user_id = n.id AND a.action = 'task.matched' AND a.created_at > now() - interval '7 days'),
     md5(p_gig_id::text || n.id::text)
   LIMIT least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

-- ── Showing it ───────────────────────────────────────────────
-- Writes the line for each of these businesses, in the order given, while the task is exactly the one that was checked
-- and the business's choices are the ones that were checked. Decided again here, under locks, whatever the server found
-- a moment before: open and past its Undo, nobody offering or paying yet, the business published, on and not paused,
-- no block either way with the poster, not the poster's own team, not hidden from, not passed on. Tasks posted at the
-- same second can't go over either limit. Answers the businesses written now; a second call writes nobody again.
CREATE OR REPLACE FUNCTION public.reserve_task_leads(p_gig_id uuid, p_scope_version integer, p_updated_at timestamptz, p_businesses uuid[], p_revs integer[])
RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE
  g public."Gig";
  s jsonb;
  v_id uuid;
  v_shown integer;
  v_most integer;
  i integer;
BEGIN
  IF p_gig_id IS NULL OR coalesce(cardinality(p_businesses), 0) = 0 THEN RETURN; END IF;
  IF cardinality(p_businesses) IS DISTINCT FROM cardinality(p_revs) OR cardinality(p_businesses) > 200 THEN
    RAISE EXCEPTION 'reserve_task_leads: a business without its choices' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO g FROM public."Gig" WHERE id = p_gig_id FOR NO KEY UPDATE;
  IF NOT FOUND OR g.status <> 'open' OR g.accepted_by IS NOT NULL OR g.cancelled_at IS NOT NULL
     OR g.scope_version IS DISTINCT FROM p_scope_version OR g.updated_at IS DISTINCT FROM p_updated_at
     OR g.undo_expires_at > clock_timestamp() OR g.deadline <= clock_timestamp() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public."GigBid" b WHERE b.gig_id = g.id AND b.status IN ('pending', 'countered', 'pending_payment', 'accepted'))
     OR EXISTS (SELECT 1 FROM public."GigPaymentAcceptance" a WHERE a.gig_id = g.id AND a.state IN ('initializing', 'pending', 'canceling'))
     OR EXISTS (SELECT 1 FROM public."HomeTaskGigReceipt" h WHERE h.gig_id = g.id) THEN RETURN; END IF;

  -- Every caller locks the businesses in one order, whatever order it ranks them in.
  PERFORM 1 FROM public."BusinessProfile" p WHERE p.business_user_id = ANY (p_businesses)
    ORDER BY p.business_user_id FOR NO KEY UPDATE;
  SELECT count(*) INTO v_shown FROM public."BusinessAuditLog" a WHERE a.action = 'task.matched' AND a.target_id = g.id;

  FOR i IN 1 .. cardinality(p_businesses) LOOP
    EXIT WHEN v_shown >= 12;
    v_id := p_businesses[i];
    SELECT p.commerce_settings->'local_requests' INTO s FROM public."BusinessProfile" p
     WHERE p.business_user_id = v_id AND p.is_published IS TRUE;
    CONTINUE WHEN NOT FOUND OR s IS NULL OR s->>'on' IS DISTINCT FROM 'true' OR (s->>'rev')::integer IS DISTINCT FROM p_revs[i];
    CONTINUE WHEN s->>'paused' = 'true' AND coalesce((s->>'paused_until')::timestamptz > clock_timestamp(), true);
    CONTINUE WHEN public.business_insider(v_id, g.user_id) OR public.business_insider(v_id, g.created_by);
    CONTINUE WHEN EXISTS (SELECT 1 FROM public."UserBlock" b
       WHERE (b.blocker_user_id = v_id AND b.blocked_user_id IN (g.user_id, g.created_by))
          OR (b.blocked_user_id = v_id AND b.blocker_user_id IN (g.user_id, g.created_by)));
    CONTINUE WHEN EXISTS (SELECT 1 FROM public."BusinessCustomer" c
       WHERE c.business_user_id = v_id AND c.user_id IN (g.user_id, g.created_by) AND c.hidden_at IS NOT NULL);
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.dismissed_gigs d WHERE d.user_id = v_id AND d.gig_id = g.id);
    v_most := least(3, greatest(1, coalesce((s->>'per_day')::integer, 3)));
    CONTINUE WHEN (SELECT count(*) FROM public."BusinessAuditLog" a WHERE a.business_user_id = v_id AND a.action = 'task.matched'
       AND a.created_at > clock_timestamp() - interval '24 hours') >= v_most;

    INSERT INTO public."BusinessAuditLog" (business_user_id, actor_user_id, action, target_type, target_id, metadata, created_at)
    VALUES (v_id, NULL, 'task.matched', 'Gig', g.id, jsonb_build_object('scope_version', g.scope_version), clock_timestamp())
    ON CONFLICT (target_id, business_user_id) WHERE action = 'task.matched' DO NOTHING;
    IF FOUND THEN
      v_shown := v_shown + 1;
      RETURN NEXT v_id;
    END IF;
  END LOOP;
END;
$$;

-- ── Sending a quote ──────────────────────────────────────────
-- As in 20261209131000, with the task a quote answers and who brought its customer, both fixed on the quote here. One that
-- replaces another keeps its task, whatever the caller says.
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
  IF q.source_gig_id IS NOT NULL AND q.fee_basis IS NULL THEN
    RAISE EXCEPTION 'send_business_quote: a quote for a task without who brought the customer' USING ERRCODE = '22023';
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
    q.source_gig_id := old.source_gig_id;
    -- The caller's basis is the one its form just showed for the changed quote.
    q.fee_basis := CASE WHEN old.source_gig_id IS NULL THEN NULL ELSE coalesce(q.fee_basis, old.fee_basis) END;
  ELSIF q.source_gig_id IS NULL THEN
    q.fee_basis := NULL; -- written when its deposit is paid, as before
  END IF;

  INSERT INTO public."BusinessQuote" (id, business_user_id, customer_user_id, room_id, created_by_user_id, title, line_items,
    note, subtotal_cents, tax_cents, total_cents, deposit_cents, start_at, duration_min, expires_at, version,
    replaces_quote_id, catalog_item_id, client_request_id, source_gig_id, fee_basis)
  VALUES (coalesce(q.id, gen_random_uuid()), q.business_user_id, q.customer_user_id,
    public.get_or_create_direct_chat(q.business_user_id, q.customer_user_id), q.created_by_user_id, q.title, q.line_items,
    q.note, q.subtotal_cents, coalesce(q.tax_cents, 0), q.total_cents, coalesce(q.deposit_cents, 0), q.start_at,
    q.duration_min, q.expires_at, q.version, q.replaces_quote_id, q.catalog_item_id, q.client_request_id, q.source_gig_id, q.fee_basis)
  RETURNING * INTO q;
  -- The old quote before the new card: marking it touches its card's message, and a message is locked before its
  -- conversation everywhere else (20261209131000).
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

REVOKE ALL ON FUNCTION public.task_lead_candidates(uuid, text, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_task_leads(uuid, integer, timestamptz, uuid[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_business_quote(jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_lead_candidates(uuid, text, double precision, double precision, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_task_leads(uuid, integer, timestamptz, uuid[], integer[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.send_business_quote(jsonb, text) TO service_role;

COMMIT;
