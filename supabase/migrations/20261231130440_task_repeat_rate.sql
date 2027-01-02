-- A lower fee when a poster books a helper they already had (backend/services/taskFee.js), off until the founder turns it on.
-- 1. task_repeat_rate, the switch.
-- 2. GigPaymentAcceptance.fee_terms: the fee that was decided when a bid was accepted, written before the bank is asked, so that no retry works it out again.
-- 3. GigBid.fee_terms: the rate that its helper was shown when they sent or changed it, kept while the switch is on: a yes to it never costs them more.
--    send_bid_by_rule writes it with the bid. return_offer_at_agreed_price carries the rate of an agreed task over to its new price.
-- 4. repeat_task_posters: for which of these posters this helper already did a task, by is_paid_task_completion (20261229400811): done, confirmed and paid
--    out through Pantopus, and neither refunded in full nor disputed.
-- 5. reserve_instant_gig_with_basis: reserve_instant_gig, and why its payment's fee is what it is, in one step. Asked only while the switch is on.
-- Backwards compatible: yes. The two functions that exist do what they did and fill in one nullable column; the backend before this one reads and calls none of the rest. Payment.fee_basis keeps its two values:
-- 'own' (they are the helper's own customer already) and 'pantopus'.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES ('task_repeat_rate', false, false, ARRAY[]::uuid[],
  'Tasks: 5% with the card''s cost in it, at least $1.25 and never more than the ordinary fee, when the poster books a helper who already did a paid task for them. Goes by the helper. What was agreed before it goes on keeps its fee. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

ALTER TABLE public."GigPaymentAcceptance" ADD COLUMN IF NOT EXISTS fee_terms jsonb;
COMMENT ON COLUMN public."GigPaymentAcceptance".fee_terms IS 'The fee decided when the bid was accepted (backend/services/taskFee.js agreedFee): platformFee and amountToPayee in cents, basis and version. Written once.';

ALTER TABLE public."GigBid" ADD COLUMN IF NOT EXISTS fee_terms jsonb;
COMMENT ON COLUMN public."GigBid".fee_terms IS 'The rate that the helper was shown when they sent or changed this bid (backend/services/taskFee.js keepOnBid): ordinaryPct, repeat and version; agreed when it comes from a payment let go for a new price. Never shown to the poster.';

-- The bid that an instruction sends keeps it too. Only its column is added to the function as it stands.
DO $migration$
DECLARE
 definition text := pg_get_functiondef('public.send_bid_by_rule(uuid,integer,uuid,timestamptz,jsonb,uuid,integer)'::regprocedure);
 names constant text := 'proposed_time, sent_by_rule, read_key, read_at)';
 given constant text := 'public.gig_read_key(g), clock_timestamp()) RETURNING * INTO b;';
BEGIN
 IF cardinality(string_to_array(definition, names)) IS DISTINCT FROM 2 OR cardinality(string_to_array(definition, given)) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'Review send_bid_by_rule before adding the fee terms to it';
 END IF;
 EXECUTE replace(replace(definition, names, 'proposed_time, sent_by_rule, read_key, read_at, fee_terms)'), given, 'public.gig_read_key(g), clock_timestamp(), b.fee_terms) RETURNING * INTO b;');
END
$migration$;

-- As in 20261223215000_gig_set_prices.sql. The offer that comes back also carries the rate of the payment that was let go: only the price is new.
CREATE OR REPLACE FUNCTION public.return_offer_at_agreed_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp SET lock_timeout='5s' AS $$
DECLARE o public."GigChangeOrder"; g public."Gig"; amount numeric; until timestamptz; kept jsonb;
BEGIN
 SELECT * INTO o FROM public."GigChangeOrder" WHERE id=NEW.id AND gig_id=NEW.gig_id AND status='approved' AND amount_change>0;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public."Gig" SET engagement_mode='curated_offers',pay_type='fixed'
  WHERE id=NEW.gig_id AND status='open' AND engagement_mode='instant_accept';
 SELECT * INTO g FROM public."Gig" WHERE id=NEW.gig_id;
 IF g.status<>'open' OR g.deadline<=clock_timestamp() THEN RETURN NULL; END IF;
 amount:=(NEW.terms->>'amountCents')::bigint/100.0+o.amount_change;
 until:=least(clock_timestamp()+interval '12 hours',g.deadline);
 SELECT jsonb_build_object('agreed',true,'repeat',p.fee_basis IS NOT DISTINCT FROM 'own','version',(p.metadata->>'task_fee_version')::integer) INTO kept
  FROM public."Payment" p WHERE p.id=NEW.payment_id AND p.payee_id=o.requested_by;
 UPDATE public."GigBid" SET bid_amount=amount,posted_price=amount,message=o.description,expires_at=until,updated_at=clock_timestamp(),
   fee_terms=CASE WHEN kept IS NULL THEN fee_terms ELSE coalesce(fee_terms,'{}'::jsonb)||kept END
  WHERE gig_id=g.id AND user_id=o.requested_by AND status IN ('pending','countered');
 IF NOT FOUND THEN
  INSERT INTO public."GigBid"(gig_id,user_id,bid_amount,posted_price,message,status,expires_at,fee_terms)
  VALUES(g.id,o.requested_by,amount,amount,o.description,'pending',until,kept);
 END IF;
 RETURN NULL;
END $$;

-- Only the tasks of these two people are looked at: what the helper did for anybody else says nothing here.
CREATE FUNCTION public.repeat_task_posters(p_helper_id uuid, p_poster_ids uuid[], p_gig_id uuid DEFAULT NULL)
RETURNS TABLE(poster_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
 SELECT asked.id
 FROM (SELECT DISTINCT id FROM unnest(p_poster_ids) AS given(id) WHERE id IS NOT NULL) asked
 WHERE EXISTS (
   SELECT FROM public."Gig" g
   WHERE g.user_id = asked.id AND g.accepted_by = p_helper_id AND g.status = 'completed'
     AND g.id IS DISTINCT FROM p_gig_id
     AND public.is_paid_task_completion(g.id, asked.id, p_helper_id)
 );
$$;

CREATE FUNCTION public.reserve_instant_gig_with_basis(p_gig_id uuid, p_helper_id uuid, p_updated_at timestamptz, p_customer_id text, p_platform_fee integer, p_fee_basis text, p_fee_version integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s'
AS $$
DECLARE done jsonb;
BEGIN
 done := public.reserve_instant_gig(p_gig_id, p_helper_id, p_updated_at, p_customer_id, p_platform_fee);
 -- One that was taken before keeps what it was taken with.
 IF NOT done ? 'code' AND NOT (done->>'reused')::boolean AND done->'gig'->>'payment_id' IS NOT NULL THEN
  UPDATE public."Payment" SET fee_basis = p_fee_basis, metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('task_fee_version', p_fee_version)
  WHERE id = (done->'gig'->>'payment_id')::uuid;
 END IF;
 RETURN done;
END
$$;

REVOKE ALL ON FUNCTION public.return_offer_at_agreed_price() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.repeat_task_posters(uuid,uuid[],uuid), public.reserve_instant_gig_with_basis(uuid,uuid,timestamptz,text,integer,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repeat_task_posters(uuid,uuid[],uuid), public.reserve_instant_gig_with_basis(uuid,uuid,timestamptz,text,integer,text,integer) TO service_role;

COMMIT;
