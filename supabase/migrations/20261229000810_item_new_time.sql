-- A new handover time that buyer and seller agree on themselves (docs/product/deal-agent/09-commitment-contract.md, section 11.1): either suggests one, the
-- other says yes or no, and until the yes the old one stands. It is kept on the sale's own row, beside everything else about its handover (ListingOffer.handover:
-- `time` is the one that waits, `times` what became of each).
--
-- And nobody at Pantopus looks at a problem with a sale of their own.
--
-- Backwards compatible: yes. A function and two triggers that are new. The first trigger does nothing for a row without a suggestion, and only this function makes one; the second only
-- refuses a step in the log of a problem (look_at_item_problem), which the old backend knows nothing of.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.change_item_time(p_offer_id uuid, p_what text, p_by text, p_actor_id uuid, p_more jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE l public."Listing"; o public."ListingOffer"; item uuid; money jsonb; hand jsonb; waits jsonb; past jsonb; was jsonb; at timestamptz := date_trunc('milliseconds', clock_timestamp());
 stamp text; doors timestamptz; last_end timestamptz; starts timestamptz; ends timestamptz;
BEGIN
 IF p_what NOT IN ('suggest', 'yes', 'no', 'take_back') OR p_by NOT IN ('buyer', 'seller') OR p_actor_id IS NULL OR (p_what <> 'suggest' AND nullif(p_more->>'id', '') IS NULL) THEN
  RAISE EXCEPTION 'change_item_time: % by %', p_what, p_by USING ERRCODE = '22023';
 END IF;
 stamp := to_jsonb(at)#>>'{}';
 -- The order of end_item_offer: whatever ends the sale in the same moment comes before this or after it, never between.
 SELECT listing_id INTO item FROM public."ListingOffer" WHERE id = p_offer_id;
 SELECT * INTO l FROM public."Listing" WHERE id = item FOR UPDATE;
 SELECT * INTO o FROM public."ListingOffer" WHERE id = p_offer_id FOR UPDATE;
 IF o.id IS NULL OR p_actor_id IS DISTINCT FROM (CASE p_by WHEN 'buyer' THEN o.buyer_id ELSE o.seller_id END) THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 hand := coalesce(o.handover, '{}'::jsonb); waits := hand->'time'; past := coalesce(hand->'times', '[]'::jsonb);

 -- Sent again because the answer was lost: it is as they left it, and nobody hears it twice.
 IF p_what <> 'suggest' THEN
  SELECT one INTO was FROM jsonb_array_elements(past) one WHERE one->>'id' = p_more->>'id';
  IF was->>'answer' = p_what AND was->>'answered_by' = p_by THEN RETURN jsonb_build_object('done', true, 'again', true, 'offer', to_jsonb(o), 'title', l.title, 'time', was); END IF;
 END IF;
 -- Somebody ended the sale first. What they did is the answer, as in end_item_offer.
 IF o.ending IS NOT NULL OR o.status <> 'accepted' THEN RETURN jsonb_build_object('error', 'OVER', 'ending', o.ending, 'status', o.status); END IF;
 money := public.item_offer_money(o);
 IF money->>'state' <> 'held' THEN RETURN jsonb_build_object('error', CASE WHEN money->>'state' = 'taking' THEN 'PAYING' ELSE 'NO_CARD' END); END IF;
 IF hand->'problem' IS NOT NULL AND hand->'problem'->>'solved_at' IS NULL THEN RETURN jsonb_build_object('error', 'PROBLEM'); END IF;
 -- From the handover time on it may have changed hands. With a new hour the buyer could then cancel without the seller being asked, so it stays as it is.
 doors := public.item_handover_from(o, money);
 IF o.terms->'window'->>'start' IS NULL OR doors <= at OR hand->>'handed_over_at' IS NOT NULL OR hand->>'received_at' IS NOT NULL OR (hand->'cancel' IS NOT NULL AND hand->'cancel'->>'answer' IS NULL) THEN
  RETURN jsonb_build_object('error', 'BEGUN');
 END IF;
 -- An end that the bank didn't say counts as the shortest one there is, as in look_at_item_problem.
 last_end := coalesce((money->>'ends_at')::timestamptz, (money->>'held_at')::timestamptz + interval '4 days 18 hours') - interval '24 hours';
 -- One whose own hour has come is over like one whose old hour has. So is one that a card held anew doesn't last for.
 IF waits IS NOT NULL AND ((waits->>'start')::timestamptz <= at OR (waits->>'end')::timestamptz > last_end) THEN
  past := past || (waits || jsonb_build_object('answer', 'over', 'answered_at', stamp)); hand := (hand - 'time') || jsonb_build_object('times', past); waits := NULL;
 END IF;

 IF p_what = 'suggest' THEN
  starts := (p_more->>'start')::timestamptz; ends := (p_more->>'end')::timestamptz;
  IF starts IS NULL OR ends IS NULL OR ends <= starts THEN RAISE EXCEPTION 'change_item_time: from % to %', starts, ends USING ERRCODE = '22023'; END IF;
  IF waits IS NOT NULL THEN
   IF waits->>'by' = p_by AND (waits->>'start')::timestamptz = starts AND (waits->>'end')::timestamptz = ends THEN RETURN jsonb_build_object('done', true, 'again', true, 'offer', to_jsonb(o), 'title', l.title, 'time', waits); END IF;
   RETURN jsonb_build_object('error', 'OPEN', 'by', waits->>'by');
  END IF;
  -- The other one has answered while their answer to this was lost: it was heard, and isn't suggested a second time.
  SELECT one INTO was FROM jsonb_array_elements(past) one WHERE one->>'by' = p_by AND one->>'answer' IN ('yes', 'no') AND (one->>'start')::timestamptz = starts AND (one->>'end')::timestamptz = ends AND (one->>'answered_at')::timestamptz > at - interval '2 minutes' LIMIT 1;
  IF was IS NOT NULL THEN RETURN jsonb_build_object('done', true, 'again', true, 'offer', to_jsonb(o), 'title', l.title, 'time', was); END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(past) one WHERE one->>'answer' = 'yes') >= 2 THEN RETURN jsonb_build_object('error', 'TWICE'); END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(past) one WHERE one->>'by' = p_by) >= 5 THEN RETURN jsonb_build_object('error', 'ENOUGH'); END IF;
  IF (o.terms->'window'->>'start')::timestamptz = starts AND (o.terms->'window'->>'end')::timestamptz = ends THEN RETURN jsonb_build_object('error', 'SAME'); END IF;
  IF starts <= at + interval '30 minutes' THEN RETURN jsonb_build_object('error', 'SOON'); END IF;
  IF ends > last_end THEN RETURN jsonb_build_object('error', 'LATE', 'until', last_end); END IF;
  IF public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('error', 'OUTDATED'); END IF;
  waits := jsonb_build_object('id', gen_random_uuid(), 'by', p_by, 'start', p_more->'start', 'end', p_more->'end', 'at', stamp);
  UPDATE public."ListingOffer" SET handover = hand || jsonb_build_object('time', waits) WHERE id = o.id RETURNING * INTO o;
  RETURN jsonb_build_object('done', true, 'again', false, 'offer', to_jsonb(o), 'title', l.title, 'time', waits);
 END IF;

 -- Nobody answers their own, and nobody takes back the other one's.
 IF waits IS NULL OR waits->>'id' <> p_more->>'id' OR (waits->>'by' = p_by) <> (p_what = 'take_back') THEN RETURN jsonb_build_object('error', 'GONE'); END IF;
 IF p_what = 'yes' THEN
  IF public.listing_offer_is_outdated(l, o.facts_version) THEN RETURN jsonb_build_object('error', 'OUTDATED'); END IF;
 END IF;
 waits := waits || jsonb_build_object('answer', p_what, 'answered_by', p_by, 'answered_at', stamp) || CASE WHEN p_what = 'yes' THEN jsonb_build_object('instead_of', o.terms->'window') ELSE '{}'::jsonb END;
 hand := (hand - 'time') || jsonb_build_object('times', past || waits);
 IF p_what = 'yes' THEN
  -- The handover starts anew. Its code is another one, because the terms are part of it: the buyer opens it again. `moved` is there so that these terms are new even
  -- when they went back to an hour that was agreed on before. The tries that are gone stay gone. And it is kept for the buyer until a day after the new time.
  IF hand->'code' IS NOT NULL THEN hand := hand || jsonb_build_object('code', (hand->'code') - 'opened_at' - 'for'); END IF;
  UPDATE public."ListingOffer" SET handover = hand, updated_at = at, accepted_until = (waits->>'end')::timestamptz + interval '1 day', accepted_reminded_at = NULL,
   terms = o.terms || jsonb_build_object('window', (o.terms->'window') || jsonb_build_object('start', waits->'start', 'end', waits->'end', 'moved', coalesce((o.terms->'window'->>'moved')::integer, 0) + 1)) WHERE id = o.id RETURNING * INTO o;
 ELSE
  UPDATE public."ListingOffer" SET handover = hand WHERE id = o.id RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('done', true, 'again', false, 'offer', to_jsonb(o), 'title', l.title, 'time', waits);
