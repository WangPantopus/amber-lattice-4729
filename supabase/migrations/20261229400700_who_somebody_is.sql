-- Whether somebody's identity is verified, for the person and not for one of their homes (docs/product/deal-agent/21-hiring-hold-contract.md, section 3): Pantopus books a helper by itself only when both
-- have a verified home and a verified identity (the founder, December 27, 2026). The check is Stripe's, a photo of the ID and a selfie (services/personIdentity.js). Nothing of the ID is kept here: not
-- the name, the picture, the number, the birth date or the address.
--
-- Backwards compatible: yes. Two columns that are null for everybody. An older server reads and writes neither.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."User" ADD COLUMN identity_verified_at timestamptz, ADD COLUMN identity_check jsonb CHECK (identity_check IS NULL OR jsonb_typeof(identity_check) = 'object');
COMMENT ON COLUMN public."User".identity_verified_at IS 'When Stripe''s check of their ID was confirmed for this account, with a name that fits the account''s. Null: not verified. Emptied when the name changes. Only the server reads it.';
COMMENT ON COLUMN public."User".identity_check IS 'Where that check stands: Stripe''s session, its state, when, live or test, how often it was begun and where the person came from. Nothing of the ID. Only the server reads it.';
CREATE INDEX user_identity_check_idx ON public."User" (id) WHERE identity_check IS NOT NULL;

-- Another name is another question: who was confirmed is compared with it again, by the server and at Stripe (services/personIdentity.js), and until then nobody is.
CREATE FUNCTION public.ask_identity_again() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
 NEW.identity_verified_at := NULL;
 NEW.identity_check := (OLD.identity_check - 'passed_over') || CASE WHEN OLD.identity_check->>'state' IN ('verified', 'no_match') THEN '{"state": "renamed"}'::jsonb ELSE '{}'::jsonb END;
 RETURN NEW;
END $$;
CREATE TRIGGER ask_identity_again BEFORE UPDATE OF first_name, last_name ON public."User" FOR EACH ROW
 WHEN (OLD.identity_check IS NOT NULL AND (OLD.first_name IS DISTINCT FROM NEW.first_name OR OLD.last_name IS DISTINCT FROM NEW.last_name)) EXECUTE FUNCTION public.ask_identity_again();

