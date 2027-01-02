-- One finished week of the AI scorecard with three more counts (V2.1 P33, backend/services/ai/scorecard.js; the function is 20261231130670's):
--   1. how many cards somebody changed before they said yes, of those that can be changed, and for how many that isn't known ("AgentStep".result.edited,
--      services/deals/cardEdits.js: only that it was changed),
--   2. how many cards were shown to the same person again in that week, word for word,
--   3. how many notices came from these products by themselves, by type, kind and time, with how many different people were told.
-- It answers counts only: nobody's id, no words, and no mark made from them.
--
-- Backwards compatible: yes. One function replaced with the same arguments, settings and grants, for service_role alone. A server from before doesn't ask
-- for the new counts and gets the answer it got; its weeks stay as they are kept. No table, no column, no index, no row changes: the week's notices are
-- found by notification_created_idx.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_products: [{ key, calls, cards, notices }] in order, the first whose pattern fits a call's endpoint, a card's name or a notice is its product.
-- p_rules: { no: [buttons that aren't a yes], did: [what a standing yes really did], left_out, visit, item: {spend_category: product},
--            changeable: [cards that can be changed before the yes], notices: [types of notices that come only from these products] }.
-- Without `changeable` and `notices` (a server from before) the answer has the same fields as that of 20261231130670.
-- p_least: what stands on fewer people is a small group; `hidden_people` says on how many together those of the week do.
CREATE OR REPLACE FUNCTION public.ai_scorecard_week(p_from timestamptz, p_to timestamptz, p_products jsonb, p_rules jsonb, p_least integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '60s'
AS $function$
WITH product AS (
  SELECT p.ord, p.value->>'key' AS key, p.value->>'calls' AS calls, p.value->>'cards' AS cards, p.value->>'notices' AS notices FROM jsonb_array_elements(p_products) WITH ORDINALITY p(value, ord)
), step AS MATERIALIZED (
  SELECT s.user_id, s.request_id, s.seq, s.type, s.name, s.status, s.expires_at, s.result->>'state' AS state, s.result->>'ref' AS ref,
         CASE WHEN jsonb_typeof(s.result->'edited') = 'boolean' THEN (s.result->>'edited')::boolean END AS edited,
         -- A card's own words, in one short mark that never leaves this function. Not a visit's: its card keeps no words.
         CASE WHEN p_rules ? 'notices' AND s.type = 'proposal' AND s.name <> p_rules->>'visit' AND coalesce(s.payload->>'title', '') <> ''
              THEN md5(jsonb_build_array(s.payload->'title', s.payload->'lines', jsonb_path_query_array(s.payload, '$.items[*].id'))::text) END AS words,
         CASE WHEN jsonb_typeof(s.result->'done') = 'array' THEN s.result->'done' ELSE '[]'::jsonb END AS done
    FROM "AgentStep" s
   WHERE s.created_at >= p_from AND s.created_at < p_to AND s.type IN ('proposal', 'action') AND s.name <> p_rules->>'left_out'
     -- A card without a button asks nothing (a deal that waits until its task is posted).
     AND (s.type = 'action' OR s.name = p_rules->>'visit' OR coalesce(s.payload->'actions'->0->>'id', s.payload->'items'->0->>'id', '') <> '')
), step_name AS (
  SELECT n.name, (SELECT p.key FROM product p WHERE n.name ~ p.cards ORDER BY p.ord LIMIT 1) AS product FROM (SELECT DISTINCT name FROM step) n
), card AS MATERIALIZED (
  SELECT s.*, n.product, d.yes, d.no, d.fewer
    FROM step s JOIN step_name n USING (name)
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE NOT b.fewer AND NOT b.no) AS yes, coalesce(bool_or(b.no), false) AS no, coalesce(bool_or(b.fewer), false) AS fewer
        FROM (SELECT coalesce(e->>'action_id', '') = 'fewer' AS fewer, coalesce(p_rules->'no' ? (e->>'action_id'), false) AS no FROM jsonb_array_elements(s.done) e) b) d
), ended AS (
  -- A visit's new time keeps its own word for what became of it. What a card made (`ref`) says yes too, when its button was never reported, and so does
  -- what is known of its changes (`edited`): a card that was changed first is turned on in the sheet, not by its button.
  SELECT c.*, CASE WHEN c.state IN ('moved', 'not_moved') THEN 'approved' WHEN c.state = 'set_aside' THEN 'replaced' WHEN c.yes > 0 OR c.ref IS NOT NULL OR c.edited IS NOT NULL THEN 'approved'
                   WHEN c.status = 'dismissed' OR c.no THEN 'refused' WHEN c.expires_at > now() THEN 'open' ELSE 'unanswered' END AS outcome,
         CASE WHEN c.state = 'moved' THEN 1 WHEN c.state IN ('not_moved', 'set_aside') THEN 0 ELSE greatest(c.yes, CASE WHEN c.ref IS NULL AND c.edited IS NULL THEN 0 ELSE 1 END) END AS pressed,
         c.words IS NOT NULL AND row_number() OVER (PARTITION BY c.user_id, c.name, c.words ORDER BY c.request_id, c.seq) > 1 AS again
    FROM card c WHERE c.type = 'proposal'
), payer AS (
  SELECT DISTINCT ON (request_id) request_id, product FROM ended ORDER BY request_id, seq
), call AS MATERIALIZED (
  -- Without an account no group can be counted for it, so it isn't counted at all.
  SELECT l.user_id, l.endpoint, l.model, l.status, l.error_message = 'AI_DISABLED' AS disabled, y.product AS payer, count(*) AS uses,
         sum(coalesce(l.input_tokens, 0)) AS input, sum(coalesce(l.output_tokens, 0)) AS output
    FROM "AIRequestLog" l LEFT JOIN payer y ON y.request_id = l.agent_request_id
   WHERE l.created_at >= p_from AND l.created_at < p_to AND l.model <> 'none' AND l.user_id IS NOT NULL
   GROUP BY 1, 2, 3, 4, 5, 6
), endpoint AS (
  SELECT n.endpoint, (SELECT p.key FROM product p WHERE n.endpoint ~ p.calls ORDER BY p.ord LIMIT 1) AS product FROM (SELECT DISTINCT endpoint FROM call) n
), used AS MATERIALIZED (
  SELECT c.*, e.product FROM call c JOIN endpoint e USING (endpoint)
), attempt AS MATERIALIZED (
  SELECT a.user_id, a.spend_category, coalesce(p_rules->'item'->>a.spend_category, 'other') AS product,
         CASE WHEN a.terms_snapshot->>'gig_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN (a.terms_snapshot->>'gig_id')::uuid END AS gig_id,
         ARRAY(SELECT e->>'did' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.events) = 'array' THEN a.events ELSE '[]'::jsonb END) e WHERE e->>'did' IS NOT NULL) AS did
    FROM "AgentAttempt" a WHERE a.created_at >= p_from AND a.created_at < p_to AND a.provider_kind = 'pantopus_native'
), made AS (
  SELECT a.*, CASE WHEN a.spend_category = 'shopping' THEN 'held' ELSE 'booked' END = ANY (a.did) AS was_made FROM attempt a
), fact (product, user_id, what, n) AS (
  SELECT product, user_id, CASE WHEN status <> 'blocked' THEN 'uses' WHEN disabled THEN 'paused' ELSE 'limit' END, uses FROM used
  UNION ALL SELECT product, user_id, CASE status WHEN 'refusal' THEN 'model_declined' WHEN 'timeout' THEN 'timed_out' WHEN 'error' THEN 'failed' ELSE 'unreadable' END, uses
    FROM used WHERE status IN ('refusal', 'timeout', 'error', 'schema_error', 'invalid', 'unreadable')
  UNION ALL SELECT coalesce(payer, product), user_id, 'input_tokens', input FROM used WHERE status <> 'blocked' AND input + output > 0
  UNION ALL SELECT coalesce(payer, product), user_id, 'output_tokens', output FROM used WHERE status <> 'blocked' AND input + output > 0
  UNION ALL SELECT product, user_id, 'proposals', 1 FROM ended
  UNION ALL SELECT product, user_id, outcome, 1 FROM ended WHERE outcome <> 'open'
  UNION ALL SELECT product, user_id, 'actions', pressed FROM ended WHERE pressed > 0
  UNION ALL SELECT product, user_id, 'not_done', 1 FROM ended WHERE state = 'not_moved'
  UNION ALL SELECT product, user_id, 'fewer', 1 FROM ended WHERE fewer
  UNION ALL SELECT product, user_id, CASE WHEN edited IS NULL THEN 'edit_unknown' WHEN edited THEN 'edited' ELSE 'as_shown' END, 1 FROM ended WHERE outcome = 'approved' AND p_rules->'changeable' ? name
  UNION ALL SELECT product, user_id, 'shown_again', 1 FROM ended WHERE again
  UNION ALL SELECT product, user_id, CASE WHEN status <> 'done' THEN 'not_done' ELSE 'by_itself' END, 1 FROM card WHERE type = 'action' AND (status <> 'done' OR p_rules->'did' ? name)
  UNION ALL SELECT product, user_id, 'by_itself', 1 FROM made WHERE was_made
  UNION ALL SELECT product, user_id, 'undone', 1 FROM made WHERE 'undone' = ANY (did) OR ('stopped' = ANY (did) AND did && ARRAY['let_go', 'given_back'])
  UNION ALL SELECT product, user_id, 'halted', 1 FROM made WHERE did && ARRAY['stopped', 'person']
  UNION ALL SELECT 'tasks', m.user_id, 'cases', 1 FROM (SELECT DISTINCT ON (gig_id) gig_id, user_id FROM made WHERE was_made AND gig_id IS NOT NULL ORDER BY gig_id, user_id) m
    JOIN "GigIncident" g ON g.gig_id = m.gig_id AND g.type = 'support_case'
), person AS MATERIALIZED (
  SELECT product, user_id, what, sum(n) AS n FROM fact GROUP BY 1, 2, 3
), people AS (
  SELECT product, count(DISTINCT user_id) AS n FROM person GROUP BY 1
), counted AS (
  SELECT product, jsonb_object_agg(what, n) AS counts FROM (SELECT product, what, sum(n) AS n FROM person GROUP BY 1, 2) x GROUP BY 1
), notice AS MATERIALIZED (
  -- Who was told something, apart from who used it: a group of its own. A notice is its type and, where there is one, its kind.
  SELECT t.user_id, concat_ws(':', t.type, t.metadata->>'kind') AS name, count(*) AS n
    FROM "Notification" t WHERE p_rules ? 'notices' AND t.created_at >= p_from AND t.created_at < p_to AND p_rules->'notices' ? t.type GROUP BY 1, 2
), notice_name AS (
  SELECT x.name, (SELECT p.key FROM product p WHERE x.name ~ p.notices ORDER BY p.ord LIMIT 1) AS product FROM (SELECT DISTINCT name FROM notice) x
), told AS MATERIALIZED (
  SELECT x.product, t.user_id, sum(t.n) AS n FROM notice t JOIN notice_name x USING (name) GROUP BY 1, 2
), told_product AS (
  SELECT product, sum(n) AS n, count(*) AS people FROM told GROUP BY 1
)
SELECT jsonb_build_object(
  'products', coalesce((SELECT jsonb_object_agg(c.product, c.counts || jsonb_build_object('people', p.n)) FROM counted c JOIN people p USING (product)), '{}'::jsonb),
  'models', coalesce((SELECT jsonb_agg(m) FROM (SELECT coalesce(payer, product) AS product, model, sum(input) AS input, sum(output) AS output FROM used
    WHERE status <> 'blocked' AND input + output > 0 GROUP BY 1, 2) m), '[]'::jsonb),
  'people', (SELECT count(DISTINCT user_id) FROM person),
  'hidden_people', (SELECT count(DISTINCT user_id) FROM person WHERE product IN (SELECT product FROM people WHERE n < p_least)))
  || CASE WHEN p_rules ? 'notices' THEN jsonb_build_object('notices', jsonb_build_object(
    'products', coalesce((SELECT jsonb_object_agg(product, jsonb_build_object('n', n, 'people', people)) FROM told_product), '{}'::jsonb),
    'people', (SELECT count(DISTINCT user_id) FROM told),
    'hidden_people', (SELECT count(DISTINCT user_id) FROM told WHERE product IN (SELECT product FROM told_product WHERE people < p_least)))) ELSE '{}'::jsonb END
$function$;

REVOKE ALL ON FUNCTION public.ai_scorecard_week(timestamptz, timestamptz, jsonb, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_scorecard_week(timestamptz, timestamptz, jsonb, jsonb, integer) TO service_role;

COMMIT;
