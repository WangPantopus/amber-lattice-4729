-- Backwards compatible: yes. Additive table, nullable cross-reference columns, widened check constraints, and off-by-default flags.
--
-- Fast business onboarding (founder-confirmed December 2, 2026; docs/product/fast-business-onboarding/PLAN.md §3.A,
-- §3.B). The founder approved this one new table, "PublicBusinessRecord": one row per public licence, registration,
-- credential, nonprofit or carrier record from a state or federal source, loaded nightly or monthly by the server.
--
--   - Row security on, no policies and no grant to anon or authenticated: only the server (service_role) reads and
--     writes it. private_people (owner and principal names) never leaves the server.
--   - business_user_id is the business a proof linked the record to. ON DELETE SET NULL: deleting the business
--     leaves the public record and drops only the link.
--   - "BusinessVerificationEvidence".evidence_type also allows the five claim proofs; a code's hash, expiry and
--     tries live in that row's metadata. Existing rows and values are unchanged.
--   - Two FeatureFlag rows, both off: business_claim (find your business, the proofs, public trust lines) and
--     business_file (the owner's business file and its expiry alerts). Deployed apps and backends never read either
--     the table or the flags, so with both off nothing changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."PublicBusinessRecord" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source            text NOT NULL,          -- 'wa_lni_contractor', 'or_ccb', 'irs_eo_bmf', 'nppes', 'fmcsa', ...
  source_id         text NOT NULL,          -- license #, EIN, NPI, USDOT #, state registry ID
  kind              text NOT NULL CHECK (kind IN (
                      'contractor_licence', 'registration', 'health_credential',
                      'childcare_licence', 'liquor_licence', 'nonprofit', 'carrier'
                    )),
  name              text NOT NULL,
  name_folded       text NOT NULL,          -- normalized for trigram search
  address           text,
  city              text,
  state             text,
  zipcode           text,
  address_hash      varchar(64),
  phone_e164        text,
  website_domain    text,
  status            text,                   -- agency's own word ('ACTIVE', 'SUSPENDED', etc.)
  status_at         date,
  valid_from        date,
  valid_until       date,
  is_individual     boolean NOT NULL DEFAULT false,  -- individual-name licenses searchable only by license/phone
  is_home_like      boolean NOT NULL DEFAULT false,  -- suppresses street address in public responses
  identifiers       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { "ubi": "...", "licence": "...", "ein": "..." }
  facts             jsonb NOT NULL DEFAULT '{}'::jsonb,   -- bond, insurance, specialties, subsection
  private_people    jsonb NOT NULL DEFAULT '[]'::jsonb,   -- owner/principal names (NEVER exposed to clients)
  source_updated_at timestamptz,
  fetched_at        timestamptz NOT NULL DEFAULT now(),
  gone_at           timestamptz,
  business_user_id  uuid REFERENCES public."User"(id) ON DELETE SET NULL,
  linked_at         timestamptz,
  link_method       text CHECK (link_method IN (
                      'registry_phone_code', 'catalog_phone_code', 'domain_code',
                      'dns_txt', 'mail_code', 'reviewer'
                    )),
  UNIQUE (source, source_id)
);

ALTER TABLE public."PublicBusinessRecord" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."PublicBusinessRecord" FROM PUBLIC, anon, authenticated;
GRANT ALL ON public."PublicBusinessRecord" TO service_role;

-- Indexes (trigram extension pg_trgm is already installed)
CREATE INDEX public_business_record_name_trgm_idx
  ON public."PublicBusinessRecord" USING gin (name_folded gin_trgm_ops);
CREATE INDEX public_business_record_phone_idx
  ON public."PublicBusinessRecord" (phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX public_business_record_business_idx
  ON public."PublicBusinessRecord" (business_user_id) WHERE business_user_id IS NOT NULL;
CREATE INDEX public_business_record_address_hash_idx
  ON public."PublicBusinessRecord" (address_hash) WHERE address_hash IS NOT NULL;
CREATE INDEX public_business_record_state_kind_idx
  ON public."PublicBusinessRecord" (state, kind) WHERE gone_at IS NULL;

-- Exact lookups by a business number (a licence, the state business number, a tax number, a provider or carrier
-- number): "Find your business" by number, and every record that shares one company's number.
CREATE INDEX public_business_record_licence_idx
  ON public."PublicBusinessRecord" ((identifiers->>'licence')) WHERE identifiers ? 'licence';
CREATE INDEX public_business_record_ubi_idx
  ON public."PublicBusinessRecord" ((identifiers->>'ubi')) WHERE identifiers ? 'ubi';
CREATE INDEX public_business_record_ein_idx
  ON public."PublicBusinessRecord" ((identifiers->>'ein')) WHERE identifiers ? 'ein';
CREATE INDEX public_business_record_npi_idx
  ON public."PublicBusinessRecord" ((identifiers->>'npi')) WHERE identifiers ? 'npi';
CREATE INDEX public_business_record_usdot_idx
  ON public."PublicBusinessRecord" ((identifiers->>'usdot')) WHERE identifiers ? 'usdot';

-- The five claim proofs join today's seven evidence types (the baseline's five and the two nonprofit documents
-- 20261001140000_verification_document_types added). Widening only: every existing row still passes.
ALTER TABLE public."BusinessVerificationEvidence" DROP CONSTRAINT bve_evidence_type_check;
ALTER TABLE public."BusinessVerificationEvidence" ADD CONSTRAINT bve_evidence_type_check CHECK (
  (evidence_type)::text = ANY (ARRAY[
    'business_license', 'ein_letter', 'utility_bill', 'state_registration', 'self_attestation',
    'ein_verification', 'tax_exempt_letter',
    'registry_phone_code', 'catalog_phone_code', 'domain_code', 'dns_txt', 'mail_code'
  ]::text[])
) NOT VALID;
ALTER TABLE public."BusinessVerificationEvidence" VALIDATE CONSTRAINT bve_evidence_type_check;

INSERT INTO public."FeatureFlag" (flag_name, enabled_globally, enabled_for_internal_team, beta_user_ids, description)
VALUES
  ('business_claim', false, false, ARRAY[]::uuid[],
   'Fast business onboarding: Find your business, Is this you?, the instant proof ladder, and licence, bond and insurance trust lines on public business pages. Off, every screen and answer is today''s. Off until the founder turns it on.'),
  ('business_file', false, false, ARRAY[]::uuid[],
   'The owner''s business file (confirm, fix or hide each public fact) and its licence, bond and insurance expiry alerts. Off until the founder turns it on.')
ON CONFLICT (flag_name) DO NOTHING;

COMMIT;
