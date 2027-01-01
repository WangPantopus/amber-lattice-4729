-- Backwards compatible: yes. Adds four server-only tables and six functions, and changes nothing that exists: "CrewDaySeasonCycle"
-- (the paid months of a business's one plan, as the plan's owner reports them), "CrewDayFund" (money put aside for credits),
-- "CrewDayFundEntry" (every movement of it, only ever added) and "CrewDayCredit" (one home's place in a fund). RLS on, no policies,
-- no client grants. No server on dev reads them; the parts that do are switched off (CREW_DAY_SEASON_PLAN, CREW_DAY_SPONSOR).
--
-- Money that isn't there can't be promised: every movement locks its fund's row, and the fund's own check refuses what goes below
-- nothing. The same request twice, a repeated answer and two servers at once end as one movement (the entry's own reference).
-- Nothing here charges a card or sends money. A credit allows no charge. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── The paid months of a business's plan ───────────────────────
CREATE TABLE IF NOT EXISTS public."CrewDaySeasonCycle" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  -- No foreign key on purpose: a location that goes takes no record of what was paid with it.
  location_id uuid NOT NULL,
  -- Who bills, and its own number for this month's bill. A newer version of the same bill replaces the older one.
  source text NOT NULL CHECK (source ~ '^[a-z_]{2,30}$'),
  ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 200),
  version bigint NOT NULL CHECK (version >= 0),
  tier text NOT NULL CHECK (tier IN ('growth', 'pro')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents > 0),
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  paid_at timestamptz NOT NULL,
  refunded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_season_cycle_once UNIQUE (source, ref),
  CONSTRAINT crew_day_season_cycle_time CHECK (ends_at > starts_at),
  CONSTRAINT crew_day_season_cycle_refund CHECK (refunded_cents <= price_cents AND (refunded_cents = 0) = (refunded_at IS NULL)),
  -- One plan at a time for a location, whoever bills it. One that was given back whole leaves its time free.
  CONSTRAINT crew_day_season_cycle_one_plan EXCLUDE USING gist (location_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (refunded_cents < price_cents)
);
CREATE INDEX IF NOT EXISTS crew_day_season_cycle_business_idx ON public."CrewDaySeasonCycle" (business_user_id, starts_at);

-- ── Money put aside for credits ────────────────────────────────
CREATE TABLE IF NOT EXISTS public."CrewDayFund" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('season', 'sponsor')),
  -- season: the crew whose returning homes get it, and the month it belongs to. sponsor: the crew of its one day.
  business_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  cycle_id uuid REFERENCES public."CrewDaySeasonCycle"(id) ON DELETE RESTRICT,
  crew_day_id uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  -- Who pays, as homes and the crew read it.
  payer_name text NOT NULL CHECK (char_length(payer_name) BETWEEN 1 AND 80),
  -- What was agreed when it was set up: sums, places, rules. Never changed afterwards.
  terms jsonb NOT NULL CHECK (jsonb_typeof(terms) = 'object'),
  home_cents integer NOT NULL CHECK (home_cents > 0),
  crew_cents integer NOT NULL DEFAULT 0 CHECK (crew_cents >= 0),
  places integer NOT NULL CHECK (places BETWEEN 1 AND 500),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'funded', 'stopped', 'closed')),
  stop_reason text CHECK (stop_reason IS NULL OR char_length(stop_reason) <= 300),
  -- Came in; put in by Pantopus where the payer took money back that was used; went back to the payer; what it cost to run;
  -- promised; given and not come back.
  funded_cents bigint NOT NULL DEFAULT 0 CHECK (funded_cents >= 0),
  covered_cents bigint NOT NULL DEFAULT 0 CHECK (covered_cents >= 0),
  returned_cents bigint NOT NULL DEFAULT 0 CHECK (returned_cents >= 0),
  cost_cents bigint NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  held_cents bigint NOT NULL DEFAULT 0 CHECK (held_cents >= 0),
  used_cents bigint NOT NULL DEFAULT 0 CHECK (used_cents >= 0),
  created_by uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_fund_never_below CHECK (funded_cents + covered_cents - returned_cents - cost_cents - held_cents - used_cents >= 0),
  CONSTRAINT crew_day_fund_whose CHECK ((kind = 'season') = (cycle_id IS NOT NULL))
);
-- One for each month, and one sponsor for each day.
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_fund_one_per_cycle_idx ON public."CrewDayFund" (cycle_id) WHERE cycle_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_fund_one_sponsor_idx ON public."CrewDayFund" (crew_day_id) WHERE kind = 'sponsor' AND state <> 'closed';
CREATE INDEX IF NOT EXISTS crew_day_fund_business_idx ON public."CrewDayFund" (business_user_id, created_at);

