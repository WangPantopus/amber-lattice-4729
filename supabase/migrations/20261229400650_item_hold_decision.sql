-- Backwards compatible: yes. Retains both service-only RPC signatures and prior result fields.
CREATE OR REPLACE FUNCTION public.release_item_hold(p_attempt_id uuid, p_why text DEFAULT NULL::text, p_before uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE a public."AgentAttempt"; l public."Listing"; o public."ListingOffer"; p public."Payment"; at timestamptz; about text; selected uuid; prior_payment uuid;
BEGIN
 IF p_why IS NOT NULL AND p_why NOT IN ('CHANGED', 'OVER_MONTH') THEN RAISE EXCEPTION 'release_item_hold: %', p_why USING ERRCODE = '22023'; END IF;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id AND provider_kind = 'pantopus_native';
 IF a.id IS NULL THEN RETURN jsonb_build_object('go', false, 'why', 'GONE'); END IF;
 -- Item, offer, payment: as every step that ends a sale.
 SELECT * INTO l FROM public."Listing" WHERE id = (SELECT listing_id FROM public."ListingOffer" WHERE id::text = a.provider_ref) FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id::text = a.provider_ref FOR UPDATE;
 about := a.provider_ref;
 prior_payment := a.payment_id;
 -- A late authorization may have no reverse link yet. Never guess between two.
 IF prior_payment IS NULL THEN
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(id))[1] END INTO selected
  FROM public."Payment" WHERE metadata->>'agent_attempt_id' = a.id::text AND payment_status = 'authorized';
 ELSE
  selected := prior_payment;
 END IF;
 SELECT * INTO p FROM public."Payment" WHERE id = selected FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id FOR UPDATE;
 IF (a.provider_kind = 'pantopus_native' AND a.spend_category = 'shopping'
    AND a.provider_ref = about AND a.terms_snapshot->>'offer_id' = about
    AND nullif(a.terms_snapshot->>'listing_id', '') IS NOT NULL
    AND (o.id IS NULL OR a.terms_snapshot->>'listing_id' = o.listing_id::text)
    AND (p.id IS NULL OR p.metadata->>'listing_id' = a.terms_snapshot->>'listing_id')) IS NOT TRUE OR a.payment_id IS DISTINCT FROM prior_payment
    OR (o.id IS NOT NULL AND l.id IS DISTINCT FROM o.listing_id)
    OR (prior_payment IS NULL AND (SELECT count(*) FROM public."Payment"
        WHERE metadata->>'agent_attempt_id' = a.id::text AND payment_status = 'authorized') > 1) THEN
  RETURN jsonb_build_object('go', false, 'why', 'CONFLICT');
 END IF;
 IF p.id IS NOT NULL AND (p.payment_type::text = 'gig_payment' AND p.gig_id IS NULL AND p.booking_id IS NULL
    AND p.sold_type IS NULL AND p.sold_id IS NULL AND p.metadata->>'type' = 'listing_offer_checkout'
    AND NOT (p.metadata ?| ARRAY['gig_id','booking_id','sold_type','order_id','invoice_id','acceptance_attempt_id'])
    AND nullif(p.metadata->>'listing_id', '') IS NOT NULL AND p.metadata->>'offer_id' = about
    AND (o.id IS NULL OR p.metadata->>'listing_id' = o.listing_id::text)
    AND p.metadata->>'agent_attempt_id' = a.id::text
    AND p.payer_id = a.user_id AND p.payee_id::text = a.terms_snapshot->>'seller_id'
    AND (o.id IS NULL OR (o.buyer_id = p.payer_id AND o.seller_id = p.payee_id AND l.user_id = p.payee_id))
    AND NOT EXISTS (SELECT FROM public."AgentAttempt" WHERE payment_id = p.id AND id <> a.id)) IS NOT TRUE THEN
  RETURN jsonb_build_object('go', false, 'why', 'CONFLICT');
 END IF;
 -- Once all four rows are locked, check handover and the buyer's decision again.
 at := clock_timestamp();
 -- Marked done without a card (for cash, or another way) is no confirmation of this one: nobody pays with it.
 IF o.ending IN ('charging', 'charged') THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 -- The buyer said that they have it, and the charge didn't go through: it is theirs all the same.
 IF o.status = 'accepted' AND o.ending IS NULL AND o.handover->>'received_at' IS NOT NULL THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 IF p_why IS NULL AND o.status = 'accepted' AND o.ending IS NULL AND ((coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false) AND coalesce(o.rule_told ? 'held', false)) OR o.handover->>'handed_over_at' IS NOT NULL OR (o.handover->'problem' IS NOT NULL AND o.handover->'problem'->>'solved_at' IS NULL)) THEN
  RETURN jsonb_build_object('go', false, 'why', 'BEGUN');
 END IF;
 IF p.id IS NULL OR p.payment_status::text <> 'authorized' THEN RETURN jsonb_build_object('go', false, 'why', 'GONE'); END IF;
 -- Its buyer said yes to it, and the charge didn't go through: they have it all the same.
 IF p.metadata->>'buyer_confirmed_at' IS NOT NULL THEN RETURN jsonb_build_object('go', false, 'why', 'CONFIRMED'); END IF;
 IF p_why IS NOT NULL THEN
  IF o.id IS NULL OR o.ending IS NOT NULL OR o.status <> 'accepted' THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF p_why = 'CHANGED' AND NOT public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF p_why = 'OVER_MONTH' AND NOT coalesce((public.item_month_of_hold(a.id, coalesce(p_before, ARRAY[]::uuid[]))->>'over')::boolean, false) THEN RETURN jsonb_build_object('go', false, 'why', 'FINE'); END IF;
  IF coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false) THEN RETURN jsonb_build_object('go', false, 'why', 'BEGUN'); END IF;
  UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'letting_go', 'at', to_jsonb(at), 'why', p_why, 'after', true)), updated_at = at WHERE id = a.id AND NOT jsonb_path_exists(events, '$[*] ? (@.did == "letting_go")');
 END IF;
 UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('leaving_until', to_jsonb(at + interval '2 minutes')) WHERE id = p.id;
 RETURN jsonb_build_object('go', true, 'payment_id', p.id);
