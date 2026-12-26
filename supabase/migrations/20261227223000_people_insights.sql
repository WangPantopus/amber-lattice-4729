-- Backwards compatible: yes. Additive only: see below; nothing that runs today reads or writes any of it.
-- A person's own insights (docs/product/insights-2026-12-25, part 3): how many people looked at a task they posted or a
-- plan they host, and the host's own answer to "How many people came?". Two empty columns, one event type, two indexes
-- and three functions for the server alone. No new table. Nothing that runs today reads or writes any of it.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- The host's answer, once, after the plan: how many came, and when they answered. An answer without a number is "skip".
ALTER TABLE public."Plan" ADD COLUMN IF NOT EXISTS host_came_count integer;
ALTER TABLE public."Plan" ADD COLUMN IF NOT EXISTS host_came_at timestamptz;
ALTER TABLE public."Plan" DROP CONSTRAINT IF EXISTS plan_host_came_check;
ALTER TABLE public."Plan" ADD CONSTRAINT plan_host_came_check
  CHECK (host_came_count IS NULL OR (host_came_count BETWEEN 0 AND 500 AND host_came_at IS NOT NULL)) NOT VALID;
ALTER TABLE public."Plan" VALIDATE CONSTRAINT plan_host_came_check;

-- One more event, beside whichever are allowed when this runs: someone signed in opened somebody else's task.
DO $$
DECLARE
  v_check text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT v_check FROM pg_constraint
  WHERE conrelid = 'public."FunnelEvent"'::regclass AND conname = 'funnelevent_type_check';
  IF position('''gig_viewed''' IN v_check) = 0 THEN
    v_check := regexp_replace(regexp_replace(v_check, 'ARRAY\[', 'ARRAY[''gig_viewed''::text, '), '\s+NOT VALID$', '');
    EXECUTE 'ALTER TABLE public."FunnelEvent" DROP CONSTRAINT funnelevent_type_check';
    EXECUTE 'ALTER TABLE public."FunnelEvent" ADD CONSTRAINT funnelevent_type_check ' || v_check || ' NOT VALID';
    EXECUTE 'ALTER TABLE public."FunnelEvent" VALIDATE CONSTRAINT funnelevent_type_check';
  END IF;
END
$$;

-- Once a person for each task: a refresh never counts twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_funnelevent_gig_viewed_once
  ON public."FunnelEvent" ((meta->>'gig_id'), user_id) WHERE event_type = 'gig_viewed' AND user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_funnelevent_plan_looks
  ON public."FunnelEvent" ((meta->>'plan_id'), event_type) WHERE event_type IN ('plan_viewed', 'plan_share_opened');

/* Someone opened a task: counted once a person, never the person who posted it. */
CREATE OR REPLACE FUNCTION public.record_gig_look(p_gig_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public."FunnelEvent" (event_type, user_id, meta)
  SELECT 'gig_viewed', p_user_id, jsonb_build_object('gig_id', g.id)
  FROM public."Gig" g
  WHERE g.id = p_gig_id AND g.user_id <> p_user_id
  ON CONFLICT ((meta->>'gig_id'), user_id) WHERE event_type = 'gig_viewed' AND user_id IS NOT NULL DO NOTHING;
$$;

/*
 * How many people looked at each of these tasks: { "since": the first look ever counted, "looks": { "<task>": 12 } }. A task
 * posted before `since` had looks nobody counted, so the server says nothing about it.
 */
CREATE OR REPLACE FUNCTION public.gig_looks(p_gig_ids uuid[])
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'since', (SELECT min(created_at) FROM public."FunnelEvent" WHERE event_type = 'gig_viewed'),
    'looks', coalesce((SELECT jsonb_object_agg(l.gig_id, l.people) FROM (
      SELECT e.meta->>'gig_id' AS gig_id, count(DISTINCT e.user_id) AS people
      FROM public."FunnelEvent" e
      WHERE e.event_type = 'gig_viewed' AND e.user_id IS NOT NULL AND e.meta->>'gig_id' = ANY (p_gig_ids::text[])
      GROUP BY 1
    ) l), '{}'::jsonb));
$$;

/* Looks at a plan: people on Pantopus who opened it, each once, and every opening of its link by someone signed out. */
CREATE OR REPLACE FUNCTION public.plan_looks(p_post_id uuid, p_host_user_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (count(DISTINCT e.user_id) FILTER (WHERE e.event_type = 'plan_viewed' AND e.user_id IS DISTINCT FROM p_host_user_id)
    + count(*) FILTER (WHERE e.event_type = 'plan_share_opened'))::integer
  FROM public."FunnelEvent" e
  WHERE e.event_type IN ('plan_viewed', 'plan_share_opened') AND e.meta->>'plan_id' = p_post_id::text;
$$;

REVOKE ALL ON FUNCTION public.record_gig_look(uuid, uuid), public.gig_looks(uuid[]), public.plan_looks(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gig_look(uuid, uuid), public.gig_looks(uuid[]), public.plan_looks(uuid, uuid) TO service_role;

COMMIT;