-- ── One home's place in it ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public."CrewDayCredit" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL REFERENCES public."CrewDayFund"(id) ON DELETE RESTRICT,
  crew_day_id uuid REFERENCES public."CrewDay"(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES public."CrewDayBooking"(id) ON DELETE SET NULL,
  -- Whose it is, so that a home and a person have it once. Codes without meaning; nobody who pays reads them.
  home_key text CHECK (home_key IS NULL OR char_length(home_key) <= 100),
  person_key text CHECK (person_key IS NULL OR char_length(person_key) <= 100),
  home_cents integer NOT NULL CHECK (home_cents > 0),
  crew_cents integer NOT NULL CHECK (crew_cents >= 0),
  -- open: its money is put aside and no home has it yet. claimed: a home that reserved has it. used: the visit was paid.
  -- released: given to nobody, its money is free again. reversed: it was used, and its money came back or was covered.
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'claimed', 'used', 'released', 'reversed')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 300),
  claimed_at timestamptz,
  used_at timestamptz,
  ended_at timestamptz,
  -- What the bank said about each part, once it said it. A part is asked for by one server at a time (asked_at).
  asked_at timestamptz,
  home_sent_at timestamptz,
  home_ref text CHECK (home_ref IS NULL OR char_length(home_ref) <= 200),
  crew_sent_at timestamptz,
  crew_ref text CHECK (crew_ref IS NULL OR char_length(crew_ref) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_credit_whose CHECK (state IN ('open', 'released') OR (claimed_at IS NOT NULL AND home_key IS NOT NULL AND person_key IS NOT NULL))
);
-- One credit for a visit, whoever pays it; one for a home and one for a person in each fund, also after one was taken back.
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_credit_one_per_visit_idx ON public."CrewDayCredit" (booking_id) WHERE booking_id IS NOT NULL AND state IN ('claimed', 'used', 'reversed');
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_credit_one_per_home_idx ON public."CrewDayCredit" (fund_id, home_key) WHERE state IN ('claimed', 'used', 'reversed');
CREATE UNIQUE INDEX IF NOT EXISTS crew_day_credit_one_per_person_idx ON public."CrewDayCredit" (fund_id, person_key) WHERE state IN ('claimed', 'used', 'reversed');
CREATE INDEX IF NOT EXISTS crew_day_credit_day_idx ON public."CrewDayCredit" (crew_day_id, state);
CREATE INDEX IF NOT EXISTS crew_day_credit_fund_idx ON public."CrewDayCredit" (fund_id, state);

