-- Backwards compatible: yes. One index and two functions that only the new backend calls. No table, column or row changes.
-- Apply after 20261227001100_item_one_ending_checked.sql and before the backend that uses it.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- "Something is wrong" (docs/product/deal-agent/13-spending-rules.md, section 9): what waits for a person at Pantopus.
CREATE INDEX IF NOT EXISTS listing_offer_problem_open_idx ON public."ListingOffer" (id) WHERE handover->'problem' IS NOT NULL AND handover->'problem'->>'solved_at' IS NULL;

-- By when somebody has to have begun: within a day, and with a card held at the latest twelve hours before the bank ends the hold. Something that was
-- reported late still has two hours.
CREATE FUNCTION public.item_problem_due(o public."ListingOffer") RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
 SELECT greatest(least((o.handover->'problem'->>'at')::timestamptz + interval '24 hours', CASE WHEN o.ending IS NULL THEN (public.item_offer_money(o)->>'ends_at')::timestamptz - interval '12 hours' END),
  (o.handover->'problem'->>'at')::timestamptz + interval '2 hours')
$$;

/*
 What the person who looks at it does, one line in its log each, under the same lock as everything else about this sale (end_item_offer). p_what:
  begin     they look at it. Whatever else they do begins it too
  ask       the buyer is asked once more to confirm. Only while the card is held
  new_time  both told them another time: p_more { starts_at, ends_at }. It ends a day before the bank's own end, and everything about the handover
            starts anew with it
  settle    it is settled. Charged: the sale stands and the seller's money goes on (p_more { for: 'seller' }), or it was given back ({ for: 'buyer' }).
            Held: it goes on as before
  half, overdue   nobody has begun, and those who have to know were told. Once each
 They can't charge a card: there is no word for it here. Answers { offer, title, due } or { error }: NOT_FOUND, NO_PROBLEM, OVER (the sale ended), CHECKING
 (Stripe hasn't answered yet), NO_CARD, NOTE (what was settled has to be said), TIME.
*/
CREATE FUNCTION public.look_at_item_problem(p_offer_id uuid, p_admin_id uuid, p_what text, p_note text DEFAULT NULL, p_more jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; money jsonb; problem jsonb; hand jsonb; at timestamptz := date_trunc('milliseconds', clock_timestamp()); stamp text; starts timestamptz; ends timestamptz; made jsonb; last_end timestamptz;
BEGIN
 IF p_what NOT IN ('begin', 'ask', 'new_time', 'settle', 'half', 'overdue') OR (p_admin_id IS NULL AND p_what NOT IN ('half', 'overdue')) THEN RAISE EXCEPTION 'look_at_item_problem: %', p_what USING ERRCODE = '22023'; END IF;
 stamp := to_jsonb(at)#>>'{}';
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 hand := o.handover; problem := hand->'problem';
 IF problem IS NULL OR problem->>'solved_at' IS NOT NULL THEN RETURN jsonb_build_object('error', 'NO_PROBLEM'); END IF;
 IF o.ending IN ('letting_go', 'let_go', 'closed') OR (o.ending IS NULL AND o.status <> 'accepted') THEN RETURN jsonb_build_object('error', 'OVER'); END IF;
 IF p_what IN ('half', 'overdue') THEN
  IF problem->>'begun_at' IS NOT NULL OR problem->>(p_what || '_at') IS NOT NULL THEN RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'again', true); END IF;
  UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('problem', problem || jsonb_build_object(p_what || '_at', stamp)) WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'due', public.item_problem_due(o), 'again', false);
 END IF;
 money := public.item_offer_money(o);
 IF p_what IN ('ask', 'new_time') AND (o.ending IS NOT NULL OR money->>'state' <> 'held') THEN RETURN jsonb_build_object('error', CASE WHEN o.ending = 'charging' THEN 'CHECKING' ELSE 'NO_CARD' END); END IF;
 IF p_what = 'settle' AND o.ending = 'charging' THEN RETURN jsonb_build_object('error', 'CHECKING'); END IF;
 IF p_what IN ('settle', 'new_time') AND nullif(btrim(p_note), '') IS NULL THEN RETURN jsonb_build_object('error', 'NOTE'); END IF;
 made := jsonb_strip_nulls(jsonb_build_object('did', p_what, 'by', p_admin_id, 'at', stamp, 'note', nullif(btrim(p_note), ''), 'for', CASE WHEN p_what = 'settle' AND o.ending = 'charged' THEN p_more->>'for' END));
 problem := problem || jsonb_build_object('log', coalesce(problem->'log', '[]'::jsonb) || made) || CASE WHEN problem->>'begun_at' IS NULL THEN jsonb_build_object('begun_at', stamp, 'begun_by', p_admin_id) ELSE '{}'::jsonb END;
 IF p_what = 'settle' THEN
  IF o.ending = 'charged' AND coalesce(p_more->>'for', '') NOT IN ('seller', 'buyer') THEN RAISE EXCEPTION 'look_at_item_problem: settled for whom' USING ERRCODE = '22023'; END IF;
  problem := problem || jsonb_build_object('solved_at', stamp, 'solved', CASE WHEN o.ending = 'charged' THEN p_more->>'for' ELSE 'settled' END);
 ELSIF p_what = 'new_time' THEN
  starts := (p_more->>'starts_at')::timestamptz; ends := (p_more->>'ends_at')::timestamptz;
  -- An end that the bank didn't say counts as the shortest one there is.
  last_end := coalesce((money->>'ends_at')::timestamptz, (money->>'held_at')::timestamptz + interval '4 days 18 hours') - interval '24 hours';
  IF starts IS NULL OR ends IS NULL OR ends <= starts OR starts <= at OR ends > last_end THEN RETURN jsonb_build_object('error', 'TIME', 'until', last_end); END IF;
  problem := problem || jsonb_build_object('solved_at', stamp, 'solved', 'new_time');
  -- Nobody has it: what was said about the first meeting doesn't count for the next.
  hand := hand - 'handed_over_at' - 'received_at' - 'cancel';
 END IF;
 UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('problem', problem), updated_at = at,
   terms = CASE WHEN p_what = 'new_time' THEN coalesce(terms, '{"handoff": "pickup"}'::jsonb) || jsonb_build_object('window', coalesce(terms->'window', '{}'::jsonb) || jsonb_build_object('start', p_more->>'starts_at', 'end', p_more->>'ends_at')) ELSE terms END,
   facts_version = CASE WHEN p_what = 'new_time' THEN coalesce(facts_version, l.facts_version) ELSE facts_version END
  WHERE id = o.id RETURNING * INTO o;
 RETURN jsonb_build_object('offer', to_jsonb(o), 'title', l.title, 'due', public.item_problem_due(o));
END $$;

REVOKE ALL ON FUNCTION public.item_problem_due(public."ListingOffer"), public.look_at_item_problem(uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_problem_due(public."ListingOffer"), public.look_at_item_problem(uuid, uuid, text, text, jsonb) TO service_role;
COMMIT;
