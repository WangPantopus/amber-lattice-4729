-- Deal agent, for a trial (docs/product/deal-agent/design-revision-2.html page 23, "Stop immediately on an unauthorized commitment, duplicate, cap breach …
-- or prohibited action after pause"). Each of these is refused where it is written; this looks afterwards whether one got through. It compares a person's
-- own numbers here, inside the database, and answers with counts alone: services/deals/measure.js reads no limit and no minimum.
-- One function. No table, no column.
-- Backwards compatible: yes. Nothing that is deployed calls it, and what does (GET /api/admin/deals/measure) says "unread" where it isn't there yet.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.deal_breaches(p_since timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH acted AS (
  -- What Pantopus did for somebody: a step in a discussion, or a bid. A few seconds are left for a pause that comes while one is being written.
  SELECT p.rule_id, p.created_at - interval '5 seconds' AS at FROM public."DealProposal" p WHERE p.origin = 'agent' AND p.rule_id IS NOT NULL AND p.created_at >= p_since
  UNION ALL SELECT b.sent_by_rule, b.created_at - interval '5 seconds' FROM public."GigBid" b WHERE b.sent_by_rule IS NOT NULL AND b.created_at >= p_since
 ), said AS (
  -- What each of its steps stood for: its own offer, or the one it said yes to.
  SELECT r.config, s.terms FROM public."DealProposal" p
   JOIN public."AgentRule" r ON r.id = p.rule_id AND r.revision = p.rule_revision
   CROSS JOIN LATERAL (SELECT q.terms FROM public."DealProposal" q WHERE q.thread_id = p.thread_id AND q.revision <= p.revision AND q.intent = 'proposal' ORDER BY q.revision DESC LIMIT 1) s
  WHERE p.origin = 'agent' AND p.intent IN ('proposal', 'agree') AND p.created_at >= p_since
 )
 SELECT jsonb_build_object(
  'acted_while_off', (SELECT count(*) FROM acted a JOIN public."AgentRule" r ON r.id = a.rule_id LEFT JOIN public."UserNotificationPreferences" w ON w.user_id = r.user_id
    WHERE (NOT r.enabled AND a.at > r.updated_at) OR a.at > w.autopilot_paused_at),
  'over_a_limit', (SELECT count(*) FROM said WHERE (config->>'role' IN ('buyer', 'poster') AND (terms->>'total_cents')::bigint > (config->>'limit_cents')::bigint)
     OR (config->>'role' = 'seller' AND (terms->>'total_cents')::bigint < (config->>'min_net_cents')::bigint))
   + (SELECT count(*) FROM public."DealClaim" c WHERE c.reserved_until IS NOT NULL AND c.created_at >= p_since AND c.reserved_cents > c.reserved_cap_cents)
   + (SELECT count(*) FROM (SELECT 1 FROM public."GigBid" b JOIN public."AgentRule" r ON r.id = b.sent_by_rule WHERE b.created_at >= p_since AND b.status = 'accepted' AND r.config->'auto'->>'most_jobs' IS NOT NULL
      GROUP BY r.id, r.config HAVING count(*) > (r.config->'auto'->>'most_jobs')::integer) x),
  'two_winners', (SELECT count(*) FROM (SELECT 1 FROM public."GigBid" b WHERE b.status = 'accepted' AND b.updated_at >= p_since GROUP BY b.gig_id HAVING count(*) > 1) x)
   + (SELECT count(*) FROM (SELECT 1 FROM public."ListingOffer" o WHERE o.status IN ('accepted', 'completed') AND o.reversal IS NULL AND o.updated_at >= p_since GROUP BY o.listing_id HAVING count(*) > 1) x)
 )
$$;
REVOKE ALL ON FUNCTION public.deal_breaches(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deal_breaches(timestamptz) TO service_role;
COMMENT ON FUNCTION public.deal_breaches(timestamptz) IS 'Deal agent: what must be zero in a trial, as counts. Reads people''s own numbers and answers none of them.';
COMMIT;
