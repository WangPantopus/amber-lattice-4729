-- Backwards compatible: yes. After 20261229400940. No existing order or
-- payment is rewritten. Both old and new workers record the dispute on
-- Payment. The same transaction protects the associated delivery address.
-- Removing this trigger would require the dispute writer to do that first.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.follow_order_address_dispute()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  order_id uuid;
  keep boolean;
BEGIN
  -- Only an explicit resolution can release a hold. An incomplete update,
  -- missing status or disputed payment is not proof the case is over.
  keep := NEW.payment_status IS NULL OR NEW.payment_status = 'disputed'
       OR NEW.dispute_status IS NULL
       OR NEW.dispute_status NOT IN ('won', 'lost', 'warning_closed', 'charge_refunded', 'prevented');

  -- Use the payment the order actually kept, never a checkout's proposed
  -- order id. Rechecking under the order lock serializes this with cleanup.
  FOR order_id IN
    SELECT b.id FROM public."BusinessOrder" b
     WHERE b.payment_id = NEW.id AND b.address_sealed IS NOT NULL
     ORDER BY b.id FOR UPDATE
  LOOP
    PERFORM public.hold_order_address(order_id, 'dispute', keep);
  END LOOP;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public.follow_order_address_dispute() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER follow_order_address_dispute
AFTER UPDATE OF dispute_id, dispute_status, payment_status ON public."Payment"
FOR EACH ROW WHEN (
  (NEW.sold_type = 'catalog_order' OR NEW.metadata->>'type' = 'catalog_order')
  AND (NEW.dispute_id IS NOT NULL OR NEW.dispute_status IS NOT NULL
       OR NEW.payment_status = 'disputed' OR OLD.payment_status = 'disputed'
       OR OLD.dispute_id IS NOT NULL OR OLD.dispute_status IS NOT NULL)
  AND (NEW.dispute_id IS DISTINCT FROM OLD.dispute_id
       OR NEW.dispute_status IS DISTINCT FROM OLD.dispute_status
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status)
)
EXECUTE FUNCTION public.follow_order_address_dispute();

COMMIT;
