-- An accepted offer that nobody paid kept its item for a week, also when the two had agreed on an hour the next day. Now for a week or until a day after the
-- agreed time, whichever is first (docs/product/deal-agent/17-founder-review.md, 1.5). Without an agreed hour nothing changes.
--
-- Backwards compatible: yes. The same trigger function with one more rule; offers that were accepted before this keep the end they have.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.set_offer_accepted_until() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE agreed timestamptz;
BEGIN
 IF NEW.status = 'accepted' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
  NEW.accepted_until := clock_timestamp() + interval '7 days';
  -- One that is open again because the card wasn't charged keeps its week: the buyer may have the thing already, and needs the time to pay for it.
  IF TG_OP = 'INSERT' OR OLD.status <> 'completed' THEN
   agreed := (NEW.terms->'window'->>'end')::timestamptz;
   IF agreed IS NOT NULL THEN NEW.accepted_until := least(NEW.accepted_until, greatest(agreed, clock_timestamp()) + interval '1 day'); END IF;
  END IF;
  NEW.accepted_reminded_at := NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_offer_accepted_until() FROM PUBLIC, anon, authenticated;
COMMIT;
