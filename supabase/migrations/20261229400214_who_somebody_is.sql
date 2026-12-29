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

-- What somebody lacks for being matched by Pantopus itself: 'home', 'identity', both, or nothing. The same for whoever hires and whoever is hired. A home that is proven, and not one they were invited to or
-- only claimed; the server asks more of it (services/deals/verified.js). Nobody we don't know has anything.
CREATE FUNCTION public.hiring_lacks(p_user_id uuid) RETURNS text[] LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 WITH decision AS MATERIALIZED (SELECT clock_timestamp() AS at)
 SELECT array_remove(ARRAY[
  CASE WHEN NOT EXISTS (SELECT FROM public."HomeOccupancy" o WHERE o.user_id = p_user_id AND o.is_active AND o.verification_status = 'verified' AND o.verification_source NOT IN ('household', 'claim') AND coalesce(o.start_at, '-infinity') <= (SELECT at FROM decision) AND coalesce(o.access_start_at, '-infinity') <= (SELECT at FROM decision)
   AND coalesce(o.end_at, 'infinity') > (SELECT at FROM decision) AND coalesce(o.access_end_at, 'infinity') > (SELECT at FROM decision) AND coalesce(o.age_band::text, '') NOT IN ('child', 'teen')) THEN 'home' END,
  CASE WHEN NOT EXISTS (SELECT FROM public."User" u WHERE u.id = p_user_id AND u.identity_verified_at IS NOT NULL) THEN 'identity' END], NULL)
$$;

REVOKE ALL ON FUNCTION public.ask_identity_again(), public.begin_identity_check(uuid, integer, integer, jsonb), public.note_identity_check(uuid, text, jsonb, boolean, text, text), public.hiring_lacks(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_identity_check(uuid, integer, integer, jsonb), public.note_identity_check(uuid, text, jsonb, boolean, text, text), public.hiring_lacks(uuid) TO service_role;
COMMIT;
