-- Backwards compatible: yes. Same signature, answer and grants, and a purchase reads what it read before. An automatic booking is
-- settled against the month of its own switch (deal_auto_hire), as reserve_task_hold already asks it before the bank. Until now the
-- count after the bank read the number of deal_auto_hold: a lower one for hiring was not kept, and a lower one for buying let go
-- of a booking that hiring allows. What either has held or paid still counts together (person_card_month).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.item_month_of_hold(p_attempt_id uuid, p_only uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT jsonb_build_object('over', (m.spent->>'all')::bigint + a.reserved_cents > least((w.permission->>'month_cents')::integer, coalesce((SELECT greatest(coalesce((f.limits->>'month_cents')::integer, 50000), (SELECT max(coalesce((was->>'month_cents')::integer, 50000)) FROM jsonb_array_elements(coalesce(f.limits->'was', '[]'::jsonb)) was WHERE (was->>'until')::timestamptz > a.reserved_at))
   FROM public."FeatureFlag" f WHERE f.flag_name = CASE WHEN a.spend_category = 'home_service' THEN 'deal_auto_hire' ELSE 'deal_auto_hold' END), 50000), 50000), 'ids', m.spent->'ids')
  FROM public."AgentAttempt" a JOIN public."AgentWatch" w ON w.id = a.watch_id CROSS JOIN LATERAL (SELECT public.person_card_month(a.user_id, w.permission->>'zone', clock_timestamp(), a.id, NULL, p_only) AS spent) m WHERE a.id = p_attempt_id
$$;
REVOKE ALL ON FUNCTION public.item_month_of_hold(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.item_month_of_hold(uuid, uuid[]) TO service_role;

COMMIT;
