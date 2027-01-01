-- A listing uses one place at its Home as long as it is on sale or kept for somebody.
-- A worker can stop after recording a sale. Release the place in the same transaction as
-- the change of status. Later releases (including old servers' retries) only reconcile.
-- Backwards compatible: yes. Existing claim and release signatures stay available.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- A claim and its insert or reactivation are separate requests. Keep a bounded set of
-- outstanding claims on the existing Home/layer row. No rewrite of historical counts.
ALTER TABLE public."ListingInventorySlot" ADD COLUMN pending_claims jsonb;

CREATE FUNCTION public.reconcile_listing_inventory(
  p_home_id uuid, p_layer public.listing_layer, p_action text, p_listing_id uuid, p_max_count integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  slot public."ListingInventorySlot"%ROWTYPE;
  claimed jsonb;
  stamp numeric;
  live integer;
  pending integer;
  claim_key text;
  accepted boolean := true;
BEGIN
  -- Only the first claim or actual entry needs a new row. Never recreate a slot
  -- on the way out, in particular during the deletion of its Home.
  IF p_action IN ('claim', 'enter') THEN
    INSERT INTO public."ListingInventorySlot" (home_id, layer, max_count, pending_claims)
    VALUES (p_home_id, p_layer, coalesce(p_max_count, CASE p_layer
      WHEN 'vehicles' THEN 3 WHEN 'rentals' THEN 1 WHEN 'gigs' THEN 20 ELSE 10 END), '{}'::jsonb)
    ON CONFLICT (home_id, layer) DO NOTHING;
  END IF;
  SELECT * INTO slot FROM public."ListingInventorySlot"
    WHERE home_id = p_home_id AND layer = p_layer FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- A separate read after the lock sees the previous writer's commit. This count
  -- includes this transaction's new rows (AFTER trigger), even on a bulk insert.
  SELECT count(*) INTO live FROM public."Listing"
    WHERE home_id = p_home_id AND is_address_attached AND layer = p_layer
      AND status IN ('active', 'pending_pickup');
  stamp := extract(epoch FROM clock_timestamp());
  claimed := slot.pending_claims;
  -- At installation an older server may already be between claim and insert.
  -- Give its recent unexplained surplus one grace period, never renewed by retries.
  IF claimed IS NULL AND slot.updated_at > clock_timestamp() - interval '60 seconds' THEN
    SELECT jsonb_object_agg('old-' || i, extract(epoch FROM slot.updated_at) + 60)
    INTO claimed FROM generate_series(1, least(slot.max_count, slot.active_count - live +
      CASE p_action WHEN 'enter' THEN 1 WHEN 'leave' THEN -1 ELSE 0 END)) AS g(i);
  END IF;
  SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) INTO claimed
    FROM jsonb_each_text(claimed) AS c(k,v) WHERE v::numeric > stamp;

  claim_key := p_listing_id::text;
  IF p_action = 'enter' AND NOT coalesce(claimed ? claim_key, false) THEN
    -- An old writer has no id at claim time. Never consume a named claim for another item.
    SELECT k INTO claim_key FROM jsonb_each_text(claimed) AS c(k,v)
      WHERE k LIKE 'old-%' ORDER BY v::numeric, k LIMIT 1;
  END IF;
  IF claim_key IS NOT NULL AND p_action IN ('enter', 'release') THEN
    claimed := claimed - claim_key;
  END IF;
  -- Other rows of the same statement can already be visible before their
  -- individual AFTER triggers run. Count their named reservations only once.
  SELECT count(*) INTO pending FROM jsonb_object_keys(claimed) AS holds(k)
    WHERE NOT EXISTS (SELECT FROM public."Listing" AS l
      WHERE l.home_id = p_home_id AND l.layer = p_layer AND l.is_address_attached
        AND l.status IN ('active', 'pending_pickup') AND l.id::text = k);
  IF p_action = 'enter' AND live + pending > slot.max_count THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'INVENTORY_CAP';
  END IF;
  IF p_action = 'claim' AND NOT coalesce(claimed ? claim_key, false)
      AND NOT EXISTS (SELECT FROM public."Listing" WHERE id = p_listing_id AND home_id = p_home_id AND layer = p_layer
        AND is_address_attached AND status IN ('active', 'pending_pickup')) THEN
    accepted := live + pending < slot.max_count;
    IF accepted THEN
      claimed := claimed || jsonb_build_object(coalesce(claim_key, 'old-' || gen_random_uuid()::text), stamp + 60);
      pending := pending + 1;
    END IF;
  END IF;
  UPDATE public."ListingInventorySlot"
    SET active_count = live + pending, pending_claims = claimed, updated_at = clock_timestamp()
    WHERE id = slot.id AND (active_count IS DISTINCT FROM live + pending OR pending_claims IS DISTINCT FROM claimed);
  RETURN accepted;
END;
$$;

-- Keep the original signatures through a rolling deploy. An anonymous release
-- cannot identify a failed legacy claim. Only entry or expiry can retire it.
CREATE OR REPLACE FUNCTION public.claim_inventory_slot(p_home_id uuid, p_layer text, p_max_count integer DEFAULT 10)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.reconcile_listing_inventory(p_home_id, p_layer::public.listing_layer, 'claim', NULL, p_max_count);
$$;
CREATE FUNCTION public.claim_inventory_slot(p_home_id uuid, p_layer text, p_max_count integer, p_listing_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.reconcile_listing_inventory(p_home_id, p_layer::public.listing_layer, 'claim', p_listing_id, p_max_count);
$$;
CREATE OR REPLACE FUNCTION public.release_inventory_slot(p_home_id uuid, p_layer text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.reconcile_listing_inventory(p_home_id, p_layer::public.listing_layer, 'release', NULL, NULL);
$$;
CREATE FUNCTION public.release_inventory_slot(p_home_id uuid, p_layer text, p_listing_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.reconcile_listing_inventory(p_home_id, p_layer::public.listing_layer, 'release', p_listing_id, NULL);
$$;

CREATE FUNCTION public.listing_inventory_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prior_home uuid;
  next_home uuid;
  change record;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.is_address_attached AND OLD.status IN ('active', 'pending_pickup') THEN
    prior_home := OLD.home_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.is_address_attached AND NEW.status IN ('active', 'pending_pickup') THEN
    next_home := NEW.home_id;
    IF next_home IS NOT NULL AND NEW.layer IS NULL THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'INVENTORY_CAP';
    END IF;
  END IF;
  IF prior_home IS NULL AND next_home IS NULL THEN RETURN NULL; END IF;
  IF prior_home = next_home AND OLD.layer = NEW.layer THEN RETURN NULL; END IF;

  -- A move across Homes or layers always takes the two locks in the same order.
  FOR change IN
    SELECT * FROM (VALUES (prior_home, OLD.layer, 'leave'), (next_home, NEW.layer, 'enter'))
      AS changes(home_id, layer, action) WHERE home_id IS NOT NULL ORDER BY home_id, layer
  LOOP
    PERFORM public.reconcile_listing_inventory(change.home_id, change.layer, change.action, NEW.id, NULL);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE TRIGGER listing_inventory_changed
AFTER INSERT OR DELETE OR UPDATE OF home_id, layer, is_address_attached, status ON public."Listing"
FOR EACH ROW EXECUTE FUNCTION public.listing_inventory_changed();

REVOKE ALL ON FUNCTION public.reconcile_listing_inventory(uuid, public.listing_layer, text, uuid, integer),
  public.listing_inventory_changed() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_inventory_slot(uuid,text,integer), public.release_inventory_slot(uuid,text),
  public.claim_inventory_slot(uuid,text,integer,uuid),
  public.release_inventory_slot(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_inventory_slot(uuid,text,integer,uuid),
  public.release_inventory_slot(uuid,text,uuid) TO service_role;
COMMIT;
