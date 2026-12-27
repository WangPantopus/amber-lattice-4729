-- Booking a helper by itself (docs/product/deal-agent/21-hiring-hold-contract.md): what has to be known of a task and an offer before anything of it can be built. Nothing uses it yet.
--
-- Backwards compatible: yes. Two columns that are null everywhere, one function, and one switch that is off. An older server reads and writes neither.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- What its helper had read when they answered, as their own app says it: the key that stood on the task's page then (gig_read_key). Written by nothing else, and null for every offer from an app that
-- doesn't say it. So it tells whether somebody answered before or after the task was changed, which no time can: a page can be open since long before.
ALTER TABLE public."GigBid" ADD COLUMN read_key text CHECK (read_key ~ '^[0-9a-f]{32}$');
COMMENT ON COLUMN public."GigBid".read_key IS 'The key of the task as its helper had read it when they answered (gig_read_key), sent by their app. Null: not said.';

-- From when the helper of an automatic booking reads the address and what belongs to it. Null for every booking by hand, and again when a booking ends.
ALTER TABLE public."Gig" ADD COLUMN address_from timestamptz;
COMMENT ON COLUMN public."Gig".address_from IS 'Only for a booking that Pantopus made by itself: until then its helper reads no more of the place than before. Null otherwise.';

-- Everything that a helper reads of a task before they answer, as one short key: when any of it changes, it is another one. It is given to helpers, so nothing is in it that they don't read: whoever has a
-- key could try addresses until one fits. That the place changed is in `scope_version`, with the list, the kind, the length and the day. Not in it either: the access notes, the special instructions and
-- the private answers (services/gigAnswers.js, PRIVATE_ANSWERS), which only the picked helper reads, and the price, which every offer has itself.
CREATE FUNCTION public.gig_read_key(g public."Gig") RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp SET timezone = 'UTC' AS $$
 SELECT left(encode(sha256(convert_to(jsonb_build_array(1, g.scope_version, g.title, g.description, g.attachments, g.category, g.service_type, g.requirements, g.items, g.scope_description, g.task_format,
  g.schedule_type, g.scheduled_start, g.time_window_start, g.time_window_end, g.estimated_duration, g.deadline, g.starts_asap, g.recurrence, g.schedule_pattern, g.schedule_start_at, g.schedule_end_at,
  g.required_tools, g.requires_license, g.license_type, g.requires_insurance, g.deposit_required, g.deposit_amount, g.language_preference, g.delivery_proof_required, g.cancellation_policy, g.pay_type,
  -- Without the private ones, and with none left as if nothing had been said there: a helper sees no difference either.
  (SELECT jsonb_agg(CASE WHEN jsonb_typeof(said) = 'object' THEN nullif(said - private, '{}'::jsonb) ELSE said END ORDER BY n) FROM (VALUES
   (1, g.care_details, ARRAY['agesOrDetails', 'specialNeeds', 'emergencyNotes', 'preferredHelperId']), (2, g.logistics_details, ARRAY['accessInstructions']), (3, g.event_details, ARRAY['venueDetails']),
   (4, g.urgent_details, ARRAY['roadsideVehicleNotes']), (5, g.remote_details, ARRAY[]::text[])) details(n, said, private)))::text, 'UTF8')), 'hex'), 32)
$$;
REVOKE ALL ON FUNCTION public.gig_read_key(public."Gig") FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gig_read_key(public."Gig") TO service_role;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, description) VALUES ('deal_auto_hire', false,
 'A poster may let Pantopus book one helper for one task by itself, once, and hold their card for it: $250 at most, $500 a month together with things. Needs open_gigs, gig_scope, taken_care_of, deal_agent, deal_reserve and deal_auto_reserve. docs/product/deal-agent/21-hiring-hold-contract.md.')
 ON CONFLICT (flag_name) DO NOTHING;
COMMIT;