END $$;

-- What else happens to the sale wins over a suggestion that waits, whoever writes it: a cancellation, a report, "they have it", a yes to pay, a block, a time set
-- by the person who looks. In one place, so that nothing which ends a sale has to know of it.
CREATE OR REPLACE FUNCTION public.drop_waiting_item_time() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE hand jsonb := NEW.handover;
BEGIN
 IF NEW.status = 'accepted' AND NEW.ending IS NULL AND NEW.terms->'window' IS NOT DISTINCT FROM OLD.terms->'window' AND hand->>'handed_over_at' IS NULL AND hand->>'received_at' IS NULL
  AND (hand->'cancel' IS NULL OR hand->'cancel'->>'answer' IS NOT NULL) AND (hand->'problem' IS NULL OR hand->'problem'->>'solved_at' IS NOT NULL) THEN RETURN NEW; END IF;
 NEW.handover := (hand - 'time') || jsonb_build_object('times', coalesce(hand->'times', '[]'::jsonb) || ((hand->'time') || jsonb_build_object('answer', 'over', 'answered_at', to_jsonb(clock_timestamp()))));
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS drop_waiting_item_time ON public."ListingOffer";
CREATE TRIGGER drop_waiting_item_time BEFORE UPDATE ON public."ListingOffer" FOR EACH ROW WHEN (NEW.handover ? 'time') EXECUTE FUNCTION public.drop_waiting_item_time();

-- Whoever sold it or bought it leaves a problem with it to somebody else, also as an admin: every step of a person stands in `log` with who did it.
CREATE OR REPLACE FUNCTION public.guard_own_item_problem() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 IF jsonb_array_length(coalesce(NEW.handover->'problem'->'log', '[]'::jsonb)) > jsonb_array_length(coalesce(OLD.handover->'problem'->'log', '[]'::jsonb))
  AND NEW.handover->'problem'->'log'->-1->>'by' IN (NEW.buyer_id::text, NEW.seller_id::text) THEN RAISE EXCEPTION 'ITEM_PROBLEM_OWN' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_own_item_problem ON public."ListingOffer";
CREATE TRIGGER guard_own_item_problem BEFORE UPDATE OF handover ON public."ListingOffer" FOR EACH ROW WHEN (NEW.handover->'problem'->'log' IS DISTINCT FROM OLD.handover->'problem'->'log') EXECUTE FUNCTION public.guard_own_item_problem();

REVOKE ALL ON FUNCTION public.change_item_time(uuid, text, text, uuid, jsonb), public.drop_waiting_item_time(), public.guard_own_item_problem() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_item_time(uuid, text, text, uuid, jsonb) TO service_role;
COMMIT;
