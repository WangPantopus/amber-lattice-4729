-- Backwards compatible: yes. Additive only: two new server-only functions. No table, column, index, policy or data changes,
-- and nothing deployed calls them yet.
--
--   * reorder_business_catalog_items: a business's new item order is saved whole or not at all. The server sent one write for
--     each item and didn't look at the answers, so an order that was half saved read as saved.
--   * update_business_catalog_items: one change to many items at once (show, hide, archive or put back, category, featured, and
--     prices up or down by a percentage), whole or not at all.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_items: [{ "id": uuid, "sort_order": integer }]. Items of another business are left alone. Answers how many of the
-- business's own items were named.
CREATE OR REPLACE FUNCTION public.reorder_business_catalog_items(p_business_id uuid, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_found integer;
BEGIN
  -- Locked in one order, so two people ordering the same catalog wait for each other instead of deadlocking.
  PERFORM i.id
  FROM public."BusinessCatalogItem" i
  WHERE i.business_user_id = p_business_id
    AND i.id IN (SELECT w.id FROM jsonb_to_recordset(p_items) AS w(id uuid, sort_order integer))
  ORDER BY i.id
  FOR UPDATE;
  GET DIAGNOSTICS v_found = ROW_COUNT;

  UPDATE public."BusinessCatalogItem" i
  SET sort_order = w.sort_order, updated_at = now()
  FROM (
    SELECT DISTINCT ON (x.id) x.id, x.sort_order
    FROM jsonb_to_recordset(p_items) AS x(id uuid, sort_order integer)
    ORDER BY x.id, x.sort_order
  ) AS w
  WHERE i.id = w.id
    AND i.business_user_id = p_business_id
    AND i.sort_order IS DISTINCT FROM w.sort_order;

  RETURN v_found;
END;
$function$;

-- p_changes holds only what changes: status, category_id (null: no category), is_featured, price_percent (10 is 10% more, -10
-- is 10% less) with price_round_cents (100 rounds to the dollar). A price kept by a register (external_provider) is the
-- register's, so it stays. An item people can order keeps a price of at least 50 cents, which ordering needs, and a price
-- range that rounding closes becomes one price.
CREATE OR REPLACE FUNCTION public.update_business_catalog_items(p_business_id uuid, p_item_ids uuid[], p_changes jsonb)
 RETURNS SETOF public."BusinessCatalogItem"
 LANGUAGE plpgsql
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_percent numeric := (p_changes ->> 'price_percent')::numeric;
  v_round numeric := GREATEST(COALESCE((p_changes ->> 'price_round_cents')::numeric, 1), 1);
BEGIN
  PERFORM i.id
  FROM public."BusinessCatalogItem" i
  WHERE i.business_user_id = p_business_id AND i.id = ANY (p_item_ids)
  ORDER BY i.id
  FOR UPDATE;

  RETURN QUERY
  UPDATE public."BusinessCatalogItem" i
  SET status = COALESCE(p_changes ->> 'status', i.status),
      category_id = CASE WHEN p_changes ? 'category_id' THEN (p_changes ->> 'category_id')::uuid ELSE i.category_id END,
      is_featured = COALESCE((p_changes ->> 'is_featured')::boolean, i.is_featured),
      price_cents = CASE WHEN n.changes THEN n.price::integer ELSE i.price_cents END,
      price_max_cents = CASE WHEN NOT n.changes THEN i.price_max_cents WHEN n.price_max > n.price THEN n.price_max::integer END,
      updated_at = now()
  FROM (
    SELECT s.id,
      (v_percent IS NOT NULL AND s.price_cents IS NOT NULL AND s.external_provider IS NULL) AS changes,
      GREATEST(LEAST(round(s.price_cents * (100 + v_percent) / 100 / v_round) * v_round, 2147483647),
        CASE WHEN s.is_orderable THEN 50 ELSE 0 END) AS price,
      -- LEAST skips a null: without this an item with no max price was given the largest one there is.
      CASE WHEN s.price_max_cents IS NOT NULL
        THEN LEAST(round(s.price_max_cents * (100 + v_percent) / 100 / v_round) * v_round, 2147483647) END AS price_max
    FROM public."BusinessCatalogItem" s
    WHERE s.business_user_id = p_business_id AND s.id = ANY (p_item_ids)
  ) AS n
  WHERE i.id = n.id
  RETURNING i.*;
END;
$function$;

REVOKE ALL ON FUNCTION public.reorder_business_catalog_items(uuid, jsonb), public.update_business_catalog_items(uuid, uuid[], jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_business_catalog_items(uuid, jsonb), public.update_business_catalog_items(uuid, uuid[], jsonb)
  TO service_role;

COMMIT;