-- One more check, inside the limits: Stripe bills each that is sent in. One after the other for everybody, so that the day's limit is counted once.
CREATE FUNCTION public.begin_identity_check(p_user_id uuid, p_person_most integer, p_day_most integer, p_back jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE u public."User"; tries jsonb; today integer; at timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('begin_identity_check', 0));
 SELECT * INTO u FROM public."User" WHERE id = p_user_id FOR UPDATE;
 IF u.id IS NULL THEN RETURN jsonb_build_object('error', 'NOT_FOUND'); END IF;
 IF u.identity_verified_at IS NOT NULL THEN RETURN jsonb_build_object('error', 'DONE'); END IF;
 at := clock_timestamp();
 SELECT coalesce(jsonb_agg(t ORDER BY t), '[]') INTO tries FROM jsonb_array_elements_text(coalesce(u.identity_check->'tries', '[]')) t WHERE t::timestamptz > at - interval '30 days';
 IF jsonb_array_length(tries) >= p_person_most THEN RETURN jsonb_build_object('error', 'LIMIT'); END IF;
 SELECT count(*) INTO today FROM public."User" x CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(x.identity_check->'tries', '[]')) t WHERE x.identity_check IS NOT NULL AND t::timestamptz >= date_trunc('day', at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
 IF today >= p_day_most THEN RETURN jsonb_build_object('error', 'DAY'); END IF;
 UPDATE public."User" SET identity_check = jsonb_strip_nulls(jsonb_build_object('state', 'starting', 'at', at, 'tries', tries || to_jsonb(at), 'back', p_back, 'passed_over', u.identity_check->'passed_over')) WHERE id = u.id;
 RETURN jsonb_build_object('ok', true, 'key', p_user_id || '-' || extract(epoch FROM at)::text);
END $$;

-- What Stripe has said, written once. `p_from`: the session that is kept now (null: none), so that an answer about an older one changes nothing. A yes counts only for the name it was compared with.
CREATE FUNCTION public.note_identity_check(p_user_id uuid, p_from text, p_more jsonb, p_verified boolean, p_first text DEFAULT NULL, p_last text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
DECLARE u public."User"; was text;
BEGIN
 SELECT * INTO u FROM public."User" WHERE id = p_user_id FOR UPDATE;
 IF u.id IS NULL OR u.identity_check->>'session' IS DISTINCT FROM p_from THEN RETURN jsonb_build_object('ok', false, 'code', 'MOVED_ON'); END IF;
 IF p_verified AND (u.first_name IS DISTINCT FROM p_first OR u.last_name IS DISTINCT FROM p_last) THEN RETURN jsonb_build_object('ok', false, 'code', 'RENAMED'); END IF;
 was := u.identity_check->>'state';
 UPDATE public."User" SET identity_check = coalesce(identity_check, '{}'::jsonb) || jsonb_strip_nulls(p_more) || jsonb_build_object('at', clock_timestamp()),
  identity_verified_at = CASE WHEN p_verified THEN coalesce(identity_verified_at, clock_timestamp()) END WHERE id = u.id RETURNING * INTO u;
 RETURN jsonb_build_object('ok', true, 'changed', was IS DISTINCT FROM u.identity_check->>'state', 'check', u.identity_check, 'verified_at', u.identity_verified_at);
END $$;

-- Lock in one order before either person can be committed. Read age, role, proof and
-- the actual time AFTER the wait. Include inactive rows that might be reactivated.
CREATE FUNCTION public.lock_hiring_people(p_poster uuid, p_helper uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET lock_timeout = '5s' AS $$
BEGIN
 -- Wait behind any booking being written for this host, including a class
 -- or co-host reservation. Check the calendar in a fresh statement afterwards.
 IF p_helper IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('booking-host:' || p_helper::text, 0));
 END IF;
 PERFORM 1 FROM public."FeatureFlag" WHERE flag_name = 'address.enforce_verification_expiry' FOR SHARE;
 PERFORM 1 FROM public."User" WHERE id IN (p_poster, p_helper) ORDER BY id FOR SHARE;
 PERFORM 1 FROM public."HomeOccupancy" WHERE user_id IN (p_poster, p_helper) ORDER BY id FOR SHARE;
END $$;

-- Same for both people. Match dispatch/homes.verifiedAt, verificationAge and gigEligibility.adultRefusal.
-- The runtime supplies its validity window, never a client. A newly enabled database flag applies even
-- before the server cache refreshes. As on the server, undated legacy proof does not age out.
CREATE FUNCTION public.hiring_lacks(p_user_id uuid, p_home_policy jsonb) RETURNS text[]
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH decision AS MATERIALIZED (
  SELECT clock_timestamp() AS at, (p_home_policy->>'days')::integer AS days,
   (p_home_policy->>'enforce')::boolean OR EXISTS (
    SELECT FROM public."FeatureFlag" WHERE flag_name = 'address.enforce_verification_expiry' AND enabled_globally
   ) AS enforce
 )
 SELECT array_remove(ARRAY[
  CASE WHEN NOT EXISTS (
   SELECT FROM public."HomeOccupancy" o
   WHERE o.user_id = p_user_id AND o.is_active AND o.verification_status = 'verified'
    AND o.verification_source NOT IN ('household', 'claim')
    AND (o.role_base IN ('member', 'lease_resident', 'manager', 'admin', 'owner')
     OR (o.role_base IS NULL AND o.role IN ('member', 'roommate', 'family', 'tenant', 'renter', 'lease_resident', 'property_manager', 'manager', 'admin', 'owner')))
    AND coalesce(o.start_at, '-infinity') <= d.at AND coalesce(o.access_start_at, '-infinity') <= d.at
    AND coalesce(o.end_at, 'infinity') > d.at AND coalesce(o.access_end_at, 'infinity') > d.at
    AND d.days >= 0 AND d.enforce IS NOT NULL
    AND (NOT d.enforce OR o.verified_at IS NULL OR extract(epoch FROM (d.at - o.verified_at)) < (d.days::bigint + 1) * 86400)
  ) THEN 'home' END,
  CASE WHEN NOT EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id AND u.identity_verified_at IS NOT NULL) THEN 'identity' END,
  CASE WHEN EXISTS (SELECT FROM public."HomeOccupancy" o WHERE o.user_id = p_user_id AND o.is_active AND o.age_band IN ('child', 'teen'))
   OR NOT EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id
    AND (u.adult_attested_at IS NOT NULL OR u.date_of_birth IS NOT NULL)
    AND (u.date_of_birth IS NULL OR u.date_of_birth <= (d.at AT TIME ZONE 'UTC')::date - interval '18 years'))
   THEN 'adult' END], NULL)
 FROM decision d
$$;

REVOKE ALL ON FUNCTION public.lock_hiring_people(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ask_identity_again(), public.begin_identity_check(uuid, integer, integer, jsonb), public.note_identity_check(uuid, text, jsonb, boolean, text, text), public.hiring_lacks(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_identity_check(uuid, integer, integer, jsonb), public.note_identity_check(uuid, text, jsonb, boolean, text, text), public.hiring_lacks(uuid, jsonb) TO service_role;
COMMIT;
