-- Backwards compatible: yes. After 100826 and 130040. Keep the sponsor and
-- settlement signatures. Older workers cannot commit new season spending.
-- The billing owner must hold the actor's plan and location binding through
-- this call. The local paid bill, permissions and budget are checked here.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep one implementation of the ledger. Only the guarded entry points below
-- may call these routines. No table, balance or existing promise is changed.
DO $$
BEGIN
  IF to_regprocedure('public.crew_day_apply_fund_move(uuid,text,integer,text,uuid,text)') IS NULL THEN
    ALTER FUNCTION public.crew_day_fund_move(uuid,text,integer,text,uuid,text) RENAME TO crew_day_apply_fund_move;
    ALTER FUNCTION public.crew_day_credit_places(uuid,uuid,integer,uuid) RENAME TO crew_day_apply_credit_places;
    ALTER FUNCTION public.crew_day_fund_set(uuid,text,text) RENAME TO crew_day_apply_fund_set;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_day_apply_fund_move(uuid,text,integer,text,uuid,text),
  public.crew_day_apply_credit_places(uuid,uuid,integer,uuid), public.crew_day_apply_fund_set(uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.crew_day_fund_move(p_fund uuid, p_kind text, p_cents integer, p_ref text, p_actor uuid DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS public."CrewDayFund" LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  fund public."CrewDayFund";
BEGIN
  SELECT * INTO fund FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE'; END IF;
  -- The clock returns unused money after closing. It cannot refill this fund.
  IF fund.kind = 'season' AND (p_kind IS DISTINCT FROM 'returned' OR fund.state <> 'closed' OR p_actor IS NOT NULL) THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  RETURN public.crew_day_apply_fund_move(p_fund, p_kind, p_cents, p_ref, p_actor, p_note);
END;
$$;

CREATE OR REPLACE FUNCTION public.crew_day_fund_set(p_fund uuid, p_state text, p_reason text DEFAULT NULL)
RETURNS public."CrewDayFund" LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  fund_kind text;
BEGIN
  SELECT kind INTO fund_kind FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE'; END IF;
  IF p_state = 'funded' AND fund_kind = 'season' THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  RETURN public.crew_day_apply_fund_set(p_fund, p_state, p_reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.crew_day_credit_places(p_fund uuid, p_day uuid, p_places integer, p_actor uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  fund_kind text;
BEGIN
  SELECT kind INTO fund_kind FROM public."CrewDayFund" WHERE id = p_fund FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_FUND_GONE'; END IF;
  IF fund_kind = 'season' THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  RETURN public.crew_day_apply_credit_places(p_fund, p_day, p_places, p_actor);
END;
$$;

-- A count to have, including zero. Retrying the same request reconciles with
-- the locked fund and its existing places instead of posting a second debit.
CREATE OR REPLACE FUNCTION public.crew_day_season_places(
  p_actor uuid, p_business uuid, p_day uuid, p_day_updated_at timestamptz,
  p_cycle uuid, p_bill jsonb, p_terms jsonb, p_places integer
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp SET lock_timeout = '4s' AS $$
DECLARE
  cycle public."CrewDaySeasonCycle";
  fund public."CrewDayFund";
  day public."CrewDay";
  member_role public.business_role_base;
  service_at timestamptz;
  home integer;
  cap integer;
  places integer;
  result integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    OR p_actor IS NULL OR p_business IS NULL OR p_day_updated_at IS NULL
    OR p_places IS NULL OR p_places NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;

  -- The cycle serializes even the first funding, when no fund exists yet.
  SELECT * INTO cycle FROM public."CrewDaySeasonCycle"
    WHERE id = p_cycle AND business_user_id = p_business FOR UPDATE;
  IF NOT FOUND OR cycle.refunded_cents <> 0 OR cycle.refunded_at IS NOT NULL
    OR p_bill->'source' IS DISTINCT FROM to_jsonb(cycle.source) OR p_bill->'ref' IS DISTINCT FROM to_jsonb(cycle.ref)
    OR p_bill->>'business_user_id' IS DISTINCT FROM p_business::text
    OR p_bill->>'location_id' IS DISTINCT FROM cycle.location_id::text
    OR p_bill->>'tier' IS DISTINCT FROM cycle.tier
    OR p_bill->'version' IS DISTINCT FROM to_jsonb(cycle.version)
    OR p_bill->'price_cents' IS DISTINCT FROM to_jsonb(cycle.price_cents)
    OR p_bill->'refunded_cents' IS DISTINCT FROM '0'::jsonb
    OR p_bill->'refunded_at' IS DISTINCT FROM 'null'::jsonb
    OR (p_bill->>'starts_at')::timestamptz IS DISTINCT FROM cycle.starts_at
    OR (p_bill->>'ends_at')::timestamptz IS DISTINCT FROM cycle.ends_at
    OR (p_bill->>'paid_at')::timestamptz IS DISTINCT FROM cycle.paid_at THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  PERFORM 1 FROM public."BusinessLocation" WHERE id = cycle.location_id
    AND business_user_id = p_business AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED'; END IF;
  SELECT * INTO day FROM public."CrewDay" WHERE id = p_day AND kind = 'offer'
    AND business_user_id = p_business AND updated_at = p_day_updated_at FOR SHARE;
  IF NOT FOUND OR (p_places > 0 AND day.status NOT IN ('draft','awaiting_crew','pending_review','open')) THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  service_at := (day.service_date + time '12:00') AT TIME ZONE coalesce(day.timezone, 'America/Los_Angeles');
  IF service_at IS NULL OR service_at < cycle.starts_at OR service_at >= cycle.ends_at THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  SELECT * INTO fund FROM public."CrewDayFund" WHERE cycle_id = cycle.id FOR UPDATE;

  -- An override that does not exist yet cannot be row-locked. Its actor FK
  -- needs a key-share lock, so serialize new overrides on the actor too.
  PERFORM 1 FROM public."User" WHERE id = p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED'; END IF;
  SELECT role_base INTO member_role FROM public."BusinessTeam"
    WHERE business_user_id = p_business AND user_id = p_actor AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED'; END IF;
  PERFORM 1 FROM public."BusinessPermissionOverride"
    WHERE user_id = p_actor ORDER BY business_user_id, permission FOR SHARE;
  PERFORM 1 FROM public."BusinessRolePermission"
    WHERE role_base = member_role AND permission IN ('profile.edit', 'finance.manage') ORDER BY permission FOR SHARE;
  IF public.business_has_permission(p_business, 'profile.edit', p_actor) IS NOT TRUE
    OR public.business_has_permission(p_business, 'finance.manage', p_actor) IS NOT TRUE
    OR cycle.paid_at > clock_timestamp() OR cycle.starts_at > clock_timestamp() OR cycle.ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;

  IF fund.id IS NULL AND p_places = 0 THEN RETURN 0; END IF;
  IF (p_terms->>'home_cents') !~ '^[1-9][0-9]{0,5}$' OR (p_terms->>'cap_cents') !~ '^[1-9][0-9]{0,6}$' THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  home := (p_terms->>'home_cents')::integer;
  cap := (p_terms->>'cap_cents')::integer;
  IF home IS NULL OR cap IS NULL OR cap < home OR p_terms IS DISTINCT FROM jsonb_build_object('home_cents',home,'cap_cents',cap) THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  places := least(500, least(cap, cycle.price_cents) / home);
  IF places < 1 THEN RAISE EXCEPTION 'CREW_DAY_FUND_EMPTY'; END IF;
  IF fund.id IS NULL THEN
    INSERT INTO public."CrewDayFund" (kind,business_user_id,cycle_id,payer_name,terms,home_cents,places,created_by)
      VALUES ('season',p_business,p_cycle,'Pantopus',p_terms,home,places,p_actor) RETURNING * INTO fund;
  END IF;
  IF fund.kind <> 'season' OR fund.business_user_id IS DISTINCT FROM p_business
    OR fund.crew_day_id IS NOT NULL OR fund.terms IS DISTINCT FROM p_terms
    OR fund.home_cents <> home OR fund.crew_cents <> 0 OR fund.places <> places THEN
    RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
  END IF;
  IF p_places > 0 THEN
    IF fund.state = 'draft' THEN
      fund := public.crew_day_apply_fund_move(fund.id, 'funded', places * home, 'cycle:' || cycle.id::text, p_actor);
    END IF;
    IF fund.state <> 'funded' OR fund.funded_cents <> places * home OR fund.returned_cents <> 0 THEN
      RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED';
    END IF;
  END IF;
  result := public.crew_day_apply_credit_places(fund.id, p_day, p_places, p_actor);
  -- A ledger or credit lock can have spanned the cutoff. Roll back every
  -- movement, including a first deposit, if the month ended during posting.
  IF cycle.ends_at <= clock_timestamp() THEN RAISE EXCEPTION 'CREW_DAY_CYCLE_CHANGED'; END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.crew_day_fund_move(uuid,text,integer,text,uuid,text),
  public.crew_day_fund_set(uuid,text,text), public.crew_day_credit_places(uuid,uuid,integer,uuid),
  public.crew_day_season_places(uuid,uuid,uuid,timestamptz,uuid,jsonb,jsonb,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crew_day_fund_move(uuid,text,integer,text,uuid,text),
  public.crew_day_fund_set(uuid,text,text), public.crew_day_credit_places(uuid,uuid,integer,uuid),
  public.crew_day_season_places(uuid,uuid,uuid,timestamptz,uuid,jsonb,jsonb,integer)
  TO service_role;

COMMIT;
