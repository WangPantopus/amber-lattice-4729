-- Backwards compatible: yes. Adds one server-only table, "CrewDayDebit": a home's choice to pay one Crew Day visit from its bank account,
-- what it agreed to, and the one debit that comes of it. Two trigger functions guard its states and
-- take away what was never asked. It changes nothing that exists. RLS on, no
-- policies, no client grants. No server on dev reads it; the part that does is switched off (CREW_DAY_PAY_BANK).
--
-- A debit that is asked or pending is no money: nothing here marks a visit paid. One visit has one debit at most, also when two servers ask
-- at once, and one that failed is never tried again. What was agreed can't be changed afterwards. It never keeps a visit, a crew or a home
-- from being deleted. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public."CrewDayDebit" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Empty once the visit is gone. A row that was only chosen or dropped goes with it; one that was asked stays as a record of the money.
  booking_id uuid REFERENCES public."CrewDayBooking"(id) ON DELETE SET NULL,
  household_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- What the home agreed to: this sum, once, from this account, in these words.
  cents integer NOT NULL CHECK (cents > 0),
  customer_id text NOT NULL CHECK (char_length(customer_id) BETWEEN 1 AND 200),
  payment_method_id text NOT NULL CHECK (char_length(payment_method_id) BETWEEN 1 AND 200),
  mandate_id text NOT NULL CHECK (char_length(mandate_id) BETWEEN 1 AND 200),
  bank_name text NOT NULL CHECK (char_length(bank_name) BETWEEN 1 AND 60),
  bank_last4 text NOT NULL CHECK (bank_last4 ~ '^[0-9]{4}$'),
  agreed_text text NOT NULL CHECK (char_length(agreed_text) BETWEEN 1 AND 1500),
  agreed_at timestamptz NOT NULL DEFAULT now(),
  -- chosen: nothing was asked yet. dropped: the card pays after all, before anything was asked. asked: the bank is being asked, or its answer
  -- never came. pending: on its way. settled: arrived. failed: it didn't come. returned: the bank took it back after it had arrived.
  state text NOT NULL DEFAULT 'chosen' CHECK (state IN ('chosen', 'dropped', 'asked', 'pending', 'settled', 'failed', 'returned')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 200),
  intent_id text UNIQUE CHECK (intent_id IS NULL OR char_length(intent_id) <= 200),
  asked_at timestamptz,
  expected_on date,
  settled_at timestamptz,
  ended_at timestamptz,
  -- Whether the visit has heard of how it ended: paid by it, or charged to the card instead.
  told_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_debit_asked CHECK (state IN ('chosen', 'dropped') OR asked_at IS NOT NULL),
  CONSTRAINT crew_day_debit_settled CHECK (state NOT IN ('settled', 'returned') OR (settled_at IS NOT NULL AND intent_id IS NOT NULL))
);
-- One for each visit. Only one that was dropped before anything was asked makes room for another.
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_debit_one_per_visit_idx ON public."CrewDayDebit" (booking_id) WHERE state <> 'dropped';
CREATE INDEX IF NOT EXISTS crew_day_debit_open_idx ON public."CrewDayDebit" (asked_at) WHERE state IN ('asked', 'pending') OR (state IN ('settled', 'failed') AND told_at IS NULL);
CREATE INDEX IF NOT EXISTS crew_day_debit_home_idx ON public."CrewDayDebit" (household_user_id, created_at);

-- It only goes forward, and what was agreed stays as it was.
CREATE OR REPLACE FUNCTION public.crew_day_debit_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Its visit never changes to another one, and is empty only when that visit is gone.
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id AND (NEW.booking_id IS NOT NULL OR EXISTS (SELECT 1 FROM public."CrewDayBooking" WHERE id = OLD.booking_id)) THEN
    RAISE EXCEPTION 'CREW_DAY_DEBIT_FIXED' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.cents, NEW.customer_id, NEW.payment_method_id, NEW.mandate_id, NEW.agreed_text, NEW.agreed_at)
    IS DISTINCT FROM (OLD.cents, OLD.customer_id, OLD.payment_method_id, OLD.mandate_id, OLD.agreed_text, OLD.agreed_at)
    OR (OLD.intent_id IS NOT NULL AND NEW.intent_id IS DISTINCT FROM OLD.intent_id) THEN
    RAISE EXCEPTION 'CREW_DAY_DEBIT_FIXED' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.state <> OLD.state AND (OLD.state || '>' || NEW.state) NOT IN
    ('chosen>dropped', 'chosen>asked', 'asked>pending', 'asked>settled', 'asked>failed', 'pending>settled', 'pending>failed', 'settled>returned') THEN
    RAISE EXCEPTION 'CREW_DAY_DEBIT_STATE' USING ERRCODE = 'P0001';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS crew_day_debit_guard ON public."CrewDayDebit";
CREATE TRIGGER crew_day_debit_guard BEFORE UPDATE ON public."CrewDayDebit" FOR EACH ROW EXECUTE FUNCTION public.crew_day_debit_guard();

-- Nothing was ever asked for it, and its visit is gone: the account's codes needn't stay either. The server itself may not delete a row.
CREATE OR REPLACE FUNCTION public.crew_day_debit_leave() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public."CrewDayDebit" WHERE id = NEW.id AND booking_id IS NULL AND state IN ('chosen', 'dropped');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS crew_day_debit_leave ON public."CrewDayDebit";
CREATE TRIGGER crew_day_debit_leave AFTER UPDATE OF booking_id ON public."CrewDayDebit" FOR EACH ROW WHEN (NEW.booking_id IS NULL AND NEW.state IN ('chosen', 'dropped')) EXECUTE FUNCTION public.crew_day_debit_leave();

ALTER TABLE public."CrewDayDebit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDayDebit" FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public."CrewDayDebit" TO service_role;
REVOKE DELETE, TRUNCATE ON public."CrewDayDebit" FROM service_role;
REVOKE ALL ON FUNCTION public.crew_day_debit_guard(), public.crew_day_debit_leave() FROM PUBLIC, anon, authenticated;
COMMIT;