-- ── Every movement, only ever added ────────────────────────────
CREATE TABLE IF NOT EXISTS public."CrewDayFundEntry" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fund_id uuid NOT NULL REFERENCES public."CrewDayFund"(id) ON DELETE RESTRICT,
  credit_id uuid REFERENCES public."CrewDayCredit"(id) ON DELETE RESTRICT,
  -- funded, covered, returned and cost move the fund itself; held, freed, used and came_back one credit's money in it.
  kind text NOT NULL CHECK (kind IN ('funded', 'covered', 'returned', 'cost', 'held', 'freed', 'used', 'came_back')),
  cents integer NOT NULL CHECK (cents > 0),
  ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 200),
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  actor_user_id uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crew_day_fund_entry_once UNIQUE (fund_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS crew_day_fund_entry_credit_idx ON public."CrewDayFundEntry" (credit_id) WHERE credit_id IS NOT NULL;

ALTER TABLE public."CrewDaySeasonCycle" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayFund" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayCredit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CrewDayFundEntry" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."CrewDaySeasonCycle", public."CrewDayFund", public."CrewDayCredit", public."CrewDayFundEntry" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."CrewDaySeasonCycle", public."CrewDayFund", public."CrewDayCredit" TO service_role;
-- An entry is never changed and never deleted, by the server either.
REVOKE ALL ON public."CrewDayFundEntry" FROM service_role;
GRANT SELECT, INSERT ON public."CrewDayFundEntry" TO service_role;

-- ── A month of the plan, as its owner reports it ───────────────
-- An older version, or the same once more, changes nothing. Whose it is and when it began never change; it may end sooner.
CREATE OR REPLACE FUNCTION public.crew_day_season_cycle_put(p jsonb)
RETURNS public."CrewDaySeasonCycle"
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  given public."CrewDaySeasonCycle" := jsonb_populate_record(NULL::public."CrewDaySeasonCycle", p);
  kept public."CrewDaySeasonCycle";
BEGIN
  INSERT INTO public."CrewDaySeasonCycle" (business_user_id, location_id, source, ref, version, tier, starts_at, ends_at, price_cents, refunded_cents, paid_at, refunded_at)
  VALUES (given.business_user_id, given.location_id, given.source, given.ref, given.version, given.tier, given.starts_at, given.ends_at, given.price_cents, coalesce(given.refunded_cents, 0), given.paid_at, given.refunded_at)
  ON CONFLICT (source, ref) DO NOTHING RETURNING * INTO kept;
  IF FOUND THEN RETURN kept; END IF;
  SELECT * INTO kept FROM public."CrewDaySeasonCycle" WHERE source = given.source AND ref = given.ref FOR UPDATE;
  IF given.business_user_id IS DISTINCT FROM kept.business_user_id OR given.location_id <> kept.location_id OR given.tier <> kept.tier
    OR given.starts_at <> kept.starts_at OR given.price_cents <> kept.price_cents THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED' USING ERRCODE = 'P0001';
  END IF;
  IF given.version <= kept.version THEN RETURN kept; END IF;
  IF given.ends_at > kept.ends_at OR coalesce(given.refunded_cents, 0) < kept.refunded_cents THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public."CrewDaySeasonCycle" SET version = given.version, ends_at = given.ends_at, refunded_cents = coalesce(given.refunded_cents, 0), refunded_at = given.refunded_at, updated_at = now()
    WHERE id = kept.id RETURNING * INTO kept;
  RETURN kept;
END;
$$;

-- ── The fund itself ────────────────────────────────────────────
-- Money in, back to the payer, covered by Pantopus, or a cost. The same reference twice is one movement; with another sum it is refused.
CREATE OR REPLACE FUNCTION public.crew_day_fund_move(p_fund uuid, p_kind text, p_cents integer, p_ref text, p_actor uuid DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS public."CrewDayFund"
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  fund public."CrewDayFund";
  before integer;
BEGIN
  SELECT * INTO fund FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE' USING ERRCODE = 'P0001'; END IF;
  IF p_kind NOT IN ('funded', 'covered', 'returned', 'cost') THEN RAISE EXCEPTION 'CREW_DAY_FUND_KIND' USING ERRCODE = 'P0001'; END IF;
  SELECT cents INTO before FROM public."CrewDayFundEntry" WHERE fund_id = p_fund AND kind = p_kind AND ref = p_ref;
  IF FOUND THEN
    IF before <> p_cents THEN RAISE EXCEPTION 'CREW_DAY_FUND_REF_USED' USING ERRCODE = 'P0001'; END IF;
    RETURN fund;
  END IF;
  IF fund.state = 'closed' AND p_kind IN ('funded', 'cost') THEN RAISE EXCEPTION 'CREW_DAY_FUND_CLOSED' USING ERRCODE = 'P0001'; END IF;
  IF p_kind IN ('returned', 'cost') AND fund.funded_cents + fund.covered_cents - fund.returned_cents - fund.cost_cents - fund.held_cents - fund.used_cents < p_cents THEN
    RAISE EXCEPTION 'CREW_DAY_FUND_EMPTY' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public."CrewDayFundEntry" (fund_id, kind, cents, ref, note, actor_user_id) VALUES (p_fund, p_kind, p_cents, p_ref, p_note, p_actor);
  UPDATE public."CrewDayFund" SET
    funded_cents = funded_cents + CASE WHEN p_kind = 'funded' THEN p_cents ELSE 0 END,
    covered_cents = covered_cents + CASE WHEN p_kind = 'covered' THEN p_cents ELSE 0 END,
    returned_cents = returned_cents + CASE WHEN p_kind = 'returned' THEN p_cents ELSE 0 END,
    cost_cents = cost_cents + CASE WHEN p_kind = 'cost' THEN p_cents ELSE 0 END,
    state = CASE WHEN p_kind = 'funded' AND state = 'draft' THEN 'funded' ELSE state END, updated_at = now()
    WHERE id = p_fund RETURNING * INTO fund;
  RETURN fund;
END;
$$;

-- What it may do from now on. Closing frees the places nobody has, and waits for those somebody has.
CREATE OR REPLACE FUNCTION public.crew_day_fund_set(p_fund uuid, p_state text, p_reason text DEFAULT NULL)
RETURNS public."CrewDayFund"
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  fund public."CrewDayFund";
  one public."CrewDayCredit";
BEGIN
  SELECT * INTO fund FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE' USING ERRCODE = 'P0001'; END IF;
  IF fund.state = p_state THEN RETURN fund; END IF;
  IF NOT ((fund.state = 'funded' AND p_state IN ('stopped', 'closed')) OR (fund.state = 'stopped' AND p_state IN ('funded', 'closed')) OR (fund.state = 'draft' AND p_state = 'closed')) THEN
    RAISE EXCEPTION 'CREW_DAY_FUND_CLOSED' USING ERRCODE = 'P0001';
  END IF;
  IF p_state = 'closed' THEN
    IF EXISTS (SELECT 1 FROM public."CrewDayCredit" WHERE fund_id = p_fund AND state = 'claimed') THEN
      RAISE EXCEPTION 'CREW_DAY_FUND_PROMISED' USING ERRCODE = 'P0001';
    END IF;
    FOR one IN SELECT * FROM public."CrewDayCredit" WHERE fund_id = p_fund AND state = 'open' LOOP
      PERFORM public.crew_day_credit_end(one.id, 'released', 'closed');
    END LOOP;
  END IF;
  UPDATE public."CrewDayFund" SET state = p_state, stop_reason = p_reason, updated_at = now() WHERE id = p_fund RETURNING * INTO fund;
  RETURN fund;
END;
$$;

-- ── Places ─────────────────────────────────────────────────────
-- Puts aside the money for `p_places` homes of a day, all of them or none: a number to have, so the same request twice adds
-- nothing. Fewer than before frees those that no home has. Answers how many the day has now.
CREATE OR REPLACE FUNCTION public.crew_day_credit_places(p_fund uuid, p_day uuid, p_places integer, p_actor uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  fund public."CrewDayFund";
  has integer;
  everywhere integer;
  one public."CrewDayCredit";
BEGIN
  SELECT * INTO fund FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE' USING ERRCODE = 'P0001'; END IF;
  IF p_places < 0 THEN RAISE EXCEPTION 'CREW_DAY_FUND_KIND' USING ERRCODE = 'P0001'; END IF;
  SELECT count(*) FILTER (WHERE crew_day_id = p_day), count(*) INTO has, everywhere FROM public."CrewDayCredit" WHERE fund_id = p_fund AND state <> 'released';
  IF p_places > has THEN
    IF fund.state <> 'funded' THEN RAISE EXCEPTION 'CREW_DAY_FUND_STOPPED' USING ERRCODE = 'P0001'; END IF;
    IF everywhere + p_places - has > fund.places THEN RAISE EXCEPTION 'CREW_DAY_FUND_FULL' USING ERRCODE = 'P0001'; END IF;
    IF fund.funded_cents + fund.covered_cents - fund.returned_cents - fund.cost_cents - fund.held_cents - fund.used_cents < (p_places - has)::bigint * (fund.home_cents + fund.crew_cents) THEN
      RAISE EXCEPTION 'CREW_DAY_FUND_EMPTY' USING ERRCODE = 'P0001';
    END IF;
    FOR i IN 1..(p_places - has) LOOP
      INSERT INTO public."CrewDayCredit" (fund_id, crew_day_id, home_cents, crew_cents) VALUES (p_fund, p_day, fund.home_cents, fund.crew_cents) RETURNING * INTO one;
      INSERT INTO public."CrewDayFundEntry" (fund_id, credit_id, kind, cents, ref, actor_user_id) VALUES (p_fund, one.id, 'held', one.home_cents + one.crew_cents, one.id::text, p_actor);
      UPDATE public."CrewDayFund" SET held_cents = held_cents + one.home_cents + one.crew_cents, updated_at = now() WHERE id = p_fund;
    END LOOP;
  ELSE
    FOR one IN SELECT * FROM public."CrewDayCredit" WHERE fund_id = p_fund AND crew_day_id = p_day AND state = 'open' ORDER BY created_at DESC, id LIMIT has - p_places LOOP
      PERFORM public.crew_day_credit_end(one.id, 'released', 'fewer places');
    END LOOP;
  END IF;
  SELECT count(*) INTO has FROM public."CrewDayCredit" WHERE fund_id = p_fund AND crew_day_id = p_day AND state <> 'released';
  RETURN has;
END;
$$;

-- Gives a reserved visit one of its day's places. The one it has already is answered again; without a free one, nothing.
CREATE OR REPLACE FUNCTION public.crew_day_credit_claim(p_fund uuid, p_booking uuid, p_home_key text, p_person_key text)
RETURNS SETOF public."CrewDayCredit"
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  fund public."CrewDayFund";
  visit public."CrewDayBooking";
  one public."CrewDayCredit";
BEGIN
  SELECT * INTO fund FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO one FROM public."CrewDayCredit" WHERE booking_id = p_booking AND state IN ('claimed', 'used', 'reversed');
  IF FOUND THEN RETURN NEXT one; RETURN; END IF;
  -- Its row stays as it is until this is written: a visit that ends in the same moment waits, and gives the place back then.
  SELECT * INTO visit FROM public."CrewDayBooking" WHERE id = p_booking FOR SHARE;
  IF NOT FOUND OR visit.status NOT IN ('booked', 'new_dates') OR visit.started_at IS NOT NULL OR fund.state <> 'funded' THEN RETURN; END IF;
  SELECT * INTO one FROM public."CrewDayCredit" WHERE fund_id = p_fund AND crew_day_id = visit.crew_day_id AND state = 'open' ORDER BY created_at, id LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  BEGIN
    UPDATE public."CrewDayCredit" SET state = 'claimed', booking_id = p_booking, home_key = p_home_key, person_key = p_person_key, claimed_at = now(), updated_at = now() WHERE id = one.id RETURNING * INTO one;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'CREW_DAY_CREDIT_TWICE' USING ERRCODE = 'P0001';
  END;
  RETURN NEXT one;
END;
$$;

-- Where a place goes next: claimed to open (its visit ended, another home may have it), open or claimed to released, claimed to used.
-- used to reversed takes `p_back`, what really came back; the rest is covered by Pantopus, never by whoever paid. Safe to repeat.
CREATE OR REPLACE FUNCTION public.crew_day_credit_end(p_credit uuid, p_to text, p_reason text DEFAULT NULL, p_back integer DEFAULT NULL, p_actor uuid DEFAULT NULL)
RETURNS public."CrewDayCredit"
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  one public."CrewDayCredit";
  whole integer;
BEGIN
  SELECT * INTO one FROM public."CrewDayCredit" WHERE id = p_credit;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_CREDIT_GONE' USING ERRCODE = 'P0001'; END IF;
  -- The fund first, as everywhere, so two movements never wait for each other.
  PERFORM 1 FROM public."CrewDayFund" WHERE id = one.fund_id FOR UPDATE;
  SELECT * INTO one FROM public."CrewDayCredit" WHERE id = p_credit FOR UPDATE;
  IF one.state = p_to THEN RETURN one; END IF;
  whole := one.home_cents + one.crew_cents;
  IF p_to = 'open' AND one.state = 'claimed' THEN
    UPDATE public."CrewDayCredit" SET state = 'open', booking_id = NULL, home_key = NULL, person_key = NULL, claimed_at = NULL, reason = p_reason, updated_at = now() WHERE id = p_credit RETURNING * INTO one;
  ELSIF p_to = 'released' AND one.state IN ('open', 'claimed') THEN
    UPDATE public."CrewDayCredit" SET state = 'released', reason = p_reason, ended_at = now(), updated_at = now() WHERE id = p_credit RETURNING * INTO one;
    INSERT INTO public."CrewDayFundEntry" (fund_id, credit_id, kind, cents, ref, note, actor_user_id) VALUES (one.fund_id, one.id, 'freed', whole, one.id::text, p_reason, p_actor);
    UPDATE public."CrewDayFund" SET held_cents = held_cents - whole, updated_at = now() WHERE id = one.fund_id;
  ELSIF p_to = 'used' AND one.state = 'claimed' THEN
    UPDATE public."CrewDayCredit" SET state = 'used', used_at = now(), updated_at = now() WHERE id = p_credit RETURNING * INTO one;
    INSERT INTO public."CrewDayFundEntry" (fund_id, credit_id, kind, cents, ref, actor_user_id) VALUES (one.fund_id, one.id, 'used', whole, one.id::text, p_actor);
    UPDATE public."CrewDayFund" SET held_cents = held_cents - whole, used_cents = used_cents + whole, updated_at = now() WHERE id = one.fund_id;
  ELSIF p_to = 'reversed' AND one.state = 'used' THEN
    IF p_back IS NULL OR p_back < 0 OR p_back > whole THEN RAISE EXCEPTION 'CREW_DAY_FUND_KIND' USING ERRCODE = 'P0001'; END IF;
    UPDATE public."CrewDayCredit" SET state = 'reversed', reason = p_reason, ended_at = now(), updated_at = now() WHERE id = p_credit RETURNING * INTO one;
    IF p_back > 0 THEN
      INSERT INTO public."CrewDayFundEntry" (fund_id, credit_id, kind, cents, ref, note, actor_user_id) VALUES (one.fund_id, one.id, 'came_back', p_back, one.id::text, p_reason, p_actor);
    END IF;
    IF p_back < whole THEN
      INSERT INTO public."CrewDayFundEntry" (fund_id, credit_id, kind, cents, ref, note, actor_user_id) VALUES (one.fund_id, one.id, 'covered', whole - p_back, one.id::text, p_reason, p_actor);
    END IF;
    UPDATE public."CrewDayFund" SET used_cents = used_cents - p_back, covered_cents = covered_cents + whole - p_back, updated_at = now() WHERE id = one.fund_id;
  ELSE
    RAISE EXCEPTION 'CREW_DAY_CREDIT_STATE' USING ERRCODE = 'P0001';
  END IF;
  RETURN one;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_season_cycle_put(jsonb), public.crew_day_fund_move(uuid, text, integer, text, uuid, text), public.crew_day_fund_set(uuid, text, text),
  public.crew_day_credit_places(uuid, uuid, integer, uuid), public.crew_day_credit_claim(uuid, uuid, text, text), public.crew_day_credit_end(uuid, text, text, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_season_cycle_put(jsonb), public.crew_day_fund_move(uuid, text, integer, text, uuid, text), public.crew_day_fund_set(uuid, text, text),
  public.crew_day_credit_places(uuid, uuid, integer, uuid), public.crew_day_credit_claim(uuid, uuid, text, text), public.crew_day_credit_end(uuid, text, text, integer, uuid) TO service_role;

COMMIT;
