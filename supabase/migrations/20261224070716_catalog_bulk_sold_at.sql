-- Backwards compatible: yes. Replaces one server-only function with the same name, arguments and answer; a call that doesn't
-- name the new change does what it did. No table, column, index, policy or data changes.
--
--   * update_business_catalog_items also takes available_at_location_ids: where all these items are sold (empty: at every
--     location), so a business with several shops doesn't open its items one by one.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- p_changes holds only what changes: status, category_id (null: no category), is_featured, available_at_location_ids (empty:
-- every location), price_percent (10 is 10% more, -10 is 10% less) with price_round_cents (100 rounds to the dollar). A price
-- kept by a register (external_provider) is the register's, so it stays. An item people can order keeps a price of at least
-- 50 cents, which ordering needs, and a price range that rounding closes becomes one price.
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
      available_at_location_ids = CASE WHEN p_changes ? 'available_at_location_ids'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_changes -> 'available_at_location_ids')::uuid)
        ELSE i.available_at_location_ids END,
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

REVOKE ALL ON FUNCTION public.update_business_catalog_items(uuid, uuid[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_business_catalog_items(uuid, uuid[], jsonb) TO service_role;

COMMIT;