END $function$;

CREATE OR REPLACE FUNCTION public.mark_item_hold_stopped(p_attempt_id uuid, p_payment_id uuid, p_why text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE a public."AgentAttempt"; o public."ListingOffer"; p public."Payment"; at timestamptz; said boolean; person boolean := false; go boolean := false; about text; claimed text; detached boolean := false;
 conflict constant jsonb := '{"conflict":true,"go":false,"first":false,"person":true}'::jsonb;
BEGIN
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = p_attempt_id;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id;
 about := coalesce(p.metadata->>'offer_id', a.provider_ref);
 claimed := coalesce(p.metadata->>'agent_attempt_id', p_attempt_id::text);
 IF about IS NULL OR claimed IS NULL THEN RETURN conflict; END IF;
 -- Item, offer, payment, attempt. Never infer that the purchase's chosen payment
 -- should stop from another payment bearing the same purchase identifier.
 PERFORM FROM public."Listing" WHERE id = (SELECT listing_id FROM public."ListingOffer" WHERE id = about::uuid) FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = about::uuid FOR UPDATE;
 SELECT * INTO p FROM public."Payment" WHERE id = p_payment_id FOR UPDATE;
 SELECT * INTO a FROM public."AgentAttempt" WHERE id = claimed::uuid FOR UPDATE;
 IF p_payment_id IS NOT NULL AND (p.id IS NULL OR (p.payment_type::text = 'gig_payment' AND p.gig_id IS NULL AND p.booking_id IS NULL
    AND p.sold_type IS NULL AND p.sold_id IS NULL AND p.metadata->>'type' = 'listing_offer_checkout'
    AND NOT (p.metadata ?| ARRAY['gig_id','booking_id','sold_type','order_id','invoice_id','acceptance_attempt_id'])
    AND nullif(p.metadata->>'listing_id', '') IS NOT NULL AND p.metadata->>'offer_id' = about
    AND (o.id IS NULL OR p.metadata->>'listing_id' = o.listing_id::text)
    AND coalesce(p.metadata->>'agent_attempt_id', p_attempt_id::text) = claimed) IS NOT TRUE
    OR EXISTS (SELECT FROM public."AgentAttempt" WHERE payment_id = p.id AND id IS DISTINCT FROM p_attempt_id)) THEN
  RETURN conflict;
 END IF;
 IF a.id IS NOT NULL AND (a.provider_kind = 'pantopus_native' AND a.spend_category = 'shopping'
    AND a.provider_ref = about AND a.terms_snapshot->>'offer_id' = about
    AND nullif(a.terms_snapshot->>'listing_id', '') IS NOT NULL
    AND (o.id IS NULL OR a.terms_snapshot->>'listing_id' = o.listing_id::text)
    AND (p.id IS NULL OR p.metadata->>'listing_id' = a.terms_snapshot->>'listing_id')) IS NOT TRUE THEN RETURN conflict; END IF;
 IF p_attempt_id IS NOT NULL THEN
  IF a.id IS DISTINCT FROM p_attempt_id OR a.payment_id IS DISTINCT FROM p.id THEN RETURN conflict; END IF;
 ELSIF a.id IS NOT NULL THEN
  IF a.payment_id IS NULL AND a.dispatch_state = 'claiming' THEN RETURN conflict; END IF;
  IF a.payment_id IS NOT NULL THEN
   -- A separate extra hold can be released even if the real sale is being handed over.
   IF o.sale_payment_id = p.id OR p.metadata->>'buyer_confirmed_at' IS NOT NULL OR
      NOT EXISTS (SELECT FROM public."Payment" orig WHERE orig.id = a.payment_id AND orig.id <> p.id
       AND orig.payment_type = 'gig_payment' AND orig.gig_id IS NULL AND orig.booking_id IS NULL
       AND orig.sold_type IS NULL AND orig.sold_id IS NULL
       AND orig.metadata @> jsonb_build_object('type','listing_offer_checkout','agent_attempt_id',claimed,
           'offer_id',about,'listing_id',p.metadata->>'listing_id')
       AND orig.stripe_payment_intent_id IS DISTINCT FROM p.stripe_payment_intent_id) THEN RETURN conflict; END IF;
   detached := true;
  END IF;
  -- Stop this payment alone. Do not mark or notify the principal purchase.
  a := NULL;
 END IF;
 -- After the waits for all of these.
 at := clock_timestamp();
 said := coalesce(p.metadata ? 'hold_stopped_at', false) OR coalesce(jsonb_path_exists(a.events, '$[*] ? (@.did == "stopped")'), false);
 IF p.id IS NOT NULL AND NOT said THEN UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('hold_stopped_at', to_jsonb(at)) WHERE id = p.id; END IF;
 IF a.id IS NOT NULL AND NOT said THEN UPDATE public."AgentAttempt" SET events = events || jsonb_build_array(jsonb_build_object('did', 'stopped', 'at', to_jsonb(at), 'why', left(p_why, 200))), updated_at = at WHERE id = a.id; END IF;
 person := NOT detached AND (p.metadata->>'buyer_confirmed_at' IS NOT NULL OR (o.id IS NOT NULL AND (coalesce(o.ending IN ('charging', 'charged'), false) OR (o.ending IS NULL AND o.status = 'accepted' AND public.item_offer_money(o)->>'state' = 'held' AND coalesce(public.item_handover_from(o, public.item_offer_money(o)) <= at, false)))));
 IF person AND (o.handover->'problem' IS NULL OR (o.handover->'problem'->>'solved_at' IS NOT NULL AND o.handover->'problem'->>'what' <> 'pantopus')) THEN
  UPDATE public."ListingOffer" SET handover = coalesce(handover, '{}'::jsonb) || jsonb_build_object('problem', jsonb_strip_nulls(jsonb_build_object('what', 'pantopus', 'by', 'pantopus', 'at', to_jsonb(at), 'has_it', false, 'after', CASE WHEN ending = 'charged' THEN true END))) WHERE id = o.id;
 END IF;
 go := NOT person AND coalesce(p.payment_status::text = 'authorized', false);
 -- Persist the release decision for notice retries after the processor has already canceled.
 IF go THEN UPDATE public."Payment" SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('hold_stop_release', true, 'leaving_until', to_jsonb(at + interval '2 minutes')) WHERE id = p.id; END IF;
 RETURN jsonb_build_object('first', NOT said, 'person', person, 'go', go, 'offer_id', o.id, 'payment_id', p.id);
END $function$;

REVOKE ALL ON FUNCTION public.release_item_hold(uuid, text, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_item_hold_stopped(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_item_hold(uuid, text, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_item_hold_stopped(uuid, uuid, text) TO service_role;
